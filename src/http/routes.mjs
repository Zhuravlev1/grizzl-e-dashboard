import { RequestError } from '../errors.mjs'
import { assertSameOrigin, readJson } from './request.mjs'

const guarded = (handler) => async (request) => {
    assertSameOrigin(request)
    return handler(await readJson(request))
}

export function createRoutes({ statusService, settingsService, networkService, eventLogService, chargeService, demo }) {
    return new Map([
        [
            'GET /api/status',
            async () => {
                const status = await statusService.current()
                return { body: demo ? { ...status, demo: true } : status }
            },
        ],
        ['GET /api/events', async () => ({ body: await eventLogService.entries() })],
        ['GET /api/charges', async () => ({ body: { data: chargeService.list() } })],
        [
            'GET /api/charge',
            async (request) => {
                const id = new URL(request.url, 'http://localhost').searchParams.get('id')
                const charge = chargeService.detail(id)
                if (!charge) throw new RequestError(404, 'not_found', 'There is no recorded charge with that id.')
                return { body: { data: charge } }
            },
        ],
        [
            'GET /api/events.csv',
            async () => {
                const { fileName, text } = await eventLogService.csv()
                return {
                    text,
                    headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="${fileName}"` },
                }
            },
        ],
        ['GET /api/sessions', async () => ({ body: await statusService.sessions() })],
        ['GET /api/network', async () => ({ body: await networkService.settings() })],
        ['POST /api/settings', guarded(async (change) => ({ body: await settingsService.writeSetting(change) }))],
        ['POST /api/actions', guarded(async (action) => ({ body: await settingsService.runAction(action) }))],
        ['POST /api/network/station', guarded(async (change) => ({ body: await networkService.saveStation(change) }))],
        ['POST /api/network/hotspot', guarded(async (change) => ({ body: await networkService.saveHotspot(change) }))],
        ['POST /api/network/page-access', guarded(async (change) => ({ body: await networkService.savePageAccess(change) }))],
        ['POST /api/network/scan', guarded(async () => ({ body: await networkService.scan() }))],
    ])
}
