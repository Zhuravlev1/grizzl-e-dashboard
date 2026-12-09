import { openDatabase } from './charges.mjs'

export const CounterFields = Object.freeze({ a: 'IEM1', b: 'IEM2' })
export const CounterActions = Object.freeze({ resetCounterA: 'a', resetCounterB: 'b' })

const baselineToleranceKwh = 0.5

const schema = `
    create table if not exists counter_resets (
        counter text primary key,
        reset_at integer not null,
        baseline real not null
    );
`

function isNumber(value) {
    return typeof value === 'number' && Number.isFinite(value)
}

function baselineOf(raw, counter) {
    const total = raw?.totalEnergy
    const value = raw?.[CounterFields[counter]]
    return isNumber(total) && isNumber(value) ? total - value : null
}

export function createCounterStore(file, { now = Date.now } = {}) {
    const db = openDatabase(file)
    db.exec(schema)

    const statements = {
        save: db.prepare(
            'insert into counter_resets (counter, reset_at, baseline) values (?, ?, ?) on conflict (counter) do update set reset_at = excluded.reset_at, baseline = excluded.baseline',
        ),
        all: db.prepare('select counter, reset_at as resetAt, baseline from counter_resets'),
    }
    const resets = new Map(statements.all.all().map((row) => [row.counter, { resetAt: row.resetAt, baseline: row.baseline }]))
    const seen = new Map()

    function mark(counter, raw, at = now()) {
        const baseline = baselineOf(raw, counter)
        if (baseline === null) return
        statements.save.run(counter, at, baseline)
        resets.set(counter, { resetAt: at, baseline })
        seen.set(counter, baseline)
    }

    return {
        mark,
        observe(raw) {
            for (const counter of Object.keys(CounterFields)) {
                const baseline = baselineOf(raw, counter)
                if (baseline === null) continue
                const previous = seen.get(counter)
                if (previous !== undefined && baseline > previous + baselineToleranceKwh) mark(counter, raw)
                else seen.set(counter, baseline)
            }
        },
        since(raw) {
            return Object.fromEntries(
                Object.keys(CounterFields).map((counter) => {
                    const reset = resets.get(counter)
                    const baseline = baselineOf(raw, counter)
                    const holds = reset !== undefined && baseline !== null && Math.abs(baseline - reset.baseline) <= baselineToleranceKwh
                    return [counter, holds ? reset.resetAt : null]
                }),
            )
        },
        close() {
            db.close()
        },
    }
}
