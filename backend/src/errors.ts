/** An error whose message is meant for the user, with the HTTP status to send. */
export class PublicError extends Error {
    readonly statusCode: number

    constructor(statusCode: number, message: string) {
        super(message)
        this.statusCode = statusCode
    }
}

export const publicMessage = (error: unknown): string =>
    error instanceof PublicError ? error.message : 'Something went wrong on the server.'
