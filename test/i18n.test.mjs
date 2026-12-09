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
const keptAsIs = new Set(['Grizzl-E', 'Wi-Fi', 'UA', 'EN', 'FR', 'SP', 'noPWM', 'VW'])
const deviceIdentifiers = new Set(['manufacturer', 'model', 'serial', 'firmwareMain', 'firmwareWifi', 'firmwareChecksum', 'address', 'timeZone'])
const localizedAttributes = ['title', 'aria-label', 'placeholder']
const voidElements = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr'])
const source = LocaleDefinitions[sourceLocale].dictionary
const translatedLocales = Object.values(Locales).filter((code) => code !== sourceLocale)

function decodeEntities(text) {
    return text.replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&quot;', '"').replaceAll('&amp;', '&')
}

function attributeOf(tag, name) {
    const found = new RegExp(`\\s${name}="([^"]*)"`).exec(tag)
    return found ? decodeEntities(found[1]) : undefined
}

function pageStrings(html) {
    const body = html.slice(html.indexOf('<body'), html.indexOf('</body>') + '</body>'.length)
    const open = []
    const marked = []
    const unmarked = []
    const close = (element) => {
        if (element.ids.length === 0) unmarked.push(...element.texts)
        else if (element.ids.length !== element.texts.length) unmarked.push(`${element.ids.join(' ')} marks ${element.texts.length} texts`)
        else element.ids.forEach((id, index) => marked.push({ id, text: element.texts[index] }))
    }
    for (const [token, closing, name, attributes] of body.matchAll(/<(\/?)([A-Za-z][\w-]*)((?:"[^"]*"|[^">])*)>|[^<]+/g)) {
        if (name === undefined) {
            const text = decodeEntities(token.replace(/\s+/g, ' ').trim())
            if (hasLetter.test(text)) open.at(-1).texts.push(text)
        } else if (closing) close(open.pop())
        else {
            const element = { ids: attributeOf(token, 'data-i18n')?.split(' ') ?? [], texts: [] }
            for (const attribute of localizedAttributes) {
                const text = attributeOf(token, attribute)
                const id = attributeOf(token, `data-i18n-${attribute}`)
                if (id !== undefined) marked.push({ id, text })
                else if (text !== undefined && hasLetter.test(text)) unmarked.push(text)
            }
            if (voidElements.has(name.toLowerCase()) || attributes.endsWith('/')) close(element)
            else open.push(element)
        }
    }
    return { marked, unmarked }
}

function scriptIds(code) {
    return [...code.matchAll(/'([a-z][A-Za-z0-9]*\.[A-Za-z0-9]+)'/g)].map(([, id]) => id)
}

function placeholders(entry) {
    const texts = typeof entry === 'string' ? [entry] : Object.values(entry)
    return [...new Set(texts.flatMap((text) => [...text.matchAll(/\{(\w+)\}/g)].map(([, name]) => name)))].sort()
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

describe('text ids', () => {
    const { marked, unmarked } = pageStrings(page)
    const used = new Set([...Object.values(scripts).flatMap(scriptIds), ...marked.map(({ id }) => id)])

    it('marks every piece of text in the page with an id, apart from the names kept as they are', () => {
        assert.deepEqual(
            unmarked.filter((text) => !keptAsIs.has(text)),
            [],
        )
    })

    it('writes the page in the source language, word for word what the dictionary holds', () => {
        assert.deepEqual(
            marked.filter(({ id, text }) => source[id] !== text),
            [],
        )
    })

    for (const { case: name, code } of [
        { case: 'the app', code: scripts.app },
        { case: 'the model', code: scripts.model },
        { case: 'the editor', code: scripts.editor },
        { case: 'the server error table', code: scripts.api },
        { case: 'the event log', code: scripts.events },
        { case: 'the recorded charges', code: scripts.charges },
    ]) {
        it(`defines every id ${name} names`, () => {
            assert.deepEqual(
                scriptIds(code).filter((id) => !Object.hasOwn(source, id)),
                [],
            )
        })
    }

    it('defines every state, reason, mode and rate name the charger can report', () => {
        const labels = [
            ...ChargerStates.map((state) => state.label),
            ...LimitReasons,
            ...ErrorReasons,
            ...Object.values(AdaptiveModes).map((mode) => mode.label),
            ...RateNames,
            ...RegistrationStates,
        ]
        assert.deepEqual(
            labels.filter((id) => typeof source[id] !== 'string'),
            [],
        )
    })

    it('holds no id that nothing uses', () => {
        assert.deepEqual(
            Object.keys(source).filter((id) => !used.has(id)),
            [],
        )
    })
})

for (const code of Object.values(Locales)) {
    const { dictionary, numberFormat } = LocaleDefinitions[code]

    describe(`${code} dictionary`, () => {
        it('has every id the source language has, and no other', () => {
            assert.deepEqual(
                Object.keys(source).filter((id) => !Object.hasOwn(dictionary, id)),
                [],
            )
            assert.deepEqual(
                Object.keys(dictionary).filter((id) => !Object.hasOwn(source, id)),
                [],
            )
        })

        it('keeps the values each source text is filled with', () => {
            const shared = Object.keys(source).filter((id) => Object.hasOwn(dictionary, id))
            const changed = shared.filter((id) => String(placeholders(dictionary[id])) !== String(placeholders(source[id])))
            assert.deepEqual(changed, [])
        })

        it('has a form for every plural category the language uses, where the source text counts', () => {
            const categories = new Intl.PluralRules(numberFormat).resolvedOptions().pluralCategories
            const shared = Object.keys(source).filter((id) => Object.hasOwn(dictionary, id))
            const miscounted = shared.filter((id) => typeof dictionary[id] !== typeof source[id])
            const counted = shared.filter((id) => typeof source[id] === 'object' && typeof dictionary[id] === 'object')
            const incomplete = counted.filter((id) => categories.some((category) => typeof dictionary[id][category] !== 'string'))
            assert.deepEqual([...miscounted, ...incomplete], [])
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
            assert.equal(tc('sessions.count', count), expected)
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
    it('reads the source text and fills in its values', () => {
        assert.equal(t('common.code', { code: 7 }), 'Code 7')
        assert.equal(tc('sessions.count', 1), '1 session')
        assert.equal(tc('sessions.count', 4), '4 sessions')
    })

    it('gives back an id no dictionary has', () => {
        assert.equal(t('nothing.here'), 'nothing.here')
        assert.equal(tc('nothing.here', 2), 'nothing.here')
    })
})
