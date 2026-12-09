import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { describe, it } from 'node:test'

import {
    clockDrift,
    describeClockDrift,
    formatDuration,
    liveSessionStart,
    signalStrength,
    splitWindow,
    summarizeSessions,
    toSessions,
    toView,
} from '../public/model.js'

const readFixture = async (name) => JSON.parse(await readFile(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'))

const snapshot = await readFixture('main.json')
const log = await readFixture('sessions.json')

describe('toView', () => {
    it('reads a charging snapshot the way the charger page shows it', () => {
        const view = toView(snapshot)

        assert.equal(view.tone, 'charging')
        assert.equal(view.text.stateLabel, 'Charging')
        assert.equal(view.text.detail, 'No limits')
        assert.equal(view.text.plugLabel, 'Car plugged in')
        assert.equal(view.text.power, '2.13')
        assert.equal(view.text.current, '9.9')
        assert.equal(view.text.voltage, '215')
        assert.equal(view.text.limit, '10')
        assert.equal(view.text.relayTemp, '18')
        assert.equal(view.text.plugTemp, '7')
        assert.equal(view.text.sessionDuration, '1:19:48')
        assert.equal(view.text.sessionStart, '10:07')
        assert.equal(view.text.rateName, 'Primary rate')
        assert.equal(view.text.rateValue, '4.32')
        assert.equal(view.text.rate2Window, '23:00 – 07:00')
        assert.equal(view.text.rate3Window, 'No window set')
        assert.equal(view.text.clock, '11:27')
        assert.equal(view.text.timeZone, 'UTC+3')
        assert.equal(view.text.signal, 'Weak · -81 dBm')
        assert.equal(view.text.counterACost, '1,464.75')
        assert.equal(view.controls.charging, 'allowed')
        assert.equal(view.controls.currentSet, 10)
        assert.equal(view.controls.ignoreLimits, true)
        assert.equal(view.controls.rate2Enabled, false)
        assert.equal(view.controls.sh1Start, '00:00')
        assert.deepEqual(view.timeline.rates[0], { name: 'Rate 2', value: '2.16', start: 1380, stop: 420, enabled: false })
    })

    it('reads the advanced settings the way the charger page shows them', () => {
        const view = toView(snapshot)

        assert.deepEqual(
            {
                rotateDisplay: view.controls.rotateDisplay,
                timerType: view.controls.timerType,
                chargerLanguage: view.controls.chargerLanguage,
                cloudEnabled: view.controls.cloudEnabled,
                cloudOfflineStart: view.controls.cloudOfflineStart,
            },
            { rotateDisplay: true, timerType: '0', chargerLanguage: '0', cloudEnabled: true, cloudOfflineStart: true },
        )
        assert.equal(view.text.minVoltage, '180 V')
        assert.equal(view.text.firmwareChecksum, '198B0291')
    })

    it('shows the error reason instead of the limit reason when the charger is in error', () => {
        const view = toView({ ...snapshot, state: 7, subState: 1 })

        assert.equal(view.tone, 'error')
        assert.equal(view.text.stateLabel, 'Error')
        assert.equal(view.text.detail, 'Protective earth fault')
    })

    const variations = [
        { case: 'the stop switch is on', patch: { evseEnabled: 1 }, read: (view) => view.controls.charging, expected: 'paused' },
        { case: 'the plug sensor is missing', patch: { temperature2: -55 }, read: (view) => view.text.plugTemp, expected: 'N/A' },
        { case: 'the second rate is active', patch: { activeTarif: 1 }, read: (view) => `${view.text.rateName} ${view.text.rateValue}`, expected: 'Rate 2 2.16' },
        { case: 'no car is plugged in', patch: { pilot: 0 }, read: (view) => view.text.plugLabel, expected: 'No car plugged in' },
        { case: 'no session is running', patch: { sessionStarted: 0 }, read: (view) => view.text.sessionTitle, expected: 'Last session' },
        { case: 'adaptive mode follows power', patch: { aiStatus: 3 }, read: (view) => view.controls.adaptiveMode, expected: 'power' },
        { case: 'adaptive mode is off', patch: { aiStatus: 0 }, read: (view) => view.text.adaptiveStatus, expected: 'Off' },
        { case: 'an unknown state arrives', patch: { state: 12 }, read: (view) => view.text.stateLabel, expected: 'Unknown state 12' },
    ]

    for (const { case: name, patch, read, expected } of variations) {
        it(`reads the snapshot when ${name}`, () => {
            assert.equal(read(toView({ ...snapshot, ...patch })), expected)
        })
    }
})

describe('splitWindow', () => {
    const windows = [
        { case: 'an empty window', start: 0, stop: 0, expected: [] },
        { case: 'a window inside one day', start: 60, stop: 420, expected: [[60, 420]] },
        { case: 'a window across midnight', start: 1380, stop: 420, expected: [[1380, 1440], [0, 420]] },
    ]

    for (const { case: name, start, stop, expected } of windows) {
        it(`splits ${name}`, () => {
            assert.deepEqual(splitWindow(start, stop), expected)
        })
    }
})

describe('signalStrength', () => {
    const readings = [
        { case: 'a strong signal', rssi: -50, expected: { bars: 4, label: 'Excellent' } },
        { case: 'the signal the charger has now', rssi: -81, expected: { bars: 1, label: 'Weak' } },
        { case: 'a barely-there signal', rssi: -92, expected: { bars: 0, label: 'Very weak' } },
        { case: 'a missing reading', rssi: undefined, expected: { bars: 0, label: 'Unknown' } },
    ]

    for (const { case: name, rssi, expected } of readings) {
        it(`grades ${name}`, () => {
            assert.deepEqual(signalStrength(rssi), expected)
        })
    }
})

describe('toSessions', () => {
    it('formats the charger log, newest first, scaled to the largest session', () => {
        const sessions = toSessions(log)

        assert.equal(sessions.length, 4)
        assert.deepEqual(
            { date: sessions[0].date, time: sessions[0].time, duration: sessions[0].duration, energy: sessions[0].energy, cost: sessions[0].cost },
            { date: '9 Dec', time: '10:07', duration: '1:23:29', energy: '3.02', cost: '13.04' },
        )
        assert.equal(sessions[2].share, 1)
        assert.equal(sessions[3].share, 0)
        assert.equal(sessions.some((session) => session.live), false)
    })

    it('marks the newest entry as live when it started when the running session did', () => {
        const sessions = toSessions(log, { liveStart: liveSessionStart(snapshot) })

        assert.equal(sessions[0].live, true)
        assert.equal(sessions[1].live, false)
    })

    it('does not mark anything live when no session is running', () => {
        assert.equal(liveSessionStart({ ...snapshot, sessionStarted: 0 }), null)
    })

    it('sums the listed sessions', () => {
        assert.deepEqual(summarizeSessions(toSessions(log)), { count: 4, energy: '59.3', cost: '256.24' })
    })
})

describe('clock drift', () => {
    const utcNowMs = 1_796_805_937_000
    const kyivWinterOffsetMinutes = -120

    const clocks = [
        { case: 'a charger left on summer time in winter', chargerUtcOffsetHours: 3, expected: '1 h ahead of this device' },
        { case: 'a charger on the right zone', chargerUtcOffsetHours: 2, expected: '' },
        { case: 'a charger half an hour slow', chargerUtcOffsetHours: 1.5, expected: '30 min behind this device' },
    ]

    for (const { case: name, chargerUtcOffsetHours, expected } of clocks) {
        it(`describes ${name}`, () => {
            const systemTime = utcNowMs / 1000 + chargerUtcOffsetHours * 3600
            assert.equal(describeClockDrift(clockDrift(systemTime, utcNowMs, kyivWinterOffsetMinutes)), expected)
        })
    }

    it('says nothing when the charger sends no clock', () => {
        assert.equal(describeClockDrift(clockDrift(undefined, utcNowMs, kyivWinterOffsetMinutes)), '')
    })
})

describe('formatDuration', () => {
    it('writes hours without padding and minutes and seconds with it', () => {
        assert.equal(formatDuration(4788), '1:19:48')
        assert.equal(formatDuration(30_227), '8:23:47')
    })
})
