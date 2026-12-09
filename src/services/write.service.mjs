import { RequestError, UpstreamError } from '../errors.mjs'
import { Replies } from '../models/write.model.mjs'

const disconnectCodes = new Set(['timeout', 'unreachable'])

const acceptedReplies = Object.freeze({
    [Replies.Ok]: (answer) => answer === 'OK' || answer === '',
    [Replies.Empty]: (answer) => answer === '',
    [Replies.Any]: () => true,
})

export class WriteService {
    #chargerRepository
    #log
    #queue = Promise.resolve()

    constructor({ chargerRepository, log = () => undefined }) {
        this.#chargerRepository = chargerRepository
        this.#log = log
    }

    serialized(task) {
        const run = this.#queue.then(task)
        this.#queue = run.catch(() => undefined)
        return run
    }

    async send(write) {
        this.#log(`→ ${write.path}${write.headers?.pageEvent ? ` ${write.headers.pageEvent}` : ''}`)
        const answer = (await this.#chargerRepository.write(write)).trim()
        const accepted = acceptedReplies[write.reply ?? Replies.Any]
        if (!accepted(answer)) {
            this.#log(`  refused: ${answer}`)
            throw new RequestError(422, 'charger_refused', answer)
        }
        return answer
    }

    async sendExpectingRestart(write) {
        try {
            return { answer: await this.send(write), confirmed: true }
        } catch (error) {
            if (error instanceof UpstreamError && disconnectCodes.has(error.code)) return { answer: '', confirmed: false }
            throw error
        }
    }
}
