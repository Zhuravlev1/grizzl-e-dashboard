import { uk } from './uk.js'

export const Locales = Object.freeze({ En: 'en', Uk: 'uk' })

const dictionaries = Object.freeze({ [Locales.En]: {}, [Locales.Uk]: uk })
const numberLocales = Object.freeze({ [Locales.En]: 'en-US', [Locales.Uk]: 'uk-UA' })
const dateLocales = Object.freeze({ [Locales.En]: 'en-GB', [Locales.Uk]: 'uk-UA' })
const localizedAttributes = Object.freeze(['title', 'aria-label', 'placeholder'])
const hasLetter = /\p{L}/u
const registered = []

let active = Locales.En

export function isLocale(value) {
    return Object.values(Locales).includes(value)
}

export function setLocale(value) {
    active = isLocale(value) ? value : Locales.En
}

export function locale() {
    return active
}

export function numberLocale() {
    return numberLocales[active]
}

export function dateLocale() {
    return dateLocales[active]
}

function fill(template, params) {
    if (!params) return template
    return template.replace(/\{(\w+)\}/g, (match, name) => (Object.hasOwn(params, name) ? String(params[name]) : match))
}

export function t(source, params) {
    const translated = dictionaries[active][source]
    return fill(typeof translated === 'string' ? translated : source, params)
}

export function tc(count, forms, params = {}) {
    const translated = dictionaries[active][forms.other]
    const options = typeof translated === 'object' ? translated : forms
    const category = new Intl.PluralRules(numberLocale()).select(count)
    return fill(options[category] ?? options.other, { count, ...params })
}

function normalize(text) {
    return text.replace(/\s+/g, ' ').trim()
}

function registerText(node) {
    const source = normalize(node.nodeValue)
    if (!hasLetter.test(source)) return
    const [lead] = node.nodeValue.match(/^\s*/)
    const [trail] = node.nodeValue.match(/\s*$/)
    registered.push(() => {
        node.nodeValue = `${lead}${t(source)}${trail}`
    })
}

function registerAttribute(element, name) {
    const source = element.getAttribute(name)
    if (!hasLetter.test(source)) return
    registered.push(() => element.setAttribute(name, t(source)))
}

export function localizeTree(root) {
    const from = registered.length
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode(); node; node = walker.nextNode()) registerText(node)

    const selector = localizedAttributes.map((name) => `[${name}]`).join(', ')
    const elements = root instanceof Element && root.matches(selector) ? [root, ...root.querySelectorAll(selector)] : [...root.querySelectorAll(selector)]
    for (const element of elements) {
        for (const name of localizedAttributes) if (element.hasAttribute(name)) registerAttribute(element, name)
    }

    for (const apply of registered.slice(from)) apply()
}

export function applyLocale() {
    document.documentElement.lang = active
    for (const apply of registered) apply()
}
