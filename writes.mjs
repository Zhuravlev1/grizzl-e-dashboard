import { BroadcastModes, stationSlots, text, WifiModes } from './network.mjs'

export class InvalidWrite extends Error {}

export const Replies = Object.freeze({ Ok: 'ok', Empty: 'empty', Any: 'any' })

const PageEvent = '/pageEvent'
const OcppEvent = '/ocppEvent'
const earliestClock = Date.UTC(2024, 0, 1) / 1000
const latestClock = Date.UTC(2100, 0, 1) / 1000
const minVoltageSteps = Object.freeze([150, 155, 160, 165, 170, 175, 180, 200])
const ipv4 = /^(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)$/
const macAddress = /^[0-9A-Fa-f]{2}(?:[:-][0-9A-Fa-f]{2}){5}$/
const wifiPassword = /^[\x20-\x7e]{8,63}$/
const loginText = /^[\x21\x25\x26\x28-\x5b\x5d-\x5f\x61-\x7e]*$/
const controlCharacter = /\p{Cc}/u
const maxNameBytes = 32
const maxLoginLength = 32
const adaptiveVoltageCeiling = 220
const adaptiveVoltageMargin = 10

const isNumber = (value) => typeof value === 'number' && Number.isFinite(value)
const flag = (value) => (typeof value === 'boolean' ? (value ? '1' : '0') : undefined)
const integer = (min, max) => (value) => (Number.isInteger(value) && value >= min && value <= max ? String(value) : undefined)
const scaled = (min, max, scale) => (value) => (isNumber(value) && value >= min && value <= max ? String(Math.round(value * scale)) : undefined)
const tenths = (min, max) => (value) => (isNumber(value) && value >= min && value <= max ? String(Math.round(value * 10) / 10) : undefined)
const oneOf = (options) => (value) => (typeof value === 'string' && Object.hasOwn(options, value) ? String(options[value]) : undefined)
const listed = (values) => (value) => (values.includes(value) ? String(value) : undefined)

export function adaptiveVoltageRange(minVoltage) {
    const lowest = isNumber(minVoltage) ? minVoltage : minVoltageSteps[0]
    return { min: lowest + adaptiveVoltageMargin, max: adaptiveVoltageCeiling }
}

function adaptiveVoltage(value, context) {
    const { min, max } = adaptiveVoltageRange(context.minVoltage)
    return integer(min, max)(value)
}

function clockMinutes(value) {
    const match = typeof value === 'string' ? /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value) : null
    return match ? String(Number(match[1]) * 60 + Number(match[2])) : undefined
}

const setting = (field, encode, path = PageEvent) => Object.freeze({ field, encode, path })

export const Settings = Object.freeze({
    charging: setting('evseEnabled', oneOf({ allowed: 0, paused: 1 })),
    currentSet: setting('currentSet', integer(6, 32)),
    ignoreLimits: setting('suspendLimits', flag),
    oneCharge: setting('oneCharge', flag),
    timeLimitEnabled: setting('timeLimitS', flag),
    timeLimit: setting('timeLimit', integer(0, 86_399)),
    energyLimitEnabled: setting('energyLimitS', flag),
    energyLimit: setting('energyLimit', scaled(0, 200, 1000)),
    moneyLimitEnabled: setting('moneyLimitS', flag),
    moneyLimit: setting('moneyLimit', integer(0, 2000)),
    sh1Enabled: setting('sh1Enabled', flag),
    sh1Start: setting('sh1Start', clockMinutes),
    sh1Stop: setting('sh1Stop', clockMinutes),
    sh1CurrentEnabled: setting('sh1CurrentEnable', flag),
    sh1Current: setting('sh1CurrentValue', integer(6, 32)),
    sh1EnergyEnabled: setting('sh1EnergyEnable', flag),
    sh1Energy: setting('sh1EnergyValue', tenths(0, 200)),
    sh2Enabled: setting('sh2Enabled', flag),
    sh2Start: setting('sh2Start', clockMinutes),
    sh2Stop: setting('sh2Stop', clockMinutes),
    sh2CurrentEnabled: setting('sh2CurrentEnable', flag),
    sh2Current: setting('sh2CurrentValue', integer(6, 32)),
    sh2EnergyEnabled: setting('sh2EnergyEnable', flag),
    sh2Energy: setting('sh2EnergyValue', tenths(0, 200)),
    rate1: setting('tarif', scaled(0, 9999.99, 100)),
    rate2: setting('tarifAValue', scaled(0, 9999.99, 100)),
    rate2Enabled: setting('tarifAEnable', flag),
    rate2Start: setting('tarifAStart', clockMinutes),
    rate2Stop: setting('tarifAStop', clockMinutes),
    rate3: setting('tarifBValue', scaled(0, 9999.99, 100)),
    rate3Enabled: setting('tarifBEnable', flag),
    rate3Start: setting('tarifBStart', clockMinutes),
    rate3Stop: setting('tarifBStop', clockMinutes),
    adaptiveMode: setting('aiMode', oneOf({ off: 0, voltage: 1, auto: 2, power: 3 })),
    adaptiveVoltage: setting('aiVoltage', adaptiveVoltage),
    minVoltage: setting('minVoltage', listed(minVoltageSteps)),
    rotateDisplay: setting('displayOrientation', flag),
    timerType: setting('timerType', oneOf({ 0: 0, 1: 1, 2: 2 })),
    chargerLanguage: setting('lang', oneOf({ 0: 0, 1: 1, 2: 2, 3: 3 })),
    timeZone: setting('timeZone', integer(-12, 12)),
    cloudEnabled: setting('ocppEnabled', flag, OcppEvent),
    cloudOfflineStart: setting('ocppOfflineAva', flag, OcppEvent),
})

function pageEvent(field, value, path = PageEvent) {
    return { path, headers: { pageEvent: field }, body: `${field}=${value}`, reply: Replies.Ok }
}

function form(pairs) {
    return pairs.map(([key, value]) => `${key}=${typeof value === 'string' ? encodeURIComponent(value) : value}`).join('&')
}

export function settingWrite(name, value, context = {}) {
    if (typeof name !== 'string' || !Object.hasOwn(Settings, name)) throw new InvalidWrite(`There is no setting called ${name}.`)
    const { field, encode, path } = Settings[name]
    const encoded = encode(value, context)
    if (encoded === undefined) throw new InvalidWrite(`${name} cannot be set to ${JSON.stringify(value)}.`)
    return pageEvent(field, encoded, path)
}

function clockWrites(value) {
    const time = value?.time
    if (!Number.isInteger(time) || time < earliestClock || time > latestClock) throw new InvalidWrite('The clock needs a Unix time in seconds.')
    const zone = value.zone === undefined ? [] : [settingWrite('timeZone', value.zone)]
    return [...zone, pageEvent('systemTime', String(time))]
}

const Actions = Object.freeze({
    syncClock: clockWrites,
    chargeNow: () => [pageEvent('chargeNow', '0')],
    resetCounterA: () => [pageEvent('rstEM1', 'undefined')],
    resetCounterB: () => [pageEvent('rstEM2', 'undefined')],
    factoryReset: () => [pageEvent('factoryReset', 'undefined')],
})

export function actionWrites(name, value) {
    if (typeof name !== 'string' || !Object.hasOwn(Actions, name)) throw new InvalidWrite(`There is no action called ${name}.`)
    return Actions[name](value)
}

function requireObject(value, what) {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new InvalidWrite(`${what} is missing.`)
    return value
}

function requireBoolean(value, what) {
    if (typeof value !== 'boolean') throw new InvalidWrite(`${what} must be on or off.`)
    return value
}

function networkName(value, what) {
    if (typeof value !== 'string' || controlCharacter.test(value)) throw new InvalidWrite(`${what} must be plain text.`)
    if (new TextEncoder().encode(value).length > maxNameBytes) throw new InvalidWrite(`${what} is longer than ${maxNameBytes} bytes.`)
    return value
}

function newWifiPassword(value, what) {
    if (value === null || value === undefined || value === '') return null
    if (typeof value !== 'string' || !wifiPassword.test(value)) throw new InvalidWrite(`${what} must be 8 to 63 plain characters.`)
    return value
}

function optionalMatch(value, pattern, what, required) {
    if (typeof value !== 'string') throw new InvalidWrite(`${what} must be text.`)
    const trimmed = value.trim()
    if (trimmed === '' && required) throw new InvalidWrite(`${what} is needed.`)
    if (trimmed !== '' && !pattern.test(trimmed)) throw new InvalidWrite(`${what} is not valid.`)
    return trimmed
}

export function stationConfig(init, change) {
    requireObject(change, 'The Wi-Fi settings')
    const stationEnabled = requireBoolean(change.stationEnabled, 'Connect to Wi-Fi')
    if (!Array.isArray(change.networks) || change.networks.length !== stationSlots.length) {
        throw new InvalidWrite(`Send all ${stationSlots.length} Wi-Fi networks.`)
    }

    const networks = change.networks.map((network, index) => {
        const what = `Wi-Fi ${index + 1}`
        const suffix = stationSlots[index]
        requireObject(network, what)
        const name = networkName(network.name, `${what} name`)
        const password = newWifiPassword(network.password, `${what} password`)
        const staticIp = requireBoolean(network.staticIp, `${what} static IP`)
        const bindToRouter = requireBoolean(network.bindToRouter, `${what} router binding`)
        return {
            name,
            password: name === '' ? '' : (password ?? text(init[`ssidPassword${suffix}`])),
            autoConnect: requireBoolean(network.autoConnect, `${what} auto-connect`),
            staticIp,
            address: optionalMatch(network.address, ipv4, `${what} address`, name !== '' && staticIp),
            gateway: optionalMatch(network.gateway, ipv4, `${what} gateway`, name !== '' && staticIp),
            bindToRouter,
            routerMac: optionalMatch(network.routerMac, macAddress, `${what} router MAC`, name !== '' && bindToRouter),
        }
    })

    if (stationEnabled && networks.every((network) => network.name === '')) throw new InvalidWrite('Name at least one Wi-Fi network to connect to.')

    const addressing = requireObject(change.addressing, 'The static IP settings')
    const usesStaticIp = networks.some((network) => network.name !== '' && network.staticIp)
    const netmask = optionalMatch(addressing.netmask, ipv4, 'Subnet mask', usesStaticIp)
    const dns1 = optionalMatch(addressing.dns1, ipv4, 'Main DNS', false)
    const dns2 = optionalMatch(addressing.dns2, ipv4, 'Backup DNS', false)

    const each = (key, read) => networks.map((network, index) => [`${key}${stationSlots[index]}`, read(network)])
    return {
        path: '/config',
        body: form([
            ...networks.flatMap((network, index) => [
                [`ssidName${stationSlots[index]}`, network.name],
                [`ssidPassword${stationSlots[index]}`, network.password],
            ]),
            ['WifiMode', stationEnabled ? WifiModes.HotspotAndStation : WifiModes.HotspotOnly],
            ...each('mac_bind', (network) => (network.bindToRouter ? 1 : 0)),
            ...each('STA_MAC', (network) => network.routerMac),
            ...each('auto_conn', (network) => (network.autoConnect ? 1 : 0)),
            ...each('stat_ip_s', (network) => (network.staticIp ? 1 : 0)),
            ...each('stat_ip', (network) => network.address),
            ...each('stat_gw', (network) => network.gateway),
            ['stat_sn', netmask],
            ['dns1', dns1],
            ['dns2', dns2],
        ]),
        reply: Replies.Empty,
    }
}

export function hotspotWrites(init, change) {
    requireObject(change, 'The hotspot settings')
    if (!Object.values(BroadcastModes).includes(change.broadcast)) throw new InvalidWrite('Choose when the hotspot is on.')
    const name = networkName(change.name, 'Hotspot name')
    const password = newWifiPassword(change.password, 'Hotspot password')

    const writes = []
    if (change.broadcast !== Number(init.broadcastMode)) writes.push(pageEvent('broadcastMode', String(change.broadcast)))
    if (name !== text(init.ssidNameAP) || password !== null) {
        const kept = password ?? text(init.ssidPasswordAP)
        writes.push({
            path: '/configAP',
            body: form([
                ['ssidNameAP', name],
                ['ssidPasswordAP', kept],
                ['ssidPasswordAPConf', kept],
            ]),
            reply: Replies.Empty,
        })
    }
    return writes
}

function loginField(value, what) {
    if (typeof value !== 'string' || value.length > maxLoginLength || !loginText.test(value)) {
        throw new InvalidWrite(`${what} must be up to ${maxLoginLength} letters, digits or symbols, without spaces, quotes, # $ or \\.`)
    }
    return value
}

export function pageAccessConfig(init, change) {
    requireObject(change, 'The page login')
    const username = loginField(change.username, 'Username')
    const typed = change.password === null || change.password === undefined || change.password === '' ? null : loginField(change.password, 'Password')
    if (username === '' && typed !== null) throw new InvalidWrite('A password needs a username.')
    const password = username === '' ? '' : (typed ?? text(init.httpPassword))

    return {
        write: {
            path: '/configHttp',
            body: form([
                ['httpUsername', username],
                ['httpPassword', password],
                ['httpPasswordConf', password],
            ]),
            reply: Replies.Empty,
        },
        credentials: { user: username, password },
    }
}
