import { t } from './i18n.js'
import { formatDayKey, formatSpan } from './events.js'
import { currency, formatNumber, RateNames } from './model.js'

export const ChargeSeries = Object.freeze({
    current: { unit: 'units.a', digits: 1, lines: [{ read: (point) => point.a }] },
    power: { unit: 'units.kw', digits: 2, lines: [{ read: (point) => point.kw }] },
    voltage: { unit: 'units.v', digits: 0, lines: [{ read: (point) => point.v }] },
    temperature: {
        unit: 'units.celsius',
        digits: 0,
        lines: [
            { label: 'common.relay', read: (point) => point.relay },
            { label: 'common.plug', read: (point) => point.plug },
        ],
    },
})

const chartWidth = 600
const chartHeight = 160

function isNumber(value) {
    return typeof value === 'number' && Number.isFinite(value)
}

function pad(value) {
    return String(value).padStart(2, '0')
}

function clockOf(ms) {
    const date = new Date(ms)
    return `${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function dayKeyOf(ms) {
    const date = new Date(ms)
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

export function filterCharges(charges, from, to) {
    const rows = charges.filter(({ startedAt }) => {
        const date = dayKeyOf(startedAt)
        return (!from || date >= from) && (!to || date <= to)
    })
    const sum = (key) => {
        const amounts = rows.map((charge) => charge[key]).filter(isNumber)
        return amounts.length > 0 ? amounts.reduce((total, value) => total + value, 0) : null
    }
    return { rows, energy: sum('energyKwh'), cost: sum('cost') }
}

function amount(value, digits, unit) {
    return { value: isNumber(value) ? formatNumber(value, digits) : '—', unit: isNumber(value) ? unit : '' }
}

function rateLabel(entry) {
    if (entry.rate === null) return t('charges.beforeRecording')
    const name = t(RateNames[entry.rate])
    return isNumber(entry.price) ? t('charges.rateLine', { name, price: formatNumber(entry.price, 2), currency }) : name
}

export function toChargeRow(charge, now = Date.now()) {
    return {
        id: charge.id,
        active: charge.active,
        day: formatDayKey(dayKeyOf(charge.startedAt), now),
        window: `${clockOf(charge.startedAt)} → ${charge.active ? t('common.nowLower') : clockOf(charge.endedAt)}`,
        energy: isNumber(charge.energyKwh) ? formatNumber(charge.energyKwh, 2) : '—',
        cost: isNumber(charge.cost) ? `${formatNumber(charge.cost, 2)} ${currency}` : '—',
        duration: formatSpan(charge.sessionSeconds * 1000),
    }
}

export function toChargeDetail(charge, now = Date.now()) {
    const row = toChargeRow(charge, now)
    return {
        title: row.day,
        window: row.window,
        groups: [
            [
                { label: t('common.energy'), ...amount(charge.energyKwh, 2, t('units.kwh')) },
                { label: t('common.cost'), ...amount(charge.cost, 2, currency) },
            ],
            [
                { label: t('charges.averageCurrent'), ...amount(charge.averageCurrent, 2, t('units.a')) },
                { label: t('charges.peakPower'), ...amount(charge.maxPower, 2, t('units.kw')) },
                { label: t('charges.highestTemperature'), ...amount(charge.maxTemperature, 0, t('units.celsius')) },
            ],
            [
                { label: t('charges.lowestVoltage'), ...amount(charge.minVoltage, 0, t('units.v')) },
                { label: t('charges.highestVoltage'), ...amount(charge.maxVoltage, 0, t('units.v')) },
                { label: t('charges.averageVoltage'), ...amount(charge.averageVoltage, 1, t('units.v')) },
            ],
            [
                { label: t('common.started'), value: clockOf(charge.startedAt), unit: '' },
                { label: t('charges.ended'), value: charge.active ? t('common.ongoing') : clockOf(charge.endedAt), unit: '' },
                { label: t('charges.pluggedInFor'), value: formatSpan(charge.sessionSeconds * 1000), unit: '' },
                { label: t('charges.chargingFor'), value: formatSpan(charge.chargingSeconds * 1000), unit: '' },
            ],
        ],
        rates: charge.byRate.map((entry) => ({
            label: rateLabel(entry),
            energy: t('units.valueKwh', { value: formatNumber(entry.kwh, 2) }),
            cost: `${formatNumber(entry.cost, 2)} ${currency}`,
        })),
        note: charge.partial ? t('charges.partialNote', { span: formatSpan(charge.recordedFrom - charge.startedAt) }) : '',
    }
}

export function chargeChart(points, seriesKey) {
    const series = ChargeSeries[seriesKey] ?? ChargeSeries.current
    const values = points.flatMap((point) => series.lines.map((line) => line.read(point))).filter(isNumber)
    if (points.length < 2 || values.length === 0) return { series, lines: [], low: '', high: '', times: [], readings: [] }
    const low = Math.min(...values)
    const high = Math.max(...values)
    const span = high - low || 1
    const first = points[0].t
    const last = points.at(-1).t
    const share = (time) => (time - first) / (last - first || 1)
    const height = (value) => 1 - (value - low) / span
    const x = (time) => (share(time) * chartWidth).toFixed(1)
    const y = (value) => (height(value) * chartHeight).toFixed(1)
    const lines = series.lines.map((line) => {
        const commands = []
        let drawing = false
        for (const point of points) {
            const value = line.read(point)
            if (!isNumber(value)) {
                drawing = false
                continue
            }
            commands.push(`${drawing ? 'L' : 'M'}${x(point.t)} ${y(value)}`)
            drawing = true
        }
        return commands.join(' ')
    })
    const readings = points
        .map((point) => ({
            t: point.t,
            point,
            left: share(point.t),
            tops: series.lines.map((line) => (isNumber(line.read(point)) ? height(line.read(point)) : null)),
        }))
        .filter((reading) => reading.tops.some((top) => top !== null))
    return {
        series,
        lines,
        low: `${formatNumber(low, series.digits)} ${t(series.unit)}`,
        high: `${formatNumber(high, series.digits)} ${t(series.unit)}`,
        times: [first, first + (last - first) / 2, last].map(clockOf),
        readings,
    }
}
