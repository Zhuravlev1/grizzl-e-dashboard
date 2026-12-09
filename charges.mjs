import { appendFile, mkdir, readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'

export const chargingAmps = 0.5

const sensorMissingBelow = -50
const resumeToleranceMs = 3 * 60_000
const chartPoints = 400
const chargeIdPattern = /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z$/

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
        type: 'sample',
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

function splitByRate(samples, start) {
    const byRate = new Map()
    const add = (key, entry, kwh, cost) => {
        const current = byRate.get(key) ?? { ...entry, kwh: 0, cost: 0 }
        current.kwh += kwh
        current.cost += cost
        byRate.set(key, current)
    }
    if (start.partial && (start.first.kwh > 0 || start.first.cost > 0)) {
        add('before', { rate: null, price: null }, start.first.kwh ?? 0, start.first.cost ?? 0)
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

export function summarizeCharge(id, records, { intervalMs = 10_000 } = {}) {
    const start = records.find((record) => record.type === 'start')
    const end = records.findLast((record) => record.type === 'end')
    const samples = records.filter((record) => record.type === 'sample')
    if (!start || samples.length === 0) return null
    const first = samples[0]
    const last = samples.at(-1)
    const partial = start.recordedFrom - start.startedAt > 2 * intervalMs
    const charging = samples.filter(isCharging)
    const loaded = charging.length > 0 ? charging : samples.filter((sample) => sample.v > 0)
    const temperatures = samples.flatMap((sample) => [sample.relay, sample.plug])

    return {
        id,
        startedAt: start.startedAt,
        endedAt: end?.endedAt ?? null,
        active: !end,
        recordedFrom: start.recordedFrom,
        partial,
        samples: samples.length,
        energyKwh: roundTo(last.kwh, 3),
        cost: roundTo(last.cost, 2),
        sessionSeconds: Math.round(((end?.endedAt ?? last.t) - start.startedAt) / 1000),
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

function parseLines(text) {
    return text
        .split('\n')
        .filter((line) => line.trim() !== '')
        .flatMap((line) => {
            try {
                return [JSON.parse(line)]
            } catch {
                return []
            }
        })
}

export function createChargeStore(dir, { intervalMs = 10_000 } = {}) {
    const fileFor = (id) => join(dir, `${id}.jsonl`)

    async function ids() {
        try {
            return (await readdir(dir))
                .filter((name) => name.endsWith('.jsonl'))
                .map((name) => name.slice(0, -'.jsonl'.length))
                .filter((id) => chargeIdPattern.test(id))
                .sort()
        } catch (error) {
            if (error.code === 'ENOENT') return []
            throw error
        }
    }

    async function records(id) {
        return parseLines(await readFile(fileFor(id), 'utf8'))
    }

    async function write(id, record) {
        await mkdir(dir, { recursive: true })
        await appendFile(fileFor(id), `${JSON.stringify(record)}\n`)
    }

    async function list() {
        const summaries = await Promise.all((await ids()).map(async (id) => summarizeCharge(id, await records(id), { intervalMs })))
        return summaries
            .filter(Boolean)
            .reverse()
            .map(({ chart, ...summary }) => summary)
    }

    async function detail(id) {
        if (typeof id !== 'string' || !chargeIdPattern.test(id) || !(await ids()).includes(id)) return null
        return summarizeCharge(id, await records(id), { intervalMs })
    }

    return { ids, records, write, list, detail }
}

export function createRecorder({ store, read, intervalMs = 10_000, now = Date.now, log = () => undefined }) {
    let current = null
    let resumed = false
    let timer
    let running = false

    async function open(raw, at) {
        const startedAt = at - (isNumber(raw.sessionTime) ? raw.sessionTime * 1000 : 0)
        const id = chargeIdFor(startedAt)
        await store.write(id, { type: 'start', startedAt, recordedFrom: at })
        log(`● recording charge ${id}`)
        return { id, startedAt, sessionTime: raw.sessionTime ?? 0, lastSample: null }
    }

    async function close(charge, endedAt) {
        await store.write(charge.id, { type: 'end', endedAt })
        log(`● charge ${charge.id} ended`)
    }

    async function resume(raw, at) {
        const ids = await store.ids()
        const id = ids.at(-1)
        if (!id) return null
        const records = await store.records(id)
        if (records.some((record) => record.type === 'end')) return null
        const start = records.find((record) => record.type === 'start')
        const lastSample = records.findLast((record) => record.type === 'sample') ?? null
        const sameCharge = start && raw.sessionStarted === 1 && Math.abs(at - raw.sessionTime * 1000 - start.startedAt) <= resumeToleranceMs
        if (sameCharge) return { id, startedAt: start.startedAt, sessionTime: raw.sessionTime, lastSample }
        await store.write(id, { type: 'end', endedAt: lastSample?.t ?? start?.recordedFrom ?? at })
        return null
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
            current = await resume(raw, at)
        }
        if (raw.sessionStarted === 1) {
            const restarted = current && isNumber(raw.sessionTime) && raw.sessionTime + intervalMs / 1000 < current.sessionTime
            if (restarted) {
                await close(current, at)
                current = null
            }
            if (!current) current = await open(raw, at)
            const sample = toChargeSample(raw, at)
            await store.write(current.id, sample)
            current.sessionTime = raw.sessionTime ?? current.sessionTime
            current.lastSample = sample
        } else if (current) {
            const closing = toChargeSample(raw, at)
            if (isNumber(closing.kwh) && closing.kwh >= (current.lastSample?.kwh ?? 0)) await store.write(current.id, { ...closing, a: 0, kw: 0 })
            await close(current, at)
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
