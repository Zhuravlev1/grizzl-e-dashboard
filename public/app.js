import {
    clockDrift,
    currency,
    describeClockDrift,
    formatClock,
    formatNumber,
    liveSessionStart,
    splitWindow,
    summarizeSessions,
    toNetworkView,
    toSessions,
    toView,
} from './model.js'
import { applyLocale, isLocale, locale, Locales, localizeTree, setLocale, t, tc } from './i18n.js'

setLocale(document.documentElement.lang)
localizeTree(document.body)
delete document.documentElement.dataset.localizing

const pollIntervalMs = 2000
const requestTimeoutMs = 5000
const staleAfterMs = 6000
const offlineAfterMs = 20_000
const sessionsRefreshMs = 60_000
const networkRefreshMs = 5 * 60_000
const localeStorageKey = 'grizzl-e.locale'
const themeStorageKey = 'grizzl-e.theme'
const Themes = Object.freeze({ Auto: 'auto', Light: 'light', Dark: 'dark' })
const ThemeLabels = Object.freeze({ [Themes.Auto]: 'Auto', [Themes.Light]: 'Light', [Themes.Dark]: 'Dark' })
const themeCycle = Object.freeze([Themes.Auto, Themes.Light, Themes.Dark])
const LocaleCodes = Object.freeze({ [Locales.En]: 'EN', [Locales.Uk]: 'UA' })
const LocaleNames = Object.freeze({ [Locales.En]: 'English', [Locales.Uk]: 'Українська' })
const ServerErrors = Object.freeze({
    timeout: 'The charger did not answer in time.',
    unreachable: 'Cannot reach the charger.',
    unauthorized: 'The charger rejected the login from .env.',
    upstream_status: 'The charger answered with an error.',
    invalid_response: 'The charger answered with something that is not JSON.',
})
const Tabs = Object.freeze({
    home: { title: 'Home', sub: 'Live status, this session and recent charging' },
    schedule: { title: 'Schedule', sub: 'Charging windows, rates, session limits and the clock' },
    network: { title: 'Network', sub: 'Wi-Fi networks, the charger hotspot and page access' },
    advanced: { title: 'Advanced', sub: 'Adaptive mode, charger options, cloud and device' },
})
const defaultTab = 'home'
const cyrillicLetter = /\p{Script=Cyrillic}/u
const cyrillicLetterEms = 0.76
const otherLetterEms = 0.48
const historyWindowMs = 15 * 60_000
const historyGapMs = 10_000
const historyStorageKey = 'grizzl-e.history.v1'
const minutesPerDay = 1440
const gaugeStartAngle = 135
const gaugeSweep = 270
const chartWidth = 600
const chartHeight = 200
const svgNamespace = 'http://www.w3.org/2000/svg'

const chartGridSteps = 4
const niceFactors = [1, 2, 2.5, 5, 10]

const ChartSeries = Object.freeze({
    power: { unit: 'kW', digits: 2, read: (sample) => sample.power, fromZero: true, minimumSpan: 1 },
    current: { unit: 'A', digits: 1, read: (sample) => sample.current, fromZero: true, minimumSpan: 8 },
    voltage: { unit: 'V', digits: 0, read: (sample) => sample.voltage, fromZero: false, minimumSpan: 8 },
})

const byId = (id) => document.getElementById(id)

const dom = {
    texts: [...document.querySelectorAll('[data-text]')],
    controls: [...document.querySelectorAll('[data-control]')],
    ranges: [...document.querySelectorAll('input[type="range"]')],
    connectionLabel: byId('connection-label'),
    notice: byId('connection-notice'),
    cloudPill: byId('cloud-pill'),
    plug: byId('plug'),
    sessionSince: byId('session-since'),
    currentRange: byId('current-limit'),
    gaugeFill: byId('gauge-fill'),
    gaugeFloor: byId('gauge-floor'),
    gaugeLimit: byId('gauge-limit'),
    gaugeTicks: byId('gauge-ticks'),
    bars: [...document.querySelectorAll('[data-bars]')],
    rates: [...document.querySelectorAll('[data-rate]')],
    timelineRates: byId('timeline-rates'),
    timelineSchedules: byId('timeline-schedules'),
    timelineNow: byId('timeline-now'),
    clockWarning: byId('clock-warning'),
    clockDrift: byId('clock-drift'),
    clockDriftShort: byId('clock-drift-short'),
    chartTabs: [...document.querySelectorAll('[data-series]')],
    chartArea: byId('chart-area'),
    chartLine: byId('chart-line'),
    chartAxis: byId('chart-axis'),
    chartDot: byId('chart-dot'),
    chartNow: byId('chart-now'),
    chartUnit: byId('chart-unit'),
    chartEmpty: byId('chart-empty'),
    sessionList: byId('session-list'),
    sessionsEmpty: byId('sessions-empty'),
    sessionsSummary: byId('sessions-summary'),
    networkStatus: byId('network-status'),
    networkGrid: byId('network-grid'),
    networkSlots: byId('network-slots'),
    networkSlotTemplate: byId('network-slot-template'),
    networkFields: [...document.querySelectorAll('[data-net]')],
    unitMac: byId('unit-mac'),
    clockDriftTab: byId('clock-drift-tab'),
    scheduleDot: byId('nav-schedule-dot'),
    pageTitle: byId('page-title'),
    stateHeading: byId('state-heading'),
    pageSub: byId('page-sub'),
    panels: [...document.querySelectorAll('[data-panel]')],
    tabLinks: [...document.querySelectorAll('[data-tab]')],
    languageToggle: byId('language-toggle'),
    languageCode: byId('language-code'),
    themeToggle: byId('theme-toggle'),
    themeColor: document.querySelector('meta[name="theme-color"]'),
}

const live = {
    raw: null,
    lastOkAt: 0,
    lastFetchedAt: 0,
    lastError: null,
    sessionLog: null,
    sessionsError: null,
    network: null,
    networkError: null,
    polling: false,
    pollTimer: 0,
    sessionsLoadedAt: 0,
    sessionFlag: undefined,
    series: 'power',
    ticksFor: 0,
    timelineKey: '',
    history: loadHistory(),
}

function niceStep(atLeast) {
    const exponent = Math.floor(Math.log10(atLeast))
    const factor = niceFactors.find((candidate) => candidate * 10 ** exponent >= atLeast) ?? 10
    const digits = Math.max(0, -exponent) + (factor === 2.5 ? 1 : 0)
    return { value: factor * 10 ** exponent, digits }
}

function chartScale(values, { fromZero, minimumSpan }) {
    const min = Math.min(...values)
    const max = Math.max(...values)
    let step = niceStep(Math.max(max - (fromZero ? 0 : min), minimumSpan) / chartGridSteps)
    for (let attempt = 0; attempt < 8; attempt += 1) {
        const low = fromZero ? 0 : Math.floor(min / step.value) * step.value
        const high = low + step.value * chartGridSteps
        if (high > max) return { low, high, digits: step.digits }
        step = niceStep(step.value * 1.0001)
    }
    return { low: min, high: max + 1, digits: 1 }
}

class ServerError extends Error {
    constructor(code, status, message) {
        super(message)
        this.code = code
        this.status = status
    }
}

function describeError(error) {
    if (error.name === 'TimeoutError') return t('The local server did not answer in time.')
    if (error instanceof TypeError) return t('Cannot reach the local dashboard server.')
    if (error instanceof ServerError) {
        if (Object.hasOwn(ServerErrors, error.code)) return t(ServerErrors[error.code])
        return error.message || t('The local server answered HTTP {status}.', { status: error.status })
    }
    return error.message
}

async function getJson(path) {
    const response = await fetch(path, { cache: 'no-store', signal: AbortSignal.timeout(requestTimeoutMs) })
    const body = await response.json().catch(() => null)
    if (!response.ok) throw new ServerError(body?.error?.code, response.status, body?.error?.message)
    return body
}

function element(tag, className, content) {
    const node = document.createElement(tag)
    if (className) node.className = className
    if (Array.isArray(content)) node.append(...content)
    else if (content !== undefined) node.textContent = content
    return node
}

function svgElement(name, attributes, text) {
    const node = document.createElementNS(svgNamespace, name)
    for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, String(value))
    if (text !== undefined) node.textContent = text
    return node
}

function loadHistory() {
    try {
        const stored = JSON.parse(localStorage.getItem(historyStorageKey) ?? '[]')
        const from = Date.now() - historyWindowMs
        return Array.isArray(stored) ? stored.filter((sample) => sample.t >= from) : []
    } catch {
        return []
    }
}

function saveHistory() {
    try {
        localStorage.setItem(historyStorageKey, JSON.stringify(live.history))
    } catch {
        return
    }
}

function record(raw, fetchedAt) {
    if (fetchedAt === live.lastFetchedAt) return
    live.lastFetchedAt = fetchedAt
    const now = Date.now()
    live.history.push({ t: now, power: raw.powerMeas / 1000, current: raw.curMeas1, voltage: raw.voltMeas1 })
    const from = now - historyWindowMs
    while (live.history.length > 0 && live.history[0].t < from) live.history.shift()
    saveHistory()
}

function bindControl(input, value) {
    if (input.type === 'checkbox') input.checked = Boolean(value)
    else if (input.type === 'radio') input.checked = input.value === String(value)
    else input.value = value ?? ''
}

function paintRanges() {
    for (const range of dom.ranges) {
        const min = Number(range.min)
        const max = Number(range.max)
        const share = max > min ? (Number(range.value) - min) / (max - min) : 0
        range.style.setProperty('--fill', `${Math.min(Math.max(share, 0), 1) * 100}%`)
    }
}

function longestWordEms(text) {
    const widths = text.split(/\s+/).map((word) => [...word].reduce((sum, letter) => sum + (cyrillicLetter.test(letter) ? cyrillicLetterEms : otherLetterEms), 0))
    return Math.max(1, ...widths)
}

function render(view) {
    document.body.dataset.tone = view.tone
    for (const node of dom.texts) node.textContent = view.text[node.dataset.text] ?? '—'
    dom.stateHeading.style.setProperty('--state-ems', longestWordEms(view.text.stateLabel).toFixed(2))

    dom.currentRange.min = String(view.numbers.minA)
    dom.currentRange.max = String(view.numbers.maxA)
    for (const input of dom.controls) bindControl(input, view.controls[input.dataset.control])
    paintRanges()

    dom.plug.dataset.plugged = String(view.plugged)
    dom.sessionSince.hidden = !view.sessionActive
    dom.cloudPill.dataset.cloud = view.cloudConnected ? 'connected' : 'disconnected'
    for (const bars of dom.bars) bars.dataset.bars = String(view.signalBars)
    for (const rate of dom.rates) rate.dataset.active = String(Number(rate.dataset.rate) === view.activeRate)
    dom.clockWarning.hidden = !view.clockUnavailable

    renderGauge(view.numbers)
    renderTimeline(view.timeline)
}

function renderClockDrift(raw, view) {
    const drift = describeClockDrift(clockDrift(raw.systemTime, Date.now(), new Date().getTimezoneOffset()))
    dom.clockDrift.hidden = !drift
    dom.clockDriftShort.hidden = !drift
    dom.clockDriftTab.hidden = !drift
    dom.scheduleDot.hidden = !drift && !view.clockUnavailable
    if (!drift) return
    dom.clockDrift.textContent = t(
        "The charger's clock is {drift}: it reads {clock} and is set to {zone}. Schedules, rates and session start times all follow that clock.",
        { drift, clock: view.text.clock, zone: view.text.timeZone },
    )
    dom.clockDriftShort.textContent = `· ${drift}`
    dom.clockDriftTab.textContent = `· ${drift}`
}

function gaugePoint(angleDegrees, radius) {
    const radians = (angleDegrees * Math.PI) / 180
    return [100 + radius * Math.cos(radians), 100 + radius * Math.sin(radians)]
}

function buildTicks(maxA) {
    const step = maxA <= 16 ? 1 : 2
    const major = maxA <= 16 ? 4 : 8
    const nodes = []
    for (let amps = 0; amps <= maxA; amps += step) {
        const angle = gaugeStartAngle + (amps / maxA) * gaugeSweep
        const isMajor = amps % major === 0
        const [x1, y1] = gaugePoint(angle, isMajor ? 66 : 70)
        const [x2, y2] = gaugePoint(angle, 74)
        nodes.push(svgElement('line', { class: isMajor ? 'tick tick-major' : 'tick', x1, y1, x2, y2 }))
        if (isMajor) {
            const [x, y] = gaugePoint(angle, 56)
            nodes.push(svgElement('text', { class: 'tick-label', x, y }, String(amps)))
        }
    }
    dom.gaugeTicks.replaceChildren(...nodes)
    live.ticksFor = maxA
}

function renderGauge({ currentA, limitA, minA, maxA }) {
    if (!(maxA > 0)) return
    if (live.ticksFor !== maxA) buildTicks(maxA)
    const share = (value) => Math.min(Math.max((Number.isFinite(value) ? value : 0) / maxA, 0), 1)
    const current = share(currentA)
    dom.gaugeFill.style.strokeDashoffset = String(100 - current * 100)
    dom.gaugeFill.style.opacity = current > 0.004 ? '1' : '0'
    dom.gaugeFloor.style.strokeDasharray = `${share(minA) * 100} 100`
    dom.gaugeLimit.style.transform = `rotate(${gaugeStartAngle + share(limitA) * gaugeSweep}deg)`
}

function band(window, from, to, labelled) {
    const node = element('div', 'band', labelled ? window.name : undefined)
    node.dataset.enabled = String(window.enabled)
    node.style.left = `${(from / minutesPerDay) * 100}%`
    node.style.width = `${((to - from) / minutesPerDay) * 100}%`
    const parts = [window.name]
    if (window.value) parts.push(t('{value} ₴/kWh', { value: window.value }))
    parts.push(`${formatClock(window.start)}–${formatClock(window.stop)}`)
    if (!window.enabled) parts.push(t('off'))
    node.title = parts.join(' · ')
    return node
}

function fillTrack(track, windows, emptyText) {
    const bands = windows.flatMap((window) => {
        const parts = splitWindow(window.start, window.stop)
        const widest = parts.reduce((best, part, index) => (part[1] - part[0] > parts[best][1] - parts[best][0] ? index : best), 0)
        return parts.map(([from, to], index) => band(window, from, to, index === widest))
    })
    if (bands.length === 0 && emptyText) {
        track.replaceChildren(element('span', 'track-empty', emptyText))
        return
    }
    track.replaceChildren(...bands)
}

function renderTimeline(timeline) {
    dom.timelineNow.style.left = `${(timeline.now / minutesPerDay) * 100}%`
    const key = JSON.stringify([timeline.rates, timeline.schedules])
    if (key === live.timelineKey) return
    live.timelineKey = key
    fillTrack(dom.timelineRates, timeline.rates)
    fillTrack(dom.timelineSchedules, timeline.schedules, t('No schedule windows set'))
}

function chartSegments(samples) {
    const segments = []
    for (const sample of samples) {
        const current = segments.at(-1)
        if (current && sample.t - current.at(-1).t <= historyGapMs) current.push(sample)
        else segments.push([sample])
    }
    return segments
}

function renderChart() {
    const series = ChartSeries[live.series]
    const now = Date.now()
    const from = now - historyWindowMs
    const samples = live.history.filter((sample) => sample.t >= from && Number.isFinite(series.read(sample)))
    const latest = samples.at(-1)

    dom.chartUnit.textContent = t(series.unit)
    dom.chartNow.textContent = latest ? formatNumber(series.read(latest), series.digits) : '—'
    dom.chartEmpty.hidden = samples.length >= 2

    if (samples.length < 2) {
        dom.chartArea.setAttribute('d', '')
        dom.chartLine.setAttribute('d', '')
        dom.chartAxis.replaceChildren()
        dom.chartDot.hidden = true
        return
    }

    const { low, high, digits } = chartScale(samples.map(series.read), series)
    const span = high - low
    const x = (t) => ((t - from) / historyWindowMs) * chartWidth
    const y = (value) => chartHeight - ((value - low) / span) * chartHeight
    const point = (sample) => `${x(sample.t).toFixed(1)} ${y(series.read(sample)).toFixed(1)}`

    const segments = chartSegments(samples)
    const line = segments.map((segment) => `M${segment.map(point).join('L')}`).join('')
    const area = segments
        .filter((segment) => segment.length > 1)
        .map((segment) => `M${x(segment[0].t).toFixed(1)} ${chartHeight}L${segment.map(point).join('L')}L${x(segment.at(-1).t).toFixed(1)} ${chartHeight}Z`)
        .join('')

    dom.chartLine.setAttribute('d', line)
    dom.chartArea.setAttribute('d', area)
    dom.chartAxis.replaceChildren(
        ...Array.from({ length: chartGridSteps + 1 }, (_, step) => {
            const label = element('span', undefined, formatNumber(low + (span * step) / chartGridSteps, digits))
            label.style.top = `${100 - (step / chartGridSteps) * 100}%`
            return label
        }),
    )

    dom.chartDot.hidden = false
    dom.chartDot.style.left = `${(x(latest.t) / chartWidth) * 100}%`
    dom.chartDot.style.top = `${(y(series.read(latest)) / chartHeight) * 100}%`
}

function sessionRow(session) {
    const bar = element('div', 'session-bar', [element('i')])
    bar.firstChild.style.setProperty('--share', String(session.share))
    const when = [element('span', 'session-date', session.date), element('span', 'session-time', session.time)]
    if (session.live) when.push(element('span', 'session-live', t('Now')))
    const row = element('li', 'session-row', [
        element('div', 'session-when', when),
        bar,
        element('div', 'session-energy', [session.energy, element('small', undefined, t('kWh'))]),
        element('div', 'session-duration', session.duration),
        element('div', 'session-cost', [session.cost, element('small', undefined, currency)]),
    ])
    row.dataset.live = String(session.live)
    return row
}

function renderSessions(sessions) {
    dom.sessionList.replaceChildren(...sessions.map(sessionRow))
    dom.sessionsEmpty.hidden = sessions.length > 0
    dom.sessionsEmpty.textContent = t('The charger has no sessions recorded yet.')
    const summary = summarizeSessions(sessions)
    const count = tc(summary.count, { one: '{count} session', other: '{count} sessions' })
    dom.sessionsSummary.textContent = sessions.length > 0 ? `${count} · ${t('{value} kWh', { value: summary.energy })} · ${summary.cost} ${currency}` : ''
}

function renderSessionLog() {
    if (live.sessionLog) renderSessions(toSessions(live.sessionLog, { liveStart: liveSessionStart(live.raw) }))
    else if (live.sessionsError) {
        dom.sessionsEmpty.hidden = false
        dom.sessionsEmpty.textContent = t('Could not load sessions. {reason}', { reason: describeError(live.sessionsError) })
    }
}

async function refreshSessions() {
    live.sessionsLoadedAt = Date.now()
    try {
        const { data } = await getJson('/api/sessions')
        live.sessionLog = data
        live.sessionsError = null
    } catch (error) {
        live.sessionsError = error
    }
    renderSessionLog()
}

function maybeRefreshSessions(raw) {
    const sessionChanged = live.sessionFlag !== undefined && live.sessionFlag !== raw.sessionStarted
    live.sessionFlag = raw.sessionStarted
    if (sessionChanged || raw.logReady || Date.now() - live.sessionsLoadedAt > sessionsRefreshMs) refreshSessions()
}

function bindField(node, field) {
    if (!field) return
    if (!(node instanceof HTMLInputElement)) {
        node.textContent = field
        return
    }
    if (node.type === 'checkbox') node.checked = Boolean(field.checked)
    else if (node.type === 'radio') node.checked = node.value === String(field.value)
    else {
        node.value = field.value ?? ''
        node.placeholder = field.placeholder ?? ''
    }
}

function ensureNetworkSlots(count) {
    while (dom.networkSlots.children.length < count) {
        const slot = dom.networkSlotTemplate.content.firstElementChild.cloneNode(true)
        localizeTree(slot)
        dom.networkSlots.append(slot)
    }
    while (dom.networkSlots.children.length > count) dom.networkSlots.lastElementChild.remove()
}

function renderNetwork(view) {
    for (const input of dom.networkFields) bindField(input, view.fields[input.dataset.net])

    ensureNetworkSlots(view.slots.length)
    view.slots.forEach((slot, index) => {
        const card = dom.networkSlots.children[index]
        card.dataset.empty = String(slot.empty)
        for (const node of card.querySelectorAll('[data-slot]')) {
            const key = node.dataset.slot
            bindField(node, key === 'title' || key === 'state' ? slot[key] : slot.fields[key])
        }
    })

    dom.unitMac.textContent = view.unitMac
    dom.networkGrid.hidden = false
    dom.networkStatus.hidden = true
}

function renderNetworkSettings() {
    if (live.network) renderNetwork(toNetworkView(live.network))
    else if (live.networkError) {
        dom.networkStatus.hidden = false
        dom.networkStatus.textContent = t('Could not load network settings. {reason}', { reason: describeError(live.networkError) })
    }
}

async function refreshNetwork() {
    try {
        const { data } = await getJson('/api/network')
        live.network = data
        live.networkError = null
    } catch (error) {
        live.networkError = error
    }
    renderNetworkSettings()
}

function currentTab() {
    const key = location.hash.slice(1)
    return Object.hasOwn(Tabs, key) ? key : defaultTab
}

function showTab() {
    const key = currentTab()
    for (const panel of dom.panels) panel.hidden = panel.dataset.panel !== key
    for (const link of dom.tabLinks) {
        if (link.dataset.tab === key) link.setAttribute('aria-current', 'page')
        else link.removeAttribute('aria-current')
    }
    const title = t(Tabs[key].title)
    dom.pageTitle.textContent = title
    dom.pageSub.textContent = t(Tabs[key].sub)
    document.title = `${title} · Grizzl-E`
}

function store(key, value) {
    try {
        if (value === null) localStorage.removeItem(key)
        else localStorage.setItem(key, value)
    } catch {
        return
    }
}

function currentTheme() {
    const theme = document.documentElement.dataset.theme
    return themeCycle.includes(theme) ? theme : Themes.Auto
}

function renderPreferences() {
    const theme = currentTheme()
    const themeLabel = t('Theme: {theme}', { theme: t(ThemeLabels[theme]) })
    dom.themeToggle.dataset.choice = theme
    dom.themeToggle.title = themeLabel
    dom.themeToggle.setAttribute('aria-label', themeLabel)

    const languageLabel = t('Language: {language}', { language: LocaleNames[locale()] })
    dom.languageCode.textContent = LocaleCodes[locale()]
    dom.languageToggle.title = languageLabel
    dom.languageToggle.setAttribute('aria-label', languageLabel)

    dom.themeColor.content = getComputedStyle(document.body).backgroundColor
}

function setTheme(theme) {
    if (theme === Themes.Auto) delete document.documentElement.dataset.theme
    else document.documentElement.dataset.theme = theme
    store(themeStorageKey, theme === Themes.Auto ? null : theme)
    renderPreferences()
}

function switchLocale(next) {
    if (!isLocale(next)) return
    setLocale(next)
    store(localeStorageKey, next)
    applyLocale()
    showTab()
    renderPreferences()
    live.timelineKey = ''
    if (live.raw) {
        const view = toView(live.raw)
        render(view)
        renderClockDrift(live.raw, view)
    }
    renderChart()
    renderConnection()
    renderSessionLog()
    renderNetworkSettings()
}

function formatAge(milliseconds) {
    const seconds = Math.round(milliseconds / 1000)
    if (seconds < 60) return t('{seconds} s', { seconds })
    const minutes = Math.round(seconds / 60)
    if (minutes < 60) return t('{minutes} min', { minutes })
    return t('{hours} h', { hours: Math.round(minutes / 60) })
}

function connectionStatus() {
    if (live.lastOkAt === 0) return live.lastError ? 'offline' : 'connecting'
    const age = Date.now() - live.lastOkAt
    if (age < staleAfterMs) return 'live'
    return age < offlineAfterMs ? 'stale' : 'offline'
}

const ConnectionLabels = Object.freeze({
    connecting: 'Connecting',
    live: 'Live',
    stale: 'Reconnecting',
    offline: 'Offline',
})

function renderConnection() {
    const status = connectionStatus()
    document.body.dataset.connection = status
    dom.connectionLabel.textContent = t(ConnectionLabels[status])

    const troubled = status === 'stale' || status === 'offline'
    dom.notice.hidden = !troubled
    if (!troubled) return
    const reason = live.lastError ? describeError(live.lastError) : t('Waiting for the charger to answer.')
    dom.notice.textContent = live.lastOkAt ? t('{reason} The numbers below are {age} old.', { reason, age: formatAge(Date.now() - live.lastOkAt) }) : reason
}

async function poll() {
    clearTimeout(live.pollTimer)
    if (live.polling) return
    live.polling = true
    try {
        const { fetchedAt, data } = await getJson('/api/status')
        live.raw = data
        live.lastOkAt = Date.now()
        live.lastError = null
        const view = toView(data)
        render(view)
        renderClockDrift(data, view)
        record(data, fetchedAt)
        renderChart()
        maybeRefreshSessions(data)
    } catch (error) {
        live.lastError = error
    } finally {
        live.polling = false
    }
    renderConnection()
    if (!document.hidden) live.pollTimer = setTimeout(poll, pollIntervalMs)
}

for (const tab of dom.chartTabs) {
    tab.addEventListener('click', () => {
        live.series = tab.dataset.series
        for (const other of dom.chartTabs) other.setAttribute('aria-selected', String(other === tab))
        renderChart()
    })
}

document.addEventListener('visibilitychange', () => {
    if (document.hidden) clearTimeout(live.pollTimer)
    else poll()
})

dom.languageToggle.addEventListener('click', () => switchLocale(locale() === Locales.En ? Locales.Uk : Locales.En))
dom.themeToggle.addEventListener('click', () => setTheme(themeCycle[(themeCycle.indexOf(currentTheme()) + 1) % themeCycle.length]))
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', renderPreferences)

showTab()
renderPreferences()
window.addEventListener('hashchange', () => {
    showTab()
    window.scrollTo({ top: 0 })
})
renderChart()
poll()
refreshNetwork()
setInterval(renderConnection, 1000)
setInterval(refreshNetwork, networkRefreshMs)
