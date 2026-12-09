import { outlineCharge, summarizeCharge } from '../models/charge.model.mjs'

export class ChargeService {
    #chargeRepository
    #intervalMs

    constructor({ chargeRepository, intervalMs = 10_000 }) {
        this.#chargeRepository = chargeRepository
        this.#intervalMs = intervalMs
    }

    list() {
        return this.#chargeRepository
            .findRecorded()
            .map((charge) => outlineCharge(charge, this.#chargeRepository.findLastSample(charge.id), { intervalMs: this.#intervalMs }))
    }

    detail(id) {
        if (typeof id !== 'string') return null
        const charge = this.#chargeRepository.findById(id)
        if (!charge) return null
        return summarizeCharge(charge, this.#chargeRepository.findSamples(id), { intervalMs: this.#intervalMs })
    }
}
