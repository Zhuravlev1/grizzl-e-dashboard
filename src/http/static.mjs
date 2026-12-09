import { readFile } from 'node:fs/promises'
import { extname, resolve, sep } from 'node:path'

import { sendError } from './response.mjs'

const contentTypes = {
    '.html': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.ico': 'image/x-icon',
    '.webmanifest': 'application/manifest+json',
}

export function createStaticHandler(publicDir) {
    return async function serveStatic(response, pathname) {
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
}
