import { readFile, writeFile } from 'node:fs/promises'

export class CredentialsRepository {
    #envFile

    constructor(envFile) {
        this.#envFile = envFile
    }

    async save({ user, password }) {
        let text
        try {
            text = await readFile(this.#envFile, 'utf8')
        } catch (error) {
            if (error.code === 'ENOENT') return false
            throw error
        }
        const lines = text.split('\n')
        for (const [key, value] of [
            ['CHARGER_USER', user],
            ['CHARGER_PASSWORD', password],
        ]) {
            const index = lines.findIndex((line) => line.startsWith(`${key}=`))
            if (index !== -1) lines[index] = `${key}=${value}`
            else lines.splice(lines.at(-1) === '' ? lines.length - 1 : lines.length, 0, `${key}=${value}`)
        }
        await writeFile(this.#envFile, lines.join('\n'))
        return true
    }
}
