import { once } from 'node:events'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createApp } from '../src/app.mjs'
import { loadConfig } from '../src/config.mjs'
import { chargeIdFor } from '../src/models/charge.model.mjs'
import { ChargeRepository } from '../src/repositories/charge.repository.mjs'
import { openDatabase } from '../src/repositories/database.mjs'
import { startFakeCharger } from './fake-charger.mjs'

const user = 'owner'
const password = 'charger-pass'
const secondMs = 1000
const hourMs = 3_600_000
const minuteMs = 60_000
const host = '127.0.0.1'

function seedCharges(dbFile, now) {
    const database = openDatabase(dbFile)
    try {
        const charges = new ChargeRepository(database)
        for (const { hoursAgo, firstSample } of [{ hoursAgo: 24, firstSample: 0 }, { hoursAgo: 48, firstSample: 2 }]) {
            const startedAt = now - hoursAgo * hourMs
            const sampleInterval = 5 * minuteMs
            const id = chargeIdFor(startedAt)
            charges.create({ id, startedAt, recordedFrom: startedAt + firstSample * sampleInterval })
            for (const [index, amps] of [8, 12, 16, 16, 13, 10, 7].entries()) {
                if (index < firstSample) continue
                const energy = index * 0.24
                charges.addSample(id, {
                    t: startedAt + index * sampleInterval,
                    v: 228 + index % 3,
                    a: amps,
                    kw: amps * 0.23,
                    kwh: energy,
                    cost: energy * 4.32,
                    relay: 21 + index,
                    plug: 18 + index,
                    rate: 0,
                    price: 4.32,
                })
            }
            charges.finish(id, startedAt + 6 * sampleInterval)
        }
    } finally {
        database.close()
    }
}

function inWindow(minute, start, end) {
    if (start === end) return false
    return start < end ? minute >= start && minute < end : minute >= start || minute < end
}

function updateReadings(main, seconds) {
    main.systemTime += seconds
    const minute = ((Math.floor(main.systemTime / 60) % 1440) + 1440) % 1440
    const schedules = ['sh1', 'sh2'].filter((key) => main[`${key}Enabled`] === 1)
    const window = schedules.find((key) => inWindow(minute, main[`${key}Start`], main[`${key}Stop`]))
    const waiting = main.suspendLimits !== 1 && schedules.length > 0 && !window
    const paused = main.evseEnabled === 1
    const enabled = !paused && !waiting
    const tariffs = ['tarifA', 'tarifB']
    main.activeTarif = tariffs.findIndex((key) => main[`${key}Enable`] === 1 && inWindow(minute, main[`${key}Start`], main[`${key}Stop`])) + 1
    const rate = [main.tarif, main.tarifAValue, main.tarifBValue][main.activeTarif] / 100
    const limit = window && main.suspendLimits !== 1 && main[`${window}CurrentEnable`] === 1
        ? Math.min(main.currentSet, main[`${window}CurrentValue`])
        : main.currentSet
    main.state = paused ? 6 : enabled ? 4 : 3
    main.subState = paused ? 1 : waiting ? (schedules[0] === 'sh1' ? 5 : 7) : 0
    main.voltMeas1 = 229 + Math.round(Math.sin(main.systemTime / 15) * 3)
    main.curMeas1 = enabled ? limit : 0
    main.powerMeas = main.voltMeas1 * main.curMeas1
    main.sessionTime += seconds
    const energy = (main.powerMeas * seconds) / (1000 * 3600)
    main.sessionEnergy += energy
    main.totalEnergy += energy
    main.sessionMoney += energy * rate
    for (const counter of ['IEM1', 'IEM2']) {
        main[counter] += energy
        main[`${counter}_money`] += energy * rate
    }
}

const demoPort = Number(process.env.DEMO_PORT ?? 8752)
if (!Number.isInteger(demoPort) || demoPort < 0 || demoPort > 65535) throw new Error('DEMO_PORT must be a port from 0 to 65535.')

const directory = await mkdtemp(join(tmpdir(), 'grizzl-e-demo-'))
const configFiles = { db: join(directory, 'charges.db'), env: join(directory, '.env') }
const resources = {}

try {
    await writeFile(configFiles.env, `CHARGER_USER=${user}\nCHARGER_PASSWORD=${password}\n`, { mode: 0o600 })
    seedCharges(configFiles.db, Date.now())
    resources.fake = await startFakeCharger({ user, password, onStatusRead: (main) => updateReadings(main, 0) })
    const main = resources.fake.state.main
    const now = new Date()
    main.timeZone = Math.round(-now.getTimezoneOffset() / 60)
    main.systemTime = Math.floor(now.getTime() / secondMs) + main.timeZone * 3600
    main.lang = 1
    main.suspendLimits = 0
    updateReadings(main, 0)

    const config = loadConfig({
        CHARGER_URL: resources.fake.url,
        CHARGER_USER: user,
        CHARGER_PASSWORD: password,
        ENV_FILE: configFiles.env,
        DB_FILE: configFiles.db,
        RECORD_INTERVAL_MS: String(2 * secondMs),
    })
    const app = createApp(config, { demo: true })
    resources.recorder = app.recorder
    await app.recorder.tick()
    resources.server = createServer(app.requestListener)
    await once(resources.server.listen(demoPort, host), 'listening')
    resources.telemetry = setInterval(() => updateReadings(main, 1), secondMs)
    app.recorder.start()
    console.log(`Grizzl-E demo running at http://${host}:${resources.server.address().port}`)

    const stop = () => resources.server.close()
    process.once('SIGINT', stop)
    process.once('SIGTERM', stop)
    await once(resources.server, 'close')
} finally {
    clearInterval(resources.telemetry)
    resources.recorder?.stop()
    await resources.fake?.close()
    await rm(directory, { recursive: true, force: true })
}
