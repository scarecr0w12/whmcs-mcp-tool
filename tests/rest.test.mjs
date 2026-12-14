import assert from 'node:assert/strict';
import { test } from 'node:test';
import { restTools } from '../dist/rest.js';
import { UserError } from '../dist/types.js';

const env = {
    WHMCS_REST_ENABLED: 'true',
    WHMCS_REST_URL: 'http://127.0.0.1:9999/whmcs/',
    WHMCS_REST_STATE: 'customer-state-1',
    WHMCS_REST_CART_ID: 'private-cart-ABC',
    WHMCS_API_IDENTIFIER: 'admin-id-never-sent',
    WHMCS_API_SECRET: 'admin-secret-never-sent',
};
const api = 'http://127.0.0.1:9999/whmcs/api/v2';
const safeError = {
    name: 'Error',
    message: 'WHMCS customer REST request could not be completed.',
};

function invoke(tools, name, args = {}) {
    const tool = tools.find((candidate) => candidate.name === name);
    assert.ok(tool?.execute);
    return tool.execute(args, {});
}

function json(body, state, status = 200) {
    const headers = { 'Content-Type': 'application/json; charset=utf-8' };
    if (state !== undefined) headers['X-Api-State'] = state;
    return new Response(JSON.stringify(body), { status, headers });
}

function requestState(options) {
    return new Headers(options.headers).get('X-Api-State');
}

test('REST is opt-in, requires a safe URL and session, and makes no discovery requests', () => {
    const never = () => {
        throw new Error('unexpected network call');
    };
    assert.deepEqual(restTools({}, never), []);
    assert.deepEqual(restTools({ ...env, WHMCS_REST_ENABLED: 'false' }, never), []);
    assert.deepEqual(restTools({ ...env, WHMCS_REST_STATE: undefined }, never), []);
    assert.deepEqual(restTools({ ...env, WHMCS_REST_STATE: 'bad\nheader' }, never), []);
    assert.deepEqual(restTools({ ...env, WHMCS_REST_CART_ID: '../different-cart' }, never), []);
    assert.deepEqual(restTools(env), []); // Native fetch cannot use HTTP, even on loopback.
    for (const url of [
        'http://example.test',
        'ftp://example.test',
        'https://user:secret@example.test',
        'https://example.test?token=secret',
        'https://example.test/#hash',
        'https:////example.test',
        'https://example.test/whmcs/api/v2/',
    ]) {
        assert.deepEqual(restTools({ ...env, WHMCS_REST_URL: url }, never), []);
    }
    const tools = restTools({ ...env, WHMCS_REST_URL: 'https://example.test', WHMCS_REST_CART_ID: '' }, never);
    assert.deepEqual(
        tools.map(({ name }) => name),
        ['rest_get_invoices', 'rest_get_invoice']
    );
    assert.ok(tools.every(({ write, execute }) => !write && typeof execute === 'function'));
    assert.ok(tools.every(({ action }, i) => tools.findIndex((tool) => tool.action === action) === i));
});

test('invoice and cart tools serialize requests, rotate state, and project only safe fields', async () => {
    const calls = [];
    let release;
    let started;
    const firstStarted = new Promise((resolve) => {
        started = resolve;
    });
    const releaseFirst = new Promise((resolve) => {
        release = resolve;
    });
    const tools = restTools(env, async (url, opts) => {
        calls.push([String(url), opts]);
        if (calls.length === 1) {
            started();
            await releaseFirst;
            return json(
                {
                    api_state: 'body-token',
                    data: [
                        {
                            id: 42,
                            status: 'Payment Pending',
                            date_created: '2026-07-01',
                            date_due: null,
                            subtotal: 11,
                            total: 12,
                            balance: 12,
                            invoice_number: 'private-reference',
                            payment_method: 'private-gateway',
                            client_id: 999,
                            email: 'private-email',
                            payment_url: 'https://private.test/',
                            items: [{ note: 'private-note' }],
                        },
                    ],
                },
                'customer-state-2'
            );
        }
        if (calls.length === 2)
            return json({ data: { counter: 3, cart_id: env.WHMCS_REST_CART_ID } }, 'customer-state-3');
        return json({ data: { id: 42, status: 'Paid', balance: 0, payment_token: 'private-token' } });
    });

    const list = invoke(tools, 'rest_get_invoices', { page: 2, page_size: 10 });
    await firstStarted;
    const count = invoke(tools, 'rest_get_cart_count');
    const invoice = invoke(tools, 'rest_get_invoice', { invoice_id: 42 });
    await new Promise((resolve) => setImmediate(resolve));
    const inFlightCount = calls.length;
    release();
    const results = await Promise.all([list, count, invoice]);
    assert.equal(inFlightCount, 1);
    assert.deepEqual(results, [
        {
            result: 'success',
            page: 2,
            page_size: 10,
            invoices: [
                {
                    id: 42,
                    status: 'Payment Pending',
                    date_created: '2026-07-01',
                    date_due: null,
                    subtotal: 11,
                    total: 12,
                    balance: 12,
                },
            ],
        },
        { result: 'success', item_count: 3 },
        { result: 'success', invoice: { id: 42, status: 'Paid', balance: 0 } },
    ]);
    assert.deepEqual(
        calls.map(([url, opts]) => [url, requestState(opts)]),
        [
            [`${api}/user/invoices?page=2&page_size=10`, 'customer-state-1'],
            [`${api}/cart/private-cart-ABC/counter`, 'customer-state-2'],
            [`${api}/user/invoices/42`, 'customer-state-3'],
        ]
    );
    for (const [, opts] of calls) {
        assert.equal(opts.method, 'GET');
        assert.equal(opts.redirect, 'error');
        assert.equal(opts.credentials, 'omit');
        assert.equal(opts.cache, 'no-store');
        assert.equal(opts.referrerPolicy, 'no-referrer');
        assert.equal(opts.body, undefined);
        assert.deepEqual(Object.keys(opts.headers).sort(), ['Accept', 'X-Api-State']);
        assert.equal(opts.headers.Accept, 'application/json');
    }
});

test('each configured instance has isolated state, and inputs cannot choose identity, cart, or URL', async () => {
    const calls = [];
    const first = restTools(env, async (url, opts) => {
        calls.push([String(url), requestState(opts)]);
        return json({ data: [] }, 'rotated-first');
    });
    const second = restTools({ ...env, WHMCS_REST_STATE: 'other-customer-state' }, async (url, opts) => {
        calls.push([String(url), requestState(opts)]);
        return json({ data: [] }, 'rotated-second');
    });
    for (const [name, args] of [
        ['rest_get_invoices', { client_id: 2 }],
        ['rest_get_invoices', { page_size: 51 }],
        ['rest_get_invoices', { page: '2' }],
        ['rest_get_invoice', { invoice_id: '1/../../cart/2' }],
        ['rest_get_invoice', { invoice_id: 2, url: 'https://other.test/' }],
        ['rest_get_cart_count', { cart_id: 'different-cart' }],
        ['rest_get_cart_count', { state: 'different-state' }],
    ]) {
        assert.equal(first.find((tool) => tool.name === name).input.safeParse(args).success, false);
        await assert.rejects(
            invoke(first, name, args),
            (error) => error instanceof UserError && error.message === safeError.message
        );
    }
    assert.deepEqual(calls, []);
    assert.deepEqual(await invoke(first, 'rest_get_invoices'), {
        result: 'success',
        page: 1,
        page_size: 25,
        invoices: [],
    });
    await invoke(second, 'rest_get_invoices');
    await invoke(first, 'rest_get_invoices');
    assert.deepEqual(calls, [
        [`${api}/user/invoices?page=1&page_size=25`, 'customer-state-1'],
        [`${api}/user/invoices?page=1&page_size=25`, 'other-customer-state'],
        [`${api}/user/invoices?page=1&page_size=25`, 'rotated-first'],
    ]);
});

test('generic errors suppress upstream data and still use valid refresh headers on ordinary errors', async () => {
    const fixture = [
        json({ message: 'private error', token: 'body-token' }, 'rotated-on-404', 404),
        json({ data: { id: 123, status: 'Paid' } }, 'rotated-on-invalid-body'),
        json({
            data: [
                { id: 1, status: 'Unpaid' },
                { id: 2, status: 'Paid' },
            ],
        }),
        new Response('private invalid json', { headers: { 'Content-Type': 'application/json' } }),
        new Response('private HTML', { headers: { 'Content-Type': 'text/html' } }),
        json({ data: { id: 42, status: 'Paid' } }),
    ];
    const observed = [];
    const tools = restTools(env, async (_url, opts) => {
        observed.push(requestState(opts));
        return fixture.shift();
    });
    await assert.rejects(invoke(tools, 'rest_get_invoice', { invoice_id: 42 }), safeError);
    await assert.rejects(invoke(tools, 'rest_get_invoice', { invoice_id: 42 }), safeError);
    await assert.rejects(invoke(tools, 'rest_get_invoices', { page_size: 1 }), safeError);
    await assert.rejects(invoke(tools, 'rest_get_invoices'), safeError);
    await assert.rejects(invoke(tools, 'rest_get_invoices'), safeError);
    assert.deepEqual(await invoke(tools, 'rest_get_invoice', { invoice_id: 42 }), {
        result: 'success',
        invoice: { id: 42, status: 'Paid' },
    });
    assert.deepEqual(observed, [
        'customer-state-1',
        'rotated-on-404',
        ...Array(4).fill('rotated-on-invalid-body'),
    ]);
});

test('redirects, authorization failures, invalid refresh headers, and lost responses fail closed', async () => {
    for (const fixture of [
        () => Response.redirect('https://wrong-destination.test/api/v2'),
        () => Object.defineProperty(json({ data: [] }, 'wrong-state'), 'redirected', { value: true }),
        () =>
            Object.defineProperty(json({ data: [] }, 'wrong-state'), 'url', {
                value: 'https://wrong-destination.test/api/v2',
            }),
        () => json({ message: 'private auth error' }, 'untrusted-state', 401),
        () => json({ message: 'private auth error' }, 'untrusted-state', 403),
        () => json({ data: [] }, 'first-value, second-value'),
        () => {
            throw new Error('private fetch error includes the state');
        },
    ]) {
        let requests = 0;
        const tools = restTools(env, async () => {
            requests++;
            return fixture();
        });
        await assert.rejects(invoke(tools, 'rest_get_invoices'), safeError);
        await assert.rejects(invoke(tools, 'rest_get_invoices'), safeError);
        assert.equal(requests, 1);
    }
});

test('oversized declared and streamed bodies are rejected and cancelled', async () => {
    for (const declaredLength of ['524289', undefined]) {
        let cancelled = false;
        const tools = restTools(env, async () => {
            const headers = { 'Content-Type': 'application/json' };
            if (declaredLength !== undefined) headers['Content-Length'] = declaredLength;
            const body = new ReadableStream({
                pull(controller) {
                    controller.enqueue(new Uint8Array(256 * 1024));
                },
                cancel() {
                    cancelled = true;
                },
            });
            return new Response(body, { headers });
        });
        await assert.rejects(invoke(tools, 'rest_get_invoices'), safeError);
        assert.equal(cancelled, true);
    }
});

test('deadline spans fetch and body reads; the queue is bounded', { timeout: 8_000 }, async () => {
    let triggerFetch;
    const fetching = new Promise((resolve) => {
        triggerFetch = resolve;
    });
    let fetchCount = 0;
    const tools = restTools(env, async (_url, opts) => {
        fetchCount++;
        triggerFetch(opts.signal);
        return new Promise(() => {});
    });
    const pending = Array.from({ length: 8 }, () => assert.rejects(invoke(tools, 'rest_get_invoices'), safeError));
    let bodyCancelled = false;
    let bodyFetchCount = 0;
    const bodyStates = [];
    const bodyTools = restTools(env, async (_url, opts) => {
        bodyStates.push(requestState(opts));
        if (bodyFetchCount++ > 0) return json({ data: [] });
        const body = new ReadableStream({
            cancel() {
                bodyCancelled = true;
            },
        });
        return new Response(body, {
            headers: { 'Content-Type': 'application/json', 'X-Api-State': 'rotated-before-body-timeout' },
        });
    });
    const stalledBody = assert.rejects(invoke(bodyTools, 'rest_get_invoices'), safeError);
    const signal = await fetching;
    await assert.rejects(invoke(tools, 'rest_get_invoices'), safeError);
    assert.equal(signal.aborted, false);
    await Promise.all([...pending, stalledBody]);
    assert.equal(signal.aborted, true);
    assert.equal(fetchCount, 1);
    assert.equal(bodyCancelled, true);
    await invoke(bodyTools, 'rest_get_invoices');
    assert.deepEqual(bodyStates, ['customer-state-1', 'rotated-before-body-timeout']);
});
