import { ChargerClient } from './clients/charger.client.mjs'
import { createRequestListener } from './http/router.mjs'
import { createRoutes } from './http/routes.mjs'
import { createStaticHandler } from './http/static.mjs'
import { ChargeRepository } from './repositories/charge.repository.mjs'
import { ChargerRepository } from './repositories/charger.repository.mjs'
import { CounterResetRepository } from './repositories/counter-reset.repository.mjs'
import { CredentialsRepository } from './repositories/credentials.repository.mjs'
import { openDatabase } from './repositories/database.mjs'
import { ChargeRecorder } from './services/charge-recorder.service.mjs'
import { ChargeService } from './services/charge.service.mjs'
import { CounterService } from './services/counter.service.mjs'
import { EventLogService } from './services/event-log.service.mjs'
import { NetworkService } from './services/network.service.mjs'
import { SettingsService } from './services/settings.service.mjs'
import { StatusService } from './services/status.service.mjs'
import { WriteService } from './services/write.service.mjs'

export function createApp(config, { log = console.log, logError = console.error, demo = false } = {}) {
    const chargerClient = new ChargerClient({ url: config.chargerUrl, user: config.user, password: config.password })
    const database = openDatabase(config.dbFile)

    const chargerRepository = new ChargerRepository(chargerClient)
    const chargeRepository = new ChargeRepository(database)
    const counterResetRepository = new CounterResetRepository(database)
    const credentialsRepository = new CredentialsRepository(config.envFile)

    const counterService = new CounterService({ counterResetRepository })
    const writeService = new WriteService({ chargerRepository, log })
    const chargeService = new ChargeService({ chargeRepository, intervalMs: config.recordIntervalMs })
    const statusService = new StatusService({ chargerRepository, counterService, chargeService })
    const settingsService = new SettingsService({ chargerRepository, writeService, counterService })
    const networkService = new NetworkService({ chargerRepository, writeService, credentialsRepository, loginCheckTimeoutMs: config.loginCheckTimeoutMs })
    const eventLogService = new EventLogService({ chargerRepository })
    const recorder = new ChargeRecorder({ chargeRepository, read: () => statusService.watch(), intervalMs: config.recordIntervalMs, log })

    const routes = createRoutes({ statusService, settingsService, networkService, eventLogService, chargeService, demo })
    const requestListener = createRequestListener({ routes, serveStatic: createStaticHandler(config.publicDir), logError })

    return { requestListener, recorder, chargerOrigin: chargerRepository.origin }
}
