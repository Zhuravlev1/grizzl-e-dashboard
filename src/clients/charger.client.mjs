import { request as httpRequest } from 'node:http'

import { UpstreamError } from '../errors.mjs'

function basicAuthorization(user, password) {
    return `Basic ${Buffer.from(`${user}:${password}`).toString('base64')}`
}

export class ChargerClient {
    #base
    #credentials
    #timeoutMs
    #line = Promise.resolve()

    constructor({ url, user, password, timeoutMs = 3000 }) {
        this.#base = new URL(url.replace(/\/+$/, ''))
        this.#credentials = { user, password }
        this.#timeoutMs = timeoutMs
    }

    get origin() {
        return this.#base.origin
    }

    async read(path, options) {
        const text = await this.#send(path, options)
        try {
            return JSON.parse(text)
        } catch {
            throw new UpstreamError('invalid_response', 'The charger answered with something that is not JSON.')
        }
    }

    readText(path, { timeoutMs } = {}) {
        return this.#send(path, { timeoutMs })
    }

    write({ path, body, headers }) {
        return this.#send(path, { body, headers })
    }

    credentials() {
        return { ...this.#credentials }
    }

    useCredentials(next) {
        this.#credentials = { user: next.user, password: next.password }
    }

    async answersTo(login) {
        try {
            await this.read('/main', { login })
            return true
        } catch {
            return false
        }
    }

    #send(path, options) {
        const turn = this.#line.then(() => this.#exchange(path, options))
        this.#line = turn.catch(() => undefined)
        return turn
    }

    #exchange(path, { body, headers = {}, login = this.#credentials, timeoutMs: limitMs = this.#timeoutMs } = {}) {
        const base = this.#base
        const outgoing = { Authorization: basicAuthorization(login.user, login.password), ...headers }
        if (body !== undefined) {
            outgoing['Content-type'] = 'application/x-www-form-urlencoded'
            outgoing['Content-Length'] = String(Buffer.byteLength(body))
        }

        return new Promise((resolve, reject) => {
            const outgoingRequest = httpRequest(
                { protocol: base.protocol, hostname: base.hostname, port: base.port, path, method: 'POST', headers: outgoing, timeout: limitMs },
                (response) => {
                    const chunks = []
                    response.on('data', (chunk) => chunks.push(chunk))
                    response.on('error', () => reject(new UpstreamError('unreachable', `The charger at ${base.origin} closed the connection.`)))
                    response.on('end', () => {
                        if (response.statusCode === 401) {
                            reject(new UpstreamError('unauthorized', 'The charger rejected the login from .env.'))
                        } else if (response.statusCode < 200 || response.statusCode >= 300) {
                            reject(new UpstreamError('upstream_status', `The charger answered HTTP ${response.statusCode}.`))
                        } else {
                            resolve(Buffer.concat(chunks).toString('utf8'))
                        }
                    })
                },
            )
            outgoingRequest.on('timeout', () => {
                outgoingRequest.destroy()
                reject(new UpstreamError('timeout', `The charger did not answer within ${limitMs / 1000} s.`))
            })
            outgoingRequest.on('error', () => reject(new UpstreamError('unreachable', `Cannot reach the charger at ${base.origin}.`)))
            outgoingRequest.end(body)
        })
    }
}
