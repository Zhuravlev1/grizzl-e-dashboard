export function sendJson(response, statusCode, body, headers = {}) {
    response.writeHead(statusCode, {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
        ...headers,
    })
    response.end(JSON.stringify(body))
}

export function sendError(response, statusCode, code, message) {
    sendJson(response, statusCode, { error: { code, message } })
}
