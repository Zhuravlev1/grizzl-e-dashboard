import { RequestError } from '../errors.mjs'

const maxBodyBytes = 16 * 1024

function originHost(origin) {
    try {
        return new URL(origin).host
    } catch {
        return undefined
    }
}

export function assertSameOrigin(request) {
    const site = request.headers['sec-fetch-site']
    const origin = request.headers.origin
    const crossSite = (site !== undefined && site !== 'same-origin' && site !== 'none') || (origin !== undefined && originHost(origin) !== request.headers.host)
    if (crossSite) throw new RequestError(403, 'cross_site', 'Changes are only accepted from this dashboard.')
}

export async function readJson(request) {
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
