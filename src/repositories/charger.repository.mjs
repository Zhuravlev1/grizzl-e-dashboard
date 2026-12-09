import { toNetworkSettings } from '../models/network.model.mjs'
import { cachedRead } from '../utils/cached-read.mjs'

const statusMaxAgeMs = 1000
const sessionsMaxAgeMs = 15_000
const networkSettingsMaxAgeMs = 30_000
const eventLogMaxAgeMs = 60_000
const eventLogTimeoutMs = 20_000

export class ChargerRepository {
    #client
    #status
    #sessions
    #networkSettings
    #eventLog

    constructor(client) {
        this.#client = client
        this.#status = cachedRead(() => client.read('/main'), statusMaxAgeMs)
        this.#sessions = cachedRead(() => client.read('/get_logResult'), sessionsMaxAgeMs)
        this.#networkSettings = cachedRead(() => client.read('/init'), networkSettingsMaxAgeMs, toNetworkSettings)
        this.#eventLog = cachedRead(() => client.readText('/getLogData', { timeoutMs: eventLogTimeoutMs }), eventLogMaxAgeMs)
    }

    get origin() {
        return this.#client.origin
    }

    status() {
        return this.#status()
    }

    sessions() {
        return this.#sessions()
    }

    networkSettings() {
        return this.#networkSettings()
    }

    eventLog() {
        return this.#eventLog()
    }

    readStatus() {
        return this.#client.read('/main')
    }

    readInit() {
        return this.#client.read('/init')
    }

    readScanResult() {
        return this.#client.read('/scanResult')
    }

    write(write) {
        return this.#client.write(write)
    }

    credentials() {
        return this.#client.credentials()
    }

    useCredentials(credentials) {
        this.#client.useCredentials(credentials)
    }

    answersTo(credentials) {
        return this.#client.answersTo(credentials)
    }

    invalidateStatus() {
        this.#status.invalidate()
    }

    invalidateAll() {
        this.#status.invalidate()
        this.#sessions.invalidate()
        this.#networkSettings.invalidate()
    }
}
