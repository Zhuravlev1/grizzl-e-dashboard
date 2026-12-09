export class ConfigError extends Error {}

export class InvalidWrite extends Error {}

export class RequestError extends Error {
    constructor(status, code, message) {
        super(message)
        this.status = status
        this.code = code
    }
}

export class UpstreamError extends Error {
    constructor(code, message) {
        super(message)
        this.code = code
    }
}
