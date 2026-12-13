export class StatusService {
    #chargerRepository
    #counterService
    #chargeService

    constructor({ chargerRepository, counterService, chargeService }) {
        this.#chargerRepository = chargerRepository
        this.#counterService = counterService
        this.#chargeService = chargeService
    }

    async current() {
        const result = await this.#chargerRepository.status()
        return {
            ...result,
            charger: this.#chargerRepository.origin,
            counterResets: this.#counterService.since(result.data),
            latestCharge: this.#chargeService.latest(),
        }
    }

    async watch() {
        const result = await this.#chargerRepository.status()
        this.#counterService.observe(result.data)
        return result
    }

    sessions() {
        return this.#chargerRepository.sessions()
    }
}
