import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'

const fixtureText = (name) => readFileSync(new URL(`../test/fixtures/${name}`, import.meta.url), 'utf8')
const fixture = (name) => JSON.parse(fixtureText(name))

const knownFields = new Set([
    ...['currentSet', 'evseEnabled', 'oneCharge', 'chargeNow', 'suspendLimits', 'aiMode', 'aiVoltage', 'minVoltage', 'broadcastMode'],
    ...['timeLimitS', 'timeLimit', 'energyLimitS', 'energyLimit', 'moneyLimitS', 'moneyLimit'],
    ...['tarif', 'tarifAEnable', 'tarifAValue', 'tarifAStart', 'tarifAStop', 'tarifBEnable', 'tarifBValue', 'tarifBStart', 'tarifBStop'],
    ...['sh1', 'sh2'].flatMap((schedule) => ['Enabled', 'Start', 'Stop', 'CurrentEnable', 'CurrentValue', 'EnergyEnable', 'EnergyValue'].map((field) => `${schedule}${field}`)),
    ...['displayOrientation', 'timerType', 'lang', 'systemTime', 'timeZone', 'rstEM1', 'rstEM2', 'factoryReset', 'ocppEnabled', 'ocppOfflineAva'],
])

const scanResults = Object.freeze([
    { name: 'Home', rssi: -48, mac: '9C:53:22:10:AA:01' },
    { name: 'Garage', rssi: -71, mac: '9C:53:22:10:AA:02' },
    { name: 'Home', rssi: -63, mac: '9C:53:22:10:AA:03' },
    { name: 'Neighbour%20Wi-Fi', rssi: -86, mac: '04:D9:F5:00:11:22' },
])

const readers = Object.freeze({
    '/main': (state) => state.main,
    '/init': (state) => state.init,
    '/get_logResult': (state) => state.sessions,
    '/scanResult': () => scanResults,
})

const textReaders = Object.freeze({
    '/getLogData': (state) => state.eventLog,
})

function applyPageEvent(state, field, value) {
    const number = Number(value)
    const { main, init } = state
    if (field === 'energyLimit') main.energyLimit = number / 1000
    else if (field === 'aiMode') main.aiStatus = number
    else if (field === 'systemTime') main.systemTime = number + main.timeZone * 3600
    else if (field === 'broadcastMode') init.broadcastMode = number
    else if (field === 'rstEM1') Object.assign(main, { IEM1: 0, IEM1_money: 0 })
    else if (field === 'rstEM2') Object.assign(main, { IEM2: 0, IEM2_money: 0 })
    else if (field === 'factoryReset') state.factoryReset = true
    else if (field === 'chargeNow') {
        for (const key of ['suspendLimits', 'oneCharge', 'timeLimitS', 'energyLimitS', 'moneyLimitS', 'evseEnabled', 'sh1Enabled', 'sh2Enabled']) main[key] = 0
    } else if (field === 'lang') {
        main.lang = number
        init.lang = number
    } else main[field] = number
}

function applyForm(target, form, keys) {
    for (const key of keys) if (form.has(key)) target[key] = encodeURIComponent(form.get(key))
}

export async function startFakeCharger({ user = 'owner', password = 'charger-pass', port = 0, onStatusRead } = {}) {
    const state = {
        main: { ...fixture('main.json'), scanComplete: 0 },
        init: { ...fixture('init.json'), httpUsername: user, httpPassword: password },
        sessions: fixture('sessions.json'),
        eventLog: fixtureText('events.csv'),
        login: { user, password },
        writes: [],
        factoryReset: false,
        refuseNext: undefined,
        delayMs: 0,
        inFlight: 0,
        maxInFlight: 0,
    }

    const server = createServer((request, response) => {
        state.inFlight += 1
        state.maxInFlight = Math.max(state.maxInFlight, state.inFlight)
        response.on('close', () => (state.inFlight -= 1))
        const chunks = []
        request.on('data', (chunk) => chunks.push(chunk))
        request.on('end', () => setTimeout(() => respond(request, response, chunks), state.delayMs))
    })

    function respond(request, response, chunks) {
        const expected = `Basic ${Buffer.from(`${state.login.user}:${state.login.password}`).toString('base64')}`
        if (request.headers.authorization !== expected) {
            response.writeHead(401, { 'WWW-Authenticate': 'Basic realm="charger"' })
            return response.end()
        }

        const body = Buffer.concat(chunks).toString('utf8')
        const headerNames = request.rawHeaders.filter((_, index) => index % 2 === 0)
        const read = readers[request.url]
        if (read) {
            if (request.url === '/main') onStatusRead?.(state.main)
            response.writeHead(200, { 'content-type': 'application/json' })
            return response.end(JSON.stringify(read(state)))
        }
        const readText = textReaders[request.url]
        if (readText) {
            response.writeHead(200, { 'content-type': 'text/plain' })
            return response.end(readText(state))
        }

        state.writes.push({ path: request.url, pageEvent: request.headers.pageevent, headerNames, body })
        const answer = (text) => {
            response.writeHead(200, { 'content-type': 'text/plain' })
            response.end(text)
        }
        if (state.refuseNext !== undefined) {
            const refusal = state.refuseNext
            state.refuseNext = undefined
            return answer(refusal)
        }
        const form = new URLSearchParams(body)
        if (request.url === '/pageEvent' || request.url === '/ocppEvent') {
            const [[field, value]] = form
            if (!knownFields.has(field)) return answer('ILLEGAL_CMD')
            applyPageEvent(state, field, value)
            return answer('OK')
        } else if (request.url === '/config') {
            applyForm(state.init, form, [...form.keys()].filter((key) => key !== 'stat_sn'))
            if (form.has('stat_sn')) state.init.stat_nm = encodeURIComponent(form.get('stat_sn'))
        } else if (request.url === '/configAP') {
            applyForm(state.init, form, ['ssidNameAP', 'ssidPasswordAP'])
        } else if (request.url === '/configHttp') {
            state.login = { user: form.get('httpUsername'), password: form.get('httpPassword') }
            applyForm(state.init, form, ['httpUsername', 'httpPassword'])
        } else if (request.url === '/scan') {
            state.main.scanComplete = 0
            setTimeout(() => (state.main.scanComplete = 1), 300)
        } else {
            response.writeHead(404)
            return response.end()
        }
        response.writeHead(200, { 'content-type': 'text/plain' })
        response.end('')
    }

    await once(server.listen(port, '127.0.0.1'), 'listening')
    return {
        url: `http://127.0.0.1:${server.address().port}`,
        state,
        close: () => new Promise((resolve) => server.close(resolve)),
    }
}

if (import.meta.url === `file://${process.argv[1]}`) {
    const fake = await startFakeCharger({ port: Number(process.env.PORT || 0) })
    console.log(`Fake charger at ${fake.url} (login owner / charger-pass)`)
}
