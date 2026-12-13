import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, afterEach, before, describe, it } from 'node:test'

import { chargeChart, filterCharges } from '../public/charges.js'
import { chargeIdFor, summarizeCharge, toChargeSample } from '../src/models/charge.model.mjs'
import { ChargeRepository } from '../src/repositories/charge.repository.mjs'
import { openDatabase } from '../src/repositories/database.mjs'
import { ChargeRecorder } from '../src/services/charge-recorder.service.mjs'
import { ChargeService } from '../src/services/charge.service.mjs'

const minute = 60_000
const nightStart = Date.parse('2026-12-09T23:00:00+02:00')

describe('charge date filter', () => {
    it('includes both local date endpoints and leaves unknown totals unknown', () => {
        const before = { startedAt: new Date(2026, 11, 12, 23, 59).getTime(), energyKwh: 10, cost: 20 }
        const first = { startedAt: new Date(2026, 11, 13).getTime(), energyKwh: 0, cost: null }
        const last = { startedAt: new Date(2026, 11, 14, 23, 59).getTime(), energyKwh: 2.5, cost: null }
        const after = { startedAt: new Date(2026, 11, 15).getTime(), energyKwh: 10, cost: 20 }

        assert.deepEqual(filterCharges([before, first, last, after], '2026-12-13', '2026-12-14'), {
            rows: [first, last],
            energy: 2.5,
            cost: null,
        })
    })
})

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
    const charge = { id: 'a', startedAt, recordedFrom: startedAt, endedAt: startedAt + 45 * minute }
    const samples = [
        sample(0, { sessionEnergy: 0, sessionMoney: 0, voltMeas1: 214, curMeas1: 0, powerMeas: 0 }),
        sample(10, { sessionEnergy: 1, sessionMoney: 4.32, voltMeas1: 205, curMeas1: 32 }),
        sample(20, { sessionEnergy: 2, sessionMoney: 8.64, voltMeas1: 200, curMeas1: 33, temperature1: 36 }),
        sample(30, { sessionEnergy: 3, sessionMoney: 10.8, voltMeas1: 190, curMeas1: 32, powerMeas: 7070, activeTarif: 1 }),
        sample(40, { sessionEnergy: 4, sessionMoney: 12.96, voltMeas1: 182, curMeas1: 0, powerMeas: 0, activeTarif: 1 }),
    ]
    const summary = summarizeCharge(charge, samples)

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
        const late = summarizeCharge({ ...charge, recordedFrom: startedAt + 30 * minute }, samples.slice(3))
        assert.equal(late.partial, true)
        assert.deepEqual(late.byRate[0], { rate: null, price: null, kwh: 3, cost: 10.8 })
    })

    it('says a charge with no end is still going', () => {
        const going = summarizeCharge({ ...charge, endedAt: null }, samples)
        assert.equal(going.active, true)
        assert.equal(going.endedAt, null)
    })
})

describe('ChargeRecorder', () => {
    let dir
    let database
    let chargeRepository
    let charges
    let clock
    let feed

    before(async () => {
        dir = await mkdtemp(join(tmpdir(), 'grizzl-e-charges-'))
    })
    afterEach(() => {
        database?.close()
        database = undefined
    })
    after(async () => {
        await rm(dir, { recursive: true, force: true })
    })

    function recorder() {
        return new ChargeRecorder({ chargeRepository, read: async () => ({ data: feed }), intervalMs: 10_000, now: () => clock })
    }

    function reopen(name) {
        database?.close()
        database = openDatabase(join(dir, name))
        chargeRepository = new ChargeRepository(database)
        charges = new ChargeService({ chargeRepository })
    }

    it('records a charge from its start to its end', async () => {
        reopen('one.db')
        const recording = recorder()
        clock = Date.parse('2026-12-09T23:40:00+02:00')
        feed = raw({ sessionStarted: 0 })
        await recording.tick()
        assert.deepEqual(charges.list(), [])

        feed = raw({ sessionTime: 5, sessionEnergy: 0.01 })
        clock += 10_000
        await recording.tick()
        feed = raw({ sessionTime: 15, sessionEnergy: 0.03, sessionMoney: 0.13 })
        clock += 10_000
        await recording.tick()
        feed = raw({ sessionStarted: 0, sessionTime: 18, sessionEnergy: 0.035, sessionMoney: 0.15, curMeas1: 0 })
        clock += 10_000
        await recording.tick()

        const [charge] = charges.list()
        assert.equal(charge.id, chargeIdFor(Date.parse('2026-12-09T23:40:05+02:00')))
        assert.equal(charge.active, false)
        assert.equal(charge.energyKwh, 0.035)
        assert.equal(charge.cost, 0.15)
        assert.equal(charges.detail(charge.id).samples, 3)
    })

    it('starts a new charge when the charger starts a new session between two looks', async () => {
        reopen('two.db')
        const recording = recorder()
        clock = Date.parse('2026-12-10T10:00:00+02:00')
        feed = raw({ sessionTime: 600, sessionEnergy: 1 })
        await recording.tick()
        clock += 10_000
        feed = raw({ sessionTime: 3, sessionEnergy: 0 })
        await recording.tick()
        const listed = charges.list()
        assert.equal(listed.length, 2)
        assert.equal(listed[0].active, true)
        assert.equal(listed[1].active, false)
    })

    it('carries on the same charge after the dashboard restarts', async () => {
        reopen('three.db')
        clock = Date.parse('2026-12-11T01:00:00+02:00')
        feed = raw({ sessionTime: 60, sessionEnergy: 0.1 })
        await recorder().tick()
        reopen('three.db')
        clock += 5 * minute
        feed = raw({ sessionTime: 360, sessionEnergy: 0.6 })
        await recorder().tick()
        const listed = charges.list()
        assert.equal(listed.length, 1)
        assert.equal(listed[0].samples, 2)
        assert.equal(listed[0].energyKwh, 0.6)
    })

    it('closes a charge it lost track of while it was not running', async () => {
        reopen('four.db')
        clock = Date.parse('2026-12-12T01:00:00+02:00')
        feed = raw({ sessionTime: 60, sessionEnergy: 0.1 })
        await recorder().tick()
        reopen('four.db')
        clock += 6 * 60 * minute
        feed = raw({ sessionStarted: 0 })
        await recorder().tick()
        const [charge] = charges.list()
        assert.equal(charge.active, false)
        assert.equal(charge.endedAt, Date.parse('2026-12-12T01:00:00+02:00'))
    })

    it('averages the power over the readings taken while charging, leaving out the wait for a schedule', async () => {
        reopen('six.db')
        const recording = recorder()
        clock = Date.parse('2026-12-13T21:34:00+02:00')
        for (const reading of [
            { sessionTime: 5, sessionEnergy: 0.01, curMeas1: 32, powerMeas: 7000 },
            { sessionTime: 15, sessionEnergy: 0.03, curMeas1: 28, powerMeas: 6000 },
            { sessionTime: 25, sessionEnergy: 0.04, curMeas1: 0, powerMeas: 0 },
            { sessionTime: 35, sessionEnergy: 0.04, curMeas1: 0, powerMeas: 0 },
        ]) {
            feed = raw(reading)
            await recording.tick()
            clock += 10_000
        }

        assert.deepEqual(charges.latest(), { active: true, energyKwh: 0.04, averagePowerKw: 6.5 })
    })

    it('has no latest charge before it records one', () => {
        reopen('seven.db')
        assert.equal(charges.latest(), null)
    })

    it('refuses an id that is not a recorded charge', () => {
        reopen('five.db')
        assert.equal(charges.detail('../../.env'), null)
        assert.equal(charges.detail('2026-01-01T00-00-00-000Z'), null)
        assert.equal(charges.detail(undefined), null)
    })
})

describe('chargeChart', () => {
    const points = [
        { t: nightStart, a: 0, kw: 0, v: 216, relay: 14, plug: null },
        { t: nightStart + minute, a: 16, kw: 3.4, v: 212, relay: 16, plug: 9 },
        { t: nightStart + 2 * minute, a: 32, kw: 6.7, v: 208, relay: 18, plug: 11 },
    ]

    it('places every reading on the chart so the hover tip can sit on it', () => {
        const chart = chargeChart(points, 'current')
        assert.deepEqual(
            chart.readings.map(({ t, left, tops }) => ({ t, left, tops })),
            [
                { t: nightStart, left: 0, tops: [1] },
                { t: nightStart + minute, left: 0.5, tops: [0.5] },
                { t: nightStart + 2 * minute, left: 1, tops: [0] },
            ],
        )
        assert.equal(chart.readings[1].point, points[1])
    })

    it('keeps each temperature line in its place when one has no reading', () => {
        const chart = chargeChart(points, 'temperature')
        assert.equal(chart.lines.length, 2)
        assert.deepEqual(chart.readings[0].tops, [1 - 5 / 9, null])
        assert.deepEqual(
            chart.series.lines.map((line) => line.label),
            ['common.relay', 'common.plug'],
        )
    })

    it('has nothing to inspect with fewer than two readings', () => {
        assert.deepEqual(chargeChart(points.slice(0, 1), 'power').readings, [])
    })
})
