import { createServer } from 'node:http'
import { networkInterfaces } from 'node:os'

import { createApp } from './src/app.mjs'
import { loadConfig } from './src/config.mjs'
import { ConfigError } from './src/errors.mjs'

function readConfig(env) {
    try {
        return loadConfig(env)
    } catch (error) {
        if (!(error instanceof ConfigError)) throw error
        console.error(error.message)
        process.exit(1)
    }
}

function lanAddresses() {
    return Object.values(networkInterfaces())
        .flat()
        .filter((address) => address && address.family === 'IPv4' && !address.internal)
        .map((address) => address.address)
}

const config = readConfig(process.env)
const app = createApp(config)
const server = createServer(app.requestListener)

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
    console.log(`Grizzl-E dashboard for ${app.chargerOrigin}`)
    for (const host of hosts) console.log(`  http://${host}:${port}`)
    app.recorder.start()
})
