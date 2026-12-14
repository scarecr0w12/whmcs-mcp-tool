import { addAbortListener } from 'node:events';
import { setImmediate as yieldToEventLoop } from 'node:timers/promises';
import { UserError, UnknownOutcome, type Params } from './types.js';
import type { Config } from './config.js';
import { validateResponse } from './client/responses.js';

export function encodeForm(params: Params): URLSearchParams {
    const output = new URLSearchParams();
    function add(name: string, value: unknown, depth: number) {
        if (value == null) return;
        if (depth > 5) throw new UserError('Parameter nesting exceeds limit.');
        if (typeof value === 'object') {
            for (const [key, child] of Object.entries(value)) {
                if (!/^[A-Za-z0-9_]+$/.test(key)) throw new UserError('Invalid parameter key.');
                add(`${name}[${key}]`, child, depth + 1);
            }
            return;
        }
        output.set(name, typeof value === 'boolean' ? (value ? '1' : '0') : String(value));
    }
    for (const [key, value] of Object.entries(params)) {
        if (
            !/^[a-zA-Z][a-zA-Z0-9_]*$/.test(key) ||
            /^(action|responsetype|identifier|secret|accesskey|username|password)$/i.test(key)
        ) {
            throw new UserError('Reserved API parameter.');
        }
        add(key, value, 0);
    }
    return output;
}

const invalidJson = 'WHMCS request failed or returned invalid JSON.';
const interrupted = 'WHMCS request timed out or was cancelled.';
const tooLarge = 'WHMCS response too large. Narrow the query or reduce the page size.';

// Only messages created by this module are eligible for propagation. A fetcher or
// stream can throw any value, including UserError, with private data in its message.
class TransportError extends Error {
    #safeMessage: string;
    constructor(message: string) {
        super(message);
        this.#safeMessage = message;
    }
    static safeMessage(error: unknown): string {
        return typeof error === 'object' && error !== null && #safeMessage in error
            ? error.#safeMessage
            : invalidJson;
    }
}

function discard(cancel: () => Promise<void> | undefined): void {
    try {
        // Stream cancellation can reject or never complete. It is not part of the result.
        void cancel()?.catch(() => {});
    } catch {
        // A cleanup failure must not mask the transport error.
    }
}

async function boundedJson(
    response: Response,
    max: number,
    signal: AbortSignal,
    checkDeadline: () => void
): Promise<unknown> {
    const length = response.headers.get('content-length');
    if (length !== null && !/^\d+$/.test(length))
        throw new TransportError('WHMCS returned an invalid response length.');
    if (length !== null && Number(length) > max) throw new TransportError(tooLarge);
    if (!response.body) throw new TransportError('Missing WHMCS response body.');

    const reader = response.body.getReader();
    const abort = addAbortListener(signal, () => discard(() => reader.cancel()));
    try {
        let payload = new Uint8Array();
        let bytes = 0;
        for (let reads = 0; ; reads++) {
            // A stream of tiny or empty chunks must not starve the deadline or caller.
            if (reads > 0 && reads % 256 === 0) await yieldToEventLoop();
            checkDeadline();
            const { value, done } = await reader.read();
            if (done) break;
            if (!(value instanceof Uint8Array)) throw new TransportError(invalidJson);
            const nextSize = bytes + value.byteLength;
            if (nextSize > max) throw new TransportError(tooLarge);
            if (nextSize > payload.byteLength) {
                const next = new Uint8Array(Math.min(max, Math.max(4096, nextSize, payload.byteLength * 2)));
                next.set(payload);
                payload = next;
            }
            payload.set(value, bytes);
            bytes = nextSize;
        }
        checkDeadline();
        const mediaType = response.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase();
        if (mediaType !== undefined && !/^application\/(?:json|[\w.+-]+\+json)$/.test(mediaType))
            throw new TransportError(invalidJson);
        return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(payload.subarray(0, bytes)));
    } finally {
        abort[Symbol.dispose]();
        reader.releaseLock();
    }
}

export class WhmcsApiClient {
    constructor(
        private config: Config,
        private fetcher: typeof fetch = fetch
    ) {}
    async call(action: string, params: Params, write = false, signal?: AbortSignal): Promise<Params> {
        if (signal?.aborted) throw new UserError('Request cancelled.');
        const auth = write ? this.config.write : this.config.read;
        if (!auth) throw new UserError('Write credentials unavailable.');
        const body = encodeForm(params);
        body.set('action', action);
        body.set('responsetype', 'json');
        body.set('identifier', auth.identifier);
        body.set('secret', auth.secret);
        if (auth.accesskey) body.set('accesskey', auth.accesskey);
        if (signal?.aborted) throw new UserError('Request cancelled.');

        const timeout = new AbortController();
        const requestSignal = signal ? AbortSignal.any([signal, timeout.signal]) : timeout.signal;
        const deadline = performance.now() + this.config.timeout;
        const timer = setTimeout(() => timeout.abort(), this.config.timeout);
        const checkDeadline = () => {
            if (performance.now() >= deadline) timeout.abort();
            if (requestSignal.aborted) throw new TransportError(interrupted);
        };
        let abort: Disposable | undefined;
        const cancelled = new Promise<never>((_resolve, reject) => {
            abort = addAbortListener(requestSignal, () => reject(new TransportError(interrupted)));
        });

        const request = async () => {
            const endpoint = this.config.endpoint;
            const response = await this.fetcher(endpoint, {
                method: 'POST',
                body,
                redirect: 'error',
                signal: requestSignal,
                headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
            });
            try {
                // A fetcher that ignored abort may deliver headers after the caller has left.
                checkDeadline();
                const status = response.status;
                if (
                    response.redirected ||
                    response.type === 'opaqueredirect' ||
                    (status >= 300 && status < 400) ||
                    (response.url && response.url !== endpoint)
                )
                    throw new TransportError('WHMCS returned an unexpected redirect.');
                if (!Number.isInteger(status) || status < 200 || status >= 300) {
                    throw new TransportError(
                        Number.isInteger(status) && status >= 100 && status <= 599
                            ? `WHMCS returned HTTP ${status}.`
                            : 'WHMCS returned an unsuccessful HTTP response.'
                    );
                }
                return await boundedJson(response, this.config.responseBytes, requestSignal, checkDeadline);
            } finally {
                discard(() => response.body?.cancel());
            }
        };

        let data: unknown;
        try {
            // Passing a signal alone doesn't bound a fetcher or body that ignores it.
            data = await Promise.race([cancelled, request()]);
            checkDeadline();
        } catch (error) {
            if (write) throw new UnknownOutcome();
            throw new UserError(requestSignal.aborted ? interrupted : TransportError.safeMessage(error));
        } finally {
            clearTimeout(timer);
            abort?.[Symbol.dispose]();
        }
        if (data && typeof data === 'object' && 'result' in data && data.result === 'error') {
            // WHMCS, hooks and modules can echo private input in their free-form error text.
            throw new UserError('WHMCS rejected the request. Check permissions, parameters and the WHMCS log.');
        }
        try {
            return validateResponse(action, data, params, write);
        } catch (error) {
            if (write) throw new UnknownOutcome();
            if (error instanceof UserError) throw error;
            throw new UserError('Invalid WHMCS response.');
        }
    }
}
