import { dateLocale, numberLocale, t } from './i18n.js'

export const currency = '₴'

export const ChargerStates = Object.freeze([
    { label: 'Power up', tone: 'idle' },
    { label: 'Self-test', tone: 'idle' },
    { label: 'Standby', tone: 'idle' },
    { label: 'Car connected', tone: 'ready' },
    { label: 'Charging', tone: 'charging' },
    { label: 'Charge complete', tone: 'complete' },
    { label: 'Disabled', tone: 'paused' },
    { label: 'Error', tone: 'error' },
])

export const LimitReasons = Object.freeze([
    'No limits',
    'Limited by user',
    'Limited by energy',
    'Limited by time',
    'Limited by cost',
    'Limited by schedule 1',
    'Schedule 1 energy cap',
    'Limited by schedule 2',
    'Schedule 2 energy cap',
    'External limit',
    'Limited by adaptive mode',
])

export const ErrorReasons = Object.freeze([
    'No error',
    'Protective earth fault',
    'Leakage high',
    'Relay fault',
    'Leakage low',
    'Relay overheating',
    'Plug overheating',
    'Pilot fault',
    'Undervoltage',
    'Diode fault',
    'Overcurrent',
    'Interface timeout',
    'Application error',
    'GFCI test failed',
    'Overvoltage',
])

export const AdaptiveModes = Object.freeze({
    1: { key: 'voltage', label: 'Voltage' },
    2: { key: 'auto', label: 'Auto' },
    3: { key: 'power', label: 'Power' },
})

export const RateNames = Object.freeze(['Primary rate', 'Rate 2', 'Rate 3'])

export const RegistrationStates = Object.freeze([
    'Not attempted',
    'In progress',
    'Registered',
    'Failed: wrong serial length',
    'Failed: no Wi-Fi',
    'Failed: no device ID received',
    'Failed: serial already registered',
    'Failed: server error',
    'Failed: could not connect',
    'Registered, details updated',
])

const errorState = 7
const externalLimitCode = 9
const minutesPerDay = 1440
const secondsPerDay = 86_400
const sensorMissingBelow = -50
const liveMatchToleranceSeconds = 180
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
    return flag in RegistrationStates ? t(RegistrationStates[flag]) : t('Code {code}', { code: flag })
}

function firmwareCheckLabel(status) {
    if (status === 1) return t('Verified')
    if (status === 0) return t('Not verified')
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
    return t('{hours} h {minutes} min', { hours: Math.floor(minutes / 60), minutes: pad(minutes % 60) })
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
    return from === to ? t('No window set') : `${formatClock(from)} – ${formatClock(to)}`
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
    if (!isNumber(rssi)) return { bars: 0, label: 'Unknown' }
    if (rssi >= -55) return { bars: 4, label: 'Excellent' }
    if (rssi >= -67) return { bars: 3, label: 'Good' }
    if (rssi >= -75) return { bars: 2, label: 'Fair' }
    if (rssi >= -85) return { bars: 1, label: 'Weak' }
    return { bars: 0, label: 'Very weak' }
}

function sensorReading(value) {
    return isNumber(value) && value >= sensorMissingBelow ? value : null
}

function readTemperature(value) {
    const reading = sensorReading(value)
    return reading === null ? t('N/A') : formatNumber(reading, 0)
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

function withUnit(value, digits, unit) {
    return t(`{value} ${unit}`, { value: formatNumber(value, digits) })
}

function plugLabel(pilot) {
    if (pilot === 1 || pilot === 2) return t('Car plugged in')
    if (pilot === 0) return t('No car plugged in')
    return t('Plug state unknown')
}

export function toView(raw) {
    const state = ChargerStates[raw.state] ?? { label: 'Unknown state {state}', tone: 'idle' }
    const reasons = raw.state === errorState ? ErrorReasons : LimitReasons
    const rates = [raw.tarif, raw.tarifAValue, raw.tarifBValue].map((hundredths) => hundredths / 100)
    const activeRate = isNumber(raw.activeTarif) && raw.activeTarif in rates ? raw.activeTarif : 0
    const signal = signalStrength(raw.RSSI)
    const sessionHours = raw.sessionTime / 3600
    const averagePower = sessionHours >= 1 / 60 ? raw.sessionEnergy / sessionHours : undefined
    const adaptive = AdaptiveModes[raw.aiStatus]
    const clockMinutes = Math.floor(chargerSecondsOfDay(raw.systemTime) / 60)
    const timeLimit = limitOrNull(raw.timeLimit, (value) => value >= unsetTimeLimitFrom)
    const moneyLimit = limitOrNull(raw.moneyLimit, (value) => value > unsetMoneyLimitAbove)

    return {
        tone: state.tone,
        plugged: raw.pilot === 1 || raw.pilot === 2,
        sessionActive: raw.sessionStarted === 1,
        cloudConnected: raw.ocppconnected === 1,
        signalBars: signal.bars,
        activeRate,
        clockUnavailable: Boolean(raw.timeMsg),
        firmwareUnverified: raw.verFWStatus === 0,
        externalLimit: raw.state !== errorState && raw.subState === externalLimitCode,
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
            stateLabel: t(state.label, { state: raw.state }),
            detail: raw.subState in reasons ? t(reasons[raw.subState]) : t('Code {code}', { code: raw.subState }),
            plugLabel: plugLabel(raw.pilot),
            power: formatNumber(raw.powerMeas / 1000, 2),
            current: formatNumber(raw.curMeas1, 1),
            voltage: formatNumber(raw.voltMeas1, 0),
            limit: formatNumber(raw.currentSet, 0),
            minCurrent: formatNumber(raw.minCurrent, 0),
            maxCurrent: formatNumber(raw.curDesign, 0),
            relayTemp: readTemperature(raw.temperature1),
            plugTemp: readTemperature(raw.temperature2),
            earth: raw.ground === 1 ? t('OK') : t('Not detected'),
            leakage: formatNumber(raw.leakValue, 1),
            sessionTitle: raw.sessionStarted === 1 ? t('This session') : t('Last session'),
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
            timeLimit: timeLimit === null ? t('Not set') : formatHoursMinutes(timeLimit),
            energyLimit: withUnit(raw.energyLimit, 1, 'kWh'),
            moneyLimit: moneyLimit === null ? t('Not set') : `${formatNumber(moneyLimit, 2)} ${currency}`,
            sh1Current: withUnit(raw.sh1CurrentValue, 0, 'A'),
            sh1Energy: withUnit(raw.sh1EnergyValue, 1, 'kWh'),
            sh2Current: withUnit(raw.sh2CurrentValue, 0, 'A'),
            sh2Energy: withUnit(raw.sh2EnergyValue, 1, 'kWh'),
            adaptiveStatus: t(adaptive?.label ?? 'Off'),
            adaptiveVoltage: withUnit(raw.aiVoltage, 0, 'V'),
            adaptiveCurrent: withUnit(raw.aiModecurrent, 0, 'A'),
            adaptiveVoltageDrop: `${formatNumber(raw.aiVoltageDrop, 0)} %`,
            adaptivePowerDrop: withUnit(raw.aiPowerDrop, 0, 'W'),
            adaptivePowerCap: withUnit(adaptivePowerCapW, 0, 'W'),
            adaptiveVoltageStart: isNumber(raw.aiVoltageStart) && raw.aiVoltageStart > 0 ? withUnit(raw.aiVoltageStart, 0, 'V') : '—',
            minVoltage: withUnit(raw.minVoltage, 0, 'V'),
            manufacturer: raw.manufacturer ?? '',
            model: raw.model ?? t('Charger'),
            serial: raw.serialNum || raw.stationId || '—',
            firmwareMain: raw.verFWMain?.trim() || '—',
            firmwareWifi: raw.verFWWifi?.trim() || '—',
            firmwareChecksum: raw.fwCRC32 || '—',
            firmwareCheck: firmwareCheckLabel(raw.verFWStatus),
            address: raw.STA_IP_Addres || '—',
            signal: t('{label} · {rssi} dBm', { label: t(signal.label), rssi: formatNumber(raw.RSSI, 0) }),
            cloud: raw.ocppconnected === 1 ? t('Connected') : t('Not connected'),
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
        timeline: {
            now: clockMinutes,
            rates: [
                {
                    name: t('Rate 2'),
                    value: formatNumber(rates[1], 2),
                    start: toMinutes(raw.tarifAStart),
                    stop: toMinutes(raw.tarifAStop),
                    enabled: raw.tarifAEnable === 1,
                },
                {
                    name: t('Rate 3'),
                    value: formatNumber(rates[2], 2),
                    start: toMinutes(raw.tarifBStart),
                    stop: toMinutes(raw.tarifBStop),
                    enabled: raw.tarifBEnable === 1,
                },
            ],
            schedules: [
                { name: t('Schedule 1'), start: toMinutes(raw.sh1Start), stop: toMinutes(raw.sh1Stop), enabled: raw.sh1Enabled === 1 },
                { name: t('Schedule 2'), start: toMinutes(raw.sh2Start), stop: toMinutes(raw.sh2Stop), enabled: raw.sh2Enabled === 1 },
            ],
        },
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
    return { name: network.name, bars: signal.bars, signal: t('{label} · {rssi} dBm', { label: t(signal.label), rssi: formatNumber(network.rssi, 0) }) }
}

export function clockDrift(systemTime, nowMs, deviceOffsetMinutes) {
    if (!isNumber(systemTime) || !isNumber(nowMs) || !isNumber(deviceOffsetMinutes)) return null
    return systemTime - (nowMs / 1000 - deviceOffsetMinutes * 60)
}

export function describeClockDrift(driftSeconds, toleranceSeconds = 300) {
    if (!isNumber(driftSeconds) || Math.abs(driftSeconds) < toleranceSeconds) return ''
    const minutes = Math.round(Math.abs(driftSeconds) / 60)
    const hours = Math.floor(minutes / 60)
    const rest = minutes % 60
    const amount =
        hours === 0 ? t('{minutes} min', { minutes: rest }) : rest === 0 ? t('{hours} h', { hours }) : t('{hours} h {minutes} min', { hours, minutes: rest })
    return driftSeconds > 0 ? t('{amount} ahead of this device', { amount }) : t('{amount} behind this device', { amount })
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
    return t('since {date}', { date: resetDateFormats.get(key).format(at) })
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

const networkSlotTitles = Object.freeze(['Primary Wi-Fi', 'Second Wi-Fi', 'Third Wi-Fi'])
function passwordField(isSaved, whenMissing) {
    return { value: '', placeholder: isSaved ? t('•••••••• saved') : t(whenMissing) }
}

function addressField(value, staticIp) {
    return { value, placeholder: staticIp ? t('Not set') : 'DHCP' }
}

export function toNetworkView(settings) {
    return {
        unitMac: settings.unitMac || '—',
        fields: {
            stationEnabled: { checked: settings.stationEnabled },
            broadcast: { value: settings.hotspot.broadcast },
            hotspotName: { value: settings.hotspot.name, placeholder: t('Charger default') },
            hotspotPassword: passwordField(settings.hotspot.passwordSet, 'Charger default'),
            netmask: { value: settings.addressing.netmask, placeholder: t('Automatic') },
            dns1: { value: settings.addressing.dns1, placeholder: t('Automatic') },
            dns2: { value: settings.addressing.dns2, placeholder: t('Automatic') },
            username: { value: settings.pageAccess.username, placeholder: t('No login') },
            pagePassword: passwordField(settings.pageAccess.passwordSet, 'No password'),
        },
        slots: settings.networks.map((network, index) => ({
            title: index in networkSlotTitles ? t(networkSlotTitles[index]) : t('Wi-Fi {slot}', { slot: network.slot }),
            state: network.name ? '' : t('Not set'),
            empty: !network.name,
            fields: {
                name: { value: network.name, placeholder: t('Not set') },
                password: passwordField(network.passwordSet, 'No password'),
                autoConnect: { checked: network.autoConnect },
                staticIp: { checked: network.staticIp },
                address: addressField(network.address, network.staticIp),
                gateway: addressField(network.gateway, network.staticIp),
                bindToRouter: { checked: network.bindToRouter },
                routerMac: { value: network.routerMac, placeholder: t('Any router') },
            },
        })),
    }
}
