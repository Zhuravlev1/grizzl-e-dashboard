import { locale, Locales, t } from './i18n.js'

const requestTimeoutMs = 5000

const ServerErrors = Object.freeze({
    timeout: 'The charger did not answer in time.',
    unreachable: 'Cannot reach the charger.',
    unauthorized: 'The charger rejected the login from .env.',
    upstream_status: 'The charger answered with an error.',
    invalid_response: 'The charger answered with something that is not JSON.',
    locked: 'This device is locked. Unlock it to keep editing.',
    wrong_password: "That is not the password of the charger's page.",
    cross_site: 'Changes are only accepted from this dashboard.',
    refused: 'The charger kept its old login.',
    external_limit: 'The cloud app is setting the current, so the charger would ignore this change. Change it in the app.',
    no_answer: 'The charger has not come back, so the new login could not be checked. If it changed, put it in .env and restart the dashboard.',
})

export class ServerError extends Error {
    constructor(code, status, message) {
        super(message)
        this.code = code
        this.status = status
    }
}

export function describeError(error) {
    if (error.name === 'TimeoutError') return t('The local server did not answer in time.')
    if (error instanceof TypeError) return t('Cannot reach the local dashboard server.')
    if (error instanceof ServerError) {
        if (Object.hasOwn(ServerErrors, error.code)) return t(ServerErrors[error.code])
        if (error.code === 'invalid_value') return locale() === Locales.En ? error.message : t('The charger cannot take one of these values.')
        if (error.code === 'charger_refused') return t('The charger refused it: {reason}', { reason: error.message || t('no reason given') })
        return error.message || t('The local server answered HTTP {status}.', { status: error.status })
    }
    return error.message
}

async function request(path, init, timeoutMs) {
    const response = await fetch(path, { cache: 'no-store', ...init, signal: AbortSignal.timeout(timeoutMs) })
    const body = await response.json().catch(() => null)
    if (!response.ok) throw new ServerError(body?.error?.code, response.status, body?.error?.message)
    return body
}

export function getJson(path, { timeoutMs = requestTimeoutMs } = {}) {
    return request(path, {}, timeoutMs)
}

export function sendJson(path, { method = 'POST', body, timeoutMs = requestTimeoutMs } = {}) {
    const init = body === undefined ? { method } : { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }
    return request(path, init, timeoutMs)
}
