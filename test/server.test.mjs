import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, beforeEach, describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'

import { startFakeCharger } from '../tools/fake-charger.mjs'

const serverPath = fileURLToPath(new URL('../server.mjs', import.meta.url))
const login = { user: 'owner', password: 'charger-pass' }

let fake
let dashboard
let baseUrl
let workDir
let envFile

async function startDashboard() {
    const child = spawn(process.execPath, [serverPath], {
        env: {
            ...process.env,
            CHARGER_URL: fake.url,
            CHARGER_USER: login.user,
            CHARGER_PASSWORD: login.password,
            HOST: '127.0.0.1',
            PORT: '0',
            ENV_FILE: envFile,
            DATA_DIR: join(workDir, 'charges'),
            RECORD_INTERVAL_MS: '100',
            LOGIN_CHECK_TIMEOUT_MS: '1500',
        },
        stdio: ['ignore', 'pipe', 'inherit'],
    })
    const url = await new Promise((resolve, reject) => {
        let output = ''
        child.stdout.on('data', (chunk) => {
            output += chunk
            const match = /^\s+(http:\/\/127\.0\.0\.1:\d+)$/m.exec(output)
            if (match) resolve(match[1])
        })
        child.once('exit', (code) => reject(new Error(`The dashboard exited with ${code}: ${output}`)))
    })
    return { child, url }
}

function call(path, { method = 'GET', body, cookie, headers = {} } = {}) {
    return fetch(`${baseUrl}${path}`, {
        method,
        headers: {
            ...(body === undefined ? {} : { 'content-type': 'application/json' }),
            ...(cookie ? { cookie } : {}),
            ...headers,
        },
        body: body === undefined ? undefined : JSON.stringify(body),
    })
}

async function unlock(password = login.password) {
    const response = await call('/api/edit', { method: 'POST', body: { password } })
    const cookie = response.headers.get('set-cookie')?.split(';')[0]
    return { response, cookie }
}

function lastWrites(count) {
    return fake.state.writes.slice(-count)
}

async function waitFor(check, timeoutMs = 4000) {
    const deadline = Date.now() + timeoutMs
    while (!(await check())) {
        if (Date.now() > deadline) throw new Error('The condition never came true.')
        await new Promise((resolve) => setTimeout(resolve, 50))
    }
}

async function statusShows(field, value) {
    await waitFor(async () => (await (await call('/api/status')).json()).data[field] === value)
}

before(async () => {
    workDir = await mkdtemp(join(tmpdir(), 'grizzl-e-dashboard-'))
    envFile = join(workDir, '.env')
    await writeFile(envFile, `CHARGER_URL=http://charger.local\nCHARGER_USER=${login.user}\nCHARGER_PASSWORD=${login.password}\nPORT=8740\n`)
    fake = await startFakeCharger(login)
    dashboard = await startDashboard()
    baseUrl = dashboard.url
})

after(async () => {
    dashboard?.child.kill()
    await fake?.close()
    await rm(workDir, { recursive: true, force: true })
})

beforeEach(() => {
    fake.state.writes.length = 0
})

describe('reading', () => {
    it('passes the live status through', async () => {
        const { data } = await (await call('/api/status')).json()
        assert.equal(data.serialNum, 'EVS-1P0000006037')
    })

    it('never sends a saved password to the browser', async () => {
        const text = await (await call('/api/network')).text()
        assert.ok(!text.includes('home-pass-1'))
        assert.ok(!text.includes('charger-pass'))
    })
})

describe('unlocking', () => {
    it('refuses changes until this device is unlocked', async () => {
        const response = await call('/api/settings', { method: 'POST', body: { name: 'currentSet', value: 16 } })
        assert.equal(response.status, 401)
        assert.equal((await response.json()).error.code, 'locked')
        assert.equal(fake.state.writes.length, 0)
    })

    it('refuses the wrong password and sets no cookie', async () => {
        const { response, cookie } = await unlock('guess')
        assert.equal(response.status, 403)
        assert.equal(cookie, undefined)
    })

    it('unlocks with the charger page password and remembers the device', async () => {
        const { response, cookie } = await unlock()
        assert.equal(response.status, 200)
        assert.match(response.headers.get('set-cookie'), /HttpOnly; SameSite=Strict/)
        assert.deepEqual(await (await call('/api/edit', { cookie })).json(), { unlocked: true })
    })

    it('locks the device again', async () => {
        const { cookie } = await unlock()
        const response = await call('/api/edit', { method: 'DELETE', cookie })
        assert.match(response.headers.get('set-cookie'), /Max-Age=0/)
    })

    for (const { case: name, headers, status } of [
        { case: 'comes from another site', headers: { origin: 'http://elsewhere.example' }, status: 403 },
        { case: 'is not JSON', headers: { 'content-type': 'application/x-www-form-urlencoded' }, status: 415 },
    ]) {
        it(`refuses a change that ${name}`, async () => {
            const { cookie } = await unlock()
            const response = await call('/api/settings', { method: 'POST', body: { name: 'currentSet', value: 16 }, cookie, headers })
            assert.equal(response.status, status)
            assert.equal(fake.state.writes.length, 0)
        })
    }
})

describe('settings', () => {
    let cookie
    before(async () => {
        ;({ cookie } = await unlock())
    })

    for (const { case: name, setting, value, path, sent } of [
        { case: 'the current limit in amps', setting: 'currentSet', value: 16, path: '/pageEvent', sent: 'currentSet=16' },
        { case: 'pausing charging', setting: 'charging', value: 'paused', path: '/pageEvent', sent: 'evseEnabled=1' },
        { case: 'a rate in hundredths', setting: 'rate2', value: 4.32, path: '/pageEvent', sent: 'tarifAValue=432' },
        { case: 'the energy limit in watt-hours', setting: 'energyLimit', value: 12.5, path: '/pageEvent', sent: 'energyLimit=12500' },
        { case: 'a schedule start in minutes', setting: 'sh1Start', value: '23:30', path: '/pageEvent', sent: 'sh1Start=1410' },
        { case: 'turning adaptive mode off', setting: 'adaptiveMode', value: 'off', path: '/pageEvent', sent: 'aiMode=0' },
        { case: 'the cloud switch', setting: 'cloudEnabled', value: false, path: '/ocppEvent', sent: 'ocppEnabled=0' },
    ]) {
        it(`sends ${name} the way the charger page does`, async () => {
            const response = await call('/api/settings', { method: 'POST', body: { name: setting, value }, cookie })
            assert.equal(response.status, 200)
            const [write] = lastWrites(1)
            assert.equal(write.path, path)
            assert.equal(write.body, sent)
            assert.equal(write.pageEvent, sent.split('=')[0])
            assert.ok(write.headerNames.includes('pageEvent'))
        })
    }

    it('shows the new value on the next read instead of a cached one', async () => {
        await call('/api/status')
        await call('/api/settings', { method: 'POST', body: { name: 'currentSet', value: 20 }, cookie })
        const { data } = await (await call('/api/status')).json()
        assert.equal(data.currentSet, 20)
    })

    for (const { case: name, setting, value } of [
        { case: 'a current above the charger maximum', setting: 'currentSet', value: 40 },
        { case: 'a time that does not exist', setting: 'sh1Start', value: '24:00' },
        { case: 'a switch sent as a number', setting: 'oneCharge', value: 1 },
        { case: 'a setting the charger does not have', setting: 'wifiPassword', value: 'x' },
    ]) {
        it(`refuses ${name} without writing`, async () => {
            const response = await call('/api/settings', { method: 'POST', body: { name: setting, value }, cookie })
            assert.equal(response.status, 400)
            assert.equal((await response.json()).error.code, 'invalid_value')
            assert.equal(fake.state.writes.length, 0)
        })
    }
})

describe('what the charger answers', () => {
    let cookie
    before(async () => {
        ;({ cookie } = await unlock())
    })

    it('reports a setting the charger refused instead of calling it saved', async () => {
        fake.state.refuseNext = 'ILLEGAL_CMD'
        const response = await call('/api/settings', { method: 'POST', body: { name: 'currentSet', value: 12 }, cookie })
        assert.equal(response.status, 422)
        assert.deepEqual((await response.json()).error, { code: 'charger_refused', message: 'ILLEGAL_CMD' })
    })

    it('reports Wi-Fi settings the charger refused', async () => {
        fake.state.refuseNext = 'content too long'
        const change = {
            stationEnabled: true,
            networks: [
                { name: 'Home', password: null, autoConnect: true, staticIp: false, address: '', gateway: '', bindToRouter: false, routerMac: '' },
                { name: '', password: null, autoConnect: false, staticIp: false, address: '', gateway: '', bindToRouter: false, routerMac: '' },
                { name: '', password: null, autoConnect: false, staticIp: false, address: '', gateway: '', bindToRouter: false, routerMac: '' },
            ],
            addressing: { netmask: '', dns1: '', dns2: '' },
        }
        const response = await call('/api/network/station', { method: 'POST', body: change, cookie })
        assert.equal(response.status, 422)
        assert.equal((await response.json()).error.message, 'content too long')
    })

    it('talks to the charger one request at a time', async () => {
        fake.state.delayMs = 40
        fake.state.maxInFlight = 0
        try {
            await call('/api/settings', { method: 'POST', body: { name: 'oneCharge', value: false }, cookie })
            await Promise.all([
                call('/api/status'),
                call('/api/sessions'),
                call('/api/network'),
                call('/api/events'),
                call('/api/settings', { method: 'POST', body: { name: 'oneCharge', value: true }, cookie }),
            ])
        } finally {
            fake.state.delayMs = 0
        }
        assert.equal(fake.state.maxInFlight, 1)
    })

    for (const { case: name, minVoltage, value, status } of [
        { case: 'below the minimum voltage plus 10 V', minVoltage: 180, value: 185, status: 400 },
        { case: 'at the minimum voltage plus 10 V', minVoltage: 180, value: 190, status: 200 },
        { case: 'as low as a lower minimum voltage allows', minVoltage: 150, value: 160, status: 200 },
        { case: 'above 220 V', minVoltage: 150, value: 221, status: 400 },
    ]) {
        it(`${status === 200 ? 'takes' : 'refuses'} an undervoltage threshold ${name}`, async () => {
            fake.state.main.minVoltage = minVoltage
            await statusShows('minVoltage', minVoltage)
            const response = await call('/api/settings', { method: 'POST', body: { name: 'adaptiveVoltage', value }, cookie })
            assert.equal(response.status, status)
        })
    }
})

describe('while the cloud sets the current', () => {
    let cookie
    before(async () => {
        ;({ cookie } = await unlock())
        Object.assign(fake.state.main, { state: 2, subState: 9 })
        await statusShows('subState', 9)
    })
    after(async () => {
        fake.state.main.subState = 0
        await statusShows('subState', 0)
    })

    it('refuses a current change the charger would ignore, without writing', async () => {
        const response = await call('/api/settings', { method: 'POST', body: { name: 'currentSet', value: 16 }, cookie })
        assert.equal(response.status, 409)
        assert.equal((await response.json()).error.code, 'external_limit')
        assert.equal(fake.state.writes.length, 0)
    })

    it('still takes other settings', async () => {
        const response = await call('/api/settings', { method: 'POST', body: { name: 'oneCharge', value: false }, cookie })
        assert.equal(response.status, 200)
    })
})

describe('recorded charges', () => {
    const listed = async () => (await (await call('/api/charges')).json()).data

    it('records the charge in progress and closes it when the session ends', async () => {
        fake.state.main.sessionStarted = 1
        await waitFor(async () => (await listed()).some((charge) => charge.active))
        const [going] = await listed()
        assert.equal(going.energyKwh, 2.886)

        fake.state.main.sessionStarted = 0
        await waitFor(async () => (await listed())[0].active === false)
        const detail = await (await call(`/api/charge?id=${going.id}`)).json()
        assert.equal(detail.data.id, going.id)
        assert.ok(detail.data.chart.length > 0)
        assert.equal(detail.data.cost, 12.48)
    })

    it('answers 404 for a charge it never recorded', async () => {
        const response = await call('/api/charge?id=..%2F.env')
        assert.equal(response.status, 404)
    })
})

describe('event log', () => {
    it('reads the charger event log as rows', async () => {
        const { data } = await (await call('/api/events')).json()
        assert.equal(data.length, 414)
        assert.deepEqual(
            data.find((entry) => entry.source === 'TX' && entry.event === 'MeterValues'),
            {
                at: '2026-12-09T00:42:12',
                source: 'TX',
                event: 'MeterValues',
                connector: '1',
                data: ['', '', '8457104'],
                volts: [204, 0, 0],
                amps: [32.69, 0, 0],
                power: 6.67,
                energy: 144,
            },
        )
        assert.equal(data.find((entry) => entry.event === 'Power on').at, null)
    })

    it('offers the raw log as a CSV download', async () => {
        const response = await call('/api/events.csv')
        assert.equal(response.headers.get('content-type'), 'text/csv; charset=utf-8')
        assert.match(response.headers.get('content-disposition'), /^attachment; filename="grizzl-e-events-\d{4}-\d{2}-\d{2}\.csv"$/)
        assert.ok((await response.text()).startsWith('TS,Src,Evt,'))
    })

    it('only ever reads the log', async () => {
        await call('/api/events')
        await call('/api/events.csv')
        assert.deepEqual(fake.state.writes, [])
    })
})

describe('actions', () => {
    let cookie
    before(async () => {
        ;({ cookie } = await unlock())
    })

    it('resets a counter with the same request the charger page sends', async () => {
        await call('/api/actions', { method: 'POST', body: { name: 'resetCounterA' }, cookie })
        assert.deepEqual(
            lastWrites(1).map((write) => write.body),
            ['rstEM1=undefined'],
        )
        assert.equal(fake.state.main.IEM1, 0)
    })

    it('sets the time zone before the clock', async () => {
        await call('/api/actions', { method: 'POST', body: { name: 'syncClock', value: { time: 1_800_000_000, zone: 2 } }, cookie })
        assert.deepEqual(
            lastWrites(2).map((write) => write.body),
            ['timeZone=2', 'systemTime=1800000000'],
        )
    })
})

describe('network', () => {
    let cookie
    before(async () => {
        ;({ cookie } = await unlock())
    })

    function stationChange(overrides = {}) {
        return {
            stationEnabled: true,
            networks: [
                { name: "Zhuravlov's residence", password: null, autoConnect: true, staticIp: false, address: '', gateway: '', bindToRouter: false, routerMac: '' },
                { name: 'Country_House', password: null, autoConnect: true, staticIp: false, address: '', gateway: '', bindToRouter: false, routerMac: '50:88:11:b3:44:8a' },
                { name: 'Garage', password: 'garage-pass', autoConnect: false, staticIp: true, address: '192.168.1.80', gateway: '192.168.1.1', bindToRouter: false, routerMac: '' },
            ],
            addressing: { netmask: '255.255.255.0', dns1: '', dns2: '' },
            ...overrides,
        }
    }

    it('saves Wi-Fi with every saved password kept and the new one added', async () => {
        const response = await call('/api/network/station', { method: 'POST', body: stationChange(), cookie })
        assert.equal(response.status, 200)
        const [write] = lastWrites(1)
        assert.equal(write.path, '/config')
        const form = new URLSearchParams(write.body)
        assert.equal(form.get('ssidPassword'), 'home-pass-1')
        assert.equal(form.get('ssidPassword2'), 'country pass 2')
        assert.equal(form.get('ssidName3'), 'Garage')
        assert.equal(form.get('ssidPassword3'), 'garage-pass')
        assert.equal(form.get('stat_ip_s3'), '1')
        assert.equal(form.get('stat_sn'), '255.255.255.0')
        assert.equal(form.get('WifiMode'), '3')
        assert.ok(write.body.includes("ssidName=Zhuravlov's%20residence"))
    })

    for (const { case: name, change } of [
        { case: 'a static address without a gateway', change: stationChange({ networks: stationChange().networks.with(2, { ...stationChange().networks[2], gateway: '' }) }) },
        { case: 'a Wi-Fi password under 8 characters', change: stationChange({ networks: stationChange().networks.with(2, { ...stationChange().networks[2], password: 'short' }) }) },
        { case: 'Wi-Fi turned on with no network named', change: stationChange({ networks: stationChange().networks.map((network) => ({ ...network, name: '' })) }) },
    ]) {
        it(`refuses ${name}`, async () => {
            const response = await call('/api/network/station', { method: 'POST', body: change, cookie })
            assert.equal(response.status, 400)
            assert.equal(fake.state.writes.length, 0)
        })
    }

    it('changes only when the hotspot is on when that is all that changed', async () => {
        await call('/api/network/hotspot', { method: 'POST', body: { broadcast: 1, name: '', password: null }, cookie })
        assert.deepEqual(
            fake.state.writes.map((write) => write.body),
            ['broadcastMode=1'],
        )
    })

    it('renames the hotspot and keeps its password', async () => {
        fake.state.init.ssidPasswordAP = 'hotspot-pass'
        await call('/api/network/hotspot', { method: 'POST', body: { broadcast: 1, name: 'Grizzl-E', password: null }, cookie })
        const [write] = lastWrites(1)
        assert.equal(write.path, '/configAP')
        assert.equal(write.body, 'ssidNameAP=Grizzl-E&ssidPasswordAP=hotspot-pass&ssidPasswordAPConf=hotspot-pass')
    })

    it('lists scanned networks once each, strongest first', async () => {
        const { networks } = await (await call('/api/network/scan', { method: 'POST', body: {}, cookie })).json()
        assert.deepEqual(
            networks.map((network) => network.name),
            ['Home', 'Garage', 'Neighbour Wi-Fi'],
        )
    })
})

describe('page login', () => {
    it('switches to the new login, saves it to .env and keeps the device unlocked', async () => {
        const { cookie } = await unlock()
        const response = await call('/api/network/page-access', { method: 'POST', body: { username: 'owner', password: 'new-pass-9' }, cookie })
        assert.equal(response.status, 200)
        assert.deepEqual(fake.state.login, { user: 'owner', password: 'new-pass-9' })

        const env = await readFile(envFile, 'utf8')
        assert.match(env, /^CHARGER_PASSWORD=new-pass-9$/m)
        assert.match(env, /^PORT=8740$/m)

        const status = await call('/api/status')
        assert.equal(status.status, 200)

        const renewed = response.headers.get('set-cookie').split(';')[0]
        assert.deepEqual(await (await call('/api/edit', { cookie: renewed })).json(), { unlocked: true })
        assert.deepEqual(await (await call('/api/edit', { cookie })).json(), { unlocked: false })

        login.password = 'new-pass-9'
    })

    it('refuses a login the dashboard could not write back to .env', async () => {
        const { cookie } = await unlock()
        const response = await call('/api/network/page-access', { method: 'POST', body: { username: 'owner', password: 'has space' }, cookie })
        assert.equal(response.status, 400)
        assert.equal(fake.state.writes.length, 0)
    })
})
