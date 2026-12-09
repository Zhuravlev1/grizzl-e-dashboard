export class StatusService {
    #chargerRepository
    #counterService

    constructor({ chargerRepository, counterService }) {
        this.#chargerRepository = chargerRepository
        this.#counterService = counterService
    }

    async current() {
        const result = await this.#chargerRepository.status()
        return { ...result, charger: this.#chargerRepository.origin, counterResets: this.#counterService.since(result.data) }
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
