import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { describe, it } from 'node:test'

import { toNetworkSettings } from '../src/models/network.model.mjs'
import { toNetworkView } from '../public/model.js'

const init = JSON.parse(await readFile(new URL('./fixtures/init.json', import.meta.url), 'utf8'))
const passwords = Object.entries(init)
    .filter(([key, value]) => /password/i.test(key) && value !== '')
    .map(([, value]) => value)

describe('toNetworkSettings', () => {
    it('never carries a password, only whether one is set', () => {
        const serialized = JSON.stringify(toNetworkSettings(init))

        assert.equal(passwords.length, 3)
        for (const password of passwords) assert.equal(serialized.includes(password), false)
        assert.equal(/password"\s*:\s*"/i.test(serialized), false)
    })

    it('reads the networks the charger page shows', () => {
        const settings = toNetworkSettings(init)

        assert.equal(settings.stationEnabled, true)
        assert.deepEqual(settings.hotspot, { broadcast: 0, name: '', passwordSet: false })
        assert.deepEqual(settings.networks[0], {
            slot: 1,
            name: "Zhuravlov's residence",
            passwordSet: true,
            autoConnect: true,
            staticIp: false,
            address: '',
            gateway: '',
            bindToRouter: false,
            routerMac: '',
        })
        assert.equal(settings.networks[1].name, 'Country_House')
        assert.equal(settings.networks[1].routerMac, '50:88:11:b3:44:8a')
        assert.equal(settings.networks[2].passwordSet, false)
        assert.deepEqual(settings.pageAccess, { username: 'zhuravlov', passwordSet: true })
        assert.equal(settings.unitMac, '94:51:DC:AA:E2:EC')
    })

    const variations = [
        { case: 'the station is off', patch: { WifiMode: 2 }, read: (settings) => settings.stationEnabled, expected: false },
        { case: 'a name arrives URI-encoded', patch: { ssidName: 'Caf%C3%A9%20Wi-Fi' }, read: (settings) => settings.networks[0].name, expected: 'Café Wi-Fi' },
        { case: 'a name holds a stray percent sign', patch: { ssidName: '100% fibre' }, read: (settings) => settings.networks[0].name, expected: '100% fibre' },
        { case: 'the broadcast mode is unknown', patch: { broadcastMode: 7 }, read: (settings) => settings.hotspot.broadcast, expected: null },
        { case: 'static IP is set on the second network', patch: { stat_ip_s2: 1, stat_ip2: '192.168.1.70', stat_gw2: '192.168.1.1' }, read: (settings) => `${settings.networks[1].staticIp} ${settings.networks[1].address} ${settings.networks[1].gateway}`, expected: 'true 192.168.1.70 192.168.1.1' },
    ]

    for (const { case: name, patch, read, expected } of variations) {
        it(`reads the settings when ${name}`, () => {
            assert.equal(read(toNetworkSettings({ ...init, ...patch })), expected)
        })
    }
})

describe('toNetworkView', () => {
    it('shows saved passwords as saved and empty slots as not set', () => {
        const view = toNetworkView(toNetworkSettings(init))

        assert.deepEqual(view.fields.hotspotPassword, { value: '', placeholder: 'Charger default' })
        assert.deepEqual(view.fields.pagePassword, { value: '', placeholder: '•••••••• saved' })
        assert.deepEqual(
            view.slots.map((slot) => [slot.title, slot.state, slot.fields.password.placeholder]),
            [
                ['Primary Wi-Fi', '', '•••••••• saved'],
                ['Second Wi-Fi', '', '•••••••• saved'],
                ['Third Wi-Fi', 'Not set', 'No password'],
            ],
        )
        assert.deepEqual(view.slots[0].fields.address, { value: '', placeholder: 'DHCP' })
    })
})
