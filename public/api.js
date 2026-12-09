import { locale, Locales, t } from './i18n.js'

const requestTimeoutMs = 5000

const ServerErrors = Object.freeze({
    timeout: 'errors.chargerTimeout',
    unreachable: 'errors.chargerUnreachable',
    unauthorized: 'errors.chargerUnauthorized',
    upstream_status: 'errors.chargerStatus',
    invalid_response: 'errors.chargerInvalidResponse',
    cross_site: 'errors.crossSite',
    refused: 'errors.loginRefused',
    external_limit: 'errors.externalLimit',
    no_answer: 'errors.loginNoAnswer',
})

export class ServerError extends Error {
    constructor(code, status, message) {
        super(message)
        this.code = code
        this.status = status
    }
}

export function describeError(error) {
    if (error.name === 'TimeoutError') return t('errors.serverTimeout')
    if (error instanceof TypeError) return t('errors.serverUnreachable')
    if (error instanceof ServerError) {
        if (Object.hasOwn(ServerErrors, error.code)) return t(ServerErrors[error.code])
        if (error.code === 'invalid_value') return locale() === Locales.En ? error.message : t('errors.invalidValue')
        if (error.code === 'charger_refused') return t('errors.chargerRefused', { reason: error.message || t('errors.noReason') })
        return error.message || t('errors.serverStatus', { status: error.status })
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
