import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

export const chargingAmps = 0.5

const sensorMissingBelow = -50
const resumeToleranceMs = 3 * 60_000
const chartPoints = 400
const sampleColumns = Object.freeze(['t', 'v', 'a', 'kw', 'kwh', 'cost', 'relay', 'plug', 'rate', 'price'])

const schema = `
    create table if not exists charges (
        id text primary key,
        started_at integer not null,
        recorded_from integer not null,
        ended_at integer
    );
    create table if not exists samples (
        charge_id text not null references charges (id),
        t integer not null,
        v real,
        a real,
        kw real,
        kwh real,
        cost real,
        relay real,
        plug real,
        rate integer,
        price real
    );
    create index if not exists samples_by_charge on samples (charge_id, t);
`

function isNumber(value) {
    return typeof value === 'number' && Number.isFinite(value)
}

function sensor(value) {
    return isNumber(value) && value >= sensorMissingBelow ? value : null
}

function roundTo(value, digits) {
    return isNumber(value) ? Number(value.toFixed(digits)) : null
}

function extreme(values, pick) {
    const present = values.filter(isNumber)
    return present.length > 0 ? present.reduce((best, value) => pick(best, value)) : null
}

function mean(values) {
    const present = values.filter(isNumber)
    return present.length > 0 ? present.reduce((sum, value) => sum + value, 0) / present.length : null
}

export function toChargeSample(raw, at) {
    const prices = [raw.tarif, raw.tarifAValue, raw.tarifBValue]
    const rate = isNumber(raw.activeTarif) && isNumber(prices[raw.activeTarif]) ? raw.activeTarif : 0
    return {
        t: at,
        v: isNumber(raw.voltMeas1) ? raw.voltMeas1 : null,
        a: isNumber(raw.curMeas1) ? raw.curMeas1 : null,
        kw: isNumber(raw.powerMeas) ? raw.powerMeas / 1000 : null,
        kwh: isNumber(raw.sessionEnergy) ? raw.sessionEnergy : null,
        cost: isNumber(raw.sessionMoney) ? raw.sessionMoney : null,
        relay: sensor(raw.temperature1),
        plug: sensor(raw.temperature2),
        rate,
        price: isNumber(prices[rate]) ? prices[rate] / 100 : null,
    }
}

export function chargeIdFor(startedAt) {
    return new Date(startedAt).toISOString().replace(/[:.]/g, '-')
}

function isCharging(sample) {
    return isNumber(sample.a) && sample.a >= chargingAmps
}

function splitByRate(samples, { partial, first }) {
    const byRate = new Map()
    const add = (key, entry, kwh, cost) => {
        const current = byRate.get(key) ?? { ...entry, kwh: 0, cost: 0 }
        current.kwh += kwh
        current.cost += cost
        byRate.set(key, current)
    }
    if (partial && (first.kwh > 0 || first.cost > 0)) {
        add('before', { rate: null, price: null }, first.kwh ?? 0, first.cost ?? 0)
    }
    for (let index = 1; index < samples.length; index += 1) {
        const previous = samples[index - 1]
        const sample = samples[index]
        const kwh = Math.max(0, (sample.kwh ?? 0) - (previous.kwh ?? 0))
        const cost = Math.max(0, (sample.cost ?? 0) - (previous.cost ?? 0))
        if (kwh > 0 || cost > 0) add(`rate-${sample.rate}-${sample.price}`, { rate: sample.rate, price: sample.price }, kwh, cost)
    }
    return [...byRate.values()].map((entry) => ({ ...entry, kwh: roundTo(entry.kwh, 3), cost: roundTo(entry.cost, 2) }))
}

function chargingSeconds(samples) {
    let total = 0
    for (let index = 1; index < samples.length; index += 1) {
        if (isCharging(samples[index - 1]) && isCharging(samples[index])) total += samples[index].t - samples[index - 1].t
    }
    return Math.round(total / 1000)
}

function thin(samples) {
    const step = Math.max(1, Math.ceil(samples.length / chartPoints))
    const picked = samples.filter((_, index) => index % step === 0)
    if (picked.at(-1) !== samples.at(-1)) picked.push(samples.at(-1))
    return picked.map(({ t, a, kw, v, relay, plug }) => ({ t, a, kw, v, relay, plug }))
}

function isPartial(charge, intervalMs) {
    return charge.recordedFrom - charge.startedAt > 2 * intervalMs
}

export function summarizeCharge(charge, samples, { intervalMs = 10_000 } = {}) {
    if (samples.length === 0) return null
    const first = samples[0]
    const last = samples.at(-1)
    const partial = isPartial(charge, intervalMs)
    const charging = samples.filter(isCharging)
    const loaded = charging.length > 0 ? charging : samples.filter((sample) => sample.v > 0)
    const temperatures = samples.flatMap((sample) => [sample.relay, sample.plug])

    return {
        id: charge.id,
        startedAt: charge.startedAt,
        endedAt: charge.endedAt ?? null,
        active: charge.endedAt === null || charge.endedAt === undefined,
        recordedFrom: charge.recordedFrom,
        partial,
        samples: samples.length,
        energyKwh: roundTo(last.kwh, 3),
        cost: roundTo(last.cost, 2),
        sessionSeconds: Math.round(((charge.endedAt ?? last.t) - charge.startedAt) / 1000),
        chargingSeconds: chargingSeconds(samples),
        averageCurrent: roundTo(mean(charging.map((sample) => sample.a)), 2),
        maxPower: roundTo(extreme(samples.map((sample) => sample.kw), Math.max), 2),
        maxTemperature: extreme(temperatures, Math.max),
        minVoltage: extreme(loaded.map((sample) => sample.v), Math.min),
        maxVoltage: extreme(loaded.map((sample) => sample.v), Math.max),
        averageVoltage: roundTo(mean(loaded.map((sample) => sample.v)), 1),
        byRate: splitByRate(samples, { partial, first }),
        chart: thin(samples),
    }
}

export function openDatabase(file) {
    mkdirSync(dirname(file), { recursive: true })
    const db = new DatabaseSync(file)
    db.exec('pragma journal_mode = wal; pragma synchronous = normal;')
    return db
}

export function createChargeStore(file, { intervalMs = 10_000 } = {}) {
    const db = openDatabase(file)
    db.exec(schema)

    const statements = {
        open: db.prepare('insert into charges (id, started_at, recorded_from) values (?, ?, ?)'),
        add: db.prepare(`insert into samples (charge_id, ${sampleColumns.join(', ')}) values (?, ${sampleColumns.map(() => '?').join(', ')})`),
        finish: db.prepare('update charges set ended_at = ? where id = ? and ended_at is null'),
        charge: db.prepare('select id, started_at as startedAt, recorded_from as recordedFrom, ended_at as endedAt from charges where id = ?'),
        openCharges: db.prepare('select id, started_at as startedAt, recorded_from as recordedFrom from charges where ended_at is null order by started_at desc'),
        samples: db.prepare(`select ${sampleColumns.join(', ')} from samples where charge_id = ? order by t`),
        lastSample: db.prepare(`select ${sampleColumns.join(', ')} from samples where charge_id = ? order by t desc limit 1`),
        rows: db.prepare(`
            select c.id, c.started_at as startedAt, c.recorded_from as recordedFrom, c.ended_at as endedAt, count(s.t) as samples
            from charges c join samples s on s.charge_id = c.id
            group by c.id
            order by c.started_at desc
        `),
    }

    const plain = (row) => (row ? { ...row } : null)

    return {
        open({ id, startedAt, recordedFrom }) {
            statements.open.run(id, startedAt, recordedFrom)
        },
        add(id, sample) {
            statements.add.run(id, ...sampleColumns.map((column) => sample[column] ?? null))
        },
        finish(id, endedAt) {
            statements.finish.run(endedAt, id)
        },
        openCharges() {
            return statements.openCharges.all().map((row) => ({ ...row, lastSample: plain(statements.lastSample.get(row.id)) }))
        },
        list() {
            return statements.rows.all().map((row) => {
                const last = statements.lastSample.get(row.id)
                return {
                    id: row.id,
                    startedAt: row.startedAt,
                    endedAt: row.endedAt,
                    active: row.endedAt === null,
                    partial: isPartial(row, intervalMs),
                    samples: row.samples,
                    energyKwh: roundTo(last.kwh, 3),
                    cost: roundTo(last.cost, 2),
                    sessionSeconds: Math.round(((row.endedAt ?? last.t) - row.startedAt) / 1000),
                }
            })
        },
        detail(id) {
            if (typeof id !== 'string') return null
            const charge = plain(statements.charge.get(id))
            if (!charge) return null
            return summarizeCharge(charge, statements.samples.all(id).map(plain), { intervalMs })
        },
        close() {
            db.close()
        },
    }
}

export function createRecorder({ store, read, intervalMs = 10_000, now = Date.now, log = () => undefined }) {
    let current = null
    let resumed = false
    let timer
    let running = false

    function open(raw, at) {
        const startedAt = at - (isNumber(raw.sessionTime) ? raw.sessionTime * 1000 : 0)
        const id = chargeIdFor(startedAt)
        store.open({ id, startedAt, recordedFrom: at })
        log(`● recording charge ${id}`)
        return { id, startedAt, sessionTime: raw.sessionTime ?? 0, lastSample: null }
    }

    function finish(charge, endedAt) {
        store.finish(charge.id, endedAt)
        log(`● charge ${charge.id} ended`)
    }

    function resume(raw, at) {
        let carried = null
        for (const charge of store.openCharges()) {
            const sameCharge = !carried && raw.sessionStarted === 1 && Math.abs(at - raw.sessionTime * 1000 - charge.startedAt) <= resumeToleranceMs
            if (sameCharge) carried = { id: charge.id, startedAt: charge.startedAt, sessionTime: raw.sessionTime, lastSample: charge.lastSample }
            else store.finish(charge.id, charge.lastSample?.t ?? charge.recordedFrom)
        }
        return carried
    }

    async function tick() {
        let raw
        try {
            raw = (await read()).data
        } catch {
            return
        }
        const at = now()
        if (!resumed) {
            resumed = true
            current = resume(raw, at)
        }
        if (raw.sessionStarted === 1) {
            const restarted = current && isNumber(raw.sessionTime) && raw.sessionTime + intervalMs / 1000 < current.sessionTime
            if (restarted) {
                finish(current, at)
                current = null
            }
            if (!current) current = open(raw, at)
            const sample = toChargeSample(raw, at)
            store.add(current.id, sample)
            current.sessionTime = raw.sessionTime ?? current.sessionTime
            current.lastSample = sample
        } else if (current) {
            const closing = toChargeSample(raw, at)
            if (isNumber(closing.kwh) && closing.kwh >= (current.lastSample?.kwh ?? 0)) store.add(current.id, { ...closing, a: 0, kw: 0 })
            finish(current, at)
            current = null
        }
    }

    async function loop() {
        if (running) return
        running = true
        try {
            await tick()
        } catch (error) {
            log(`● recording failed: ${error.message}`)
        } finally {
            running = false
        }
    }

    return {
        start() {
            loop()
            timer = setInterval(loop, intervalMs)
        },
        stop() {
            clearInterval(timer)
        },
        tick,
    }
}
