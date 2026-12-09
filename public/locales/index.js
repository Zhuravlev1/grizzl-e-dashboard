import { en } from './en.js'
import { uk } from './uk.js'

export const Locales = Object.freeze({ En: 'en', Uk: 'uk' })

export const sourceLocale = Locales.En

export const LocaleDefinitions = Object.freeze({
    [Locales.En]: Object.freeze({ dictionary: en, numberFormat: 'en-US', dateFormat: 'en-GB', chargerLanguage: 1 }),
    [Locales.Uk]: Object.freeze({ dictionary: uk, numberFormat: 'uk-UA', dateFormat: 'uk-UA', chargerLanguage: 0 }),
})

export function localeForChargerLanguage(chargerLanguage) {
    const match = Object.values(Locales).find((code) => LocaleDefinitions[code].chargerLanguage === chargerLanguage)
    return match ?? sourceLocale
}
