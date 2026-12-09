export const BroadcastModes = Object.freeze({
    AlwaysOn: 0,
    OffWhenConnected: 1,
    AlwaysOff: 2,
})

export const WifiModes = Object.freeze({
    HotspotOnly: 2,
    HotspotAndStation: 3,
})

export const stationSlots = Object.freeze(['', '2', '3'])

export function text(value) {
    if (typeof value !== 'string') return ''
    try {
        return decodeURIComponent(value)
    } catch {
        return value
    }
}

function isOn(value) {
    return Number(value) === 1
}

function isSet(value) {
    return typeof value === 'string' && value.length > 0
}

export function toNetworkSettings(init) {
    return {
        stationEnabled: Number(init.WifiMode) === WifiModes.HotspotAndStation,
        hotspot: {
            broadcast: Object.values(BroadcastModes).includes(Number(init.broadcastMode)) ? Number(init.broadcastMode) : null,
            name: text(init.ssidNameAP),
            passwordSet: isSet(init.ssidPasswordAP),
        },
        networks: stationSlots.map((suffix, index) => ({
            slot: index + 1,
            name: text(init[`ssidName${suffix}`]),
            passwordSet: isSet(init[`ssidPassword${suffix}`]),
            autoConnect: isOn(init[`auto_conn${suffix}`]),
            staticIp: isOn(init[`stat_ip_s${suffix}`]),
            address: text(init[`stat_ip${suffix}`]),
            gateway: text(init[`stat_gw${suffix}`]),
            bindToRouter: isOn(init[`mac_bind${suffix}`]),
            routerMac: text(init[`STA_MAC${suffix}`]),
        })),
        addressing: {
            netmask: text(init.stat_nm),
            dns1: text(init.dns1),
            dns2: text(init.dns2),
        },
        unitMac: text(init.ESP_MAC),
        pageAccess: {
            username: text(init.httpUsername),
            passwordSet: isSet(init.httpPassword),
        },
    }
}

export function toScanResults(results) {
    if (!Array.isArray(results)) return []
    const strongest = new Map()
    for (const result of results) {
        const name = text(result?.name)
        const rssi = Number(result?.rssi)
        if (!name || !Number.isFinite(rssi)) continue
        const known = strongest.get(name)
        if (!known || rssi > known.rssi) strongest.set(name, { name, rssi, mac: text(result.mac) })
    }
    return [...strongest.values()].sort((first, second) => second.rssi - first.rssi)
}
