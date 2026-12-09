import { baselineOf, baselineToleranceKwh, CounterFields } from '../models/counter.model.mjs'

export class CounterService {
    #counterResetRepository
    #now
    #resets
    #seen = new Map()

    constructor({ counterResetRepository, now = Date.now }) {
        this.#counterResetRepository = counterResetRepository
        this.#now = now
        this.#resets = new Map(counterResetRepository.findAll().map(({ counter, resetAt, baseline }) => [counter, { resetAt, baseline }]))
    }

    mark(counter, raw, at = this.#now()) {
        const baseline = baselineOf(raw, counter)
        if (baseline === null) return
        this.#counterResetRepository.save({ counter, resetAt: at, baseline })
        this.#resets.set(counter, { resetAt: at, baseline })
        this.#seen.set(counter, baseline)
    }

    observe(raw) {
        for (const counter of Object.keys(CounterFields)) {
            const baseline = baselineOf(raw, counter)
            if (baseline === null) continue
            const previous = this.#seen.get(counter)
            if (previous !== undefined && baseline > previous + baselineToleranceKwh) this.mark(counter, raw)
            else this.#seen.set(counter, baseline)
        }
    }

    since(raw) {
        return Object.fromEntries(
            Object.keys(CounterFields).map((counter) => {
                const reset = this.#resets.get(counter)
                const baseline = baselineOf(raw, counter)
                const holds = reset !== undefined && baseline !== null && Math.abs(baseline - reset.baseline) <= baselineToleranceKwh
                return [counter, holds ? reset.resetAt : null]
            }),
        )
    }
}
