import { describeError, getJson, sendJson } from './api.js'
import { byId, element } from './dom.js'
import { t } from './i18n.js'
import { deviceClock, timeZoneOptions, toScanEntry, toSettingWrite } from './model.js'

const holdMs = 8000
const toastMs = 4000
const saveTimeoutMs = 75_000
const scanTimeoutMs = 30_000
const restartRefreshDelaysMs = Object.freeze([15_000, 45_000])
const minVoltageSteps = Object.freeze([150, 155, 160, 165, 170, 175, 180, 200])
const typedInputs = new Set(['number', 'text', 'time', 'range', 'select-one'])
const BroadcastAlwaysOff = 2

const ActionPrompts = Object.freeze({
    chargeNow: () => ({
        title: t('Turn off every limit and schedule?'),
        text: t('Charging is allowed again, and the time, energy and cost limits, both schedules, Charge now and For one charge only all switch off.'),
        confirm: t('Turn them off'),
    }),
    resetCounterA: () => ({ title: t('Reset counter A?'), text: t('Its energy and cost go back to zero. This cannot be undone.'), confirm: t('Reset') }),
    resetCounterB: () => ({ title: t('Reset counter B?'), text: t('Its energy and cost go back to zero. This cannot be undone.'), confirm: t('Reset') }),
    factoryReset: () => ({
        title: t('Factory reset the charger?'),
        text: t(
            "It forgets every setting, including its Wi-Fi and this page's login, and comes back on its own hotspot. This dashboard cannot reach it until it joins your Wi-Fi again.",
        ),
        confirm: t('Factory reset'),
        danger: true,
    }),
})

const ActionResults = Object.freeze({
    syncClock: () => t('The charger clock now follows this device.'),
    chargeNow: () => t('Limits and schedules are off.'),
    resetCounterA: () => t('Counter A is back to zero.'),
    resetCounterB: () => t('Counter B is back to zero.'),
    factoryReset: () => t('The charger is resetting to factory settings.'),
})

export function createEditor({ refreshStatus, refreshNetwork, renderNetwork, networkSettings }) {
    const dom = {
        toggle: byId('edit-toggle'),
        toggleLabel: byId('edit-label'),
        modeNote: byId('mode-note'),
        footerMode: byId('footer-mode'),
        lockDevice: byId('lock-device'),
        fieldsets: [...document.querySelectorAll('fieldset[data-edit]')],
        unlockDialog: byId('unlock-dialog'),
        unlockForm: byId('unlock-form'),
        unlockPassword: byId('unlock-password'),
        unlockError: byId('unlock-error'),
        unlockSubmit: byId('unlock-submit'),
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
    }

    const state = {
        unlocked: false,
        editing: false,
        held: new Map(),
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
        if (!sticky) state.toastTimer = setTimeout(() => (dom.toast.hidden = true), toastMs)
    }

    function showFailure(error) {
        showToast(t('Not saved. {reason}', { reason: describeError(error) }), 'error')
        if (error.code === 'locked') {
            state.unlocked = false
            setEditing(false)
        }
    }

    function hold(shown) {
        const until = Date.now() + holdMs
        for (const [control, value] of Object.entries(shown)) state.held.set(control, { value, until })
    }

    function release(shown) {
        for (const control of Object.keys(shown)) state.held.delete(control)
    }

    function valueFor(control, chargerValue) {
        const held = state.held.get(control)
        if (!held) return chargerValue
        if (Date.now() > held.until || String(held.value) === String(chargerValue)) {
            state.held.delete(control)
            return chargerValue
        }
        return held.value
    }

    function isTyping(input) {
        return state.editing && input === document.activeElement && typedInputs.has(input.type)
    }

    function inputValue(input) {
        if (input.type === 'checkbox') return input.checked
        if (input.type === 'number' || input.type === 'range' || 'number' in input.dataset) return Number(input.value)
        return input.value
    }

    function siblingValues() {
        return {
            timeLimitHours: controlField('timeLimitHours').value,
            timeLimitMinutes: controlField('timeLimitMinutes').value,
            adaptiveMode: document.querySelector('[data-control="adaptiveMode"]:checked')?.value ?? '',
        }
    }

    async function writeControl(input) {
        if (!input.checkValidity()) {
            input.reportValidity()
            return
        }
        const write = toSettingWrite(input.dataset.control, inputValue(input), siblingValues())
        hold(write.shown)
        try {
            await sendJson('/api/settings', { body: { name: write.name, value: write.value } })
            showToast(t('Saved'), 'ok')
        } catch (error) {
            release(write.shown)
            showFailure(error)
        }
        refreshStatus()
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
        const name = button.dataset.action
        const prompt = ActionPrompts[name]?.()
        if (prompt && !(await confirmWith(prompt))) return
        button.setAttribute('aria-busy', 'true')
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
            return reportProblem(firstName, t('Name at least one Wi-Fi network to connect to.'))
        }
        return reportFirstInvalid('station')
    }

    function checkRepeat(passwordKey, repeatKey) {
        const password = netField(passwordKey)
        const repeat = netField(repeatKey)
        if (password.value !== repeat.value) return reportProblem(repeat, t('The two passwords do not match.'))
        return true
    }

    function checkHotspot() {
        return reportFirstInvalid('hotspot') && checkRepeat('hotspotPassword', 'hotspotPasswordRepeat')
    }

    function checkPageAccess() {
        if (!reportFirstInvalid('pageAccess') || !checkRepeat('pagePassword', 'pagePasswordRepeat')) return false
        if (netField('username').value.trim() === '' && netField('pagePassword').value !== '') {
            return reportProblem(netField('username'), t('A password needs a username.'))
        }
        return true
    }

    function stationPrompt() {
        const hotspotOff = networkSettings()?.hotspot.broadcast === BroadcastAlwaysOff
        const warning = hotspotOff ? ` ${t('Its hotspot is set to always off, so a mistake here could leave it unreachable.')}` : ''
        return {
            title: t('Save Wi-Fi settings?'),
            text: `${t('The charger restarts to apply them and is offline for about a minute. If a name or password is wrong it cannot join your network: reach it through its own hotspot to fix it.')}${warning}`,
            confirm: t('Save and restart'),
            danger: hotspotOff,
        }
    }

    function hotspotPrompt(change) {
        const saved = networkSettings()?.hotspot
        if (change.password === null && change.name === saved?.name) return null
        return { title: t('Save hotspot settings?'), text: t('The charger restarts to apply a new hotspot name or password.'), confirm: t('Save and restart') }
    }

    function pageAccessPrompt(change) {
        if (change.username === '') {
            return {
                title: t('Remove the page login?'),
                text: t("Anyone on your network could then open the charger's page and change it, and this dashboard would stop asking for a password before editing."),
                confirm: t('Remove the login'),
                danger: true,
            }
        }
        return {
            title: t('Change the page login?'),
            text: t('The charger switches to the new login, and this dashboard saves it to its .env file so it keeps working. Checking it can take up to a minute.'),
            confirm: t('Change the login'),
        }
    }

    function savedMessage(section, result) {
        if (section === 'station') {
            return result.confirmed ? t('Saved. The charger is restarting to join the new Wi-Fi.') : t('Sent. The charger went quiet, which usually means it is restarting to apply it.')
        }
        if (section === 'hotspot') return result.restarting ? t('Saved. The charger is restarting to apply the new hotspot.') : t('Saved')
        return result.persisted ? t('Saved. The dashboard now uses the new login.') : t('Saved. Put the new login in .env before the dashboard restarts.')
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
            button.disabled = !state.editing || state.saving !== null || !isDirty(button.dataset.save)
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

    function refreshNetworkAfterSave(restarting) {
        refreshNetwork()
        if (!restarting) return
        for (const delay of restartRefreshDelaysMs) setTimeout(refreshNetwork, delay)
    }

    async function saveSection(button) {
        const name = button.dataset.save
        const section = Sections[name]
        if (!section.check()) return
        const change = section.collect()
        const prompt = section.prompt(change)
        if (prompt && !(await confirmWith(prompt))) return

        state.saving = name
        updateSaveButtons()
        button.setAttribute('aria-busy', 'true')
        showToast(t('Saving…'), 'busy', { sticky: true })
        try {
            const result = await sendJson(section.path, { body: change, timeoutMs: saveTimeoutMs })
            clearPasswords(name)
            state.baselines[name] = JSON.stringify(section.collect())
            showToast(savedMessage(name, result), 'ok')
            refreshNetworkAfterSave(result.restarting)
        } catch (error) {
            showFailure(error)
        } finally {
            state.saving = null
            button.removeAttribute('aria-busy')
            updateSaveButtons()
        }
    }

    function discardNetworkDrafts() {
        for (const name of Object.keys(Sections)) clearPasswords(name)
        state.scanned = null
        dom.scanResults.hidden = true
        dom.scanResults.replaceChildren()
        renderNetwork()
    }

    function markSlotNamed(card) {
        const named = slotField(card, 'name').value !== ''
        card.dataset.empty = String(!named)
        card.querySelector('[data-slot="state"]').textContent = named ? '' : t('Not set')
    }

    function useScanned(slotIndex, name) {
        const card = slotCards()[slotIndex]
        if (!card) return
        slotField(card, 'name').value = name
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
        const slots = slotCards().length
        const rows = networks.map((network) => {
            const entry = toScanEntry(network)
            const bars = element('span', 'bars', [element('i'), element('i'), element('i'), element('i')])
            bars.dataset.bars = String(entry.bars)
            bars.setAttribute('aria-hidden', 'true')
            const uses = Array.from({ length: slots }, (_, index) => {
                const button = element('button', 'scan-use', String(index + 1))
                button.type = 'button'
                button.title = t('Use for Wi-Fi {slot}', { slot: index + 1 })
                button.setAttribute('aria-label', `${button.title}: ${entry.name}`)
                button.addEventListener('click', () => useScanned(index, entry.name))
                return button
            })
            return element('li', 'scan-row', [bars, element('span', 'scan-name', entry.name), element('span', 'scan-signal', entry.signal), element('span', 'scan-uses', uses)])
        })
        const title = networks.length > 0 ? t('Networks nearby. Pick a slot to put one in.') : t('No networks found nearby.')
        dom.scanResults.replaceChildren(element('p', 'scan-title', title), element('ul', 'scan-list', rows))
        dom.scanResults.hidden = false
    }

    async function scan() {
        dom.scanButton.setAttribute('aria-busy', 'true')
        dom.scanResults.replaceChildren(element('p', 'scan-title', t('Looking for networks…')))
        dom.scanResults.hidden = false
        try {
            state.scanned = (await sendJson('/api/network/scan', { body: {}, timeoutMs: scanTimeoutMs })).networks
            renderScan()
        } catch (error) {
            dom.scanResults.hidden = true
            showFailure(error)
        } finally {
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

    function renderMode() {
        dom.toggle.setAttribute('aria-pressed', String(state.editing))
        dom.toggleLabel.textContent = state.editing ? t('Done') : t('Edit')
        dom.toggle.title = state.editing ? t('Stop editing') : t('Change the charger settings')
        dom.modeNote.textContent = state.editing ? t('Editing: each change goes straight to the charger.') : t('Press Edit to change the charger settings.')
        dom.footerMode.textContent = state.editing ? t('Editing · each change goes straight to the charger') : t('Viewing · press Edit to change settings')
        dom.lockDevice.hidden = !state.unlocked
    }

    function setEditing(on) {
        state.editing = on
        document.body.toggleAttribute('data-editing', on)
        for (const fieldset of dom.fieldsets) fieldset.disabled = !on
        if (!on) {
            state.held.clear()
            discardNetworkDrafts()
        }
        renderMode()
        updateSaveButtons()
        refreshStatus()
    }

    function askToUnlock() {
        dom.unlockError.hidden = true
        dom.unlockPassword.value = ''
        dom.unlockDialog.showModal()
        return new Promise((resolve) => {
            dom.unlockDialog.addEventListener('close', () => resolve(state.unlocked), { once: true })
        })
    }

    async function unlock(event) {
        event.preventDefault()
        dom.unlockSubmit.setAttribute('aria-busy', 'true')
        dom.unlockSubmit.disabled = true
        try {
            await sendJson('/api/edit', { body: { password: dom.unlockPassword.value } })
            state.unlocked = true
            dom.unlockDialog.close()
        } catch (error) {
            dom.unlockError.textContent = describeError(error)
            dom.unlockError.hidden = false
            dom.unlockPassword.select()
        } finally {
            dom.unlockSubmit.disabled = false
            dom.unlockSubmit.removeAttribute('aria-busy')
        }
    }

    async function toggleEditing() {
        if (state.editing) return setEditing(false)
        if (!state.unlocked && !(await askToUnlock())) return
        setEditing(true)
    }

    async function lockDevice() {
        try {
            await sendJson('/api/edit', { method: 'DELETE' })
        } catch (error) {
            showToast(describeError(error), 'error')
            return
        }
        state.unlocked = false
        setEditing(false)
        showToast(t('This device is locked. Editing needs the password again.'), 'ok')
    }

    function refreshTexts() {
        fillSelect(dom.minVoltageSelect, minVoltageSteps.map((value) => ({ value: String(value), label: t('{value} V', { value }) })))
        renderMode()
        renderScan()
    }

    function listen() {
        dom.toggle.addEventListener('click', toggleEditing)
        dom.lockDevice.addEventListener('click', lockDevice)
        dom.unlockForm.addEventListener('submit', unlock)
        dom.scanButton.addEventListener('click', scan)
        dom.networkGrid.addEventListener('input', onNetworkInput)
        dom.networkGrid.addEventListener('change', updateSaveButtons)

        document.addEventListener('change', (event) => {
            if (state.editing && event.target instanceof HTMLElement && event.target.matches('[data-control]')) writeControl(event.target)
        })
        document.addEventListener('click', (event) => {
            if (!(event.target instanceof Element)) return
            const dismiss = event.target.closest('[data-dismiss]')
            if (dismiss) return dismiss.closest('dialog').close()
            if (!state.editing) return
            const action = event.target.closest('[data-action]')
            if (action) return runAction(action)
            const save = event.target.closest('[data-save]')
            if (save) saveSection(save)
        })
    }

    async function start() {
        fillSelect(dom.timeZoneSelect, timeZoneOptions())
        refreshTexts()
        listen()
        try {
            state.unlocked = (await getJson('/api/edit')).unlocked
        } catch {
            state.unlocked = false
        }
        renderMode()
    }

    return {
        start,
        refreshTexts,
        valueFor,
        isTyping,
        networkBusy: () => state.editing && (state.saving !== null || dom.networkGrid.contains(document.activeElement) || Object.keys(Sections).some(isDirty)),
        afterNetworkRender: takeBaselines,
    }
}
