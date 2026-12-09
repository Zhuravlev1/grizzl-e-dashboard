import { fileURLToPath } from 'node:url'

import { ConfigError } from './errors.mjs'

const requiredVariables = Object.freeze(['CHARGER_URL', 'CHARGER_USER', 'CHARGER_PASSWORD'])

function fromProjectRoot(path) {
    return fileURLToPath(new URL(`../${path}`, import.meta.url))
}

export function loadConfig(env) {
    const missing = requiredVariables.filter((name) => env[name] === undefined)
    if (missing.length > 0) {
        throw new ConfigError(`Missing ${missing.join(', ')}. Copy .env.example to .env and fill it in.`)
    }

    return Object.freeze({
        chargerUrl: env.CHARGER_URL,
        user: env.CHARGER_USER,
        password: env.CHARGER_PASSWORD,
        envFile: env.ENV_FILE || fromProjectRoot('.env'),
        host: env.HOST || '127.0.0.1',
        port: Number(env.PORT || 8740),
        dbFile: env.DB_FILE || fromProjectRoot('data/charges.db'),
        publicDir: fromProjectRoot('public/'),
        recordIntervalMs: Number(env.RECORD_INTERVAL_MS || 10_000),
        loginCheckTimeoutMs: Number(env.LOGIN_CHECK_TIMEOUT_MS || 45_000),
    })
}
