import { chargeChart, filterCharges, toChargeDetail, toChargeRow } from './charges.js'
import { EventFilters, toEventLog } from './events.js'
import {
    adaptiveVoltageFloor,
    clockDrift,
    currency,
    describeClockDrift,
    describeCounterReset,
    formatClock,
    formatNumber,
    liveSessionStart,
    nearestSample,
    splitWindow,
    summarizeSessions,
    toNetworkView,
    toSample,
    toSessions,
    toView,
} from './model.js'
import { describeError, getJson } from './api.js'
import { byId, element } from './dom.js'
import { createEditor } from './editor.js'
import { applyLocale, dateLocale, isLocale, locale, localeForChargerLanguage, localizeTree, setLocale, t, tc } from './i18n.js'

setLocale(document.documentElement.lang)
localizeTree(document.body)
delete document.documentElement.dataset.localizing

const pollIntervalMs = 2000
const mobileNavigation = matchMedia('(max-width: 620px)')
const menuRevealTopPx = 80
const menuScrollStepPx = 8
const staleAfterMs = 6000
const offlineAfterMs = 20_000
const sessionsRefreshMs = 60_000
const networkRefreshMs = 5 * 60_000
const eventsRefreshMs = 60_000
const eventsTimeoutMs = 30_000
const adaptiveVoltageCeiling = 220
const localeStorageKey = 'grizzl-e.locale'
const themeStorageKey = 'grizzl-e.theme'
const Themes = Object.freeze({ Auto: 'auto', Light: 'light', Dark: 'dark' })
const ThemeLabels = Object.freeze({ [Themes.Auto]: 'common.auto', [Themes.Light]: 'theme.light', [Themes.Dark]: 'theme.dark' })
const themeCycle = Object.freeze([Themes.Auto, Themes.Light, Themes.Dark])
const Tabs = Object.freeze({
    home: { title: 'tabs.home', sub: 'tabs.homeSummary' },
    schedule: { title: 'tabs.schedule', sub: 'tabs.scheduleSummary' },
    history: { title: 'tabs.history', sub: 'tabs.historySummary' },
    network: { title: 'tabs.network', sub: 'tabs.networkSummary' },
    advanced: { title: 'tabs.advanced', sub: 'tabs.advancedSummary' },
})
const defaultTab = 'home'
const LimitLinkTitles = Object.freeze({ schedule: 'limitDetail.openSchedule', advanced: 'limitDetail.openAdvanced' })
const stateLetterSpacingEms = 0.01
const measureContext = document.createElement('canvas').getContext('2d')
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

const chartTipFlipAt = 0.55

const ChartSeries = Object.freeze({
    power: { unit: 'units.kw', digits: 2, fromZero: true, minimumSpan: 1, lines: [{ read: (sample) => sample.power }] },
    current: { unit: 'units.a', digits: 1, fromZero: true, minimumSpan: 8, lines: [{ read: (sample) => sample.current }] },
    voltage: { unit: 'units.v', digits: 0, fromZero: false, minimumSpan: 8, lines: [{ read: (sample) => sample.voltage }] },
    temperature: {
        unit: 'units.celsius',
        digits: 0,
        fromZero: false,
        minimumSpan: 10,
        lines: [
            { label: 'common.relay', read: (sample) => sample.relayTemp },
            { label: 'common.plug', read: (sample) => sample.plugTemp },
        ],
    },
})

const ChartKeySteps = Object.freeze({ ArrowLeft: -1, ArrowRight: 1, Home: -Infinity, End: Infinity })
const sampleTimeFormats = new Map()

const dom = {
    texts: [...document.querySelectorAll('[data-text]')],
    controls: [...document.querySelectorAll('[data-control]')],
    ranges: [...document.querySelectorAll('input[type="range"]')],
    connectionLabel: byId('connection-label'),
    demoNotice: byId('demo-notice'),
    notice: byId('connection-notice'),
    cloudPill: byId('cloud-pill'),
    plug: byId('plug'),
    sessionSince: byId('session-since'),
    currentRange: byId('current-limit'),
    currentStepper: byId('current-limit-value'),
    chargingAction: byId('charging-action'),
    chargingHint: byId('charging-hint'),
    writeActions: [...document.querySelectorAll('[data-action]')],
    historyViews: [...document.querySelectorAll('[data-history-view]')],
    historyViewInputs: [...document.querySelectorAll('input[name="history-view"]')],
    chargeFrom: byId('charge-from'),
    chargeTo: byId('charge-to'),
    chargeDatesClear: byId('clear-charge-dates'),
    chargeTotals: byId('charge-totals'),
    chargeHead: byId('charge-head'),
    chargesStatus: byId('charges-status'),
    networkConnection: byId('network-connection'),
    currentSelects: [...document.querySelectorAll('.current-select')],
    gaugeFill: byId('gauge-fill'),
    gaugeLimit: byId('gauge-limit'),
    gaugeTicks: byId('gauge-ticks'),
    bars: [...document.querySelectorAll('[data-bars]')],
    rates: [...document.querySelectorAll('[data-rate]')],
    timelineRates: byId('timeline-rates'),
    timelineSchedules: byId('timeline-schedules'),
    timelineNow: byId('timeline-now'),
    clockWarning: byId('clock-warning'),
    firmwareWarning: byId('firmware-warning'),
    externalLimitNote: byId('external-limit-note'),
    stateChip: byId('state-chip'),
    homeLinks: [...document.querySelectorAll('.brand, .brand-mark-compact')],
    firmwareCheck: byId('firmware-check'),
    firmwareUpdate: byId('firmware-update'),
    adaptiveCard: byId('adaptive-card'),
    adaptiveSwitch: document.querySelector('[data-control="adaptiveEnabled"]'),
    adaptiveBlocks: [...document.querySelectorAll('[data-for-mode]')],
    adaptiveVoltageInput: byId('adaptive-voltage-input'),
    adaptiveVoltageRange: byId('adaptive-voltage-range'),
    minVoltageSelect: byId('min-voltage-select'),
    historyFetched: byId('history-fetched'),
    historyRefresh: byId('history-refresh'),
    historyPeriod: byId('history-period'),
    historySessions: byId('history-sessions'),
    historyEnergy: byId('history-energy'),
    historyWifi: byId('history-wifi'),
    historyCloud: byId('history-cloud'),
    historyPower: byId('history-power'),
    historySessionList: byId('history-session-list'),
    historySessionsEmpty: byId('history-sessions-empty'),
    historyDays: byId('history-days'),
    historyEventsEmpty: byId('history-events-empty'),
    historyPager: byId('history-pager'),
    historyNewer: byId('history-newer'),
    historyOlder: byId('history-older'),
    historyPage: byId('history-page'),
    historyFilters: [...document.querySelectorAll('input[name="history-filter"]')],
    chargesMeta: byId('charges-meta'),
    chargeList: byId('charge-list'),
    chargesEmpty: byId('charges-empty'),
    chargeDialog: byId('charge-dialog'),
    chargeTitle: byId('charge-title'),
    chargeWindow: byId('charge-window'),
    chargeChart: byId('charge-chart'),
    chargeChartSvg: document.querySelector('#charge-chart svg'),
    chargeChartFrame: byId('charge-chart-frame'),
    chargeChartCursor: byId('charge-chart-cursor'),
    chargeChartMarks: byId('charge-chart-marks'),
    chargeChartTip: byId('charge-chart-tip'),
    counterSince: { a: byId('counter-a-since'), b: byId('counter-b-since') },
    chargeChartHigh: byId('charge-chart-high'),
    chargeChartLow: byId('charge-chart-low'),
    chargeChartX: byId('charge-chart-x'),
    chargeGroups: byId('charge-groups'),
    chargeRates: byId('charge-rates'),
    chargeNote: byId('charge-note'),
    chargeSeries: [...document.querySelectorAll('input[name="charge-series"]')],
    clockDrift: byId('clock-drift'),
    clockDriftShort: byId('clock-drift-short'),
    chartTabs: [...document.querySelectorAll('[data-series]')],
    chartSection: document.querySelector('.chart'),
    chartReadout: byId('chart-readout'),
    chartFrame: byId('chart-frame'),
    chartArea: byId('chart-area'),
    chartLines: byId('chart-lines'),
    chartAxis: byId('chart-axis'),
    chartMarks: byId('chart-marks'),
    chartCursor: byId('chart-cursor'),
    chartTip: byId('chart-tip'),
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
    sidebar: byId('sidebar'),
    mobileMenuButton: byId('mobile-menu-button'),
    sectionNav: byId('section-nav'),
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
    scrollY: 0,
    scrollFrame: 0,
    sessionsLoadedAt: 0,
    sessionFlag: undefined,
    series: 'power',
    inspectedAt: undefined,
    ticksFor: '',
    timelineKey: '',
    history: loadHistory(),
    chargerOrigin: '',
    eventRows: null,
    eventsLoadedAt: 0,
    eventsError: null,
    eventsLoading: false,
    eventsTimer: 0,
    eventFilter: EventFilters.Key,
    eventPage: 0,
    charges: null,
    chargesLoadedAt: 0,
    chargesLoading: false,
    chargesKey: '',
    chargeRequest: null,
    chargeOpener: null,
    historyView: 'charges',
    chargesError: null,
    openCharge: null,
    chargeSeries: 'current',
    chargeInspectedAt: undefined,
    counterResets: {},
    latestCharge: null,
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
    live.history.push(toSample(raw, now))
    const from = now - historyWindowMs
    while (live.history.length > 0 && live.history[0].t < from) live.history.shift()
    saveHistory()
}

function bindControl(input, value) {
    if (input.type === 'checkbox') input.checked = Boolean(value)
    else if (input.type === 'radio') input.checked = input.value === String(value)
    else input.value = value ?? ''
}

function fillCurrentSelect(select, view) {
    const { minA, maxA } = view.numbers
    if (!Number.isInteger(minA) || !Number.isInteger(maxA)) return
    const amps = new Set(Array.from({ length: Math.max(maxA - minA + 1, 0) }, (_, index) => minA + index))
    const reported = view.controls[select.dataset.control]
    if (Number.isInteger(reported)) amps.add(reported)
    const choices = [...amps].sort((left, right) => left - right)
    const key = `${locale()}:${choices.join(',')}`
    if (select.dataset.choices === key) return
    select.dataset.choices = key
    select.replaceChildren(
        ...choices.map((value) => {
            const option = element('option', undefined, t('units.valueA', { value }))
            option.value = String(value)
            return option
        }),
    )
}

function renderCounterResets() {
    for (const [counter, node] of Object.entries(dom.counterSince)) {
        const at = live.counterResets[counter]
        node.textContent = describeCounterReset(at)
        node.title = Number.isFinite(at) ? new Date(at).toLocaleString(dateLocale(), { dateStyle: 'long', timeStyle: 'short' }) : ''
        node.hidden = !node.textContent
    }
}

function paintRanges() {
    for (const range of dom.ranges) {
        const min = Number(range.min)
        const max = Number(range.max)
        const share = max > min ? (Number(range.value) - min) / (max - min) : 0
        range.style.setProperty('--fill', `${Math.min(Math.max(share, 0), 1) * 100}%`)
    }
}

function labelEms(node, text) {
    const style = getComputedStyle(node)
    measureContext.font = `${style.fontWeight} 100px ${style.fontFamily}`
    const label = text.toLocaleUpperCase(locale())
    return Math.max(1, measureContext.measureText(label).width / 100 + [...label].length * stateLetterSpacingEms)
}

function fitStateHeading() {
    dom.stateHeading.style.setProperty('--state-ems', labelEms(dom.stateHeading, dom.stateHeading.textContent.trim()).toFixed(3))
}

function renderWriteAvailability(view) {
    const offline = connectionStatus() !== 'live'
    for (const input of dom.controls) {
        const control = input.dataset.control
        const external = control === 'currentSet' && view?.externalLimit
        input.disabled = offline || Boolean(external || editor.pendingFor(control))
    }
    for (const button of dom.writeActions) button.disabled = offline || button.hasAttribute('aria-busy')
    dom.chargingAction.disabled = offline
    dom.chargingAction.setAttribute('aria-disabled', String(offline || Boolean(editor.pendingFor('charging'))))
}

function renderControls(view = live.raw && toView(live.raw)) {
    if (!view) return
    for (const input of [dom.currentRange, dom.currentStepper]) {
        input.min = String(view.numbers.minA)
        input.max = String(view.numbers.maxA)
    }
    for (const select of dom.currentSelects) fillCurrentSelect(select, view)
    for (const input of dom.controls) {
        if (editor.isTyping(input)) continue
        const control = input.dataset.control
        bindControl(input, editor.valueFor(control, view.controls[control]))
    }
    const charging = editor.valueFor('charging', view.controls.charging)
    const paused = charging === 'paused'
    const action = t(paused ? 'controls.allow' : 'controls.pause')
    if (dom.chargingAction.textContent !== action) dom.chargingAction.textContent = action
    dom.chargingHint.hidden = !paused || view.controls.ignoreLimits
    renderWriteAvailability(view)
    paintRanges()
    renderAdaptive()
}

function render(view) {
    document.body.dataset.tone = view.tone
    for (const node of dom.texts) {
        const text = view.text[node.dataset.text] ?? '—'
        if (node.textContent !== text) node.textContent = text
        if (node.hasAttribute('data-empty-hide')) node.hidden = !text
    }
    fitStateHeading()
    renderControls(view)
    renderLimitLink(view.limitTab)

    dom.plug.dataset.plugged = String(view.plugged)
    dom.sessionSince.hidden = !view.sessionActive
    dom.cloudPill.dataset.cloud = view.cloudConnected ? 'connected' : 'disconnected'
    for (const bars of dom.bars) bars.dataset.bars = String(view.signalBars)
    for (const rate of dom.rates) rate.dataset.active = String(Number(rate.dataset.rate) === view.activeRate)
    dom.clockWarning.hidden = !view.clockUnavailable
    dom.firmwareWarning.hidden = !view.firmwareUnverified
    dom.externalLimitNote.hidden = !view.externalLimit
    dom.externalLimitNote.textContent = t('controls.externalLimitNote', {
        amps: view.text.limit,
    })
    dom.firmwareCheck.dataset.tone = view.firmwareUnverified ? 'warn' : ''

    renderNetworkConnection()
    dom.timelineNow.hidden = view.clockUnavailable
    renderGauge(view.numbers)
    renderTimeline(view.timeline)
}

function renderLimitLink(tab) {
    if (!tab) {
        dom.stateChip.removeAttribute('href')
        dom.stateChip.removeAttribute('title')
        return
    }
    dom.stateChip.href = `#${tab}`
    dom.stateChip.title = t(LimitLinkTitles[tab])
}

function adaptiveModeShown() {
    if (!dom.adaptiveSwitch.checked) return 'off'
    return dom.adaptiveCard.querySelector('[data-control="adaptiveMode"]:checked')?.value || 'off'
}

function renderAdaptive() {
    const mode = adaptiveModeShown()
    dom.adaptiveCard.dataset.mode = mode
    for (const block of dom.adaptiveBlocks) block.hidden = block.dataset.forMode !== mode
    const chosenMinimum = Number(dom.minVoltageSelect.value)
    const floor = adaptiveVoltageFloor(chosenMinimum > 0 ? chosenMinimum : live.raw?.minVoltage)
    dom.adaptiveVoltageInput.min = String(floor)
    dom.adaptiveVoltageInput.max = String(adaptiveVoltageCeiling)
    dom.adaptiveVoltageRange.textContent = t('adaptive.thresholdHint', {
        min: floor,
        max: adaptiveVoltageCeiling,
    })
}

function renderClockDrift(raw, view) {
    const drift = describeClockDrift(clockDrift(raw.systemTime, Date.now(), new Date().getTimezoneOffset()))
    dom.clockDrift.hidden = !drift
    dom.clockDriftShort.hidden = !drift
    dom.clockDriftTab.hidden = !drift
    dom.scheduleDot.hidden = !drift && !view.clockUnavailable
    if (!drift) return
    dom.clockDrift.textContent = t('clock.driftDetail', { drift, clock: view.text.clock, zone: view.text.timeZone })
    dom.clockDriftShort.textContent = `· ${drift}`
    dom.clockDriftTab.textContent = `· ${drift}`
}

function gaugePoint(angleDegrees, radius) {
    const radians = (angleDegrees * Math.PI) / 180
    return [100 + radius * Math.cos(radians), 100 + radius * Math.sin(radians)]
}

function gaugeShare(minA, maxA) {
    return (value) => Math.min(Math.max(((Number.isFinite(value) ? value : minA) - minA) / (maxA - minA), 0), 1)
}

function buildTicks(minA, maxA) {
    const span = maxA - minA
    const step = span <= 16 ? 1 : 2
    const major = span <= 16 ? 4 : 8
    const share = gaugeShare(minA, maxA)
    const amps = new Set([minA, maxA])
    for (let value = Math.ceil(minA / step) * step; value <= maxA; value += step) amps.add(value)
    const nodes = []
    for (const value of [...amps].sort((left, right) => left - right)) {
        const angle = gaugeStartAngle + share(value) * gaugeSweep
        const clearOfEnds = value - minA >= major / 2 && maxA - value >= major / 2
        const isMajor = value === minA || value === maxA || (value % major === 0 && clearOfEnds)
        const [x1, y1] = gaugePoint(angle, isMajor ? 66 : 70)
        const [x2, y2] = gaugePoint(angle, 74)
        nodes.push(svgElement('line', { class: isMajor ? 'tick tick-major' : 'tick', x1, y1, x2, y2 }))
        if (isMajor) {
            const [x, y] = gaugePoint(angle, 56)
            nodes.push(svgElement('text', { class: 'tick-label', x, y }, String(value)))
        }
    }
    dom.gaugeTicks.replaceChildren(...nodes)
}

function renderGauge({ currentA, limitA, minA, maxA }) {
    const low = Number.isFinite(minA) ? minA : 0
    if (!(maxA > low)) return
    const key = `${low}-${maxA}`
    if (live.ticksFor !== key) {
        buildTicks(low, maxA)
        live.ticksFor = key
    }
    const share = gaugeShare(low, maxA)
    dom.gaugeFill.style.strokeDashoffset = String(100 - share(currentA) * 100)
    dom.gaugeFill.style.opacity = currentA >= 0.5 ? '1' : '0'
    dom.gaugeLimit.style.transform = `rotate(${gaugeStartAngle + share(limitA) * gaugeSweep}deg)`
}

function band(window, from, to, labelled) {
    const node = element('div', 'band', labelled ? window.name : undefined)
    node.dataset.enabled = String(window.enabled)
    node.style.left = `${(from / minutesPerDay) * 100}%`
    node.style.width = `${((to - from) / minutesPerDay) * 100}%`
    const parts = [window.name]
    if (window.value) parts.push(t('units.valueCurrencyPerKwh', { value: window.value }))
    parts.push(`${formatClock(window.start)}–${formatClock(window.stop)}`)
    if (!window.enabled) parts.push(t('common.offLower'))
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
    fillTrack(dom.timelineSchedules, timeline.schedules, t('schedule.noWindows'))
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

function chartSamples(series, from) {
    return live.history.filter((sample) => sample.t >= from && series.lines.some((line) => Number.isFinite(line.read(sample))))
}

function readingText(series, line, sample) {
    const value = sample === undefined ? undefined : line.read(sample)
    return Number.isFinite(value) ? formatNumber(value, series.digits) : '—'
}

function lineKey(series, line, className) {
    return series.lines.length > 1 ? [element('i', 'chart-swatch'), element('span', className, t(line.label))] : []
}

function chartReading(series, line, index, sample) {
    const reading = element('span', 'chart-reading', [...lineKey(series, line, 'chart-reading-label'), element('span', 'chart-value', readingText(series, line, sample)), element('small', undefined, t(series.unit))])
    reading.dataset.line = String(index)
    return reading
}

function formatSampleTime(time) {
    const key = dateLocale()
    if (!sampleTimeFormats.has(key)) {
        sampleTimeFormats.set(key, new Intl.DateTimeFormat(key, { hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }))
    }
    return sampleTimeFormats.get(key).format(time)
}

function chartTipRow(series, line, index, sample) {
    const text = readingText(series, line, sample)
    const row = element('span', 'chart-tip-row', [...lineKey(series, line, 'chart-tip-label'), element('b', undefined, text === '—' ? text : `${text} ${t(series.unit)}`)])
    row.dataset.line = String(index)
    return row
}

function showChartTip(tip, cursor, series, sample, share) {
    const time = element('time', undefined, formatSampleTime(sample.t))
    time.dateTime = new Date(sample.t).toISOString()
    tip.replaceChildren(time, ...series.lines.map((line, index) => chartTipRow(series, line, index, sample)))
    tip.dataset.side = share > chartTipFlipAt ? 'left' : 'right'
    tip.style.left = `${share * 100}%`
    tip.hidden = false
    cursor.style.left = `${share * 100}%`
    cursor.hidden = false
}

function linePath(samples, read, point) {
    return chartSegments(samples.filter((sample) => Number.isFinite(read(sample))))
        .map((segment) => `M${segment.map((sample) => point(sample.t, read(sample))).join('L')}`)
        .join('')
}

function chartMark(left, top, index) {
    const mark = element('span', 'chart-dot')
    mark.dataset.line = String(index)
    mark.style.left = `${left * 100}%`
    mark.style.top = `${top * 100}%`
    return mark
}

function clearChart() {
    dom.chartArea.setAttribute('d', '')
    dom.chartLines.replaceChildren()
    dom.chartAxis.replaceChildren()
    dom.chartMarks.replaceChildren()
    dom.chartCursor.hidden = true
    dom.chartTip.hidden = true
}

function renderChart() {
    const series = ChartSeries[live.series]
    const from = Date.now() - historyWindowMs
    const samples = chartSamples(series, from)
    const latest = samples.at(-1)

    dom.chartSection.dataset.series = live.series
    dom.chartReadout.replaceChildren(...series.lines.map((line, index) => chartReading(series, line, index, latest)))
    dom.chartEmpty.hidden = samples.length >= 2

    if (samples.length < 2) {
        clearChart()
        return
    }

    if (live.inspectedAt !== undefined && live.inspectedAt < from) live.inspectedAt = undefined
    const inspected = live.inspectedAt === undefined ? undefined : nearestSample(samples, live.inspectedAt)
    const focus = inspected ?? latest

    const values = samples.flatMap((sample) => series.lines.map((line) => line.read(sample)).filter(Number.isFinite))
    const { low, high, digits } = chartScale(values, series)
    const span = high - low
    const share = (time) => (time - from) / historyWindowMs
    const height = (value) => 1 - (value - low) / span
    const point = (time, value) => `${(share(time) * chartWidth).toFixed(1)} ${(height(value) * chartHeight).toFixed(1)}`

    dom.chartLines.replaceChildren(
        ...series.lines.map((line, index) => svgElement('path', { class: 'chart-line', 'data-line': index, d: linePath(samples, line.read, point) })),
    )

    const [single] = series.lines
    const area =
        series.lines.length === 1
            ? chartSegments(samples)
                  .filter((segment) => segment.length > 1)
                  .map((segment) => {
                      const base = chartHeight.toFixed(1)
                      const left = (share(segment[0].t) * chartWidth).toFixed(1)
                      const right = (share(segment.at(-1).t) * chartWidth).toFixed(1)
                      return `M${left} ${base}L${segment.map((sample) => point(sample.t, single.read(sample))).join('L')}L${right} ${base}Z`
                  })
                  .join('')
            : ''
    dom.chartArea.setAttribute('d', area)

    dom.chartAxis.replaceChildren(
        ...Array.from({ length: chartGridSteps + 1 }, (_, step) => {
            const label = element('span', undefined, formatNumber(low + (span * step) / chartGridSteps, digits))
            label.style.top = `${100 - (step / chartGridSteps) * 100}%`
            return label
        }),
    )

    dom.chartMarks.replaceChildren(
        ...series.lines.flatMap((line, index) => {
            const value = line.read(focus)
            return Number.isFinite(value) ? [chartMark(share(focus.t), height(value), index)] : []
        }),
    )

    if (inspected === undefined) {
        dom.chartCursor.hidden = true
        dom.chartTip.hidden = true
    } else {
        showChartTip(dom.chartTip, dom.chartCursor, series, inspected, share(inspected.t))
    }
}

function inspectChartAt(clientX) {
    const bounds = dom.chartFrame.getBoundingClientRect()
    if (bounds.width === 0) return
    const share = Math.min(Math.max((clientX - bounds.left) / bounds.width, 0), 1)
    const from = Date.now() - historyWindowMs
    const sample = nearestSample(chartSamples(ChartSeries[live.series], from), from + share * historyWindowMs)
    if (sample === undefined || sample.t === live.inspectedAt) return
    live.inspectedAt = sample.t
    renderChart()
}

function stepInspection(step) {
    const samples = chartSamples(ChartSeries[live.series], Date.now() - historyWindowMs)
    if (samples.length === 0) return
    const current = live.inspectedAt === undefined ? samples.length : samples.indexOf(nearestSample(samples, live.inspectedAt))
    live.inspectedAt = samples[Math.min(Math.max(current + step, 0), samples.length - 1)].t
    renderChart()
}

function stopInspecting() {
    if (live.inspectedAt === undefined) return
    live.inspectedAt = undefined
    renderChart()
}

function sessionRow(session) {
    const bar = element('div', 'session-bar', [element('i')])
    bar.firstChild.style.setProperty('--share', String(session.share))
    const when = [element('span', 'session-date', session.date), element('span', 'session-time', session.time)]
    if (session.live) when.push(element('span', 'session-live', t('common.now')))
    const row = element('li', 'session-row', [
        element('div', 'session-when', when),
        bar,
        element('div', 'session-energy', [session.energy, element('small', undefined, t('units.kwh'))]),
        element('div', 'session-duration', session.duration),
        element('div', 'session-cost', [session.cost, element('small', undefined, currency)]),
    ])
    row.dataset.live = String(session.live)
    return row
}

function renderSessions(sessions) {
    dom.sessionList.replaceChildren(...sessions.map(sessionRow))
    dom.sessionsEmpty.hidden = sessions.length > 0
    dom.sessionsEmpty.textContent = t('sessions.empty')
    const summary = summarizeSessions(sessions)
    const count = tc('sessions.count', summary.count)
    dom.sessionsSummary.textContent = sessions.length > 0 ? `${count} · ${t('units.valueKwh', { value: summary.energy })} · ${summary.cost} ${currency}` : ''
}

function renderSessionLog() {
    if (live.sessionLog) renderSessions(toSessions(live.sessionLog, { liveStart: liveSessionStart(live.raw) }))
    else if (live.sessionsError) {
        dom.sessionsEmpty.hidden = false
        dom.sessionsEmpty.textContent = t('sessions.loadFailed', { reason: describeError(live.sessionsError) })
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

function historySessionRow(session) {
    const when = element('div', 'history-session-when', [
        element('span', 'session-date', session.day),
        element('span', 'session-time', `${session.start} → ${session.end}`),
    ])
    const energy = element('div', 'history-session-energy', session.energyKwh !== null ? [session.energy, element('small', undefined, t('units.kwh'))] : [])
    const facts = element('p', 'history-session-facts', session.facts.map((fact) => element('span', undefined, fact)))
    const how = element('p', 'history-session-how', [session.startedBy, session.endedBy, session.lastReading].filter(Boolean).join(' · '))
    const row = element('li', 'history-session', [when, energy, facts, how])
    row.dataset.live = String(session.live)
    return row
}

function historyEventRow(item) {
    const time = element('span', 'history-event-time', item.until ? `${item.time}–${item.until}` : item.time)
    if (!item.timeKnown) time.title = t('history.beforeClock')
    const text = element('span', 'history-event-text', [element('span', 'history-event-label', item.label)])
    if (item.count > 1) text.append(element('span', 'history-event-count', `×${item.count}`))
    if (item.detail) text.append(element('span', 'history-event-detail', item.detail))
    const row = element('li', 'history-event', [time, text])
    row.dataset.tone = item.tone
    return row
}

function historyDay(day) {
    const heading = element('h3', 'history-day-label', [day.label, element('small', undefined, tc('history.eventCount', day.events))])
    return element('section', 'history-day', [heading, element('ol', 'history-event-list', day.items.map(historyEventRow))])
}

function renderHistory() {
    dom.historyRefresh.setAttribute('aria-disabled', String(live.eventsLoading))
    dom.historyRefresh.setAttribute('aria-busy', String(live.eventsLoading))
    for (const input of dom.historyFilters) input.checked = input.value === live.eventFilter

    if (!live.eventRows) {
        dom.historyPeriod.textContent = live.eventsError
            ? t('history.loadFailed', { reason: describeError(live.eventsError) })
            : t('history.loading')
        dom.historyFetched.textContent = ''
        return
    }

    const log = toEventLog(live.eventRows, { filter: live.eventFilter, page: live.eventPage, charging: live.raw?.sessionStarted === 1 })
    live.eventPage = log.page.index
    const { summary } = log
    dom.historyPeriod.textContent = summary.period
        ? t('history.summary', { period: summary.period, entries: tc('history.entryCount', summary.entries) })
        : t('history.empty')
    dom.historyFetched.textContent = live.eventsError
        ? t('history.refreshFailed', { reason: describeError(live.eventsError) })
        : t('history.readAt', { time: new Date(live.eventsLoadedAt).toLocaleTimeString(dateLocale(), { hour: '2-digit', minute: '2-digit' }) })
    dom.historySessions.textContent = String(summary.sessions)
    dom.historyEnergy.textContent = summary.energy
    dom.historyWifi.textContent = String(summary.wifiOutages)
    dom.historyCloud.textContent = String(summary.cloudDrops)
    dom.historyPower.textContent = String(summary.powerOns)

    dom.historySessionList.replaceChildren(...log.sessions.map(historySessionRow))
    dom.historySessionsEmpty.hidden = log.sessions.length > 0

    dom.historyDays.replaceChildren(...log.days.map(historyDay))
    dom.historyEventsEmpty.hidden = log.page.total > 0
    dom.historyPager.hidden = log.page.count <= 1
    dom.historyNewer.disabled = log.page.index === 0
    dom.historyOlder.disabled = log.page.index === log.page.count - 1
    dom.historyPage.textContent = t('history.pageRange', { from: log.page.from, to: log.page.to, total: log.page.total })
}

function chargeRow(charge) {
    const row = toChargeRow(charge)
    const when = element('span', 'charge-when', [element('span', 'session-date', row.day), element('span', 'session-time', row.window)])
    if (charge.partial) when.append(element('span', 'charge-coverage', t('charges.partialLabel')))
    const energy = element('span', 'charge-energy', [row.energy, element('small', undefined, t('units.kwh'))])
    const button = element('button', 'charge-row', [
        when,
        energy,
        element('span', 'charge-duration', row.duration),
        element('span', 'charge-cost', row.cost),
        element('span', 'charge-open', '›'),
    ])
    button.type = 'button'
    button.dataset.charge = row.id
    button.dataset.active = String(row.active)
    return element('li', undefined, [button])
}

function renderCharges() {
    const { value: from } = dom.chargeFrom
    const { value: to } = dom.chargeTo
    const invalid = Boolean(from && to && from > to)
    dom.chargeDatesClear.hidden = !from && !to
    dom.chargeTo.setAttribute('aria-invalid', String(invalid))
    const status = invalid ? t('charges.invalidDates')
        : live.chargesError ? t('charges.loadFailed', { reason: describeError(live.chargesError) })
          : live.chargeRequest ? t('charges.loadingDetail')
            : live.charges ? '' : t('charges.loading')
    if (dom.chargesStatus.textContent !== status) dom.chargesStatus.textContent = status
    dom.chargesStatus.hidden = !status

    const { rows, energy, cost } = filterCharges(live.charges ?? [], from, to)
    dom.chargesMeta.textContent = live.charges && !invalid ? tc('charges.count', rows.length) : ''
    dom.chargeTotals.hidden = rows.length === 0
    dom.chargeTotals.textContent = t('charges.totals', { energy: formatNumber(energy, 2), cost: formatNumber(cost, 2), currency })
    dom.chargeHead.hidden = rows.length === 0
    dom.chargesEmpty.hidden = invalid || rows.length > 0 || !live.charges
    dom.chargesEmpty.textContent = t(from || to ? 'charges.noMatches' : 'charges.empty')

    const key = JSON.stringify([locale(), rows])
    if (key === live.chargesKey) return
    live.chargesKey = key
    const focused = dom.chargeList.contains(document.activeElement) ? document.activeElement.dataset.charge : undefined
    dom.chargeList.replaceChildren(...rows.map(chargeRow))
    if (focused) (findChargeRow(focused) ?? dom.chargeFrom).focus({ preventScroll: true })
}

function findChargeRow(id) {
    return [...dom.chargeList.querySelectorAll('[data-charge]')].find((row) => row.dataset.charge === id)
}

function svgPath(commands, index) {
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path')
    path.setAttribute('d', commands)
    path.setAttribute('class', 'chart-line')
    path.dataset.line = String(index)
    return path
}

function renderChargeChart() {
    const chart = chargeChart(live.openCharge.chart, live.chargeSeries)
    dom.chargeChart.dataset.series = live.chargeSeries
    dom.chargeChartSvg.replaceChildren(...chart.lines.flatMap((commands, index) => (commands ? [svgPath(commands, index)] : [])))
    dom.chargeChartHigh.textContent = chart.high
    dom.chargeChartLow.textContent = chart.low
    dom.chargeChartX.replaceChildren(...chart.times.map((time) => element('span', undefined, time)))
    for (const input of dom.chargeSeries) input.checked = input.value === live.chargeSeries

    const inspected = live.chargeInspectedAt === undefined ? undefined : nearestSample(chart.readings, live.chargeInspectedAt)
    dom.chargeChartMarks.replaceChildren(...(inspected ? inspected.tops.flatMap((top, index) => (top === null ? [] : [chartMark(inspected.left, top, index)])) : []))
    if (inspected) {
        showChartTip(dom.chargeChartTip, dom.chargeChartCursor, chart.series, inspected.point, inspected.left)
    } else {
        dom.chargeChartTip.hidden = true
        dom.chargeChartCursor.hidden = true
    }
}

function inspectChargeAt(clientX) {
    const points = live.openCharge?.chart ?? []
    const bounds = dom.chargeChartFrame.getBoundingClientRect()
    if (points.length < 2 || bounds.width === 0) return
    const share = Math.min(Math.max((clientX - bounds.left) / bounds.width, 0), 1)
    const first = points[0].t
    const nearest = nearestSample(points, first + share * (points.at(-1).t - first))
    if (nearest.t === live.chargeInspectedAt) return
    live.chargeInspectedAt = nearest.t
    renderChargeChart()
}

function stepChargeInspection(step) {
    const points = live.openCharge?.chart ?? []
    if (points.length === 0) return
    const current = live.chargeInspectedAt === undefined ? points.length : points.indexOf(nearestSample(points, live.chargeInspectedAt))
    live.chargeInspectedAt = points[Math.min(Math.max(current + step, 0), points.length - 1)].t
    renderChargeChart()
}

function stopChargeInspecting() {
    if (live.chargeInspectedAt === undefined) return
    live.chargeInspectedAt = undefined
    if (live.openCharge) renderChargeChart()
}

function chargeFact(fact) {
    return element('div', 'charge-fact', [element('dt', undefined, fact.label), element('dd', undefined, [fact.value, element('small', undefined, fact.unit)])])
}

function renderChargeDetail() {
    if (!live.openCharge) return
    const detail = toChargeDetail(live.openCharge)
    dom.chargeTitle.textContent = detail.title
    dom.chargeWindow.textContent = detail.window
    dom.chargeGroups.replaceChildren(...detail.groups.map((group) => element('dl', 'charge-facts', group.map(chargeFact))))
    dom.chargeRates.replaceChildren(
        element('h3', 'eyebrow', t('charges.costByRate')),
        ...detail.rates.map((rate) =>
            element('div', 'charge-rate', [element('span', 'charge-rate-label', rate.label), element('span', undefined, rate.energy), element('b', undefined, rate.cost)]),
        ),
    )
    dom.chargeRates.hidden = detail.rates.length === 0
    dom.chargeNote.textContent = detail.note
    dom.chargeNote.hidden = !detail.note
    renderChargeChart()
}

async function loadCharge(id) {
    const { data } = await getJson(`/api/charge?id=${encodeURIComponent(id)}`)
    return data
}

async function openCharge(id) {
    if (live.chargeRequest) return
    const request = { id }
    live.chargeRequest = request
    live.chargesError = null
    renderCharges()
    try {
        const data = await loadCharge(id)
        if (live.chargeRequest !== request || currentTab() !== 'history' || live.historyView !== 'charges') return
        live.openCharge = data
        live.chargeOpener = id
        renderChargeDetail()
        dom.chargeDialog.showModal()
    } catch (error) {
        if (live.chargeRequest === request) live.chargesError = error
    } finally {
        if (live.chargeRequest === request) {
            live.chargeRequest = null
            renderCharges()
        }
    }
}

async function refreshCharges() {
    if (live.chargesLoading) return
    live.chargesLoading = true
    try {
        const { data } = await getJson('/api/charges')
        live.charges = data
        live.chargesError = null
        if (dom.chargeDialog.open && live.openCharge?.active) {
            const open = live.openCharge
            const id = open.id
            const detail = await loadCharge(id)
            if (dom.chargeDialog.open && live.openCharge?.id === id && live.openCharge === open) {
                live.openCharge = detail
                renderChargeDetail()
            }
        }
    } catch (error) {
        live.chargesError = error
    } finally {
        live.chargesLoading = false
        live.chargesLoadedAt = Date.now()
        renderCharges()
        scheduleHistory()
    }
}

function scheduleHistory() {
    clearTimeout(live.eventsTimer)
    if (currentTab() !== 'history' || document.hidden) return
    const charges = live.historyView === 'charges'
    const loadedAt = charges ? live.chargesLoadedAt : live.eventsLoadedAt
    const loading = charges ? live.chargesLoading : live.eventsLoading
    if (loading) return
    const refresh = charges ? refreshCharges : refreshEvents
    const remaining = loadedAt + eventsRefreshMs - Date.now()
    live.eventsTimer = setTimeout(refresh, Math.max(0, remaining))
}

function renderHistoryView() {
    for (const section of dom.historyViews) section.hidden = section.dataset.historyView !== live.historyView
    scheduleHistory()
}

async function refreshEvents() {
    clearTimeout(live.eventsTimer)
    if (live.eventsLoading) return
    live.eventsLoading = true
    renderHistory()
    try {
        const { data } = await getJson('/api/events', { timeoutMs: eventsTimeoutMs })
        live.eventRows = data
        live.eventsError = null
    } catch (error) {
        live.eventsError = error
    } finally {
        live.eventsLoading = false
        live.eventsLoadedAt = Date.now()
    }
    renderHistory()
    scheduleHistory()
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
    renderNetworkConnection()
    dom.networkGrid.hidden = false
    dom.networkStatus.hidden = true
}

function renderNetworkSettings() {
    if (live.network) {
        renderNetwork(toNetworkView(live.network))
        editor.afterNetworkRender()
    } else if (live.networkError) {
        dom.networkStatus.hidden = false
        dom.networkStatus.textContent = t('network.loadFailed', { reason: describeError(live.networkError) })
    }
}

function renderNetworkConnection() {
    const address = live.raw?.STA_IP_Addres
    const joined = Boolean(address && address !== '0.0.0.0' && live.network?.stationEnabled)
    const message = connectionStatus() !== 'live' ? t('network.connectionUnknown')
        : joined ? t('network.connectedAddress', { address })
          : t('network.connectionNoAddress')
    if (dom.networkConnection.textContent !== message) dom.networkConnection.textContent = message
}

async function refreshNetwork() {
    try {
        const { data } = await getJson('/api/network')
        live.network = data
        live.networkError = null
    } catch (error) {
        live.networkError = error
    }
    if (!editor.networkBusy()) renderNetworkSettings()
    return live.networkError === null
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
    scheduleHistory()
}

function setMobileMenu(open) {
    dom.mobileMenuButton.setAttribute('aria-expanded', String(open))
}

function mobileMenuOpen() {
    return dom.mobileMenuButton.getAttribute('aria-expanded') === 'true'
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
    const themeLabel = t('theme.label', { theme: t(ThemeLabels[theme]) })
    dom.themeToggle.dataset.choice = theme
    dom.themeToggle.title = themeLabel
    dom.themeToggle.setAttribute('aria-label', themeLabel)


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
        const view = toView(live.raw, live.latestCharge)
        render(view)
        renderClockDrift(live.raw, view)
    }
    renderChart()
    renderConnection()
    renderSessionLog()
    renderHistory()
    renderCharges()
    renderChargeDetail()
    renderCounterResets()
    if (!editor.networkBusy()) renderNetworkSettings()
    editor.refreshTexts()
}

function followChargerLanguage(raw) {
    if (typeof raw.lang !== 'number') return
    const next = localeForChargerLanguage(raw.lang)
    if (next !== locale()) switchLocale(next)
}

function formatAge(milliseconds) {
    const seconds = Math.round(milliseconds / 1000)
    if (seconds < 60) return t('duration.seconds', { seconds })
    const minutes = Math.round(seconds / 60)
    if (minutes < 60) return t('duration.minutes', { minutes })
    return t('duration.hours', { hours: Math.round(minutes / 60) })
}

function connectionStatus() {
    if (live.lastOkAt === 0) return live.lastError ? 'offline' : 'connecting'
    const age = Date.now() - live.lastOkAt
    if (age < staleAfterMs) return 'live'
    return age < offlineAfterMs ? 'stale' : 'offline'
}

const ConnectionLabels = Object.freeze({
    connecting: 'connection.connecting',
    live: 'connection.live',
    stale: 'connection.reconnecting',
    offline: 'connection.offline',
})

function renderConnection() {
    const status = connectionStatus()
    document.body.dataset.connection = status
    const label = t(ConnectionLabels[status])
    if (dom.connectionLabel.textContent !== label) dom.connectionLabel.textContent = label
    editor.setOnline(status === 'live')
    renderWriteAvailability(live.view)
    renderNetworkConnection()

    const troubled = status === 'stale' || status === 'offline'
    dom.notice.hidden = !troubled
    if (!troubled) return
    const reason = live.lastError ? describeError(live.lastError) : t('connection.waiting')
    const age = Date.now() - live.lastOkAt
    const notice = live.lastOkAt ? t('connection.lastReported', {
        reason,
        age: formatAge(age),
        time: new Date(live.lastOkAt).toLocaleTimeString(dateLocale(), { hour: '2-digit', minute: '2-digit' }),
    }) : reason
    if (dom.notice.textContent !== notice) dom.notice.textContent = notice
}

async function poll() {
    clearTimeout(live.pollTimer)
    if (live.polling) return
    live.polling = true
    const read = editor.startRead()
    try {
        const { fetchedAt, data, charger, counterResets, latestCharge, demo } = await getJson('/api/status')
        dom.demoNotice.hidden = !demo
        live.counterResets = counterResets ?? {}
        renderCounterResets()
        live.raw = data
        live.latestCharge = latestCharge ?? null
        followChargerLanguage(data)
        if (charger && charger !== live.chargerOrigin) {
            live.chargerOrigin = charger
            dom.firmwareUpdate.href = new URL('/autoupdate', charger).href
        }
        live.lastOkAt = Date.now()
        live.lastError = null
        const view = toView(data, live.latestCharge)
        live.view = view
        editor.observeControls(view.controls, read)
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

for (const range of dom.ranges) {
    range.addEventListener('input', () => {
        if (range === dom.currentRange) dom.currentStepper.value = range.value
        paintRanges()
    })
}

dom.currentStepper.addEventListener('input', () => {
    if (!dom.currentStepper.validity.valid) return
    dom.currentRange.value = dom.currentStepper.value
    paintRanges()
})

dom.chartFrame.addEventListener('pointerdown', (event) => inspectChartAt(event.clientX))
dom.chartFrame.addEventListener('pointermove', (event) => inspectChartAt(event.clientX))
dom.chartFrame.addEventListener('pointerleave', (event) => {
    if (event.pointerType === 'mouse') stopInspecting()
})
dom.chartFrame.addEventListener('blur', stopInspecting)
dom.chartFrame.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') stopInspecting()
    else if (Object.hasOwn(ChartKeySteps, event.key)) stepInspection(ChartKeySteps[event.key])
    else return
    event.preventDefault()
})
document.addEventListener('pointerdown', (event) => {
    if (!dom.chartFrame.contains(event.target)) stopInspecting()
    if (!dom.chargeChartFrame.contains(event.target)) stopChargeInspecting()
})

for (const tab of dom.chartTabs) {
    tab.addEventListener('click', () => {
        live.series = tab.dataset.series
        for (const other of dom.chartTabs) other.setAttribute('aria-pressed', String(other === tab))
        renderChart()
    })
}

document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
        clearTimeout(live.pollTimer)
        clearTimeout(live.eventsTimer)
    } else {
        poll()
        scheduleHistory()
    }
})

dom.adaptiveCard.addEventListener('change', renderAdaptive)
dom.minVoltageSelect.addEventListener('change', renderAdaptive)
dom.historyRefresh.addEventListener('click', refreshEvents)
for (const input of dom.historyViewInputs) {
    input.addEventListener('change', () => {
        if (!input.checked) return
        live.historyView = input.value
        renderHistoryView()
    })
}
for (const input of [dom.chargeFrom, dom.chargeTo]) input.addEventListener('change', renderCharges)
dom.chargeDatesClear.addEventListener('click', () => {
    dom.chargeFrom.value = ''
    dom.chargeTo.value = ''
    dom.chargeFrom.focus()
    renderCharges()
})
function turnEventPage(step) {
    live.eventPage += step
    renderHistory()
    dom.historyDays.closest('section').scrollIntoView({ block: 'start', behavior: 'smooth' })
}

dom.chargeList.addEventListener('click', (event) => {
    const row = event.target instanceof Element ? event.target.closest('[data-charge]') : null
    if (row) openCharge(row.dataset.charge)
})
for (const input of dom.chargeSeries) {
    input.addEventListener('change', () => {
        live.chargeSeries = input.value
        renderChargeChart()
    })
}
dom.chargeDialog.addEventListener('close', () => {
    live.openCharge = null
    live.chargeInspectedAt = undefined
    const row = findChargeRow(live.chargeOpener)
    live.chargeOpener = null
    if (currentTab() === 'history' && live.historyView === 'charges') (row ?? dom.chargeFrom).focus({ preventScroll: true })
})
dom.chargeChartFrame.addEventListener('pointerdown', (event) => inspectChargeAt(event.clientX))
dom.chargeChartFrame.addEventListener('pointermove', (event) => inspectChargeAt(event.clientX))
dom.chargeChartFrame.addEventListener('pointerleave', (event) => {
    if (event.pointerType === 'mouse') stopChargeInspecting()
})
dom.chargeChartFrame.addEventListener('blur', stopChargeInspecting)
dom.chargeChartFrame.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && live.chargeInspectedAt !== undefined) stopChargeInspecting()
    else if (Object.hasOwn(ChartKeySteps, event.key)) stepChargeInspection(ChartKeySteps[event.key])
    else return
    event.preventDefault()
})

dom.historyNewer.addEventListener('click', () => turnEventPage(-1))
dom.historyOlder.addEventListener('click', () => turnEventPage(1))
for (const input of dom.historyFilters) {
    input.addEventListener('change', () => {
        live.eventFilter = input.value
        live.eventPage = 0
        renderHistory()
    })
}

dom.themeToggle.addEventListener('click', () => setTheme(themeCycle[(themeCycle.indexOf(currentTheme()) + 1) % themeCycle.length]))
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', renderPreferences)

dom.mobileMenuButton.addEventListener('click', () => setMobileMenu(!mobileMenuOpen()))
for (const link of dom.homeLinks) {
    link.addEventListener('click', (event) => {
        if (currentTab() !== defaultTab || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
        event.preventDefault()
        if (location.hash !== link.hash) history.replaceState(null, '', link.hash)
        window.scrollTo({ top: 0, behavior: 'smooth' })
    })
}
dom.sectionNav.addEventListener('click', (event) => {
    const link = event.target.closest('[data-tab]')
    if (!mobileMenuOpen() || link?.hash !== location.hash || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    setMobileMenu(false)
    dom.pageTitle.focus({ preventScroll: true })
})
dom.sidebar.addEventListener('focusout', (event) => {
    if (event.relatedTarget && !dom.sidebar.contains(event.relatedTarget)) setMobileMenu(false)
})
document.addEventListener('pointerdown', (event) => {
    if (mobileMenuOpen() && !dom.sidebar.contains(event.target)) setMobileMenu(false)
})
document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || event.defaultPrevented || !mobileMenuOpen()) return
    event.preventDefault()
    setMobileMenu(false)
    dom.mobileMenuButton.focus({ preventScroll: true })
})
function followScroll() {
    live.scrollFrame = 0
    const y = Math.max(0, window.scrollY)
    const delta = y - live.scrollY
    if (y > menuRevealTopPx && Math.abs(delta) < menuScrollStepPx) return
    live.scrollY = y
    const hide = mobileNavigation.matches && y > menuRevealTopPx && delta > 0 && !mobileMenuOpen()
    dom.sidebar.toggleAttribute('data-scrolled-away', hide)
}

window.addEventListener(
    'scroll',
    () => {
        if (!live.scrollFrame) live.scrollFrame = requestAnimationFrame(followScroll)
    },
    { passive: true },
)
mobileNavigation.addEventListener('change', ({ matches }) => {
    setMobileMenu(false)
    dom.sidebar.removeAttribute('data-scrolled-away')
    if (matches && dom.sectionNav.contains(document.activeElement)) dom.mobileMenuButton.focus({ preventScroll: true })
})

const editor = createEditor({
    refreshStatus: poll,
    refreshNetwork,
    renderControls,
    networkSettings: () => live.network,
})

showTab()
renderPreferences()
editor.start()
renderConnection()
window.addEventListener('hashchange', () => {
    const focusHeading = mobileMenuOpen()
    setMobileMenu(false)
    showTab()
    window.scrollTo({ top: 0 })
    if (focusHeading) dom.pageTitle.focus({ preventScroll: true })
})
renderChart()
poll()
refreshNetwork()
document.fonts.ready.then(fitStateHeading)
setInterval(renderConnection, 1000)
setInterval(refreshNetwork, networkRefreshMs)
