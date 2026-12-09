import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { describe, it } from 'node:test'

import { parseEventLog } from '../src/models/event-log.model.mjs'
import { describeEvent, EventFilters, EventTones, toEventLog } from '../public/events.js'

const header = 'TS,Src,Evt,cId,Data0,Data1,Data2,v1,v2,v3,c1,c2,c3,power,energy'
const csv = await readFile(new URL('./fixtures/events.csv', import.meta.url), 'utf8')
const rows = parseEventLog(csv)
const now = Date.parse('2026-12-09T15:00:00')

function entry(source, eventName, data = [], extra = {}) {
    return {
        at: '2026-12-09T10:00:00',
        source,
        event: eventName,
        connector: '',
        data: [...data, '', '', ''].slice(0, Math.max(3, data.length)),
        volts: [null, null, null],
        amps: [null, null, null],
        power: null,
        energy: null,
        ...extra,
    }
}

describe('parseEventLog', () => {
    it('reads a meter reading with its numbers', () => {
        const [reading] = parseEventLog(`${header}\n2026-12-09T00:42:12,TX,MeterValues,1,,,8457104,204,0,0,32.69, 0.00, 0.00, 6.67,144.00,\n`)
        assert.deepEqual(reading, {
            at: '2026-12-09T00:42:12',
            source: 'TX',
            event: 'MeterValues',
            connector: '1',
            data: ['', '', '8457104'],
            volts: [204, 0, 0],
            amps: [32.69, 0, 0],
            power: 6.67,
            energy: 144,
        })
    })

    for (const { case: name, line } of [
        { case: 'is all zeros', line: '0000-00-00T00:00:00,SYS,Power on,,,,,,,,,,,,,' },
        { case: 'is from before the clock was set', line: '2000-01-01T04:48:21,WI,Connected,,,,-71,,,,,,,,,' },
    ]) {
        it(`leaves the time out when it ${name}`, () => {
            assert.equal(parseEventLog(`${header}\n${line}\n`)[0].at, null)
        })
    }

    it('keeps an extra data cell instead of shifting the numbers', () => {
        const [cleared] = parseEventLog(`${header}\n2026-11-27T11:34:18,RX,ClearChargingProfile,,2, 1,,,,,,,,,,,\n`)
        assert.deepEqual(cleared.data, ['2', '1', '', ''])
        assert.equal(cleared.power, null)
    })

    it('reads every row of a real log in the order the charger wrote them', () => {
        assert.equal(rows.length, 414)
        assert.equal(rows[0].at, '2026-11-28T11:10:21')
        assert.equal(rows.at(-1).event, 'SetChargingProfile')
    })
})

describe('describeEvent', () => {
    for (const { case: name, given, label, tone, key } of [
        { case: 'a Wi-Fi drop', given: entry('WI', 'DisConnected'), label: 'Wi-Fi lost', tone: EventTones.Warn, key: true },
        { case: 'a limit set from the app', given: entry('RX', 'SetChargingProfile', ['32.00:0 -1.00:-1 -1.00:-1...']), label: 'App set the limit to 32 A', tone: EventTones.Plain, key: true },
        { case: 'a pause from the app', given: entry('RX', 'SetChargingProfile', ['0.00:0 -1.00:-1 -1.00:-1...']), label: 'App paused charging', tone: EventTones.Warn, key: true },
        { case: 'a start the charger turned down', given: entry('TX', 'RemoteStartTransaction', ['Rejected']), label: 'Charger turned the start down', tone: EventTones.Warn, key: true },
        { case: 'a start the charger agreed to', given: entry('TX', 'RemoteStartTransaction', ['Accepted']), label: 'Charger agreed to start', tone: EventTones.Plain, key: false },
        { case: 'a heartbeat', given: entry('TX', 'HeartBeat'), label: 'Heartbeat to the cloud', tone: EventTones.Plain, key: false },
        { case: 'a plug fault', given: entry('TX', 'StatusNotification', ['Faulted', 'GroundFailure'], { connector: '1' }), label: 'Fault', tone: EventTones.Bad, key: true },
        { case: 'the whole charger being ready', given: entry('TX', 'StatusNotification', ['Available', 'NoError'], { connector: '0' }), label: 'Ready', tone: EventTones.Plain, key: false },
        { case: 'an installed firmware', given: entry('TX', 'FirmwareStatusNotification', ['Installed']), label: 'Firmware installed', tone: EventTones.Good, key: true },
    ]) {
        it(`describes ${name}`, () => {
            const description = describeEvent(given)
            assert.deepEqual({ label: description.label, tone: description.tone, key: description.key }, { label, tone, key })
        })
    }

    it('names the fault code', () => {
        assert.equal(describeEvent(entry('TX', 'StatusNotification', ['Faulted', 'GroundFailure'], { connector: '1' })).detail, 'GroundFailure')
    })

    it('shows a meter reading in units', () => {
        const reading = entry('TX', 'MeterValues', ['', '', '8457104'], { volts: [204, 0, 0], amps: [32.69, 0, 0], power: 6.67, energy: 144 })
        assert.equal(describeEvent(reading).detail, '6.67 kW · 32.7 A · 204 V · 0.14 kWh')
    })

    it('keeps an event it does not know, with what it carried', () => {
        assert.deepEqual(describeEvent(entry('TX', 'DataTransfer', ['vendor'])), {
            label: 'DataTransfer',
            detail: 'TX · vendor',
            tone: EventTones.Plain,
            key: false,
        })
    })
})

describe('toEventLog', () => {
    const log = toEventLog(rows, { now, pageSize: Infinity })

    it('rebuilds each charging session from its start, readings and end, newest first', () => {
        assert.deepEqual(
            log.sessions.map(({ id, start, end, duration, energy, startedBy, endedBy }) => ({ id, start, end, duration, energy, startedBy, endedBy })),
            [
                { id: '8480413', start: '10:07', end: '12:52', duration: '2 h 46 min', energy: '4.16', startedBy: 'Started from the app', endedBy: 'Ended at the charger' },
                { id: '8480377', start: '10:02', end: '10:07', duration: '5 min', energy: '0.14', startedBy: 'Started from the app', endedBy: 'Stopped from the app' },
                { id: '8457104', start: '00:40', end: '10:02', duration: '9 h 21 min', energy: '55.05', startedBy: 'Started from the app', endedBy: 'Ended without a cloud connection' },
            ],
        )
    })

    it('says when the last reading of a session that ended offline was taken', () => {
        const overnight = log.sessions.find((session) => session.id === '8457104')
        assert.equal(overnight.lastReading, 'energy as of 08:57')
        assert.equal(overnight.lowestVoltage, '184 V')
        assert.equal(overnight.peakPower, '7.1 kW')
    })

    it('says in a few words how each session went', () => {
        const byId = Object.fromEntries(log.sessions.map((session) => [session.id, session.facts]))
        assert.deepEqual(byId['8480413'], ['2 h 46 min', 'power up to 6.5 kW', 'voltage down to 197 V'])
    })

    for (const { case: name, readings, facts } of [
        { case: 'logged no reading', readings: [], facts: ['6 min', 'No energy logged'] },
        { case: 'took no energy', readings: [{ at: '2026-12-09T10:03:00', energy: 2, power: 0, volts: [224, 0, 0] }], facts: ['6 min', 'The car did not charge'] },
    ]) {
        it(`says so when a session ${name}`, () => {
            const ended = toEventLog(
                [
                    entry('RX', 'StartTransaction', ['Accepted', '', '7']),
                    ...readings.map((reading) => entry('TX', 'MeterValues', ['', '', '7'], reading)),
                    entry('RX', 'StopTransaction', ['', '', '7'], { at: '2026-12-09T10:06:00' }),
                ],
                { now },
            )
            assert.deepEqual(ended.sessions[0].facts, facts)
        })
    }

    it('shows the newest open session as ongoing while the charger has a session', () => {
        const rows = [entry('RX', 'StartTransaction', ['Accepted', '', '42'], { at: '2026-12-09T14:20:00' })]
        const [charging] = toEventLog(rows, { now, charging: true }).sessions
        assert.deepEqual(
            { live: charging.live, end: charging.end, endedBy: charging.endedBy, facts: charging.facts },
            { live: true, end: 'now', endedBy: 'Ongoing', facts: ['40 min', 'No energy logged yet'] },
        )
        const [idle] = toEventLog(rows, { now, charging: false }).sessions
        assert.deepEqual({ live: idle.live, end: idle.end, endedBy: idle.endedBy }, { live: false, end: '…', endedBy: 'End not logged' })
    })

    it('never calls an older open session ongoing', () => {
        const sessions = toEventLog(
            [
                entry('RX', 'StartTransaction', ['Accepted', '', '41'], { at: '2026-12-09T09:00:00' }),
                entry('RX', 'StartTransaction', ['Accepted', '', '42'], { at: '2026-12-09T10:00:00' }),
                entry('RX', 'StopTransaction', ['', '', '42'], { at: '2026-12-09T11:00:00' }),
            ],
            { now, charging: true },
        ).sessions
        assert.deepEqual(
            sessions.map(({ id, live }) => ({ id, live })),
            [
                { id: '42', live: false },
                { id: '41', live: false },
            ],
        )
    })

    it('marks a session with no end as not ended', () => {
        const started = toEventLog([entry('RX', 'StartTransaction', ['Accepted', '', '42'])], { now })
        assert.equal(started.sessions[0].open, true)
        assert.equal(started.sessions[0].endedBy, 'End not logged')
        assert.equal(started.sessions[0].startedBy, 'Started at the charger')
    })

    it('sums up the period, outages and power-ons', () => {
        assert.deepEqual(log.summary, {
            period: 'Sat 28 Nov – Today',
            entries: 414,
            sessions: 3,
            energy: '59.3',
            wifiOutages: 3,
            cloudDrops: 2,
            powerOns: 3,
        })
    })

    it('groups events by day, newest day and newest event first', () => {
        assert.deepEqual(
            log.days.map((day) => day.label),
            ['Today', 'Yesterday', 'Sat 28 Nov'],
        )
        assert.equal(log.days[0].items[0].label, 'App set the limit to 10 A')
        assert.equal(log.days[0].items[0].time, '14:43')
    })

    it('folds a run of the same event into one line with a count and a time span', () => {
        const drops = log.days[0].items.find((item) => item.label === 'Cloud disconnected' && item.count > 1)
        assert.deepEqual({ count: drops.count, time: drops.time, until: drops.until }, { count: 8, time: '11:12', until: '11:43' })
    })

    it('files an event logged before the clock was set under the day that follows', () => {
        const yesterday = log.days.find((day) => day.label === 'Yesterday')
        const powerOn = yesterday.items.find((item) => item.label === 'Charger powered on')
        assert.equal(powerOn.time, '—')
        assert.equal(powerOn.timeKnown, false)
    })

    it('says so when the charger clock went back', () => {
        const jump = log.days[0].items.find((item) => item.label.startsWith('Charger clock moved back'))
        assert.equal(jump.label, 'Charger clock moved back by 1 h 00 min')
        assert.equal(jump.time, '11:04')
    })

    it('shows the cloud chatter only when asked for everything', () => {
        const count = (filtered) => filtered.days.flatMap((day) => day.items).filter((item) => item.label === 'Heartbeat to the cloud').length
        assert.equal(count(log), 0)
        assert.ok(count(toEventLog(rows, { now, filter: EventFilters.All, pageSize: Infinity })) > 0)
    })

    it('copes with an empty log', () => {
        assert.deepEqual(toEventLog([], { now }), {
            summary: { period: '', entries: 0, sessions: 0, energy: '0.0', wifiOutages: 0, cloudDrops: 0, powerOns: 0 },
            sessions: [],
            days: [],
            page: { index: 0, count: 1, total: 0, from: 0, to: 0 },
        })
    })
})

describe('event pages', () => {
    const everything = toEventLog(rows, { now, pageSize: Infinity })
    const flat = (log) => log.days.flatMap((day) => day.items.map((item) => `${day.key} ${item.time} ${item.label}`))

    it('shows the newest 20 events first', () => {
        const first = toEventLog(rows, { now })
        assert.equal(flat(first).length, 20)
        assert.deepEqual(flat(first), flat(everything).slice(0, 20))
        assert.deepEqual(first.page, { index: 0, count: Math.ceil(everything.page.total / 20), total: everything.page.total, from: 1, to: 20 })
    })

    it('carries on where the previous page stopped, even in the middle of a day', () => {
        const second = toEventLog(rows, { now, page: 1 })
        assert.deepEqual(flat(second), flat(everything).slice(20, 40))
        assert.equal(second.days[0].key, '2026-12-09')
    })

    it('counts every event of a day, not only those on the page', () => {
        const today = everything.days.find((day) => day.key === '2026-12-09')
        assert.equal(toEventLog(rows, { now }).days[0].events, today.events)
    })

    it('ends with what is left on the last page', () => {
        const { page } = everything
        const last = toEventLog(rows, { now, page: Math.ceil(page.total / 20) - 1 })
        assert.equal(last.page.to, page.total)
        assert.deepEqual(flat(last), flat(everything).slice(last.page.from - 1))
    })

    for (const { case: name, page, index } of [
        { case: 'before the first', page: -3, index: 0 },
        { case: 'past the last', page: 999, index: Math.ceil(toEventLog(rows, { now, pageSize: Infinity }).page.total / 20) - 1 },
    ]) {
        it(`shows the nearest page for a page ${name}`, () => {
            assert.equal(toEventLog(rows, { now, page }).page.index, index)
        })
    }

    it('has more pages when everything is shown', () => {
        assert.ok(toEventLog(rows, { now, filter: EventFilters.All }).page.count > toEventLog(rows, { now }).page.count)
    })
})
