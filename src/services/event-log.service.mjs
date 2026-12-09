import { parseEventLog } from '../models/event-log.model.mjs'

function eventLogFileName(fetchedAt) {
    return `grizzl-e-events-${new Date(fetchedAt).toISOString().slice(0, 10)}.csv`
}

export class EventLogService {
    #chargerRepository

    constructor({ chargerRepository }) {
        this.#chargerRepository = chargerRepository
    }

    async entries() {
        const { fetchedAt, data } = await this.#chargerRepository.eventLog()
        return { fetchedAt, data: parseEventLog(data) }
    }

    async csv() {
        const { fetchedAt, data } = await this.#chargerRepository.eventLog()
        return { fileName: eventLogFileName(fetchedAt), text: data }
    }
}
