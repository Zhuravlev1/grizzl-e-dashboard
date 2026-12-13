import { describeError, sendJson } from './api.js'
import { byId, element } from './dom.js'
import { t } from './i18n.js'
import { deviceClock, timeZoneOptions, toScanEntry, toSettingWrite } from './model.js'

const confirmationMs = 8000
const reconnectWindowMs = 75_000
const reconnectPollMs = 2500
const confirmationToastMs = 2500
const errorToastMs = 4000
const saveTimeoutMs = 75_000
const scanTimeoutMs = 30_000
const minVoltageSteps = Object.freeze([150, 155, 160, 165, 170, 175, 180, 200])
const typedInputs = new Set(['number', 'text', 'time', 'range', 'select-one'])
const BroadcastAlwaysOff = 2

const ActionPrompts = Object.freeze({
    chargeNow: () => ({
        title: t('confirm.chargeNowTitle'),
        text: t('confirm.chargeNowText'),
        confirm: t('confirm.chargeNowAction'),
    }),
    resetCounterA: () => ({ title: t('confirm.resetCounterATitle'), text: t('confirm.resetCounterText'), confirm: t('common.reset') }),
    resetCounterB: () => ({ title: t('confirm.resetCounterBTitle'), text: t('confirm.resetCounterText'), confirm: t('common.reset') }),
    factoryReset: () => ({
        title: t('confirm.factoryResetTitle'),
        text: t('confirm.factoryResetText'),
        confirm: t('options.factoryReset'),
        danger: true,
    }),
})

const ActionResults = Object.freeze({
    syncClock: () => t('notice.clockSynced'),
    chargeNow: () => t('notice.limitsOff'),
    resetCounterA: () => t('notice.counterAReset'),
    resetCounterB: () => t('notice.counterBReset'),
    factoryReset: () => t('notice.factoryReset'),
})

export function createEditor({ refreshStatus, refreshNetwork, networkSettings, renderControls }) {
    const dom = {
        confirmDialog: byId('confirm-dialog'),
        confirmTitle: byId('confirm-title'),
        confirmText: byId('confirm-text'),
        confirmSubmit: byId('confirm-submit'),
        toast: byId('toast'),
        networkGrid: byId('network-grid'),
        networkSlots: byId('network-slots'),
        scanButton: byId('scan-button'),
        scanResults: byId('scan-results'),
        saveButtons: [...document.querySelectorAll('[data-save]')],
        timeZoneSelect: byId('time-zone-select'),
        minVoltageSelect: byId('min-voltage-select'),
        chargingAction: byId('charging-action'),
        schedule: byId('schedule-editor'),
        applySchedule: byId('apply-schedule'),
        discardSchedule: byId('discard-schedule'),
        scheduleFeedback: byId('schedule-feedback'),
        networkFeedback: [...document.querySelectorAll('[data-network-feedback]')],
    }

    const state = {
        pending: new Map(),
        feedback: new Map(),
        drafts: new Map(),
        confirmed: {},
        read: 0,
        online: false,
        applying: false,
        networkFeedback: new Map(),
        reconnecting: null,
        baselines: {},
        saving: null,
        toastTimer: 0,
        scanned: null,
    }

    const netField = (key) => dom.networkGrid.querySelector(`[data-net="${key}"]`)
    const slotField = (card, key) => card.querySelector(`[data-slot="${key}"]`)
    const slotCards = () => [...dom.networkSlots.children]
    const controlField = (control) => document.querySelector(`[data-control="${control}"]`)

    function showToast(message, tone, { sticky = false } = {}) {
        clearTimeout(state.toastTimer)
        dom.toast.textContent = message
        dom.toast.dataset.tone = tone
        dom.toast.hidden = false
        if (!sticky) {
            const duration = tone === 'ok' ? confirmationToastMs : errorToastMs
            state.toastTimer = setTimeout(() => (dom.toast.hidden = true), duration)
        }
    }

    function showFailure(error) {
        showToast(t('save.failed', { reason: describeError(error) }), 'error')
    }

    const scheduleInputs = [...dom.schedule.querySelectorAll('[data-control]')]
    const feedbackNode = (control) => byId(`${control}-feedback`)
    const same = (left, right) => String(left) === String(right)

    function paintFeedback(node, feedback) {
        const message = feedback ? t(feedback.key, feedback.error ? { reason: describeError(feedback.error) } : feedback.values) : ''
        if (node.textContent !== message) node.textContent = message
        if (feedback) node.dataset.tone = feedback.tone
        node.hidden = !message
    }

    function pendingFor(control) {
        return [...state.pending.values()].find((write) => Object.hasOwn(write.shown, control))
    }

    function valueFor(control, chargerValue) {
        return state.drafts.get(control)?.value ?? pendingFor(control)?.shown[control] ?? chargerValue
    }

    function isTyping(input) {
        return input === document.activeElement && typedInputs.has(input.type)
    }

    function inputValue(input) {
        if (input.type === 'checkbox') return input.checked
        if (input.type === 'number' || input.type === 'range' || 'number' in input.dataset) {
            return input.value === '' ? '' : Number(input.value)
        }
        return input.value
    }

    function siblingValues() {
        return {
            timeLimitHours: controlField('timeLimitHours').value,
            timeLimitMinutes: controlField('timeLimitMinutes').value,
            adaptiveMode: document.querySelector('[data-control="adaptiveMode"]:checked')?.value ?? '',
        }
    }

    function updateScheduleButtons() {
        const dirty = state.drafts.size > 0
        dom.schedule.disabled = !state.online || state.applying
        dom.applySchedule.disabled = !state.online || !dirty || state.applying || scheduleInputs.some(({ dataset }) => pendingFor(dataset.control))
        dom.discardSchedule.disabled = !dirty || state.applying
    }

    function reportWrite(control, key, tone, error) {
        const feedback = { key, tone, error }
        state.feedback.set(control, feedback)
        const node = feedbackNode(control)
        if (node) paintFeedback(node, feedback)
        else if (!dom.schedule.contains(controlField(control))) showToast(t(key, error ? { reason: describeError(error) } : {}), tone, { sticky: tone === 'busy' })
    }

    function finishWrite(write, confirmed) {
        state.pending.delete(write.name)
        if (!confirmed) {
            reportWrite(write.control, 'save.unverified', 'error')
            return
        }
        if (dom.schedule.contains(controlField(write.control))) {
            reportWrite(write.control, 'save.applied', 'ok')
            return
        }
        state.feedback.delete(write.control)
        const node = feedbackNode(write.control)
        if (node) paintFeedback(node)
        showToast(t('save.applied'), 'ok')
    }

    function renderScheduleFeedback() {
        const showApplied = state.applying || state.drafts.size > 0 || scheduleInputs.some(({ dataset }) => state.feedback.get(dataset.control)?.tone === 'error')
        const entries = scheduleInputs.flatMap((input) => {
            const feedback = state.feedback.get(input.dataset.control)
            if (!feedback || (feedback.tone === 'ok' && !showApplied)) return []
            const label = input.getAttribute('aria-label')
            return [t('schedule.fieldFeedback', {
                label,
                status: t(feedback.key, feedback.error ? { reason: describeError(feedback.error) } : {}),
            })]
        })
        const message = entries.join('\n')
        if (dom.scheduleFeedback.textContent !== message) dom.scheduleFeedback.textContent = message
        dom.scheduleFeedback.hidden = entries.length === 0
    }

    function expireWrites() {
        const expired = [...state.pending.values()].filter((write) => write.deadline && Date.now() >= write.deadline)
        for (const write of expired) finishWrite(write, false)
        if (expired.length > 0) renderControls()
        renderScheduleFeedback()
        updateScheduleButtons()
    }

    function observeControls(controls, read) {
        state.confirmed = controls
        const schedulePending = scheduleInputs.some(({ dataset }) => pendingFor(dataset.control))
        for (const write of state.pending.values()) {
            if (write.afterRead === undefined || read <= write.afterRead) continue
            if (Object.entries(write.shown).every(([key, value]) => same(controls[key], value))) finishWrite(write, true)
        }
        expireWrites()
        if (schedulePending && !state.applying && state.drafts.size === 0 && scheduleInputs.every(({ dataset }) => !pendingFor(dataset.control))) {
            const hasError = scheduleInputs.some(({ dataset }) => state.feedback.get(dataset.control)?.tone === 'error')
            if (!hasError) {
                for (const input of scheduleInputs) state.feedback.delete(input.dataset.control)
                showToast(t('save.applied'), 'ok')
            }
        }
    }

    async function sendSetting(control, value) {
        const write = { ...toSettingWrite(control, value, siblingValues()), control }
        state.pending.set(write.name, write)
        reportWrite(control, 'save.pending', 'busy')
        renderScheduleFeedback()
        renderControls()
        try {
            await sendJson('/api/settings', { body: { name: write.name, value: write.value } })
            write.afterRead = state.read
            write.deadline = Date.now() + confirmationMs
            return true
        } catch (error) {
            state.pending.delete(write.name)
            reportWrite(control, 'save.failed', 'error', error)
            return false
        } finally {
            renderScheduleFeedback()
            renderControls()
        }
    }

    async function writeControl(input) {
        const control = input.dataset.control
        if (!state.online || pendingFor(control)) return
        if (!input.checkValidity()) {
            input.reportValidity()
            return
        }
        await sendSetting(control, inputValue(input))
        refreshStatus()
    }

    function stageControl(input) {
        const control = input.dataset.control
        const value = inputValue(input)
        if (same(value, state.confirmed[control])) state.drafts.delete(control)
        else state.drafts.set(control, { input, value })
        state.feedback.delete(control)
        renderScheduleFeedback()
        updateScheduleButtons()
    }

    function discardSchedule() {
        state.drafts.clear()
        for (const input of scheduleInputs) state.feedback.delete(input.dataset.control)
        renderScheduleFeedback()
        renderControls()
    }

    function writeOrder({ input, value }) {
        if (input.type !== 'checkbox') return 1
        return value ? 2 : 0
    }

    async function applySchedule() {
        if (dom.applySchedule.disabled) return
        const changes = [...state.drafts.values()].sort((left, right) => writeOrder(left) - writeOrder(right))
        const invalid = changes.find(({ input }) => !input.checkValidity())
        if (invalid) {
            invalid.input.reportValidity()
            return
        }
        const time = changes.find(({ input }) => ['timeLimitHours', 'timeLimitMinutes'].includes(input.dataset.control))
        if (time) {
            const invalidTime = ['timeLimitHours', 'timeLimitMinutes'].map(controlField).find((input) => !input.checkValidity())
            if (invalidTime) {
                invalidTime.reportValidity()
                return
            }
        }

        for (const input of scheduleInputs) state.feedback.delete(input.dataset.control)
        state.applying = true
        updateScheduleButtons()
        try {
            for (const { input, value } of changes) {
                const control = input.dataset.control
                if (!state.drafts.has(control)) continue
                if (!state.online || !(await sendSetting(control, value))) break
                for (const key of Object.keys(pendingFor(control)?.shown ?? { [control]: value })) state.drafts.delete(key)
            }
        } finally {
            state.applying = false
            renderControls()
            refreshStatus()
        }
    }

    function setOnline(online) {
        state.online = online
        expireWrites()
        dom.networkGrid.disabled = !online || state.saving !== null || state.reconnecting !== null
        updateSaveButtons()
    }

    function confirmWith({ title, text, confirm, danger = false }) {
        dom.confirmTitle.textContent = title
        dom.confirmText.textContent = text
        dom.confirmSubmit.textContent = confirm
        dom.confirmSubmit.classList.toggle('danger', danger)
        dom.confirmDialog.returnValue = ''
        dom.confirmDialog.showModal()
        return new Promise((resolve) => {
            dom.confirmDialog.addEventListener('close', () => resolve(dom.confirmDialog.returnValue === 'confirm'), { once: true })
        })
    }

    async function runAction(button) {
        if (!state.online || button.hasAttribute('aria-busy')) return
        const name = button.dataset.action
        const prompt = ActionPrompts[name]?.()
        if (prompt && !(await confirmWith(prompt))) return
        if (!state.online) return
        button.setAttribute('aria-busy', 'true')
        button.disabled = true
        try {
            const value = name === 'syncClock' ? deviceClock(Date.now(), new Date().getTimezoneOffset()) : undefined
            await sendJson('/api/actions', { body: { name, value } })
            showToast(ActionResults[name](), 'ok')
        } catch (error) {
            showFailure(error)
        } finally {
            button.removeAttribute('aria-busy')
        }
        refreshStatus()
        if (name === 'factoryReset') refreshNetwork()
    }

    function stationChange() {
        return {
            stationEnabled: netField('stationEnabled').checked,
            networks: slotCards().map((card) => ({
                name: slotField(card, 'name').value,
                password: slotField(card, 'password').value || null,
                autoConnect: slotField(card, 'autoConnect').checked,
                staticIp: slotField(card, 'staticIp').checked,
                address: slotField(card, 'address').value.trim(),
                gateway: slotField(card, 'gateway').value.trim(),
                bindToRouter: slotField(card, 'bindToRouter').checked,
                routerMac: slotField(card, 'routerMac').value.trim(),
            })),
            addressing: {
                netmask: netField('netmask').value.trim(),
                dns1: netField('dns1').value.trim(),
                dns2: netField('dns2').value.trim(),
            },
        }
    }

    function hotspotChange() {
        const broadcast = dom.networkGrid.querySelector('[data-net="broadcast"]:checked')
        return {
            broadcast: broadcast ? Number(broadcast.value) : null,
            name: netField('hotspotName').value,
            password: netField('hotspotPassword').value || null,
        }
    }

    function pageAccessChange() {
        return { username: netField('username').value.trim(), password: netField('pagePassword').value || null }
    }

    function reportFirstInvalid(section) {
        const invalid = [...dom.networkGrid.querySelectorAll('input')].find((input) => input.closest('[data-section]')?.dataset.section === section && !input.checkValidity())
        if (!invalid) return true
        const details = invalid.closest('details')
        if (details) details.open = true
        invalid.reportValidity()
        return false
    }

    function reportProblem(input, message) {
        input.setCustomValidity(message)
        input.reportValidity()
        input.addEventListener('input', () => input.setCustomValidity(''), { once: true })
        return false
    }

    function checkStation() {
        let usesStaticIp = false
        for (const card of slotCards()) {
            const named = slotField(card, 'name').value !== ''
            const staticIp = named && slotField(card, 'staticIp').checked
            usesStaticIp ||= staticIp
            slotField(card, 'address').required = staticIp
            slotField(card, 'gateway').required = staticIp
            slotField(card, 'routerMac').required = named && slotField(card, 'bindToRouter').checked
        }
        netField('netmask').required = usesStaticIp
        const firstName = slotField(slotCards()[0], 'name')
        if (netField('stationEnabled').checked && slotCards().every((card) => slotField(card, 'name').value === '')) {
            return reportProblem(firstName, t('network.needOneNetwork'))
        }
        return reportFirstInvalid('station')
    }

    function checkRepeat(passwordKey, repeatKey) {
        const password = netField(passwordKey)
        const repeat = netField(repeatKey)
        if (password.value !== repeat.value) return reportProblem(repeat, t('network.passwordsDiffer'))
        return true
    }

    function checkHotspot() {
        return reportFirstInvalid('hotspot') && checkRepeat('hotspotPassword', 'hotspotPasswordRepeat')
    }

    function checkPageAccess() {
        if (!reportFirstInvalid('pageAccess') || !checkRepeat('pagePassword', 'pagePasswordRepeat')) return false
        if (netField('username').value.trim() === '' && netField('pagePassword').value !== '') {
            return reportProblem(netField('username'), t('network.passwordNeedsUsername'))
        }
        return true
    }

    function stationPrompt() {
        const hotspotOff = networkSettings()?.hotspot.broadcast === BroadcastAlwaysOff
        const warning = hotspotOff ? ` ${t('confirm.saveWifiHotspotOff')}` : ''
        return {
            title: t('confirm.saveWifiTitle'),
            text: `${t('confirm.saveWifiText')}${warning}`,
            confirm: t('confirm.saveAndRestart'),
            danger: hotspotOff,
        }
    }

    function hotspotPrompt(change) {
        const saved = networkSettings()?.hotspot
        if (change.password === null && change.name === saved?.name) return null
        return { title: t('confirm.saveHotspotTitle'), text: t('confirm.saveHotspotText'), confirm: t('confirm.saveAndRestart') }
    }

    function pageAccessPrompt(change) {
        if (change.username === '') {
            return {
                title: t('confirm.removeLoginTitle'),
                text: t('confirm.removeLoginText'),
                confirm: t('confirm.removeLoginAction'),
                danger: true,
            }
        }
        return {
            title: t('confirm.changeLoginTitle'),
            text: t('confirm.changeLoginText'),
            confirm: t('confirm.changeLoginAction'),
        }
    }

    function savedMessage(section, result) {
        if (section === 'station') {
            return result.confirmed ? t('notice.wifiSaved') : t('notice.sentUnconfirmed')
        }
        if (section === 'hotspot') return result.restarting ? t('notice.hotspotSaved') : t('save.saved')
        return result.persisted ? t('notice.loginSaved') : t('notice.loginNotPersisted')
    }

    const Sections = Object.freeze({
        station: { path: '/api/network/station', collect: stationChange, check: checkStation, prompt: stationPrompt, passwords: [] },
        hotspot: { path: '/api/network/hotspot', collect: hotspotChange, check: checkHotspot, prompt: hotspotPrompt, passwords: ['hotspotPassword', 'hotspotPasswordRepeat'] },
        pageAccess: { path: '/api/network/page-access', collect: pageAccessChange, check: checkPageAccess, prompt: pageAccessPrompt, passwords: ['pagePassword', 'pagePasswordRepeat'] },
    })

    function isDirty(section) {
        const baseline = state.baselines[section]
        return baseline !== undefined && JSON.stringify(Sections[section].collect()) !== baseline
    }

    function updateSaveButtons() {
        for (const button of dom.saveButtons) {
            button.disabled = dom.networkGrid.disabled || !isDirty(button.dataset.save)
        }
    }

    function clearPasswords(section) {
        for (const key of Sections[section].passwords) netField(key).value = ''
        if (section === 'station') for (const card of slotCards()) slotField(card, 'password').value = ''
    }

    function takeBaselines() {
        if (slotCards().length === 0) return
        for (const [name, section] of Object.entries(Sections)) state.baselines[name] = JSON.stringify(section.collect())
        updateSaveButtons()
    }

    function renderNetworkFeedback() {
        for (const node of dom.networkFeedback) paintFeedback(node, state.networkFeedback.get(node.dataset.networkFeedback))
    }

    function reportNetwork(section, key, tone, { error, values } = {}) {
        if (tone === 'ok') {
            state.networkFeedback.delete(section)
            showToast(t(key, values), tone)
        } else {
            state.networkFeedback.set(section, { key, tone, error, values })
        }
        renderNetworkFeedback()
    }

    async function checkReconnect({ section, deadline }) {
        const reachable = await refreshNetwork()
        if (!reachable && Date.now() < deadline) {
            setTimeout(() => checkReconnect(state.reconnecting), reconnectPollMs)
            return
        }
        state.reconnecting = null
        reportNetwork(section, reachable ? 'network.reachable' : 'network.recoveryNeeded', reachable ? 'ok' : 'error')
        setOnline(state.online)
    }

    async function saveSection(button) {
        const name = button.dataset.save
        const section = Sections[name]
        if (button.disabled || !section.check()) return
        const change = section.collect()
        const prompt = section.prompt(change)
        if (prompt && !(await confirmWith(prompt))) return
        if (button.disabled) return

        state.saving = name
        setOnline(state.online)
        button.setAttribute('aria-busy', 'true')
        reportNetwork(name, 'save.saving', 'busy')
        try {
            const result = await sendJson(section.path, { body: change, timeoutMs: saveTimeoutMs })
            clearPasswords(name)
            state.baselines[name] = JSON.stringify(section.collect())
            if (result.restarting) {
                state.reconnecting = { section: name, deadline: Date.now() + reconnectWindowMs }
                reportNetwork(name, 'network.reconnectingAfterSave', 'busy', { values: { result: savedMessage(name, result) } })
                setTimeout(() => checkReconnect(state.reconnecting), reconnectPollMs)
            } else {
                if (name === 'pageAccess' && !result.persisted) reportNetwork(name, 'notice.loginNotPersisted', 'warn')
                else reportNetwork(name, name === 'pageAccess' ? 'notice.loginSaved' : 'save.saved', 'ok')
                refreshNetwork()
            }
        } catch (error) {
            reportNetwork(name, 'save.failed', 'error', { error })
        } finally {
            state.saving = null
            button.removeAttribute('aria-busy')
            setOnline(state.online)
        }
    }

    function slotLabel(card) {
        const slot = card.querySelector('[data-slot="title"]').textContent
        const name = slotField(card, 'name').value
        return name ? t('network.replaceNetwork', { slot, name }) : slot
    }

    function markSlotNamed(card) {
        const named = slotField(card, 'name').value !== ''
        card.dataset.empty = String(!named)
        card.querySelector('[data-slot="state"]').textContent = named ? '' : t('common.notSet')
        const index = slotCards().indexOf(card)
        for (const option of dom.scanResults.querySelectorAll(`option[value="${index}"]`)) option.textContent = slotLabel(card)
    }

    function useScanned(slotIndex, name) {
        const card = slotCards()[slotIndex]
        if (!card) return
        const field = slotField(card, 'name')
        if (field.value !== name) slotField(card, 'password').value = ''
        field.value = name
        markSlotNamed(card)
        updateSaveButtons()
        slotField(card, 'password').focus()
    }

    function onNetworkInput(event) {
        if (event.target.matches('[data-slot="name"]')) markSlotNamed(event.target.closest('.network-slot'))
        updateSaveButtons()
    }

    function renderScan() {
        const networks = state.scanned
        if (!networks) return
        const rows = networks.map((network) => {
            const entry = toScanEntry(network)
            const bars = element('span', 'bars', [element('i'), element('i'), element('i'), element('i')])
            bars.dataset.bars = String(entry.bars)
            bars.setAttribute('aria-hidden', 'true')
            const target = element('select', 'scan-target')
            target.setAttribute('aria-label', t('network.chooseSlotFor', { name: entry.name }))
            const placeholder = element('option', undefined, t('network.chooseSlot'))
            placeholder.value = ''
            target.append(placeholder)
            slotCards().forEach((card, index) => {
                const option = element('option', undefined, slotLabel(card))
                option.value = String(index)
                target.append(option)
            })
            const use = element('button', 'ghost-button', t('network.useNetwork'))
            use.type = 'button'
            use.disabled = true
            target.addEventListener('change', () => { use.disabled = target.value === '' })
            use.addEventListener('click', () => useScanned(Number(target.value), entry.name))
            const uses = element('div', 'scan-uses', [target, use])
            return element('li', 'scan-row', [bars, element('span', 'scan-name', entry.name), element('span', 'scan-signal', entry.signal), uses])
        })
        const title = networks.length > 0 ? t('network.scanFound') : t('network.scanEmpty')
        dom.scanResults.replaceChildren(element('p', 'scan-title', title), element('ul', 'scan-list', rows))
        dom.scanResults.hidden = false
    }

    async function scan() {
        if (dom.scanButton.disabled) return
        dom.scanButton.disabled = true
        state.scanned = null
        dom.scanButton.setAttribute('aria-busy', 'true')
        dom.scanResults.replaceChildren(element('p', 'scan-title', t('network.scanning')))
        dom.scanResults.hidden = false
        try {
            state.scanned = (await sendJson('/api/network/scan', { body: {}, timeoutMs: scanTimeoutMs })).networks
            renderScan()
            showToast(t('network.scanComplete'), 'ok')
        } catch (error) {
            dom.scanResults.hidden = true
            showFailure(error)
        } finally {
            dom.scanButton.disabled = false
            dom.scanButton.removeAttribute('aria-busy')
        }
    }

    function fillSelect(select, options) {
        const selected = select.value
        select.replaceChildren(
            ...options.map(({ value, label }) => {
                const option = element('option', undefined, label)
                option.value = value
                return option
            }),
        )
        select.value = selected
    }

    function refreshTexts() {
        fillSelect(dom.minVoltageSelect, minVoltageSteps.map((value) => ({ value: String(value), label: t('units.valueV', { value }) })))
        renderScan()
        for (const [control, feedback] of state.feedback) {
            const node = feedbackNode(control)
            if (node) paintFeedback(node, feedback)
        }
        renderScheduleFeedback()
        renderNetworkFeedback()
    }

    function listen() {
        dom.scanButton.addEventListener('click', scan)
        dom.networkGrid.addEventListener('input', onNetworkInput)
        dom.networkGrid.addEventListener('change', updateSaveButtons)

        dom.schedule.addEventListener('input', (event) => {
            if (event.target.matches('[data-control]')) stageControl(event.target)
        })
        dom.applySchedule.addEventListener('click', applySchedule)
        dom.discardSchedule.addEventListener('click', discardSchedule)
        dom.chargingAction.addEventListener('click', async () => {
            if (dom.chargingAction.disabled || pendingFor('charging')) return
            const value = state.confirmed.charging === 'paused' ? 'allowed' : 'paused'
            await sendSetting('charging', value)
            refreshStatus()
        })
        document.addEventListener('change', (event) => {
            const input = event.target
            if (input instanceof HTMLElement && input.matches('[data-control]') && !dom.schedule.contains(input)) writeControl(input)
        })
        document.addEventListener('click', (event) => {
            if (!(event.target instanceof Element)) return
            const dismiss = event.target.closest('[data-dismiss]')
            if (dismiss) return dismiss.closest('dialog').close()
            const action = event.target.closest('[data-action]')
            if (action) return runAction(action)
            const save = event.target.closest('[data-save]')
            if (save) saveSection(save)
        })
    }

    function start() {
        fillSelect(dom.timeZoneSelect, timeZoneOptions())
        refreshTexts()
        listen()
    }

    return {
        start,
        refreshTexts,
        valueFor,
        isTyping,
        pendingFor,
        setOnline,
        observeControls,
        startRead: () => ++state.read,
        networkBusy: () => state.saving !== null || dom.networkGrid.contains(document.activeElement) || Object.keys(Sections).some(isDirty),
        afterNetworkRender: takeBaselines,
    }
}
