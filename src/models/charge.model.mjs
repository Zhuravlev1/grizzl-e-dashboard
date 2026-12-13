import { isNumber } from '../utils/number.mjs'

export const chargingAmps = 0.5

const sensorMissingBelow = -50
const chartPoints = 400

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

export function outlineLatestCharge(charge, lastSample, chargingPowerKw) {
    return {
        active: charge.endedAt === null,
        energyKwh: roundTo(lastSample.kwh, 3),
        averagePowerKw: roundTo(chargingPowerKw, 2),
    }
}

export function outlineCharge(charge, lastSample, { intervalMs = 10_000 } = {}) {
    return {
        id: charge.id,
        startedAt: charge.startedAt,
        endedAt: charge.endedAt,
        active: charge.endedAt === null,
        partial: isPartial(charge, intervalMs),
        samples: charge.samples,
        energyKwh: roundTo(lastSample.kwh, 3),
        cost: roundTo(lastSample.cost, 2),
        sessionSeconds: Math.round(((charge.endedAt ?? lastSample.t) - charge.startedAt) / 1000),
    }
}
