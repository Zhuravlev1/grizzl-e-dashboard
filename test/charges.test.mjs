import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, describe, it } from 'node:test'

import { chargeIdFor, createChargeStore, createRecorder, summarizeCharge, toChargeSample } from '../charges.mjs'

const minute = 60_000
const nightStart = Date.parse('2026-12-09T23:00:00+02:00')

function raw(overrides = {}) {
    return {
        sessionStarted: 1,
        sessionTime: 0,
        sessionEnergy: 0,
        sessionMoney: 0,
        voltMeas1: 210,
        curMeas1: 32,
        powerMeas: 6700,
        temperature1: 30,
        temperature2: 20,
        tarif: 432,
        tarifAValue: 216,
        tarifBValue: 100,
        activeTarif: 0,
        ...overrides,
    }
}

function sample(minutes, overrides) {
    return toChargeSample(raw(overrides), nightStart - 20 * minute + minutes * minute)
}

describe('summarizeCharge', () => {
    const startedAt = nightStart - 20 * minute
    const records = [
        { type: 'start', startedAt, recordedFrom: startedAt },
        sample(0, { sessionEnergy: 0, sessionMoney: 0, voltMeas1: 214, curMeas1: 0, powerMeas: 0 }),
        sample(10, { sessionEnergy: 1, sessionMoney: 4.32, voltMeas1: 205, curMeas1: 32 }),
        sample(20, { sessionEnergy: 2, sessionMoney: 8.64, voltMeas1: 200, curMeas1: 33, temperature1: 36 }),
        sample(30, { sessionEnergy: 3, sessionMoney: 10.8, voltMeas1: 190, curMeas1: 32, powerMeas: 7070, activeTarif: 1 }),
        sample(40, { sessionEnergy: 4, sessionMoney: 12.96, voltMeas1: 182, curMeas1: 0, powerMeas: 0, activeTarif: 1 }),
        { type: 'end', endedAt: startedAt + 45 * minute },
    ]
    const summary = summarizeCharge('a', records)

    it('splits the energy and cost by the rate the charger applied', () => {
        assert.deepEqual(summary.byRate, [
            { rate: 0, price: 4.32, kwh: 2, cost: 8.64 },
            { rate: 1, price: 2.16, kwh: 2, cost: 4.32 },
        ])
        assert.equal(summary.cost, 12.96)
        assert.equal(summary.energyKwh, 4)
    })

    it('counts the charging time apart from the time plugged in', () => {
        assert.equal(summary.sessionSeconds, 45 * 60)
        assert.equal(summary.chargingSeconds, 20 * 60)
    })

    it('reads current and voltage while charging, and the peaks', () => {
        assert.deepEqual(
            {
                averageCurrent: summary.averageCurrent,
                minVoltage: summary.minVoltage,
                maxVoltage: summary.maxVoltage,
                averageVoltage: summary.averageVoltage,
                maxPower: summary.maxPower,
                maxTemperature: summary.maxTemperature,
            },
            { averageCurrent: 32.33, minVoltage: 190, maxVoltage: 205, averageVoltage: 198.3, maxPower: 7.07, maxTemperature: 36 },
        )
    })

    it('keeps what happened before the dashboard saw the charge apart', () => {
        const late = summarizeCharge('b', [{ type: 'start', startedAt, recordedFrom: startedAt + 30 * minute }, ...records.slice(4)])
        assert.equal(late.partial, true)
        assert.deepEqual(late.byRate[0], { rate: null, price: null, kwh: 3, cost: 10.8 })
    })

    it('says a charge with no end is still going', () => {
        const going = summarizeCharge('c', records.slice(0, -1))
        assert.equal(going.active, true)
        assert.equal(going.endedAt, null)
    })
})

describe('createRecorder', () => {
    let dir
    let store
    let clock
    let feed

    before(async () => {
        dir = await mkdtemp(join(tmpdir(), 'grizzl-e-charges-'))
    })
    after(async () => {
        await rm(dir, { recursive: true, force: true })
    })

    function recorder() {
        return createRecorder({ store, read: async () => ({ data: feed }), intervalMs: 10_000, now: () => clock })
    }

    it('records a charge from its start to its end', async () => {
        store = createChargeStore(join(dir, 'one'))
        const recording = recorder()
        clock = Date.parse('2026-12-09T23:40:00+02:00')
        feed = raw({ sessionStarted: 0 })
        await recording.tick()
        assert.deepEqual(await store.ids(), [])

        feed = raw({ sessionTime: 5, sessionEnergy: 0.01 })
        clock += 10_000
        await recording.tick()
        feed = raw({ sessionTime: 15, sessionEnergy: 0.03, sessionMoney: 0.13 })
        clock += 10_000
        await recording.tick()
        feed = raw({ sessionStarted: 0, sessionTime: 18, sessionEnergy: 0.035, sessionMoney: 0.15, curMeas1: 0 })
        clock += 10_000
        await recording.tick()

        const [charge] = await store.list()
        assert.equal(charge.id, chargeIdFor(Date.parse('2026-12-09T23:40:05+02:00')))
        assert.equal(charge.active, false)
        assert.equal(charge.energyKwh, 0.035)
        assert.equal(charge.cost, 0.15)
    })

    it('starts a new charge when the charger starts a new session between two looks', async () => {
        store = createChargeStore(join(dir, 'two'))
        const recording = recorder()
        clock = Date.parse('2026-12-10T10:00:00+02:00')
        feed = raw({ sessionTime: 600, sessionEnergy: 1 })
        await recording.tick()
        clock += 10_000
        feed = raw({ sessionTime: 3, sessionEnergy: 0 })
        await recording.tick()
        const listed = await store.list()
        assert.equal(listed.length, 2)
        assert.equal(listed[0].active, true)
        assert.equal(listed[1].active, false)
    })

    it('carries on the same charge after the dashboard restarts', async () => {
        store = createChargeStore(join(dir, 'three'))
        clock = Date.parse('2026-12-11T01:00:00+02:00')
        feed = raw({ sessionTime: 60, sessionEnergy: 0.1 })
        await recorder().tick()
        clock += 5 * minute
        feed = raw({ sessionTime: 360, sessionEnergy: 0.6 })
        await recorder().tick()
        const listed = await store.list()
        assert.equal(listed.length, 1)
        assert.equal(listed[0].samples, 2)
    })

    it('closes a charge it lost track of while it was not running', async () => {
        store = createChargeStore(join(dir, 'four'))
        clock = Date.parse('2026-12-12T01:00:00+02:00')
        feed = raw({ sessionTime: 60, sessionEnergy: 0.1 })
        await recorder().tick()
        clock += 6 * 60 * minute
        feed = raw({ sessionStarted: 0 })
        await recorder().tick()
        const [charge] = await store.list()
        assert.equal(charge.active, false)
        assert.equal(charge.endedAt, Date.parse('2026-12-12T01:00:00+02:00'))
    })

    it('refuses an id that is not a recorded charge', async () => {
        assert.equal(await store.detail('../../.env'), null)
        assert.equal(await store.detail('2026-01-01T00-00-00-000Z'), null)
    })
})
