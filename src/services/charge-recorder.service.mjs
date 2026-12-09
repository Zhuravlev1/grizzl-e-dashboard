import { chargeIdFor, toChargeSample } from '../models/charge.model.mjs'
import { isNumber } from '../utils/number.mjs'

const resumeToleranceMs = 3 * 60_000

export class ChargeRecorder {
    #chargeRepository
    #read
    #intervalMs
    #now
    #log
    #current = null
    #resumed = false
    #running = false
    #timer

    constructor({ chargeRepository, read, intervalMs = 10_000, now = Date.now, log = () => undefined }) {
        this.#chargeRepository = chargeRepository
        this.#read = read
        this.#intervalMs = intervalMs
        this.#now = now
        this.#log = log
    }

    start() {
        this.#loop()
        this.#timer = setInterval(() => this.#loop(), this.#intervalMs)
    }

    stop() {
        clearInterval(this.#timer)
    }

    async tick() {
        let raw
        try {
            raw = (await this.#read()).data
        } catch {
            return
        }
        const at = this.#now()
        if (!this.#resumed) {
            this.#resumed = true
            this.#current = this.#resume(raw, at)
        }
        if (raw.sessionStarted === 1) {
            const restarted = this.#current && isNumber(raw.sessionTime) && raw.sessionTime + this.#intervalMs / 1000 < this.#current.sessionTime
            if (restarted) {
                this.#finish(this.#current, at)
                this.#current = null
            }
            if (!this.#current) this.#current = this.#open(raw, at)
            const sample = toChargeSample(raw, at)
            this.#chargeRepository.addSample(this.#current.id, sample)
            this.#current.sessionTime = raw.sessionTime ?? this.#current.sessionTime
            this.#current.lastSample = sample
        } else if (this.#current) {
            const closing = toChargeSample(raw, at)
            if (isNumber(closing.kwh) && closing.kwh >= (this.#current.lastSample?.kwh ?? 0)) {
                this.#chargeRepository.addSample(this.#current.id, { ...closing, a: 0, kw: 0 })
            }
            this.#finish(this.#current, at)
            this.#current = null
        }
    }

    #open(raw, at) {
        const startedAt = at - (isNumber(raw.sessionTime) ? raw.sessionTime * 1000 : 0)
        const id = chargeIdFor(startedAt)
        this.#chargeRepository.create({ id, startedAt, recordedFrom: at })
        this.#log(`● recording charge ${id}`)
        return { id, startedAt, sessionTime: raw.sessionTime ?? 0, lastSample: null }
    }

    #finish(charge, endedAt) {
        this.#chargeRepository.finish(charge.id, endedAt)
        this.#log(`● charge ${charge.id} ended`)
    }

    #resume(raw, at) {
        let carried = null
        for (const charge of this.#chargeRepository.findUnfinished()) {
            const sameCharge = !carried && raw.sessionStarted === 1 && Math.abs(at - raw.sessionTime * 1000 - charge.startedAt) <= resumeToleranceMs
            if (sameCharge) carried = { id: charge.id, startedAt: charge.startedAt, sessionTime: raw.sessionTime, lastSample: charge.lastSample }
            else this.#chargeRepository.finish(charge.id, charge.lastSample?.t ?? charge.recordedFrom)
        }
        return carried
    }

    async #loop() {
        if (this.#running) return
        this.#running = true
        try {
            await this.tick()
        } catch (error) {
            this.#log(`● recording failed: ${error.message}`)
        } finally {
            this.#running = false
        }
    }
}
