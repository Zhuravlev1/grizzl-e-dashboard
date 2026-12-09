import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { afterEach, beforeEach, describe, it } from 'node:test'

import { toNetworkSettings } from '../src/models/network.model.mjs'
import { Locales, setLocale, t, tc } from '../public/i18n.js'
import { LocaleDefinitions, sourceLocale } from '../public/locales/index.js'
import {
    AdaptiveModes,
    ChargerStates,
    describeClockDrift,
    ErrorReasons,
    formatNumber,
    LimitReasons,
    RateNames,
    RegistrationStates,
    toNetworkView,
    toSessions,
    toView,
} from '../public/model.js'

const read = (path) => readFile(new URL(path, import.meta.url), 'utf8')
const readFixture = async (name) => JSON.parse(await read(`./fixtures/${name}`))

const snapshot = await readFixture('main.json')
const log = await readFixture('sessions.json')
const init = await readFixture('init.json')
const page = await read('../public/index.html')
const boot = await read('../public/boot.js')
const scripts = {
    app: await read('../public/app.js'),
    model: await read('../public/model.js'),
    editor: await read('../public/editor.js'),
    api: await read('../public/api.js'),
    events: await read('../public/events.js'),
    charges: await read('../public/charges.js'),
}

const hasLetter = /\p{L}/u
const hasLatin = /[A-Za-z]/
const keptAsIs = new Set(['Grizzl-E', 'Wi-Fi', 'UA', 'EN', 'FR', 'SP', 'noPWM', 'VW', '°C'])
const deviceIdentifiers = new Set(['manufacturer', 'model', 'serial', 'firmwareMain', 'firmwareWifi', 'firmwareChecksum', 'address', 'timeZone'])
const translatedLocales = Object.values(Locales).filter((code) => code !== sourceLocale)

function decodeEntities(text) {
    return text.replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&quot;', '"').replaceAll('&amp;', '&')
}

function staticStrings(html) {
    const body = html.slice(html.indexOf('<body'))
    const texts = [...body.matchAll(/>([^<>]+)</g)].map(([, text]) => decodeEntities(text.replace(/\s+/g, ' ').trim()))
    const attributes = [...body.matchAll(/\s(?:title|aria-label|placeholder)="([^"]+)"/g)].map(([, value]) => decodeEntities(value))
    return [...new Set([...texts, ...attributes])].filter((text) => hasLetter.test(text) && !keptAsIs.has(text))
}

function translatedLiterals(source) {
    const calls = [...source.matchAll(/\bt\(\s*(['"])((?:\\.|(?!\1).)*)\1/g)].map(([, , text]) => text.replace(/\\(.)/g, '$1'))
    const plurals = [...source.matchAll(/\bother:\s*'([^']+)'/g)].map(([, text]) => text)
    const tables = [...source.matchAll(/const (?:Tabs|ServerErrors|ConnectionLabels|ThemeLabels|ChartSeries|ChargeSeries|PlugStatuses|FirmwareSteps|SessionStarts|SessionEnds) = Object\.freeze\(\{([\s\S]*?)\}\)\n/g)].flatMap(([, block]) =>
        [...block.matchAll(/:\s*(['"])((?:(?!\1).)+)\1/g)].map(([, , text]) => text),
    )
    return [...new Set([...calls, ...plurals, ...tables])].filter((text) => !keptAsIs.has(text))
}

describe('locale registry', () => {
    it('lists the same locales the boot script picks from, source language first', () => {
        const [, listed] = /const locales = \[([^\]]*)\]/.exec(boot)
        const bootLocales = [...listed.matchAll(/'([^']+)'/g)].map(([, code]) => code)
        assert.deepEqual(bootLocales, [sourceLocale, ...translatedLocales])
    })

    it('gives every locale a dictionary, number and date formats the runtime knows, and its own charger language', () => {
        const definitions = Object.values(Locales).map((code) => LocaleDefinitions[code])
        for (const { dictionary, numberFormat, dateFormat } of definitions) {
            assert.equal(typeof dictionary, 'object')
            assert.deepEqual(Intl.NumberFormat.supportedLocalesOf(numberFormat), [numberFormat])
            assert.deepEqual(Intl.DateTimeFormat.supportedLocalesOf(dateFormat), [dateFormat])
        }
        const chargerLanguages = definitions.map((definition) => definition.chargerLanguage).filter((code) => code !== undefined)
        assert.equal(new Set(chargerLanguages).size, chargerLanguages.length)
    })
})

for (const code of translatedLocales) {
    const { dictionary, numberFormat } = LocaleDefinitions[code]

    describe(`${code} dictionary`, () => {
        it('translates every piece of text written in the page', () => {
            const missing = staticStrings(page).filter((text) => !Object.hasOwn(dictionary, text))
            assert.deepEqual(missing, [])
        })

        for (const { case: name, source } of [
            { case: 'the app', source: scripts.app },
            { case: 'the model', source: scripts.model },
            { case: 'the editor', source: scripts.editor },
            { case: 'the server error table', source: scripts.api },
            { case: 'the event log', source: scripts.events },
            { case: 'the recorded charges', source: scripts.charges },
        ]) {
            it(`translates every string ${name} passes to the translator`, () => {
                const missing = translatedLiterals(source).filter((text) => !Object.hasOwn(dictionary, text))
                assert.deepEqual(missing, [])
            })
        }

        it('translates every state, reason, mode and rate name the charger can report', () => {
            const labels = [
                ...ChargerStates.map((state) => state.label),
                ...LimitReasons,
                ...ErrorReasons,
                ...Object.values(AdaptiveModes).map((mode) => mode.label),
                ...RateNames,
                ...RegistrationStates,
            ]
            assert.deepEqual(
                labels.filter((label) => !Object.hasOwn(dictionary, label)),
                [],
            )
        })

        it('has a form for every plural category the language uses', () => {
            const categories = new Intl.PluralRules(numberFormat).resolvedOptions().pluralCategories
            const incomplete = Object.entries(dictionary)
                .filter(([, forms]) => typeof forms === 'object')
                .filter(([, forms]) => categories.some((category) => typeof forms[category] !== 'string'))
                .map(([source]) => source)
            assert.deepEqual(incomplete, [])
        })
    })
}

describe('in Ukrainian', () => {
    beforeEach(() => setLocale(Locales.Uk))
    afterEach(() => setLocale(Locales.En))

    it('leaves no English in the labels the model builds, apart from device identifiers', () => {
        const view = toView(snapshot)
        const english = Object.entries(view.text).filter(([key, value]) => !deviceIdentifiers.has(key) && hasLatin.test(value))
        assert.deepEqual(english, [])
    })

    it('formats numbers and dates the Ukrainian way', () => {
        assert.equal(formatNumber(4.32, 2), '4,32')
        assert.equal(formatNumber(1234.5, 1), '1\u00a0234,5')
        assert.equal(toSessions(log)[0].date, '9 груд.')
    })

    it('says how far the clock is off in Ukrainian', () => {
        assert.equal(describeClockDrift(3600), 'на 1 год спішить відносно цього пристрою')
        assert.equal(describeClockDrift(-1800), 'на 30 хв відстає від цього пристрою')
    })

    for (const { count, expected } of [
        { count: 1, expected: '1 сесія' },
        { count: 3, expected: '3 сесії' },
        { count: 5, expected: '5 сесій' },
        { count: 21, expected: '21 сесія' },
    ]) {
        it(`counts ${count} sessions with the right plural`, () => {
            assert.equal(tc(count, { one: '{count} session', other: '{count} sessions' }), expected)
        })
    }

    it('names the network slots and placeholders in Ukrainian', () => {
        const view = toNetworkView(toNetworkSettings(init))
        assert.deepEqual(
            view.slots.map((slot) => slot.title),
            ['Основна мережа Wi-Fi', 'Друга мережа Wi-Fi', 'Третя мережа Wi-Fi'],
        )
        assert.equal(view.fields.pagePassword.placeholder, '•••••••• збережено')
    })
})

describe('in English', () => {
    it('falls back to the source text and fills in its values', () => {
        assert.equal(t('Code {code}', { code: 7 }), 'Code 7')
        assert.equal(tc(1, { one: '{count} session', other: '{count} sessions' }), '1 session')
        assert.equal(tc(4, { one: '{count} session', other: '{count} sessions' }), '4 sessions')
    })
})
