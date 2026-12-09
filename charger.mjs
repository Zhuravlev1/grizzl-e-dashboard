import { request as httpRequest } from 'node:http'

export class UpstreamError extends Error {
    constructor(code, message) {
        super(message)
        this.code = code
    }
}

function basicAuthorization(user, password) {
    return `Basic ${Buffer.from(`${user}:${password}`).toString('base64')}`
}

export function createCharger({ url, user, password, timeoutMs = 3000 }) {
    const base = new URL(url.replace(/\/+$/, ''))
    let credentials = { user, password }
    let line = Promise.resolve()

    function send(path, options) {
        const turn = line.then(() => exchange(path, options))
        line = turn.catch(() => undefined)
        return turn
    }

    function exchange(path, { body, headers = {}, login = credentials, timeoutMs: limitMs = timeoutMs } = {}) {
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

    async function read(path, options) {
        const text = await send(path, options)
        try {
            return JSON.parse(text)
        } catch {
            throw new UpstreamError('invalid_response', 'The charger answered with something that is not JSON.')
        }
    }

    return {
        origin: base.origin,
        read,
        readText: (path, { timeoutMs: limitMs } = {}) => send(path, { timeoutMs: limitMs }),
        write: ({ path, body, headers }) => send(path, { body, headers }),
        credentials: () => ({ ...credentials }),
        useCredentials(next) {
            credentials = { user: next.user, password: next.password }
        },
        async answersTo(login) {
            try {
                await read('/main', { login })
                return true
            } catch {
                return false
            }
        },
    }
}
