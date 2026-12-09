import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { networkInterfaces } from 'node:os'
import { extname, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

import { toNetworkSettings } from './network.mjs'

const publicDir = fileURLToPath(new URL('./public/', import.meta.url))
const upstreamTimeoutMs = 3000

const contentTypes = {
    '.html': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.ico': 'image/x-icon',
    '.webmanifest': 'application/manifest+json',
}

class UpstreamError extends Error {
    constructor(code, message) {
        super(message)
        this.code = code
    }
}

const config = readConfig(process.env)

const readers = {
    '/api/status': cachedUpstream('/main', 1000),
    '/api/sessions': cachedUpstream('/get_logResult', 15_000),
    '/api/network': cachedUpstream('/init', 30_000, toNetworkSettings),
}

function readConfig(env) {
    const missing = ['CHARGER_URL', 'CHARGER_USER', 'CHARGER_PASSWORD'].filter((name) => !env[name])
    if (missing.length > 0) {
        console.error(`Missing ${missing.join(', ')}. Copy .env.example to .env and fill it in.`)
        process.exit(1)
    }

    const credentials = Buffer.from(`${env.CHARGER_USER}:${env.CHARGER_PASSWORD}`).toString('base64')

    return {
        chargerUrl: env.CHARGER_URL.replace(/\/+$/, ''),
        authorization: `Basic ${credentials}`,
        host: env.HOST || '127.0.0.1',
        port: Number(env.PORT || 8740),
    }
}

async function fetchUpstream(path) {
    let response
    try {
        response = await fetch(`${config.chargerUrl}${path}`, {
            method: 'POST',
            headers: { authorization: config.authorization },
            signal: AbortSignal.timeout(upstreamTimeoutMs),
        })
    } catch (error) {
        if (error.name === 'TimeoutError') {
            throw new UpstreamError('timeout', `The charger did not answer within ${upstreamTimeoutMs / 1000} s.`)
        }
        throw new UpstreamError('unreachable', `Cannot reach the charger at ${config.chargerUrl}.`)
    }

    if (response.status === 401) {
        await response.body?.cancel()
        throw new UpstreamError('unauthorized', 'The charger rejected the login from .env.')
    }
    if (!response.ok) {
        await response.body?.cancel()
        throw new UpstreamError('upstream_status', `The charger answered HTTP ${response.status}.`)
    }

    try {
        return await response.json()
    } catch {
        throw new UpstreamError('invalid_response', 'The charger answered with something that is not JSON.')
    }
}

function cachedUpstream(path, maxAgeMs, project = (data) => data) {
    let latest
    let pending

    return () => {
        if (latest && Date.now() - latest.fetchedAt < maxAgeMs) {
            return Promise.resolve(latest)
        }
        pending ??= fetchUpstream(path)
            .then((data) => {
                latest = { fetchedAt: Date.now(), data: project(data) }
                return latest
            })
            .finally(() => {
                pending = undefined
            })
        return pending
    }
}

function sendJson(response, status, body) {
    response.writeHead(status, {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
    })
    response.end(JSON.stringify(body))
}

async function serveUpstream(response, read) {
    try {
        sendJson(response, 200, await read())
    } catch (error) {
        if (!(error instanceof UpstreamError)) throw error
        sendJson(response, 502, { error: { code: error.code, message: error.message } })
    }
}

async function serveStatic(response, pathname) {
    let filePath
    try {
        filePath = resolve(publicDir, `.${decodeURIComponent(pathname === '/' ? '/index.html' : pathname)}`)
    } catch {
        return sendJson(response, 400, { error: { code: 'bad_path', message: 'Malformed path.' } })
    }

    if (!filePath.startsWith(publicDir.endsWith(sep) ? publicDir : `${publicDir}${sep}`)) {
        return sendJson(response, 404, { error: { code: 'not_found', message: 'Not found.' } })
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
        sendJson(response, 404, { error: { code: 'not_found', message: 'Not found.' } })
    }
}

async function handle(request, response) {
    const { pathname } = new URL(request.url ?? '/', 'http://localhost')

    if (request.method !== 'GET') {
        return sendJson(response, 405, { error: { code: 'read_only', message: 'This version only reads from the charger.' } })
    }

    const read = readers[pathname]
    if (read) return serveUpstream(response, read)
    if (pathname.startsWith('/api/')) {
        return sendJson(response, 404, { error: { code: 'not_found', message: 'Unknown endpoint.' } })
    }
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
            sendJson(response, 500, { error: { code: 'internal', message: 'The local server failed.' } })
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
    const hosts = config.host === '0.0.0.0' ? ['localhost', ...lanAddresses()] : [config.host]
    console.log(`Grizzl-E dashboard, reading ${config.chargerUrl}`)
    for (const host of hosts) console.log(`  http://${host}:${config.port}`)
})
