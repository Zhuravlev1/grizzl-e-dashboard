import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { describe, it } from 'node:test'

import {
    adaptiveVoltageFloor,
    clockDrift,
    describeClockDrift,
    describeCounterReset,
    describeSchedule,
    deviceClock,
    formatDuration,
    liveSessionStart,
    nearestSample,
    signalStrength,
    splitWindow,
    summarizeSessions,
    toSample,
    toSessions,
    toSettingWrite,
    toView,
} from '../public/model.js'

const readFixture = async (name) => JSON.parse(await readFile(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'))

const snapshot = await readFixture('main.json')
const log = await readFixture('sessions.json')

describe('schedule forecast', () => {
    const schedule = { name: 'Schedule 1', start: 1380, stop: 420, enabled: true }
    const rate = { name: 'Rate 2', start: 1320, stop: 360, enabled: true }

    for (const { case: name, now, options, schedules, transition } of [
        {
            case: 'finds the overnight opening even when the rate changes earlier',
            now: 1200,
            options: { activeRate: 0 },
            schedules: [schedule],
            transition: 'Schedule 1 opens 23:00 · Rate 2',
        },
        {
            case: 'uses the next day for a morning stop',
            now: 1410,
            options: { activeRate: 1 },
            schedules: [schedule],
            transition: 'Next change tomorrow at 06:00 · Schedule 1 · Primary rate',
        },
        {
            case: 'flags overlapping schedules at the next transition',
            now: 1410,
            options: { activeRate: 1 },
            schedules: [schedule, { ...schedule, name: 'Schedule 2', start: 1440 - 15 }],
            transition: 'Schedule or rate windows overlap. The next change is uncertain.',
        },
    ]) {
        it(name, () => {
            assert.equal(describeSchedule({ now, schedules, rates: [rate] }, options).transition, transition)
        })
    }
})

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

describe('why the charger holds back', () => {
    const midnight = 1_796_774_400
    const at = (hours, minutes = 0) => midnight + (hours * 60 + minutes) * 60
    const overnightSchedule1 = { sh1Enabled: 1, sh1Start: 1380, sh1Stop: 420, suspendLimits: 0 }

    for (const { case: name, patch, hint, tab } of [
        {
            case: 'schedule 1 opens later tonight',
            patch: { ...overnightSchedule1, state: 5, subState: 5, systemTime: at(21, 47) },
            hint: 'Starts at 23:00 · in 1 h 13 min\nSchedule 1: 23:00–07:00 next day',
            tab: 'schedule',
        },
        {
            case: 'schedule 1 already closed for today',
            patch: { sh1Enabled: 1, sh1Start: 60, sh1Stop: 300, suspendLimits: 0, state: 3, subState: 5, systemTime: at(6) },
            hint: 'Starts tomorrow at 01:00 · in 19 h\nSchedule 1: 01:00 – 05:00',
            tab: 'schedule',
        },
        {
            case: 'schedule 1 caps the current inside its window',
            patch: { ...overnightSchedule1, sh1CurrentEnable: 1, sh1CurrentValue: 16, state: 4, subState: 5, systemTime: at(23, 30) },
            hint: 'Schedule 1 holds the current at 16 A until 07:00.',
            tab: 'schedule',
        },
        {
            case: 'schedule 2 used up its energy cap',
            patch: { sh2Enabled: 1, sh2Start: 1380, sh2Stop: 420, sh2EnergyValue: 10, suspendLimits: 0, state: 5, subState: 8, systemTime: at(2) },
            hint: 'Schedule 2 reached its energy cap of 10.0 kWh.\nStarts at 23:00 · in 21 h',
            tab: 'schedule',
        },
        {
            case: 'the session energy limit is reached',
            patch: { energyLimit: 12, state: 5, subState: 2 },
            hint: 'The session reached its energy limit of 12.0 kWh.',
            tab: 'schedule',
        },
        {
            case: 'charging is paused here',
            patch: { evseEnabled: 1, state: 6, subState: 1 },
            hint: 'Select Allow charging under Controls to resume.',
            tab: '',
        },
        {
            case: 'adaptive mode lowers the current',
            patch: { state: 4, subState: 10 },
            hint: 'Adaptive mode lowers the current while the grid voltage sags.',
            tab: 'advanced',
        },
        { case: 'nothing limits it', patch: { state: 4, subState: 0 }, hint: '', tab: '' },
        { case: 'the charger is in error', patch: { state: 7, subState: 5 }, hint: '', tab: '' },
    ]) {
        it(`explains it when ${name}`, () => {
            const view = toView({ ...snapshot, ...patch })

            assert.equal(view.text.limitHint, hint)
            assert.equal(view.limitTab, tab)
        })
    }

    it('says it waits for the schedule when the charger calls a schedule stop complete', () => {
        const view = toView({ ...snapshot, ...overnightSchedule1, state: 5, subState: 5, pilot: 1, systemTime: at(21, 47) })

        assert.equal(view.text.stateLabel, 'Waiting for schedule')
    })
})

describe('average power while charging', () => {
    for (const { case: name, patch, latestCharge, expected } of [
        {
            case: 'the running session is being recorded',
            patch: { sessionStarted: 1 },
            latestCharge: { active: true, energyKwh: 2.8, averagePowerKw: 6.5 },
            expected: '6.50',
        },
        {
            case: 'the running session has not charged while recorded',
            patch: { sessionStarted: 1 },
            latestCharge: { active: true, energyKwh: 0.06, averagePowerKw: null },
            expected: '—',
        },
        {
            case: 'the last session ended with the energy the charger reports',
            patch: { sessionStarted: 0, sessionEnergy: 12.345 },
            latestCharge: { active: false, energyKwh: 12.345, averagePowerKw: 6.81 },
            expected: '6.81',
        },
        {
            case: 'the last session was not the one the dashboard recorded',
            patch: { sessionStarted: 0, sessionEnergy: 9.5 },
            latestCharge: { active: false, energyKwh: 12.345, averagePowerKw: 6.81 },
            expected: '—',
        },
        {
            case: 'a session runs but the dashboard only has a finished charge',
            patch: { sessionStarted: 1 },
            latestCharge: { active: false, energyKwh: 2.886, averagePowerKw: 6.81 },
            expected: '—',
        },
        { case: 'the dashboard recorded nothing', patch: { sessionStarted: 1 }, latestCharge: null, expected: '—' },
    ]) {
        it(`shows ${expected} when ${name}`, () => {
            assert.equal(toView({ ...snapshot, ...patch }, latestCharge).text.sessionAvgPower, expected)
        })
    }
})

describe('limits the charger reports as unset', () => {
    for (const { case: name, raw, shown, hours, minutes, money } of [
        { case: 'a time limit of 500000 s or more', raw: { timeLimit: 500_000 }, shown: { timeLimit: 'Not set' }, hours: '', minutes: '' },
        { case: 'a set time limit', raw: { timeLimit: 5400 }, shown: { timeLimit: '1 h 30 min' }, hours: 1, minutes: 30 },
        { case: 'a cost limit above 20000', raw: { moneyLimit: 65_535 }, shown: { moneyLimit: 'Not set' }, money: '' },
        { case: 'a set cost limit', raw: { moneyLimit: 150 }, shown: { moneyLimit: '150.00 ₴' }, money: 150 },
    ]) {
        it(`reads ${name}`, () => {
            const view = toView({ ...snapshot, ...raw })
            const [field, text] = Object.entries(shown)[0]
            assert.equal(view.text[field], text)
            if (hours !== undefined) assert.deepEqual([view.controls.timeLimitHours, view.controls.timeLimitMinutes], [hours, minutes])
            if (money !== undefined) assert.equal(view.controls.moneyLimit, money)
        })
    }
})

describe('device and cloud details', () => {
    for (const { case: name, raw, field, expected } of [
        { case: 'a verified firmware', raw: { verFWStatus: 1 }, field: 'firmwareCheck', expected: 'Verified' },
        { case: 'an unverified firmware', raw: { verFWStatus: 0 }, field: 'firmwareCheck', expected: 'Not verified' },
        { case: 'no registration attempt', raw: { SNflag: 0 }, field: 'registration', expected: 'Not attempted' },
        { case: 'a serial already used', raw: { SNflag: 6 }, field: 'registration', expected: 'Failed: serial already registered' },
        { case: 'a registration code it does not know', raw: { SNflag: 42 }, field: 'registration', expected: 'Code 42' },
        { case: 'a start voltage not measured yet', raw: { aiVoltageStart: 0 }, field: 'adaptiveVoltageStart', expected: '—' },
        { case: 'a measured start voltage', raw: { aiVoltageStart: 226 }, field: 'adaptiveVoltageStart', expected: '226 V' },
    ]) {
        it(`shows ${name}`, () => {
            assert.equal(toView({ ...snapshot, ...raw }).text[field], expected)
        })
    }

    for (const { case: name, raw, expected } of [
        { case: 'the cloud setting the current', raw: { state: 2, subState: 9 }, expected: true },
        { case: 'a limit set here', raw: { state: 2, subState: 1 }, expected: false },
        { case: 'error 9, a diode fault', raw: { state: 7, subState: 9 }, expected: false },
    ]) {
        it(`${expected ? 'flags' : 'does not flag'} ${name} as an external limit`, () => {
            assert.equal(toView({ ...snapshot, ...raw }).externalLimit, expected)
        })
    }

    it('warns only about an unverified firmware', () => {
        assert.equal(toView({ ...snapshot, verFWStatus: 0 }).firmwareUnverified, true)
        assert.equal(toView({ ...snapshot, verFWStatus: 1 }).firmwareUnverified, false)
    })

    for (const { aiStatus, mode } of [
        { aiStatus: 0, mode: 'off' },
        { aiStatus: 1, mode: 'voltage' },
        { aiStatus: 2, mode: 'auto' },
        { aiStatus: 3, mode: 'power' },
    ]) {
        it(`shows the ${mode} adaptive details for mode ${aiStatus}`, () => {
            assert.equal(toView({ ...snapshot, aiStatus }).adaptiveMode, mode)
        })
    }

    for (const { minVoltage, floor } of [
        { minVoltage: 180, floor: 190 },
        { minVoltage: 150, floor: 160 },
        { minVoltage: undefined, floor: 160 },
    ]) {
        it(`lets the undervoltage threshold go down to ${floor} V when the minimum voltage is ${minVoltage ?? 'unknown'}`, () => {
            assert.equal(adaptiveVoltageFloor(minVoltage), floor)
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
        { case: 'a strong signal', rssi: -50, expected: { bars: 4, label: 'signal.excellent' } },
        { case: 'the signal the charger has now', rssi: -81, expected: { bars: 1, label: 'signal.weak' } },
        { case: 'a barely-there signal', rssi: -92, expected: { bars: 0, label: 'signal.veryWeak' } },
        { case: 'a missing reading', rssi: undefined, expected: { bars: 0, label: 'signal.unknown' } },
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

describe('describeCounterReset', () => {
    const now = Date.parse('2026-12-09T15:00:00')

    for (const { case: name, at, text: expected } of [
        { case: 'this year', at: Date.parse('2026-12-01T08:00:00'), text: 'since 1 Dec' },
        { case: 'an earlier year', at: Date.parse('2025-06-15T08:00:00'), text: 'since 15 Jun 2025' },
        { case: 'an unknown day', at: null, text: '' },
    ]) {
        it(`dates a reset from ${name}`, () => {
            assert.equal(describeCounterReset(at, now), expected)
        })
    }
})

describe('formatDuration', () => {
    it('writes hours without padding and minutes and seconds with it', () => {
        assert.equal(formatDuration(4788), '1:19:48')
        assert.equal(formatDuration(30_227), '8:23:47')
    })
})

describe('editable values', () => {
    it('reads each setting in the units its input edits', () => {
        const controls = toView({ ...snapshot, timeLimit: 9000, energyLimit: 12.5, sh1EnergyValue: 7.25 }).controls

        assert.deepEqual(
            {
                timeLimitHours: controls.timeLimitHours,
                timeLimitMinutes: controls.timeLimitMinutes,
                energyLimit: controls.energyLimit,
                sh1Energy: controls.sh1Energy,
                rate1: controls.rate1,
                rate2: controls.rate2,
                rate2Start: controls.rate2Start,
                rate2Stop: controls.rate2Stop,
                adaptiveVoltage: controls.adaptiveVoltage,
                minVoltage: controls.minVoltage,
                timeZone: controls.timeZone,
            },
            {
                timeLimitHours: 2,
                timeLimitMinutes: 30,
                energyLimit: 12.5,
                sh1Energy: 7.3,
                rate1: 4.32,
                rate2: 2.16,
                rate2Start: '23:00',
                rate2Stop: '07:00',
                adaptiveVoltage: 197,
                minVoltage: '180',
                timeZone: '3',
            },
        )
    })
})

describe('toSettingWrite', () => {
    for (const { case: name, control, value, siblings, expected } of [
        { case: 'a plain switch', control: 'oneCharge', value: true, siblings: {}, expected: { name: 'oneCharge', value: true } },
        { case: 'the hours of the time limit', control: 'timeLimitHours', value: 2, siblings: { timeLimitMinutes: '30' }, expected: { name: 'timeLimit', value: 9000 } },
        { case: 'the minutes of the time limit', control: 'timeLimitMinutes', value: 45, siblings: { timeLimitHours: '' }, expected: { name: 'timeLimit', value: 2700 } },
        { case: 'adaptive mode turned on with no mode picked', control: 'adaptiveEnabled', value: true, siblings: { adaptiveMode: '' }, expected: { name: 'adaptiveMode', value: 'voltage' } },
        { case: 'adaptive mode turned on with a mode picked', control: 'adaptiveEnabled', value: true, siblings: { adaptiveMode: 'power' }, expected: { name: 'adaptiveMode', value: 'power' } },
        { case: 'adaptive mode turned off', control: 'adaptiveEnabled', value: false, siblings: { adaptiveMode: 'power' }, expected: { name: 'adaptiveMode', value: 'off' } },
        { case: 'picking an adaptive mode', control: 'adaptiveMode', value: 'auto', siblings: {}, expected: { name: 'adaptiveMode', value: 'auto' } },
    ]) {
        it(`writes ${name}`, () => {
            const { name: setting, value: sent } = toSettingWrite(control, value, siblings)
            assert.deepEqual({ name: setting, value: sent }, expected)
        })
    }

    it('keeps showing both halves of the time limit while the charger catches up', () => {
        assert.deepEqual(toSettingWrite('timeLimitHours', 2, { timeLimitMinutes: '30' }).shown, { timeLimitHours: 2, timeLimitMinutes: 30 })
    })
})

describe('deviceClock', () => {
    for (const { case: name, offsetMinutes, expected } of [
        { case: 'Kyiv in winter', offsetMinutes: -120, expected: { time: 1_800_000_000, zone: 2 } },
        { case: 'New York', offsetMinutes: 300, expected: { time: 1_800_000_000, zone: -5 } },
        { case: 'India, whose half-hour offset the charger cannot hold', offsetMinutes: -330, expected: { time: 1_800_000_000 } },
    ]) {
        it(`sends the time and, where it fits, the zone for ${name}`, () => {
            assert.deepEqual(deviceClock(1_800_000_000_400, offsetMinutes), expected)
        })
    }
})

describe('toSample', () => {
    it('keeps the readings the chart draws, temperatures included', () => {
        assert.deepEqual(toSample(snapshot, 1_000), { t: 1_000, power: 2.134, current: snapshot.curMeas1, voltage: snapshot.voltMeas1, relayTemp: 18, plugTemp: 7 })
    })

    for (const { case: name, temperature2 } of [
        { case: 'reports a missing sensor', temperature2: -127 },
        { case: 'sends no value', temperature2: undefined },
    ]) {
        it(`leaves a temperature out when the charger ${name}`, () => {
            assert.equal(toSample({ ...snapshot, temperature2 }, 1_000).plugTemp, null)
        })
    }
})

describe('nearestSample', () => {
    const samples = [{ t: 1_000 }, { t: 3_000 }, { t: 9_000 }]

    for (const { case: name, time, expected } of [
        { case: 'before the first', time: 0, expected: 1_000 },
        { case: 'closer to the earlier of two', time: 1_900, expected: 1_000 },
        { case: 'closer to the later of two', time: 6_500, expected: 9_000 },
        { case: 'after the last', time: 20_000, expected: 9_000 },
    ]) {
        it(`picks the reading nearest a moment ${name}`, () => {
            assert.equal(nearestSample(samples, time).t, expected)
        })
    }

    it('finds nothing when there are no readings', () => {
        assert.equal(nearestSample([], 1_000), undefined)
    })
})
