import { dateLocale, numberLocale, t } from './i18n.js'

export const currency = '₴'

export const ChargerStates = Object.freeze([
    { label: 'state.powerUp', tone: 'idle' },
    { label: 'state.selfTest', tone: 'idle' },
    { label: 'state.standby', tone: 'idle' },
    { label: 'state.carConnected', tone: 'ready' },
    { label: 'common.charging', tone: 'charging' },
    { label: 'state.chargeComplete', tone: 'complete' },
    { label: 'state.disabled', tone: 'paused' },
    { label: 'state.error', tone: 'error' },
])

export const LimitReasons = Object.freeze([
    'limitReason.none',
    'limitReason.user',
    'limitReason.energy',
    'limitReason.time',
    'limitReason.cost',
    'limitReason.schedule1',
    'common.schedule1EnergyCap',
    'limitReason.schedule2',
    'common.schedule2EnergyCap',
    'limitReason.external',
    'limitReason.adaptive',
])

export const ErrorReasons = Object.freeze([
    'fault.none',
    'fault.protectiveEarth',
    'fault.leakageHigh',
    'fault.relay',
    'fault.leakageLow',
    'fault.relayOverheating',
    'fault.plugOverheating',
    'fault.pilot',
    'common.undervoltage',
    'fault.diode',
    'fault.overcurrent',
    'fault.interfaceTimeout',
    'fault.application',
    'fault.gfciTest',
    'fault.overvoltage',
])

export const AdaptiveModes = Object.freeze({
    1: { key: 'voltage', label: 'common.voltage' },
    2: { key: 'auto', label: 'common.auto' },
    3: { key: 'power', label: 'common.power' },
})

export const RateNames = Object.freeze(['rates.primaryRate', 'rates.rate2', 'rates.rate3'])

export const RegistrationStates = Object.freeze([
    'registration.notAttempted',
    'registration.inProgress',
    'registration.registered',
    'registration.wrongSerialLength',
    'registration.noWifi',
    'registration.noDeviceId',
    'registration.alreadyRegistered',
    'registration.serverError',
    'registration.couldNotConnect',
    'registration.detailsUpdated',
])

const errorState = 7
const LimitCodes = Object.freeze({
    User: 1,
    Energy: 2,
    Time: 3,
    Cost: 4,
    Schedule1: 5,
    Schedule1EnergyCap: 6,
    Schedule2: 7,
    Schedule2EnergyCap: 8,
    External: 9,
    Adaptive: 10,
})
const ScheduleLimits = Object.freeze({
    [LimitCodes.Schedule1]: { index: 0, prefix: 'sh1', energyCap: false },
    [LimitCodes.Schedule1EnergyCap]: { index: 0, prefix: 'sh1', energyCap: true },
    [LimitCodes.Schedule2]: { index: 1, prefix: 'sh2', energyCap: false },
    [LimitCodes.Schedule2EnergyCap]: { index: 1, prefix: 'sh2', energyCap: true },
})
const LimitTabs = Object.freeze({
    [LimitCodes.Energy]: 'schedule',
    [LimitCodes.Time]: 'schedule',
    [LimitCodes.Cost]: 'schedule',
    [LimitCodes.Schedule1]: 'schedule',
    [LimitCodes.Schedule1EnergyCap]: 'schedule',
    [LimitCodes.Schedule2]: 'schedule',
    [LimitCodes.Schedule2EnergyCap]: 'schedule',
    [LimitCodes.Adaptive]: 'advanced',
})
const minutesPerDay = 1440
const secondsPerDay = 86_400
const sensorMissingBelow = -50
const liveMatchToleranceSeconds = 180
const recordedEnergyToleranceKwh = 0.01
const unsetTimeLimitFrom = 500_000
const unsetMoneyLimitAbove = 20_000
const lowestMinVoltage = 150
const adaptiveVoltageMargin = 10
const adaptivePowerCapW = 200
const numberFormats = new Map()
const dateFormats = new Map()
const resetDateFormats = new Map()

function isNumber(value) {
    return typeof value === 'number' && Number.isFinite(value)
}

function roundTo(value, digits) {
    return isNumber(value) ? Number(value.toFixed(digits)) : ''
}

function limitOrNull(value, isUnset) {
    return isNumber(value) && !isUnset(value) ? value : null
}

export function adaptiveVoltageFloor(minVoltage) {
    return (isNumber(minVoltage) ? minVoltage : lowestMinVoltage) + adaptiveVoltageMargin
}

function registrationLabel(flag) {
    if (!isNumber(flag)) return '—'
    return flag in RegistrationStates ? t(RegistrationStates[flag]) : t('common.code', { code: flag })
}

function firmwareCheckLabel(status) {
    if (status === 1) return t('firmware.verified')
    if (status === 0) return t('firmware.notVerified')
    return '—'
}

function pad(value) {
    return String(value).padStart(2, '0')
}

export function formatNumber(value, digits) {
    if (!isNumber(value)) return '—'
    const key = `${numberLocale()}:${digits}`
    let format = numberFormats.get(key)
    if (!format) {
        format = new Intl.NumberFormat(numberLocale(), { minimumFractionDigits: digits, maximumFractionDigits: digits })
        numberFormats.set(key, format)
    }
    return format.format(value)
}

export function formatDuration(totalSeconds) {
    if (!isNumber(totalSeconds) || totalSeconds < 0) return '—'
    const seconds = Math.floor(totalSeconds)
    return `${Math.floor(seconds / 3600)}:${pad(Math.floor((seconds % 3600) / 60))}:${pad(seconds % 60)}`
}

export function formatHoursMinutes(totalSeconds) {
    if (!isNumber(totalSeconds) || totalSeconds < 0) return '—'
    const minutes = Math.round(totalSeconds / 60)
    return t('duration.hoursMinutes', { hours: Math.floor(minutes / 60), minutes: pad(minutes % 60) })
}

export function toMinutes(value) {
    if (isNumber(value)) return ((Math.round(value) % minutesPerDay) + minutesPerDay) % minutesPerDay
    const match = typeof value === 'string' ? /^(\d{1,2}):(\d{2})/.exec(value) : null
    return match ? (Number(match[1]) * 60 + Number(match[2])) % minutesPerDay : 0
}

export function formatClock(value) {
    const minutes = toMinutes(value)
    return `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`
}

export function formatWindow(start, stop) {
    const from = toMinutes(start)
    const to = toMinutes(stop)
    return from === to ? t('schedule.noWindow') : `${formatClock(from)} – ${formatClock(to)}`
}

export function splitWindow(start, stop) {
    if (start === stop) return []
    if (start < stop) return [[start, stop]]
    return [
        [start, minutesPerDay],
        [0, stop],
    ]
}

export function signalStrength(rssi) {
    if (!isNumber(rssi)) return { bars: 0, label: 'signal.unknown' }
    if (rssi >= -55) return { bars: 4, label: 'signal.excellent' }
    if (rssi >= -67) return { bars: 3, label: 'signal.good' }
    if (rssi >= -75) return { bars: 2, label: 'signal.fair' }
    if (rssi >= -85) return { bars: 1, label: 'signal.weak' }
    return { bars: 0, label: 'signal.veryWeak' }
}

function sensorReading(value) {
    return isNumber(value) && value >= sensorMissingBelow ? value : null
}

function readTemperature(value) {
    const reading = sensorReading(value)
    return reading === null ? t('common.notAvailable') : formatNumber(reading, 0)
}

export function toSample(raw, time) {
    return {
        t: time,
        power: raw.powerMeas / 1000,
        current: raw.curMeas1,
        voltage: raw.voltMeas1,
        relayTemp: sensorReading(raw.temperature1),
        plugTemp: sensorReading(raw.temperature2),
    }
}

export function nearestSample(samples, time) {
    let nearest
    for (const sample of samples) {
        if (nearest === undefined || Math.abs(sample.t - time) < Math.abs(nearest.t - time)) nearest = sample
    }
    return nearest
}

function timeZoneLabel(offset) {
    if (!isNumber(offset)) return ''
    return offset >= 0 ? `UTC+${offset}` : `UTC−${Math.abs(offset)}`
}

function chargerSecondsOfDay(systemTime) {
    return isNumber(systemTime) ? ((systemTime % secondsPerDay) + secondsPerDay) % secondsPerDay : 0
}

function withUnit(value, digits, template) {
    return t(template, { value: formatNumber(value, digits) })
}

function plugLabel(pilot) {
    if (pilot === 1 || pilot === 2) return t('plug.pluggedIn')
    if (pilot === 0) return t('plug.unplugged')
    return t('plug.unknown')
}

function windowTime({ start, stop }) {
    return start > stop ? t('schedule.overnight', { start: formatClock(start), end: formatClock(stop) }) : formatWindow(start, stop)
}

function describeWindow({ start, stop, enabled, value }) {
    const time = windowTime({ start, stop })
    const state = t(enabled ? 'common.on' : 'common.off')
    return [time, state, value && t('units.valueCurrencyPerKwh', { value })].filter(Boolean).join(' · ')
}

function activeWindows(windows, minute) {
    return windows.filter(({ start, stop }) => splitWindow(start, stop).some(([from, to]) => minute >= from && minute < to))
}

export function describeSchedule(timeline, { clockUnavailable, override, activeRate }) {
    if (clockUnavailable) return { summary: t('schedule.forecastNoClock'), transition: '' }

    const isEnabledWindow = ({ enabled, start, stop }) => enabled && start !== stop
    const schedules = override ? [] : timeline.schedules.filter(isEnabledWindow)
    const rates = timeline.rates.filter(isEnabledWindow)
    const now = timeline.now
    const active = activeWindows(schedules, now)
    const rate = t(RateNames[activeRate])
    const starts = schedules.map(({ start }) => start)
    const boundaries = [...schedules, ...rates].flatMap(({ start, stop }) => [start, stop])
    const until = (minute) => (minute - now + minutesPerDay - 1) % minutesPerDay
    const waiting = active.length === 0 && starts.length > 0
    const next = (waiting ? starts : boundaries).sort((left, right) => until(left) - until(right))[0]
    const nextActive = activeWindows(schedules, next)
    const nextRates = activeWindows(rates, next)
    const overlap = active.length > 1 || nextActive.length > 1 || activeWindows(rates, now).length > 1 || nextRates.length > 1
    const scheduled = active.length > 0
        ? t('schedule.forecastActive', { name: active.map(({ name }) => name).join(', ') })
        : t(waiting ? 'schedule.forecastWaiting' : 'schedule.forecastNoWindows')
    const status = override ? t('schedule.forecastOverride') : scheduled
    const summary = t('schedule.forecastSummary', { status, rate })
    if (overlap) return { summary, transition: t('schedule.forecastOverlap') }
    if (next === undefined) return { summary, transition: '' }

    const nextWindow = nextActive[0]?.name ?? t(schedules.length > 0 ? 'schedule.forecastWaiting' : 'schedule.forecastNoWindows')
    const nextRate = nextRates[0]?.name ?? t('rates.primaryRate')
    const time = next <= now ? t('schedule.tomorrowAt', { time: formatClock(next) }) : formatClock(next)
    return { summary, transition: t(waiting ? 'schedule.forecastOpens' : 'schedule.forecastNext', { time, window: nextWindow, rate: nextRate }) }
}

function formatSpan(totalMinutes) {
    const hours = Math.floor(totalMinutes / 60)
    const minutes = totalMinutes % 60
    if (hours === 0) return t('duration.minutes', { minutes })
    return minutes === 0 ? t('duration.hours', { hours }) : t('duration.hoursMinutes', { hours, minutes })
}

function describeStart(start, now) {
    const wait = formatSpan((start - now + minutesPerDay) % minutesPerDay || minutesPerDay)
    return t(start > now ? 'limitDetail.startsAt' : 'limitDetail.startsTomorrowAt', { time: formatClock(start), wait })
}

function describeScheduleLimit(raw, timeline, clockUnavailable, { index, prefix, energyCap }) {
    const schedule = timeline.schedules[index]
    const name = schedule.name
    const opensNext = clockUnavailable ? [] : [describeStart(schedule.start, timeline.now)]
    if (energyCap) {
        return [t('limitDetail.scheduleEnergyCap', { name, cap: withUnit(raw[`${prefix}EnergyValue`], 1, 'units.valueKwh') }), ...opensNext].join('\n')
    }
    const window = t('limitDetail.scheduleWindow', { name, window: windowTime(schedule) })
    const inside = !clockUnavailable && activeWindows([schedule], timeline.now).length > 0
    if (!inside) return [...opensNext, window].join('\n')
    if (raw[`${prefix}CurrentEnable`] !== 1) return window
    return t('limitDetail.scheduleCap', { name, amps: formatNumber(raw[`${prefix}CurrentValue`], 0), time: formatClock(schedule.stop) })
}

function describeLimit(raw, timeline, clockUnavailable, limits) {
    const code = raw.subState
    if (raw.state === errorState) return ''
    if (code in ScheduleLimits) return describeScheduleLimit(raw, timeline, clockUnavailable, ScheduleLimits[code])
    if (code === LimitCodes.User) {
        return raw.evseEnabled === 1 ? t('limitDetail.paused') : t('limitDetail.userCurrent', { amps: formatNumber(raw.currentSet, 0) })
    }
    if (code === LimitCodes.Energy) return t('limitDetail.energy', { limit: limits.energy })
    if (code === LimitCodes.Time) return t('limitDetail.time', { limit: limits.time })
    if (code === LimitCodes.Cost) return t('limitDetail.cost', { limit: limits.cost })
    if (code === LimitCodes.External) return t('limitDetail.external', { amps: formatNumber(raw.currentSet, 0) })
    if (code === LimitCodes.Adaptive) return t('limitDetail.adaptive')
    return ''
}

function chargingAveragePower(raw, charge) {
    if (!charge) return undefined
    const sessionActive = raw.sessionStarted === 1
    if (charge.active !== sessionActive) return undefined
    const sameSession = sessionActive || (isNumber(raw.sessionEnergy) && Math.abs(charge.energyKwh - raw.sessionEnergy) <= recordedEnergyToleranceKwh)
    return sameSession ? charge.averagePowerKw : undefined
}

export function toView(raw, latestCharge = null) {
    const state = ChargerStates[raw.state] ?? { label: 'state.unknown', tone: 'idle' }
    const reasons = raw.state === errorState ? ErrorReasons : LimitReasons
    const rates = [raw.tarif, raw.tarifAValue, raw.tarifBValue].map((hundredths) => hundredths / 100)
    const activeRate = isNumber(raw.activeTarif) && raw.activeTarif in rates ? raw.activeTarif : 0
    const signal = signalStrength(raw.RSSI)
    const averagePower = chargingAveragePower(raw, latestCharge)
    const adaptive = AdaptiveModes[raw.aiStatus]
    const clockMinutes = Math.floor(chargerSecondsOfDay(raw.systemTime) / 60)
    const timeLimit = limitOrNull(raw.timeLimit, (value) => value >= unsetTimeLimitFrom)
    const moneyLimit = limitOrNull(raw.moneyLimit, (value) => value > unsetMoneyLimitAbove)
    const timeline = {
        now: clockMinutes,
        rates: [
            {
                name: t('rates.rate2'),
                value: formatNumber(rates[1], 2),
                start: toMinutes(raw.tarifAStart),
                stop: toMinutes(raw.tarifAStop),
                enabled: raw.tarifAEnable === 1,
            },
            {
                name: t('rates.rate3'),
                value: formatNumber(rates[2], 2),
                start: toMinutes(raw.tarifBStart),
                stop: toMinutes(raw.tarifBStop),
                enabled: raw.tarifBEnable === 1,
            },
        ],
        schedules: [
            { name: t('schedule.schedule1'), start: toMinutes(raw.sh1Start), stop: toMinutes(raw.sh1Stop), enabled: raw.sh1Enabled === 1 },
            { name: t('schedule.schedule2'), start: toMinutes(raw.sh2Start), stop: toMinutes(raw.sh2Stop), enabled: raw.sh2Enabled === 1 },
        ],
    }
    const clockUnavailable = Boolean(raw.timeMsg) || !isNumber(raw.systemTime) || raw.systemTime <= 0
    const schedule = describeSchedule(timeline, { clockUnavailable, override: raw.suspendLimits === 1, activeRate })
    const detail = raw.subState in reasons ? t(reasons[raw.subState]) : t('common.code', { code: raw.subState })
    const limits = {
        time: timeLimit === null ? t('common.notSet') : formatHoursMinutes(timeLimit),
        energy: withUnit(raw.energyLimit, 1, 'units.valueKwh'),
        cost: moneyLimit === null ? t('common.notSet') : `${formatNumber(moneyLimit, 2)} ${currency}`,
    }
    const waitingForSchedule =
        !['charging', 'error', 'paused'].includes(state.tone) && [LimitCodes.Schedule1, LimitCodes.Schedule2].includes(raw.subState)
    const stateLabel = state.tone === 'paused' && raw.evseEnabled === 1
        ? 'status.paused'
        : waitingForSchedule ? 'status.waiting'
          : raw.state === 2 && raw.pilot === 0 ? 'status.unplugged' : state.label

    return {
        tone: state.tone,
        plugged: raw.pilot === 1 || raw.pilot === 2,
        sessionActive: raw.sessionStarted === 1,
        cloudConnected: raw.ocppconnected === 1,
        signalBars: signal.bars,
        activeRate,
        clockUnavailable,
        firmwareUnverified: raw.verFWStatus === 0,
        externalLimit: raw.state !== errorState && raw.subState === LimitCodes.External,
        limitTab: raw.state === errorState ? '' : (LimitTabs[raw.subState] ?? ''),
        adaptiveMode: adaptive?.key ?? 'off',
        numbers: {
            powerKw: raw.powerMeas / 1000,
            currentA: raw.curMeas1,
            voltageV: raw.voltMeas1,
            limitA: raw.currentSet,
            minA: raw.minCurrent,
            maxA: raw.curDesign,
            adaptiveVoltageMin: adaptiveVoltageFloor(raw.minVoltage),
        },
        text: {
            stateLabel: t(stateLabel, { state: raw.state }),
            detail,
            scheduleSummary: schedule.summary,
            scheduleTransition: schedule.transition,
            limitHint: describeLimit(raw, timeline, clockUnavailable, limits),
            sh1WindowSummary: describeWindow(timeline.schedules[0]),
            sh2WindowSummary: describeWindow(timeline.schedules[1]),
            rate2WindowSummary: describeWindow(timeline.rates[0]),
            rate3WindowSummary: describeWindow(timeline.rates[1]),
            plugLabel: plugLabel(raw.pilot),
            power: formatNumber(raw.powerMeas / 1000, 2),
            current: formatNumber(raw.curMeas1, 1),
            voltage: formatNumber(raw.voltMeas1, 0),
            limit: formatNumber(raw.currentSet, 0),
            minCurrent: formatNumber(raw.minCurrent, 0),
            maxCurrent: formatNumber(raw.curDesign, 0),
            relayTemp: readTemperature(raw.temperature1),
            plugTemp: readTemperature(raw.temperature2),
            earth: raw.ground === 1 ? t('status.earthOk') : t('status.earthMissing'),
            leakage: formatNumber(raw.leakValue, 1),
            sessionTitle: raw.sessionStarted === 1 ? t('session.current') : t('session.last'),
            sessionEnergy: formatNumber(raw.sessionEnergy, 2),
            sessionDuration: formatDuration(raw.sessionTime),
            sessionStart:
                raw.sessionStarted === 1 && isNumber(raw.sessionTime)
                    ? formatClock(Math.floor((chargerSecondsOfDay(raw.systemTime) - raw.sessionTime) / 60))
                    : '—',
            sessionCost: formatNumber(raw.sessionMoney, 2),
            sessionAvgPower: formatNumber(averagePower, 2),
            rateName: t(RateNames[activeRate]),
            rateValue: formatNumber(rates[activeRate], 2),
            rate1: formatNumber(rates[0], 2),
            rate2: formatNumber(rates[1], 2),
            rate3: formatNumber(rates[2], 2),
            rate2Window: formatWindow(raw.tarifAStart, raw.tarifAStop),
            rate3Window: formatWindow(raw.tarifBStart, raw.tarifBStop),
            totalEnergy: formatNumber(raw.totalEnergy, 1),
            counterAEnergy: formatNumber(raw.IEM1, 1),
            counterACost: formatNumber(raw.IEM1_money, 2),
            counterBEnergy: formatNumber(raw.IEM2, 1),
            counterBCost: formatNumber(raw.IEM2_money, 2),
            timeLimit: limits.time,
            energyLimit: limits.energy,
            moneyLimit: limits.cost,
            sh1Current: withUnit(raw.sh1CurrentValue, 0, 'units.valueA'),
            sh1Energy: withUnit(raw.sh1EnergyValue, 1, 'units.valueKwh'),
            sh2Current: withUnit(raw.sh2CurrentValue, 0, 'units.valueA'),
            sh2Energy: withUnit(raw.sh2EnergyValue, 1, 'units.valueKwh'),
            adaptiveStatus: t(adaptive?.label ?? 'common.off'),
            adaptiveVoltage: withUnit(raw.aiVoltage, 0, 'units.valueV'),
            adaptiveCurrent: withUnit(raw.aiModecurrent, 0, 'units.valueA'),
            adaptiveVoltageDrop: `${formatNumber(raw.aiVoltageDrop, 0)} %`,
            adaptivePowerDrop: withUnit(raw.aiPowerDrop, 0, 'units.valueW'),
            adaptivePowerCap: withUnit(adaptivePowerCapW, 0, 'units.valueW'),
            adaptiveVoltageStart: isNumber(raw.aiVoltageStart) && raw.aiVoltageStart > 0 ? withUnit(raw.aiVoltageStart, 0, 'units.valueV') : '—',
            minVoltage: withUnit(raw.minVoltage, 0, 'units.valueV'),
            manufacturer: raw.manufacturer ?? '',
            model: raw.model ?? t('common.charger'),
            serial: raw.serialNum || raw.stationId || '—',
            firmwareMain: raw.verFWMain?.trim() || '—',
            firmwareWifi: raw.verFWWifi?.trim() || '—',
            firmwareChecksum: raw.fwCRC32 || '—',
            firmwareCheck: firmwareCheckLabel(raw.verFWStatus),
            address: raw.STA_IP_Addres || '—',
            signal: t('signal.reading', { label: t(signal.label), rssi: formatNumber(raw.RSSI, 0) }),
            cloud: raw.ocppconnected === 1 ? t('cloud.connected') : t('cloud.notConnected'),
            registration: registrationLabel(raw.SNflag),
            clock: formatClock(clockMinutes),
            timeZone: timeZoneLabel(raw.timeZone),
            battery: formatNumber(raw.vBat, 2),
        },
        controls: {
            charging: raw.evseEnabled === 1 ? 'paused' : 'allowed',
            currentSet: raw.currentSet,
            ignoreLimits: raw.suspendLimits === 1,
            oneCharge: raw.oneCharge === 1,
            timeLimitEnabled: raw.timeLimitS === 1,
            timeLimitHours: timeLimit === null ? '' : Math.floor(timeLimit / 3600),
            timeLimitMinutes: timeLimit === null ? '' : Math.floor((timeLimit % 3600) / 60),
            energyLimitEnabled: raw.energyLimitS === 1,
            energyLimit: roundTo(raw.energyLimit, 1),
            moneyLimitEnabled: raw.moneyLimitS === 1,
            moneyLimit: moneyLimit === null ? '' : roundTo(moneyLimit, 0),
            sh1Enabled: raw.sh1Enabled === 1,
            sh1Start: formatClock(raw.sh1Start),
            sh1Stop: formatClock(raw.sh1Stop),
            sh1CurrentEnabled: raw.sh1CurrentEnable === 1,
            sh1Current: roundTo(raw.sh1CurrentValue, 0),
            sh1EnergyEnabled: raw.sh1EnergyEnable === 1,
            sh1Energy: roundTo(raw.sh1EnergyValue, 1),
            sh2Enabled: raw.sh2Enabled === 1,
            sh2Start: formatClock(raw.sh2Start),
            sh2Stop: formatClock(raw.sh2Stop),
            sh2CurrentEnabled: raw.sh2CurrentEnable === 1,
            sh2Current: roundTo(raw.sh2CurrentValue, 0),
            sh2EnergyEnabled: raw.sh2EnergyEnable === 1,
            sh2Energy: roundTo(raw.sh2EnergyValue, 1),
            rate1: roundTo(rates[0], 2),
            rate2: roundTo(rates[1], 2),
            rate2Enabled: raw.tarifAEnable === 1,
            rate2Start: formatClock(raw.tarifAStart),
            rate2Stop: formatClock(raw.tarifAStop),
            rate3: roundTo(rates[2], 2),
            rate3Enabled: raw.tarifBEnable === 1,
            rate3Start: formatClock(raw.tarifBStart),
            rate3Stop: formatClock(raw.tarifBStop),
            adaptiveEnabled: Boolean(adaptive),
            adaptiveMode: adaptive?.key ?? '',
            adaptiveVoltage: roundTo(raw.aiVoltage, 0),
            minVoltage: isNumber(raw.minVoltage) ? String(raw.minVoltage) : '',
            rotateDisplay: raw.displayOrientation === 1,
            timerType: isNumber(raw.timerType) ? String(raw.timerType) : '',
            chargerLanguage: isNumber(raw.lang) ? String(raw.lang) : '',
            timeZone: isNumber(raw.timeZone) ? String(raw.timeZone) : '',
            cloudEnabled: raw.ocppEnabled === 1,
            cloudOfflineStart: raw.ocppOfflineAva === 1,
        },
        timeline,
    }
}

const timeLimitParts = Object.freeze(['timeLimitHours', 'timeLimitMinutes'])
const minTimeZone = -12
const maxTimeZone = 12

export function toSettingWrite(control, value, siblings = {}) {
    if (timeLimitParts.includes(control)) {
        const parts = { ...siblings, [control]: value }
        const hours = Number(parts.timeLimitHours) || 0
        const minutes = Number(parts.timeLimitMinutes) || 0
        return { name: 'timeLimit', value: hours * 3600 + minutes * 60, shown: { timeLimitHours: hours, timeLimitMinutes: minutes } }
    }
    if (control === 'adaptiveEnabled') {
        if (!value) return { name: 'adaptiveMode', value: 'off', shown: { adaptiveEnabled: false, adaptiveMode: '' } }
        const mode = siblings.adaptiveMode || AdaptiveModes[1].key
        return { name: 'adaptiveMode', value: mode, shown: { adaptiveEnabled: true, adaptiveMode: mode } }
    }
    if (control === 'adaptiveMode') return { name: 'adaptiveMode', value, shown: { adaptiveEnabled: true, adaptiveMode: value } }
    return { name: control, value, shown: { [control]: value } }
}

export function deviceClock(nowMs, offsetMinutes) {
    const zone = -offsetMinutes / 60
    const fitsCharger = Number.isInteger(zone) && zone >= minTimeZone && zone <= maxTimeZone
    return fitsCharger ? { time: Math.round(nowMs / 1000), zone } : { time: Math.round(nowMs / 1000) }
}

export function timeZoneOptions() {
    return Array.from({ length: maxTimeZone - minTimeZone + 1 }, (_, index) => {
        const zone = minTimeZone + index
        return { value: String(zone), label: timeZoneLabel(zone) }
    })
}

export function toScanEntry(network) {
    const signal = signalStrength(network.rssi)
    return { name: network.name, bars: signal.bars, signal: t('signal.reading', { label: t(signal.label), rssi: formatNumber(network.rssi, 0) }) }
}

export function clockDrift(systemTime, nowMs, deviceOffsetMinutes) {
    if (!isNumber(systemTime) || !isNumber(nowMs) || !isNumber(deviceOffsetMinutes)) return null
    return systemTime - (nowMs / 1000 - deviceOffsetMinutes * 60)
}

export function describeClockDrift(driftSeconds, toleranceSeconds = 300) {
    if (!isNumber(driftSeconds) || Math.abs(driftSeconds) < toleranceSeconds) return ''
    const amount = formatSpan(Math.round(Math.abs(driftSeconds) / 60))
    return driftSeconds > 0 ? t('clock.ahead', { amount }) : t('clock.behind', { amount })
}

export function liveSessionStart(raw) {
    if (!raw || raw.sessionStarted !== 1 || !isNumber(raw.sessionTime)) return null
    return (((chargerSecondsOfDay(raw.systemTime) - raw.sessionTime) % secondsPerDay) + secondsPerDay) % secondsPerDay
}

function formatDay(month, day) {
    if (!isNumber(month) || !isNumber(day) || month < 1 || month > 12) return '—'
    const key = dateLocale()
    let format = dateFormats.get(key)
    if (!format) {
        format = new Intl.DateTimeFormat(key, { day: 'numeric', month: 'short' })
        dateFormats.set(key, format)
    }
    return format.format(new Date(2000, month - 1, day))
}

export function describeCounterReset(at, now = Date.now()) {
    if (!isNumber(at)) return ''
    const withYear = new Date(at).getFullYear() !== new Date(now).getFullYear()
    const key = `${dateLocale()}:${withYear}`
    if (!resetDateFormats.has(key)) {
        resetDateFormats.set(key, new Intl.DateTimeFormat(dateLocale(), { day: 'numeric', month: 'short', ...(withYear ? { year: 'numeric' } : {}) }))
    }
    return t('meters.since', { date: resetDateFormats.get(key).format(at) })
}

function circularDistance(first, second) {
    const distance = Math.abs(first - second) % secondsPerDay
    return Math.min(distance, secondsPerDay - distance)
}

export function toSessions(log, { liveStart = null } = {}) {
    if (!Array.isArray(log)) return []
    const largest = Math.max(0, ...log.map((entry) => (isNumber(entry.s_enrg) ? entry.s_enrg : 0)))

    return log.map((entry, index) => {
        const startSeconds = entry.log_hh * 3600 + entry.log_mm * 60 + entry.log_sec
        return {
            date: formatDay(entry.log_mnth, entry.log_dd),
            time: `${pad(entry.log_hh)}:${pad(entry.log_mm)}`,
            duration: formatDuration(entry.s_hh * 3600 + entry.s_mm * 60 + entry.s_sec),
            energyKwh: entry.s_enrg,
            costValue: entry.s_cost,
            energy: formatNumber(entry.s_enrg, 2),
            cost: formatNumber(entry.s_cost, 2),
            share: largest > 0 && isNumber(entry.s_enrg) ? entry.s_enrg / largest : 0,
            live: index === 0 && liveStart !== null && circularDistance(startSeconds, liveStart) <= liveMatchToleranceSeconds,
        }
    })
}

export function summarizeSessions(sessions) {
    const energy = sessions.reduce((sum, session) => sum + (isNumber(session.energyKwh) ? session.energyKwh : 0), 0)
    const cost = sessions.reduce((sum, session) => sum + (isNumber(session.costValue) ? session.costValue : 0), 0)
    return { count: sessions.length, energy: formatNumber(energy, 1), cost: formatNumber(cost, 2) }
}

const networkSlotTitles = Object.freeze(['network.slot1', 'network.slot2', 'network.slot3'])
function passwordField(isSaved, whenMissing) {
    return { value: '', placeholder: isSaved ? t('network.passwordSaved') : t(whenMissing) }
}

function addressField(value, staticIp) {
    return { value, placeholder: staticIp ? t('common.notSet') : 'DHCP' }
}

export function toNetworkView(settings) {
    return {
        unitMac: settings.unitMac || '—',
        fields: {
            stationEnabled: { checked: settings.stationEnabled },
            broadcast: { value: settings.hotspot.broadcast },
            hotspotName: { value: settings.hotspot.name, placeholder: t('network.chargerDefault') },
            hotspotPassword: passwordField(settings.hotspot.passwordSet, 'network.chargerDefault'),
            netmask: { value: settings.addressing.netmask, placeholder: t('network.automatic') },
            dns1: { value: settings.addressing.dns1, placeholder: t('network.automatic') },
            dns2: { value: settings.addressing.dns2, placeholder: t('network.automatic') },
            username: { value: settings.pageAccess.username, placeholder: t('network.noLogin') },
            pagePassword: passwordField(settings.pageAccess.passwordSet, 'network.noPassword'),
        },
        slots: settings.networks.map((network, index) => ({
            title: index in networkSlotTitles ? t(networkSlotTitles[index]) : t('network.slotN', { slot: network.slot }),
            state: network.name ? '' : t('common.notSet'),
            empty: !network.name,
            fields: {
                name: { value: network.name, placeholder: t('common.notSet') },
                password: passwordField(network.passwordSet, 'network.noPassword'),
                autoConnect: { checked: network.autoConnect },
                staticIp: { checked: network.staticIp },
                address: addressField(network.address, network.staticIp),
                gateway: addressField(network.gateway, network.staticIp),
                bindToRouter: { checked: network.bindToRouter },
                routerMac: { value: network.routerMac, placeholder: t('network.anyRouter') },
            },
        })),
    }
}
