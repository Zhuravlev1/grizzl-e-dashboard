import { setTimeout as delay } from 'node:timers/promises'

import { RequestError } from '../errors.mjs'
import { toScanResults } from '../models/network.model.mjs'
import { hotspotWrites, pageAccessConfig, Replies, stationConfig } from '../models/write.model.mjs'

const scanTimeoutMs = 15_000
const scanPollMs = 1000
const loginCheckPollMs = 2000
const hotspotConfigPath = '/configAP'

export class NetworkService {
    #chargerRepository
    #writeService
    #credentialsRepository
    #loginCheckTimeoutMs

    constructor({ chargerRepository, writeService, credentialsRepository, loginCheckTimeoutMs = 45_000 }) {
        this.#chargerRepository = chargerRepository
        this.#writeService = writeService
        this.#credentialsRepository = credentialsRepository
        this.#loginCheckTimeoutMs = loginCheckTimeoutMs
    }

    settings() {
        return this.#chargerRepository.networkSettings()
    }

    async saveStation(change) {
        return this.#writeService.serialized(async () => {
            const write = stationConfig(await this.#chargerRepository.readInit(), change)
            const outcome = await this.#writeService.sendExpectingRestart(write)
            this.#chargerRepository.invalidateAll()
            return { saved: true, restarting: true, ...outcome }
        })
    }

    async saveHotspot(change) {
        return this.#writeService.serialized(async () => {
            const writes = hotspotWrites(await this.#chargerRepository.readInit(), change)
            let outcome = { answer: '', confirmed: true }
            for (const write of writes) {
                outcome =
                    write.path === hotspotConfigPath
                        ? await this.#writeService.sendExpectingRestart(write)
                        : { answer: await this.#writeService.send(write), confirmed: true }
            }
            this.#chargerRepository.invalidateAll()
            return { saved: true, restarting: writes.some((write) => write.path === hotspotConfigPath), ...outcome }
        })
    }

    async savePageAccess(change) {
        return this.#writeService.serialized(async () => {
            const { write, credentials } = pageAccessConfig(await this.#chargerRepository.readInit(), change)
            const previous = this.#chargerRepository.credentials()
            await this.#writeService.sendExpectingRestart(write)
            const working = await this.#firstWorkingLogin(credentials, previous)
            if (working === undefined) {
                throw new RequestError(
                    504,
                    'no_answer',
                    'The charger has not come back, so the new login could not be checked. If it changed, put it in .env and restart the dashboard.',
                )
            }
            if (working === previous) {
                throw new RequestError(409, 'refused', 'The charger kept its old login.')
            }
            this.#chargerRepository.useCredentials(credentials)
            const persisted = await this.#credentialsRepository.save(credentials)
            this.#chargerRepository.invalidateAll()
            return { saved: true, persisted }
        })
    }

    async scan() {
        return this.#writeService.serialized(async () => {
            await this.#writeService.send({ path: '/scan', body: '', reply: Replies.Any })
            const deadline = Date.now() + scanTimeoutMs
            while (Date.now() < deadline) {
                await delay(scanPollMs)
                if ((await this.#chargerRepository.readStatus()).scanComplete === 1) break
            }
            return { networks: toScanResults(await this.#chargerRepository.readScanResult()) }
        })
    }

    async #firstWorkingLogin(wanted, previous) {
        const deadline = Date.now() + this.#loginCheckTimeoutMs
        while (Date.now() < deadline) {
            if (await this.#chargerRepository.answersTo(wanted)) return wanted
            await delay(loginCheckPollMs)
        }
        return (await this.#chargerRepository.answersTo(previous)) ? previous : undefined
    }
}
