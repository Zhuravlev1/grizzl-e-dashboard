import { InvalidWrite, RequestError, UpstreamError } from '../errors.mjs'
import { sendError, sendJson } from './response.mjs'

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

export function createRequestListener({ routes, serveStatic, logError = console.error }) {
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

    return (request, response) => {
        handle(request, response).catch((error) => {
            logError(error)
            if (!response.headersSent) {
                sendError(response, 500, 'internal', 'The local server failed.')
            } else {
                response.end()
            }
        })
    }
}
