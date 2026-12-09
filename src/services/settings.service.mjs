import { RequestError } from '../errors.mjs'
import { CounterActions } from '../models/counter.model.mjs'
import { isUnderExternalLimit } from '../models/status.model.mjs'
import { actionWrites, settingWrite } from '../models/write.model.mjs'

export class SettingsService {
    #chargerRepository
    #writeService
    #counterService

    constructor({ chargerRepository, writeService, counterService }) {
        this.#chargerRepository = chargerRepository
        this.#writeService = writeService
        this.#counterService = counterService
    }

    async writeSetting(change) {
        const { data } = await this.#chargerRepository.status()
        if (change?.name === 'currentSet' && isUnderExternalLimit(data)) {
            throw new RequestError(409, 'external_limit', 'The cloud app is setting the current, so the charger would ignore this change.')
        }
        const write = settingWrite(change?.name, change?.value, { minVoltage: data.minVoltage })
        await this.#writeService.serialized(() => this.#writeService.send(write))
        this.#chargerRepository.invalidateStatus()
        return { saved: true }
    }

    async runAction(action) {
        const writes = actionWrites(action?.name, action?.value)
        await this.#writeService.serialized(async () => {
            for (const write of writes) await this.#writeService.send(write)
        })
        this.#chargerRepository.invalidateAll()
        if (Object.hasOwn(CounterActions, action.name)) {
            const fresh = await this.#chargerRepository.status().catch(() => null)
            if (fresh) this.#counterService.mark(CounterActions[action.name], fresh.data)
        }
        return { saved: true }
    }
}
