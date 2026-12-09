import { dateLocale, t } from './i18n.js'
import { formatNumber } from './model.js'

export const EventFilters = Object.freeze({ Key: 'key', All: 'all' })

export const EventTones = Object.freeze({ Plain: 'plain', Good: 'good', Warn: 'warn', Bad: 'bad' })

const PlugStatuses = Object.freeze({
    Available: 'plugStatus.ready',
    Preparing: 'plug.pluggedIn',
    Charging: 'common.charging',
    SuspendedEV: 'plugStatus.carPaused',
    SuspendedEVSE: 'plugStatus.chargerPaused',
    Finishing: 'plugStatus.finished',
    Reserved: 'plugStatus.reserved',
    Unavailable: 'plugStatus.unavailable',
    Faulted: 'plugStatus.fault',
})

const FirmwareSteps = Object.freeze({
    Downloading: 'firmwareStep.downloading',
    Downloaded: 'firmwareStep.downloaded',
    DownloadFailed: 'firmwareStep.downloadFailed',
    Installing: 'firmwareStep.installing',
    Installed: 'firmwareStep.installed',
    InstallationFailed: 'firmwareStep.installFailed',
})

const SessionStarts = Object.freeze({
    app: 'events.startedFromApp',
    charger: 'events.startedAtCharger',
})

const SessionEnds = Object.freeze({
    app: 'events.stoppedFromApp',
    charger: 'events.endedAtCharger',
    offline: 'events.endedOffline',
    open: 'events.endNotLogged',
    live: 'common.ongoing',
})

const idleEnergyWh = 5

const unknownDay = 'unknown'
const appStartWindowMs = 5 * 60_000
const clockJumpMs = 2 * 60_000
export const eventsPerPage = 20
const noError = 'NoError'
const failedSteps = new Set(['DownloadFailed', 'InstallationFailed'])
const dayFormats = new Map()

function isNumber(value) {
    return typeof value === 'number' && Number.isFinite(value)
}

export function formatSpan(milliseconds) {
    const minutes = Math.round(milliseconds / 60_000)
    if (minutes < 60) return t('duration.minutes', { minutes })
    return t('duration.hoursMinutes', { hours: Math.floor(minutes / 60), minutes: String(minutes % 60).padStart(2, '0') })
}

function timeOf(at) {
    return at ? Date.parse(at) : null
}

function clockOf(at) {
    return at ? at.slice(11, 16) : null
}

function event(label, { detail = '', tone = EventTones.Plain, key = true } = {}) {
    return { label, detail, tone, key }
}

function noise(label, options = {}) {
    return event(label, { ...options, key: false })
}

function sessionDetail(id) {
    return id ? t('events.session', { id }) : ''
}

function meterDetail(entry) {
    const parts = [
        isNumber(entry.power) ? t('units.valueKw', { value: formatNumber(entry.power, 2) }) : null,
        isNumber(entry.amps[0]) ? t('units.valueA', { value: formatNumber(entry.amps[0], 1) }) : null,
        isNumber(entry.volts[0]) ? t('units.valueV', { value: formatNumber(entry.volts[0], 0) }) : null,
        isNumber(entry.energy) ? t('units.valueKwh', { value: formatNumber(entry.energy / 1000, 2) }) : null,
    ]
    return parts.filter(Boolean).join(' · ')
}

function plugStatus(entry) {
    const [status, error] = entry.data
    const label = Object.hasOwn(PlugStatuses, status) ? t(PlugStatuses[status]) : status || t('events.statusUnknown')
    const faulty = status === 'Faulted' || (error !== '' && error !== noError)
    const whole = entry.connector === '0'
    const parts = [whole ? t('events.wholeCharger') : '', error && error !== noError ? error : '', entry.source === 'OFF' ? t('events.savedOffline') : '']
    const tone = faulty ? EventTones.Bad : status === 'Charging' ? EventTones.Good : EventTones.Plain
    return event(label, { detail: parts.filter(Boolean).join(' · '), tone, key: faulty || !whole })
}

function chargingLimit(entry) {
    const amps = Number.parseFloat(entry.data[0])
    if (!isNumber(amps)) return event(t('events.appChangedLimit'))
    if (amps === 0) return event(t('events.appPaused'), { tone: EventTones.Warn })
    return event(t('events.appSetLimit', { amps: formatNumber(amps, 0) }))
}

function firmwareStep(entry) {
    const [step] = entry.data
    const label = Object.hasOwn(FirmwareSteps, step) ? t(FirmwareSteps[step]) : t('events.firmwareStep', { step })
    return event(label, { tone: failedSteps.has(step) ? EventTones.Bad : step === 'Installed' ? EventTones.Good : EventTones.Plain })
}

function answer(entry, accepted, refused) {
    return entry.data[0] === 'Rejected' ? event(refused, { tone: EventTones.Warn }) : noise(accepted)
}

export function describeEvent(entry) {
    const [first, , third] = entry.data
    switch (`${entry.source} ${entry.event}`) {
        case 'SYS Power on':
            return event(t('events.poweredOn'), { tone: EventTones.Warn })
        case 'SYS OfflineMode':
            return event(t('events.offlineMode'), { tone: EventTones.Warn })
        case 'WI Connected':
            return event(t('events.wifiConnected'), { detail: third ? t('units.valueDbm', { value: third }) : '' })
        case 'WI DisConnected':
            return event(t('events.wifiLost'), { tone: EventTones.Warn })
        case 'WS Connected':
            return event(t('events.cloudConnected'))
        case 'WS DisConnected':
            return event(t('events.cloudDisconnected'), { tone: EventTones.Warn })
        case 'WS Timeout':
            return event(t('events.cloudNoAnswer'), { detail: first, tone: EventTones.Warn })
        case 'TX StatusNotification':
        case 'OFF StatusNotification':
            return plugStatus(entry)
        case 'RX RemoteStartTransaction':
            return event(t('events.startRequested'))
        case 'TX RemoteStartTransaction':
            return answer(entry, t('events.startAccepted'), t('events.startRejected'))
        case 'RX StartTransaction':
            return event(t('events.sessionStarted'), { detail: sessionDetail(third), tone: EventTones.Good })
        case 'RX RemoteStopTransaction':
            return event(t('events.stopRequested'), { detail: sessionDetail(third) })
        case 'TX RemoteStopTransaction':
            return answer(entry, t('events.stopAccepted'), t('events.stopRejected'))
        case 'RX StopTransaction':
            return event(t('events.sessionEnded'), { detail: sessionDetail(third) })
        case 'OFF StopTransaction':
            return event(t('events.sessionEndedOffline'), { detail: sessionDetail(third), tone: EventTones.Warn })
        case 'RX SetChargingProfile':
            return chargingLimit(entry)
        case 'TX SetChargingProfile':
            return answer(entry, t('events.limitAccepted'), t('events.limitRejected'))
        case 'RX ClearChargingProfile':
            return noise(t('events.limitCleared'))
        case 'RX ProcessUpdateFirmware':
            return event(t('events.firmwareUpdateStarted'))
        case 'TX FirmwareStatusNotification':
            return firmwareStep(entry)
        case 'TX MeterValues':
            return noise(t('events.meterReading'), { detail: meterDetail(entry) })
        case 'TX HeartBeat':
            return noise(t('events.heartbeat'))
        case 'RX HeartBeat':
            return noise(t('events.heartbeatAnswered'))
        case 'TX BootNotification':
            return noise(t('events.bootNotification'), { detail: first })
        case 'RX BootNotification':
            return noise(t('events.cloudAnswered', { answer: first || '—' }))
        case 'RX GetConfiguration':
            return noise(t('events.settingsRead'))
        case 'TX GetConfiguration':
            return noise(t('events.settingsSent'))
        case 'RX ChangeConfiguration':
            return noise(t('events.settingChangeRequested'), { detail: first })
        case 'TX ChangeConfiguration':
            return noise(first === 'Accepted' ? t('events.settingChanged') : t('events.settingKept'))
        case 'RX StatusNotification':
        case 'RX MeterValues':
        case 'RX FirmwareStatusNotification':
            return noise(t('events.acknowledged'))
        default:
            return noise(entry.event || t('events.unknown'), {
                detail: [entry.source, ...entry.data.filter(Boolean)].join(' · '),
            })
    }
}

function emptySession(id) {
    return { id, startAt: null, endAt: null, startedBy: null, endedBy: null, stopRequested: false, readings: [] }
}

function collectSessions(rows) {
    const sessions = new Map()
    const sessionFor = (id) => {
        if (!sessions.has(id)) sessions.set(id, emptySession(id))
        return sessions.get(id)
    }
    let remoteStart = null
    for (const entry of rows) {
        const id = entry.data[2]
        const kind = `${entry.source} ${entry.event}`
        if (kind === 'RX RemoteStartTransaction') remoteStart = entry
        else if (kind === 'RX StartTransaction' && id) {
            const session = sessionFor(id)
            const askedAt = timeOf(remoteStart?.at)
            const startedAt = timeOf(entry.at)
            const fromApp = remoteStart !== null && (askedAt === null || startedAt === null || Math.abs(startedAt - askedAt) <= appStartWindowMs)
            session.startAt = entry.at
            session.startedBy = fromApp ? 'app' : 'charger'
            remoteStart = null
        } else if (kind === 'TX MeterValues' && id) sessionFor(id).readings.push(entry)
        else if (kind === 'RX RemoteStopTransaction' && id) sessionFor(id).stopRequested = true
        else if ((kind === 'RX StopTransaction' || kind === 'OFF StopTransaction') && id) {
            const session = sessionFor(id)
            session.endAt = entry.at
            session.endedBy = entry.source === 'OFF' ? 'offline' : session.stopRequested ? 'app' : 'charger'
        }
    }
    return [...sessions.values()]
}

function extreme(readings, read, pick) {
    const values = readings.map(read).filter(isNumber)
    return values.length > 0 ? pick(...values) : null
}

export function formatDayKey(key, now) {
    if (key === unknownDay) return t('events.beforeClockSet')
    const today = new Date(now)
    const day = new Date(`${key}T12:00:00`)
    const daysAgo = Math.round((new Date(today.getFullYear(), today.getMonth(), today.getDate(), 12) - day) / 86_400_000)
    if (daysAgo === 0) return t('time.today')
    if (daysAgo === 1) return t('time.yesterday')
    const withYear = day.getFullYear() !== today.getFullYear()
    const formatKey = `${dateLocale()}:${withYear}`
    let format = dayFormats.get(formatKey)
    if (!format) {
        format = new Intl.DateTimeFormat(dateLocale(), { weekday: 'short', day: 'numeric', month: 'short', ...(withYear ? { year: 'numeric' } : {}) })
        dayFormats.set(formatKey, format)
    }
    return format.format(day)
}

function sessionFacts({ duration, energyWh, peakPower, lowestVoltage, live }) {
    const facts = duration ? [duration] : []
    if (!isNumber(energyWh)) return [...facts, live ? t('events.noEnergyYet') : t('events.noEnergy')]
    if (energyWh < idleEnergyWh) return [...facts, t('events.carDidNotCharge')]
    if (peakPower !== '—') facts.push(t('events.powerUpTo', { value: peakPower }))
    if (lowestVoltage !== '—') facts.push(t('events.voltageDownTo', { value: lowestVoltage }))
    return facts
}

function toSessionView(session, now, { live = false } = {}) {
    const { readings } = session
    const energyWh = extreme(readings, (entry) => entry.energy, Math.max)
    const startMs = timeOf(session.startAt)
    const endMs = live ? now : timeOf(session.endAt)
    const lastReadingAt = readings.at(-1)?.at ?? null
    const duration = startMs !== null && endMs !== null && endMs >= startMs ? formatSpan(endMs - startMs) : ''
    const peakPower = withUnit(extreme(readings, (entry) => entry.power, Math.max), 1, 'units.valueKw')
    const lowestVoltage = withUnit(
        extreme(readings, (entry) => (entry.volts[0] > 0 ? entry.volts[0] : null), Math.min),
        0,
        'units.valueV',
    )
    return {
        id: session.id,
        day: session.startAt ? formatDayKey(session.startAt.slice(0, 10), now) : t('time.unknown'),
        start: clockOf(session.startAt) ?? '—',
        end: live ? t('common.nowLower') : (clockOf(session.endAt) ?? '…'),
        open: session.endedBy === null,
        live,
        duration,
        energyKwh: isNumber(energyWh) ? energyWh / 1000 : null,
        energy: isNumber(energyWh) ? formatNumber(energyWh / 1000, 2) : '—',
        peakPower,
        peakCurrent: withUnit(extreme(readings, (entry) => entry.amps[0], Math.max), 0, 'units.valueA'),
        lowestVoltage,
        facts: sessionFacts({ duration, energyWh, peakPower, lowestVoltage, live }),
        lastReading: session.endedBy === 'offline' && lastReadingAt ? t('events.energyAsOf', { time: clockOf(lastReadingAt) }) : '',
        startedBy: session.startedBy ? t(SessionStarts[session.startedBy]) : t('events.startNotLogged'),
        endedBy: t(SessionEnds[live ? 'live' : (session.endedBy ?? 'open')]),
    }
}

function withUnit(value, digits, template) {
    return isNumber(value) ? t(template, { value: formatNumber(value, digits) }) : '—'
}

function dayKeys(rows) {
    const keys = rows.map((entry) => entry.at?.slice(0, 10) ?? null)
    let next = null
    for (let index = keys.length - 1; index >= 0; index -= 1) {
        if (keys[index] === null) keys[index] = next
        else next = keys[index]
    }
    let previous = unknownDay
    return keys.map((key) => {
        if (key !== null) previous = key
        return key ?? previous
    })
}

function collapse(items) {
    const merged = []
    for (const item of items) {
        const last = merged.at(-1)
        if (last && last.label === item.label && last.detail === item.detail && last.tone === item.tone) {
            last.count += 1
            last.at ??= item.at
            last.lastAt = item.at ?? last.lastAt
        } else merged.push({ ...item, count: 1, lastAt: item.at })
    }
    return merged
}

function toItemView(item) {
    const first = clockOf(item.at)
    const last = clockOf(item.lastAt)
    return {
        time: first ?? '—',
        until: item.count > 1 && last && last !== first ? last : '',
        timeKnown: first !== null,
        label: item.label,
        detail: item.detail,
        tone: item.tone,
        count: item.count,
    }
}

function countRuns(rows, down, up) {
    let runs = 0
    let isDown = false
    for (const entry of rows) {
        const kind = `${entry.source} ${entry.event}`
        if (kind === down && !isDown) {
            runs += 1
            isDown = true
        } else if (kind === up) isDown = false
    }
    return runs
}

function coveredPeriod(rows, now) {
    const known = rows.map((entry) => entry.at).filter(Boolean)
    if (known.length === 0) return ''
    const [from, to] = [known.reduce((low, at) => (at < low ? at : low)), known.reduce((high, at) => (at > high ? at : high))]
    return t('time.range', { from: formatDayKey(from.slice(0, 10), now), to: formatDayKey(to.slice(0, 10), now) })
}

function toPage(days, page, pageSize) {
    const items = days.flatMap((day) => day.items.map((item) => ({ day, item })))
    const size = Number.isFinite(pageSize) && pageSize > 0 ? pageSize : Math.max(1, items.length)
    const count = Math.max(1, Math.ceil(items.length / size))
    const index = Math.min(Math.max(0, Math.trunc(page) || 0), count - 1)
    const start = index * size
    const shown = items.slice(start, start + size)
    const grouped = new Map()
    for (const { day, item } of shown) {
        if (!grouped.has(day)) grouped.set(day, [])
        grouped.get(day).push(item)
    }
    return {
        days: [...grouped].map(([day, dayItems]) => ({ key: day.key, label: day.label, events: day.events, items: dayItems })),
        page: { index, count, total: items.length, from: shown.length > 0 ? start + 1 : 0, to: start + shown.length },
    }
}

export function toEventLog(rows, { filter = EventFilters.Key, now = Date.now(), page = 0, pageSize = eventsPerPage, charging = false } = {}) {
    const entries = Array.isArray(rows) ? rows : []
    const sessions = collectSessions(entries)
    const keys = dayKeys(entries)
    const days = new Map()
    const add = (key, item) => {
        if (!days.has(key)) days.set(key, [])
        days.get(key).push(item)
    }
    let latestMs = null
    entries.forEach((entry, index) => {
        const atMs = timeOf(entry.at)
        if (atMs !== null && latestMs !== null && latestMs - atMs > clockJumpMs) {
            add(keys[index], { ...event(t('events.clockMovedBack', { span: formatSpan(latestMs - atMs) }), { tone: EventTones.Warn }), at: entry.at })
        }
        if (atMs !== null) latestMs = atMs
        const description = describeEvent(entry)
        if (filter === EventFilters.Key && !description.key) return
        add(keys[index], { ...description, at: entry.at })
    })
    const sessionViews = [...sessions].reverse().map((session, index) => toSessionView(session, now, { live: charging && index === 0 && session.endedBy === null }))
    const totalEnergy = sessionViews.reduce((sum, session) => sum + (session.energyKwh ?? 0), 0)
    const allDays = [...days.entries()].reverse().map(([key, items]) => {
        const views = collapse(items).map(toItemView).reverse()
        return { key, label: formatDayKey(key, now), events: views.reduce((sum, item) => sum + item.count, 0), items: views }
    })

    return {
        summary: {
            period: coveredPeriod(entries, now),
            entries: entries.length,
            sessions: sessions.length,
            energy: formatNumber(totalEnergy, 1),
            wifiOutages: countRuns(entries, 'WI DisConnected', 'WI Connected'),
            cloudDrops: countRuns(entries, 'WS DisConnected', 'WS Connected'),
            powerOns: entries.filter((entry) => entry.source === 'SYS' && entry.event === 'Power on').length,
        },
        sessions: sessionViews,
        ...toPage(allDays, page, pageSize),
    }
}
