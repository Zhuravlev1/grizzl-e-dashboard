import { createHash, createHmac, timingSafeEqual } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { networkInterfaces } from 'node:os'
import { extname, resolve, sep } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

import { createChargeStore, createRecorder } from './charges.mjs'
import { createCharger, UpstreamError } from './charger.mjs'
import { parseEventLog } from './events.mjs'
import { toNetworkSettings, toScanResults } from './network.mjs'
import { actionWrites, hotspotWrites, InvalidWrite, pageAccessConfig, Replies, settingWrite, stationConfig } from './writes.mjs'

const publicDir = fileURLToPath(new URL('./public/', import.meta.url))
const editCookie = 'grizzl-e-edit'
const editCookieMaxAgeSeconds = 30 * 24 * 60 * 60
const maxBodyBytes = 16 * 1024
const wrongPasswordDelayMs = 600
const scanTimeoutMs = 15_000
const scanPollMs = 1000
const loginCheckTimeoutMs = Number(process.env.LOGIN_CHECK_TIMEOUT_MS || 45_000)
const loginCheckPollMs = 2000
const disconnectCodes = new Set(['timeout', 'unreachable'])
const eventLogTimeoutMs = 20_000
const errorState = 7
const externalLimitCode = 9

const acceptedReplies = Object.freeze({
    [Replies.Ok]: (answer) => answer === 'OK' || answer === '',
    [Replies.Empty]: (answer) => answer === '',
    [Replies.Any]: () => true,
})

const contentTypes = {
    '.html': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.ico': 'image/x-icon',
    '.webmanifest': 'application/manifest+json',
}

class RequestError extends Error {
    constructor(status, code, message) {
        super(message)
        this.status = status
        this.code = code
    }
}

const config = readConfig(process.env)
const charger = createCharger({ url: config.chargerUrl, user: config.user, password: config.password })

const status = cachedUpstream('/main', 1000)
const sessions = cachedUpstream('/get_logResult', 15_000)
const network = cachedUpstream('/init', 30_000, toNetworkSettings)
const eventLog = cachedUpstream('/getLogData', 60_000, (text) => text, (path) => charger.readText(path, { timeoutMs: eventLogTimeoutMs }))
const caches = [status, sessions, network]
const charges = createChargeStore(config.dataDir, { intervalMs: config.recordIntervalMs })
const recorder = createRecorder({ store: charges, read: status, intervalMs: config.recordIntervalMs, log: console.log })

let writeQueue = Promise.resolve()

function readConfig(env) {
    const missing = ['CHARGER_URL', 'CHARGER_USER', 'CHARGER_PASSWORD'].filter((name) => env[name] === undefined)
    if (missing.length > 0) {
        console.error(`Missing ${missing.join(', ')}. Copy .env.example to .env and fill it in.`)
        process.exit(1)
    }

    return {
        chargerUrl: env.CHARGER_URL,
        user: env.CHARGER_USER,
        password: env.CHARGER_PASSWORD,
        envFile: env.ENV_FILE || fileURLToPath(new URL('./.env', import.meta.url)),
        host: env.HOST || '127.0.0.1',
        port: Number(env.PORT || 8740),
        dataDir: env.DATA_DIR || fileURLToPath(new URL('./data/charges/', import.meta.url)),
        recordIntervalMs: Number(env.RECORD_INTERVAL_MS || 10_000),
    }
}

function cachedUpstream(path, maxAgeMs, project = (data) => data, load = (from) => charger.read(from)) {
    let latest
    let pending
    let generation = 0

    function read() {
        if (latest && Date.now() - latest.fetchedAt < maxAgeMs) return Promise.resolve(latest)
        if (pending) return pending
        const startedIn = generation
        const current = load(path)
            .then((data) => {
                const entry = { fetchedAt: Date.now(), data: project(data) }
                if (startedIn === generation) latest = entry
                return entry
            })
            .finally(() => {
                if (pending === current) pending = undefined
            })
        pending = current
        return current
    }

    read.invalidate = () => {
        latest = undefined
        pending = undefined
        generation += 1
    }
    return read
}

function invalidateAll() {
    for (const cache of caches) cache.invalidate()
}

function serialized(task) {
    const run = writeQueue.then(task)
    writeQueue = run.catch(() => undefined)
    return run
}

async function send(write) {
    console.log(`→ ${write.path}${write.headers?.pageEvent ? ` ${write.headers.pageEvent}` : ''}`)
    const answer = (await charger.write(write)).trim()
    const accepted = acceptedReplies[write.reply ?? Replies.Any]
    if (!accepted(answer)) {
        console.log(`  refused: ${answer}`)
        throw new RequestError(422, 'charger_refused', answer)
    }
    return answer
}

async function sendExpectingRestart(write) {
    try {
        return { answer: await send(write), confirmed: true }
    } catch (error) {
        if (error instanceof UpstreamError && disconnectCodes.has(error.code)) return { answer: '', confirmed: false }
        throw error
    }
}

function digest(text) {
    return createHash('sha256').update(text).digest()
}

function sameText(first, second) {
    return timingSafeEqual(digest(first), digest(second))
}

function editToken() {
    return createHmac('sha256', charger.credentials().password).update('grizzl-e edit').digest('base64url')
}

function editCookieHeader(token, maxAgeSeconds) {
    return `${editCookie}=${token}; Path=/; Max-Age=${maxAgeSeconds}; HttpOnly; SameSite=Strict`
}

function readCookie(request, name) {
    for (const part of (request.headers.cookie ?? '').split(';')) {
        const [key, ...value] = part.trim().split('=')
        if (key === name) return value.join('=')
    }
    return undefined
}

function isUnlocked(request) {
    const token = readCookie(request, editCookie)
    return token !== undefined && sameText(token, editToken())
}

function originHost(origin) {
    try {
        return new URL(origin).host
    } catch {
        return undefined
    }
}

function assertSameOrigin(request) {
    const site = request.headers['sec-fetch-site']
    const origin = request.headers.origin
    const crossSite = (site !== undefined && site !== 'same-origin' && site !== 'none') || (origin !== undefined && originHost(origin) !== request.headers.host)
    if (crossSite) throw new RequestError(403, 'cross_site', 'Changes are only accepted from this dashboard.')
}

async function readJson(request) {
    if (!/^application\/json\b/i.test(request.headers['content-type'] ?? '')) {
        throw new RequestError(415, 'json_only', 'Send the change as JSON.')
    }
    const chunks = []
    let size = 0
    for await (const chunk of request) {
        size += chunk.length
        if (size > maxBodyBytes) throw new RequestError(413, 'too_large', 'The request is too large.')
        chunks.push(chunk)
    }
    try {
        return JSON.parse(Buffer.concat(chunks).toString('utf8'))
    } catch {
        throw new RequestError(400, 'bad_json', 'The request is not valid JSON.')
    }
}

const guarded = (handler) => async (request) => {
    assertSameOrigin(request)
    if (!isUnlocked(request)) throw new RequestError(401, 'locked', 'Unlock editing first.')
    return handler(await readJson(request))
}

async function unlock(request) {
    assertSameOrigin(request)
    const body = await readJson(request)
    if (typeof body?.password !== 'string' || !sameText(body.password, charger.credentials().password)) {
        await delay(wrongPasswordDelayMs)
        throw new RequestError(403, 'wrong_password', 'That is not the password of the charger’s page.')
    }
    return { body: { unlocked: true }, headers: { 'set-cookie': editCookieHeader(editToken(), editCookieMaxAgeSeconds) } }
}

async function lock(request) {
    assertSameOrigin(request)
    return { body: { unlocked: false }, headers: { 'set-cookie': editCookieHeader('', 0) } }
}

function underExternalLimit(raw) {
    return raw.state !== errorState && raw.subState === externalLimitCode
}

async function writeSetting(body) {
    const { data } = await status()
    if (body?.name === 'currentSet' && underExternalLimit(data)) {
        throw new RequestError(409, 'external_limit', 'The cloud app is setting the current, so the charger would ignore this change.')
    }
    const write = settingWrite(body?.name, body?.value, { minVoltage: data.minVoltage })
    await serialized(() => send(write))
    status.invalidate()
    return { body: { saved: true } }
}

async function runAction(body) {
    const writes = actionWrites(body?.name, body?.value)
    await serialized(async () => {
        for (const write of writes) await send(write)
    })
    invalidateAll()
    return { body: { saved: true } }
}

async function saveStation(body) {
    return serialized(async () => {
        const write = stationConfig(await charger.read('/init'), body)
        const outcome = await sendExpectingRestart(write)
        invalidateAll()
        return { body: { saved: true, restarting: true, ...outcome } }
    })
}

async function saveHotspot(body) {
    return serialized(async () => {
        const writes = hotspotWrites(await charger.read('/init'), body)
        let outcome = { answer: '', confirmed: true }
        for (const write of writes) {
            outcome = write.path === '/configAP' ? await sendExpectingRestart(write) : { answer: await send(write), confirmed: true }
        }
        invalidateAll()
        return { body: { saved: true, restarting: writes.some((write) => write.path === '/configAP'), ...outcome } }
    })
}

async function firstWorkingLogin(wanted, previous) {
    const deadline = Date.now() + loginCheckTimeoutMs
    while (Date.now() < deadline) {
        if (await charger.answersTo(wanted)) return wanted
        await delay(loginCheckPollMs)
    }
    return (await charger.answersTo(previous)) ? previous : undefined
}

async function persistCredentials({ user, password }) {
    let text
    try {
        text = await readFile(config.envFile, 'utf8')
    } catch (error) {
        if (error.code === 'ENOENT') return false
        throw error
    }
    const lines = text.split('\n')
    for (const [key, value] of [
        ['CHARGER_USER', user],
        ['CHARGER_PASSWORD', password],
    ]) {
        const index = lines.findIndex((line) => line.startsWith(`${key}=`))
        if (index !== -1) lines[index] = `${key}=${value}`
        else lines.splice(lines.at(-1) === '' ? lines.length - 1 : lines.length, 0, `${key}=${value}`)
    }
    await writeFile(config.envFile, lines.join('\n'))
    return true
}

async function savePageAccess(body) {
    return serialized(async () => {
        const { write, credentials } = pageAccessConfig(await charger.read('/init'), body)
        const previous = charger.credentials()
        await sendExpectingRestart(write)
        const working = await firstWorkingLogin(credentials, previous)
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
        charger.useCredentials(credentials)
        const persisted = await persistCredentials(credentials)
        invalidateAll()
        return {
            body: { saved: true, persisted },
            headers: { 'set-cookie': editCookieHeader(editToken(), editCookieMaxAgeSeconds) },
        }
    })
}

async function scanNetworks() {
    return serialized(async () => {
        await send({ path: '/scan', body: '', reply: Replies.Any })
        const deadline = Date.now() + scanTimeoutMs
        while (Date.now() < deadline) {
            await delay(scanPollMs)
            if ((await charger.read('/main')).scanComplete === 1) break
        }
        return { body: { networks: toScanResults(await charger.read('/scanResult')) } }
    })
}

function eventLogFileName(fetchedAt) {
    return `grizzl-e-events-${new Date(fetchedAt).toISOString().slice(0, 10)}.csv`
}

const routes = new Map([
    ['GET /api/status', async () => ({ body: { ...(await status()), charger: charger.origin } })],
    [
        'GET /api/events',
        async () => {
            const { fetchedAt, data } = await eventLog()
            return { body: { fetchedAt, data: parseEventLog(data) } }
        },
    ],
    ['GET /api/charges', async () => ({ body: { data: await charges.list() } })],
    [
        'GET /api/charge',
        async (request) => {
            const id = new URL(request.url, 'http://localhost').searchParams.get('id')
            const charge = await charges.detail(id)
            if (!charge) throw new RequestError(404, 'not_found', 'There is no recorded charge with that id.')
            return { body: { data: charge } }
        },
    ],
    [
        'GET /api/events.csv',
        async () => {
            const { fetchedAt, data } = await eventLog()
            return {
                text: data,
                headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="${eventLogFileName(fetchedAt)}"` },
            }
        },
    ],
    ['GET /api/sessions', async () => ({ body: await sessions() })],
    ['GET /api/network', async () => ({ body: await network() })],
    ['GET /api/edit', async (request) => ({ body: { unlocked: isUnlocked(request) } })],
    ['POST /api/edit', unlock],
    ['DELETE /api/edit', lock],
    ['POST /api/settings', guarded(writeSetting)],
    ['POST /api/actions', guarded(runAction)],
    ['POST /api/network/station', guarded(saveStation)],
    ['POST /api/network/hotspot', guarded(saveHotspot)],
    ['POST /api/network/page-access', guarded(savePageAccess)],
    ['POST /api/network/scan', guarded(scanNetworks)],
])

function sendJson(response, statusCode, body, headers = {}) {
    response.writeHead(statusCode, {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
        ...headers,
    })
    response.end(JSON.stringify(body))
}

function sendError(response, statusCode, code, message) {
    sendJson(response, statusCode, { error: { code, message } })
}

async function serveRoute(request, response, route) {
    try {
        const { body, text, headers } = await route(request)
        if (text !== undefined) {
            response.writeHead(200, { 'cache-control': 'no-store', ...headers })
            return response.end(text)
        }
        sendJson(response, 200, body, headers)
    } catch (error) {
        if (error instanceof RequestError) return sendError(response, error.status, error.code, error.message)
        if (error instanceof InvalidWrite) return sendError(response, 400, 'invalid_value', error.message)
        if (error instanceof UpstreamError) return sendError(response, 502, error.code, error.message)
        throw error
    }
}

async function serveStatic(response, pathname) {
    let filePath
    try {
        filePath = resolve(publicDir, `.${decodeURIComponent(pathname === '/' ? '/index.html' : pathname)}`)
    } catch {
        return sendError(response, 400, 'bad_path', 'Malformed path.')
    }

    if (!filePath.startsWith(publicDir.endsWith(sep) ? publicDir : `${publicDir}${sep}`)) {
        return sendError(response, 404, 'not_found', 'Not found.')
    }

    try {
        const body = await readFile(filePath)
        response.writeHead(200, {
            'content-type': contentTypes[extname(filePath)] ?? 'application/octet-stream',
            'cache-control': 'no-cache',
        })
        response.end(body)
    } catch (error) {
        if (error.code !== 'ENOENT' && error.code !== 'EISDIR') throw error
        sendError(response, 404, 'not_found', 'Not found.')
    }
}

async function handle(request, response) {
    const { pathname } = new URL(request.url ?? '/', 'http://localhost')

    const route = routes.get(`${request.method} ${pathname}`)
    if (route) return serveRoute(request, response, route)
    if (pathname.startsWith('/api/')) {
        const known = [...routes.keys()].some((key) => key.endsWith(` ${pathname}`))
        return known ? sendError(response, 405, 'method_not_allowed', 'That method is not supported here.') : sendError(response, 404, 'not_found', 'Unknown endpoint.')
    }
    if (request.method !== 'GET') return sendError(response, 405, 'method_not_allowed', 'Pages can only be read.')
    return serveStatic(response, pathname)
}

function lanAddresses() {
    return Object.values(networkInterfaces())
        .flat()
        .filter((address) => address && address.family === 'IPv4' && !address.internal)
        .map((address) => address.address)
}

const server = createServer((request, response) => {
    handle(request, response).catch((error) => {
        console.error(error)
        if (!response.headersSent) {
            sendError(response, 500, 'internal', 'The local server failed.')
        } else {
            response.end()
        }
    })
})

server.on('error', (error) => {
    if (error.code === 'EADDRINUSE') {
        console.error(`Port ${config.port} is taken. Set PORT in .env to a free one.`)
        process.exit(1)
    }
    throw error
})

server.listen(config.port, config.host, () => {
    const { port } = server.address()
    const hosts = config.host === '0.0.0.0' ? ['localhost', ...lanAddresses()] : [config.host]
    console.log(`Grizzl-E dashboard for ${charger.origin}`)
    for (const host of hosts) console.log(`  http://${host}:${port}`)
    recorder.start()
})
