import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { configuration } from '../dist/config.js';
import { WhmcsApiClient } from '../dist/whmcs-client.js';
import { UnknownOutcome, UserError } from '../dist/types.js';

const config = {
    ...configuration({
        WHMCS_API_URL: 'https://transport.example.invalid/fixture/',
        WHMCS_API_IDENTIFIER: 'fixture-read-id',
        WHMCS_API_SECRET: 'fixture-read-secret',
    }),
    write: { identifier: 'fixture-write-id', secret: 'fixture-write-secret' },
};
const privateText = 'PRIVATE fixture token and customer record';
const success = { result: 'success', orders_pending: 1 };
const jsonHeaders = { 'Content-Type': 'application/json; charset=utf-8' };
const invalidJson = 'WHMCS request failed or returned invalid JSON.';
const interrupted = 'WHMCS request timed out or was cancelled.';
const tooLarge = 'WHMCS response too large. Narrow the query or reduce the page size.';
const rejected = 'WHMCS rejected the request. Check permissions, parameters and the WHMCS log.';
const never = () => new Promise(() => {});

function call(client, write, signal) {
    return client.call(write ? 'AddInvoicePayment' : 'GetStats', {}, write, signal);
}

function safeError(readMessage, uncertain = false) {
    return (error) => {
        assert.equal(error.constructor, uncertain ? UnknownOutcome : UserError);
        assert.equal(error.message, uncertain ? new UnknownOutcome().message : readMessage);
        assert.equal(error.cause, undefined);
        assert.doesNotMatch(error.stack, /PRIVATE/);
        return true;
    };
}

test('a pre-aborted read or write does not invoke fetch or expose its abort reason', async () => {
    let calls = 0;
    const client = new WhmcsApiClient(config, async () => {
        calls++;
        return Response.json(success);
    });
    const signal = AbortSignal.abort(new UserError(privateText));
    for (const write of [false, true]) {
        await assert.rejects(call(client, write, signal), safeError('Request cancelled.'));
    }
    assert.equal(calls, 0);
});

test(
    'the deadline bounds stalled headers and passes abort to fetch without replaying',
    { timeout: 2000 },
    async () => {
        await Promise.all(
            [false, true].map(async (write) => {
                const { promise: fetching, resolve: started } = Promise.withResolvers();
                let calls = 0;
                const client = new WhmcsApiClient({ ...config, timeout: 40 }, async (_url, options) => {
                    calls++;
                    started(options.signal);
                    return never();
                });
                const pending = assert.rejects(call(client, write), safeError(interrupted, write));
                const requestSignal = await fetching;
                assert.equal(requestSignal.aborted, false);
                await pending;
                assert.equal(requestSignal.aborted, true);
                assert.equal(calls, 1);
            })
        );
    }
);

test(
    'caller abort bounds uncooperative fetch; late bodies are cancelled and late errors handled',
    { timeout: 2000 },
    async () => {
        await Promise.all(
            [false, true].map(async (write) => {
                const caller = new AbortController();
                caller.signal.addEventListener('abort', (event) => event.stopImmediatePropagation());
                const { promise: upstream, resolve: send, reject: upstreamFailed } = Promise.withResolvers();
                let requestSignal;
                let calls = 0;
                const client = new WhmcsApiClient(config, (_url, options) => {
                    calls++;
                    requestSignal = options.signal;
                    return upstream;
                });
                const pending = assert.rejects(call(client, write, caller.signal), safeError(interrupted, write));
                caller.abort(new Error(privateText));
                await pending;
                assert.equal(calls, 1);
                assert.equal(requestSignal.aborted, true);
                if (write) {
                    upstreamFailed(new UserError(privateText));
                    await nextTurn();
                } else {
                    const { promise: discarded, resolve: cancelled } = Promise.withResolvers();
                    const body = new ReadableStream({
                        cancel() {
                            cancelled();
                            return never();
                        },
                    });
                    send(new Response(body, { headers: jsonHeaders }));
                    await discarded;
                }
            })
        );
    }
);

test(
    'one deadline spans fetch and a stalled body, even if stream cancellation never completes',
    { timeout: 2000 },
    async (t) => {
        t.mock.timers.enable({ apis: ['setTimeout'] });
        for (const write of [false, true]) {
            const { promise: upstream, resolve: send } = Promise.withResolvers();
            const { promise: reading, resolve: bodyRead } = Promise.withResolvers();
            let cancelled = false;
            let calls = 0;
            let requestSignal;
            const client = new WhmcsApiClient(config, (_url, options) => {
                calls++;
                requestSignal = options.signal;
                return upstream;
            });
            const pending = assert.rejects(call(client, write), safeError(interrupted, write));
            t.mock.timers.tick(config.timeout - 1);
            assert.equal(requestSignal.aborted, false);
            const body = new ReadableStream({
                pull() {
                    bodyRead();
                    return never();
                },
                cancel() {
                    cancelled = true;
                    return never();
                },
            });
            send(new Response(body, { headers: jsonHeaders }));
            await reading;
            assert.equal(cancelled, false);
            t.mock.timers.tick(1);
            await pending;
            assert.equal(cancelled, true);
            assert.equal(requestSignal.aborted, true);
            assert.equal(calls, 1);
        }
    }
);

test('caller abort can interrupt a fast stream of empty chunks', { timeout: 2000 }, async () => {
    const caller = new AbortController();
    let pulls = 0;
    let cancelled = false;
    const body = new ReadableStream({
        pull(controller) {
            if (++pulls === 10_000) controller.error(new Error(privateText));
            else controller.enqueue(new Uint8Array());
        },
        cancel() {
            cancelled = true;
            return Promise.reject(new Error(privateText));
        },
    });
    const client = new WhmcsApiClient(config, async () => new Response(body, { headers: jsonHeaders }));
    const pending = assert.rejects(call(client, false, caller.signal), safeError(interrupted));
    await nextTurn();
    caller.abort();
    await pending;
    assert.equal(cancelled, true);
    assert.ok(pulls < 10_000);
});

test(
    'declared and streamed size limits fail closed, without waiting for cancellation',
    { timeout: 2000 },
    async () => {
        const responseBytes = 64;
        for (const [length, message] of [
            ['65', tooLarge],
            ['99999999999999999999999999999999999999', tooLarge],
            ['5, 5', 'WHMCS returned an invalid response length.'],
            ['-1', 'WHMCS returned an invalid response length.'],
            ['1', tooLarge],
            [undefined, tooLarge],
        ]) {
            for (const write of [false, true]) {
                let cancelled = false;
                let calls = 0;
                const client = new WhmcsApiClient({ ...config, responseBytes }, async () => {
                    calls++;
                    const body = new ReadableStream({
                        pull(controller) {
                            controller.enqueue(new Uint8Array(33));
                        },
                        cancel() {
                            cancelled = true;
                            return never();
                        },
                    });
                    const headers = new Headers(jsonHeaders);
                    if (length !== undefined) headers.set('content-length', length);
                    return new Response(body, { headers });
                });
                await assert.rejects(call(client, write), safeError(message, write));
                assert.equal(cancelled, true);
                assert.equal(calls, 1);
            }
        }
    }
);

test('strict UTF-8 and JSON accept split multibyte code points at the exact byte limit', async () => {
    const bytes = new TextEncoder().encode(JSON.stringify({ ...success, note: 'é' }));
    const split = bytes.indexOf(0xc3) + 1;
    assert.ok(split > 0);
    const client = new WhmcsApiClient({ ...config, responseBytes: bytes.length }, async () => {
        const body = new ReadableStream({
            start(controller) {
                controller.enqueue(bytes.subarray(0, split));
                controller.enqueue(bytes.subarray(split));
                controller.close();
            },
        });
        return new Response(body, {
            headers: { ...jsonHeaders, 'Content-Length': String(bytes.length) },
        });
    });
    assert.equal((await call(client, false)).orders_pending, 1);
});

test('invalid UTF-8, malformed JSON, missing bodies and non-JSON media types are transport errors', async () => {
    const malformedUtf8 = new TextEncoder().encode(JSON.stringify({ ...success, note: 'x' }));
    malformedUtf8[malformedUtf8.lastIndexOf(0x78)] = 0xff;
    for (const [fixture, message] of [
        [() => new Response(malformedUtf8, { headers: jsonHeaders }), invalidJson],
        [() => new Response(`{"message":"${privateText}"`, { headers: jsonHeaders }), invalidJson],
        [() => new Response('', { headers: jsonHeaders }), invalidJson],
        [() => new Response(null), 'Missing WHMCS response body.'],
        [() => new Response(JSON.stringify(success), { headers: { 'Content-Type': 'text/html' } }), invalidJson],
    ]) {
        for (const write of [false, true]) {
            const client = new WhmcsApiClient(config, async () => fixture());
            await assert.rejects(call(client, write), safeError(message, write));
        }
    }
});

test('redirects, upstream exceptions and permission-denial bodies never expose upstream data', async () => {
    const redirect = 'WHMCS returned an unexpected redirect.';
    for (const [fixture, message, definitive] of [
        [() => Response.redirect('https://redirect.example.invalid/PRIVATE'), redirect],
        [() => Object.defineProperty(Response.json(success), 'redirected', { value: true }), redirect],
        [
            () =>
                Object.defineProperty(Response.json(success), 'url', { value: 'https://example.invalid/PRIVATE' }),
            redirect,
        ],
        [
            () => Response.json({ message: privateText }, { status: 403, statusText: privateText }),
            'WHMCS returned HTTP 403.',
        ],
        [() => Response.json({ result: 'error', message: `Permission denied: ${privateText}` }), rejected, true],
        [() => Promise.reject(new UserError(privateText)), invalidJson],
        [
            () =>
                new Response(
                    new ReadableStream({
                        pull(controller) {
                            controller.error(new UserError(privateText));
                        },
                    }),
                    { headers: jsonHeaders }
                ),
            invalidJson,
        ],
    ]) {
        for (const write of [false, true]) {
            let calls = 0;
            const client = new WhmcsApiClient(config, async (url, options) => {
                calls++;
                assert.equal(url, config.endpoint);
                assert.equal(options.redirect, 'error');
                return fixture();
            });
            await assert.rejects(call(client, write), safeError(message, write && !definitive));
            assert.equal(calls, 1);
        }
    }
});
