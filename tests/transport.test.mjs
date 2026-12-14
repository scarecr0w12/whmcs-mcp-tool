import { test } from 'node:test';
import assert from 'node:assert/strict';
import { configuration, profileEnvironment } from '../dist/config.js';
import { WhmcsApiClient, encodeForm } from '../dist/whmcs-client.js';
import { project, validateResponse } from '../dist/client/responses.js';
import { UnknownOutcome } from '../dist/types.js';

const env = {
    WHMCS_API_URL: 'https://billing.example.invalid/whmcs/',
    WHMCS_API_IDENTIFIER: 'test-id',
    WHMCS_API_SECRET: 'test-secret',
};
const cfg = configuration(env);
const config = { ...cfg, write: { identifier: 'write-id', secret: 'write-secret' } };
const fixture = (response) => new WhmcsApiClient(config, async () => response);
const ok = (data) => Response.json({ result: 'success', ...data });

test('reject missing, insecure, credentialed or ambiguous production URLs', () => {
    for (const url of [
        '',
        'http://example.invalid/',
        'https://some:user@example.invalid/',
        'https://example.invalid/?query',
        'https://example.invalid/#fragment',
    ]) {
        assert.throws(() => configuration({ ...env, WHMCS_API_URL: url }));
    }
    assert.throws(() => configuration({ ...env, WHMCS_READ_ONLY: 'false' }));
    assert.throws(() => configuration({ ...env, WHMCS_READ_ONLY: 'no' }));
    assert.throws(() => configuration({ ...env, WHMCS_ALLOWED_ACTIONS: '*' }));
    assert.throws(() => configuration({ ...env, WHMCS_TIMEOUT_MS: '0' }));
    assert.throws(() => configuration({ ...env, WHMCS_TIMEZONE: 'unknown' }));
});
test('profiles never inherit default credentials or write policy', () => {
    const source = {
        ...env,
        WHMCS_PROFILE: 'QA',
        WHMCS_READ_ONLY: 'false',
        WHMCS_QA_API_URL: env.WHMCS_API_URL,
        WHMCS_QA_API_IDENTIFIER: 'qa',
        WHMCS_QA_API_SECRET: 'qs',
    };
    const c = configuration(profileEnvironment(source));
    assert.equal(c.read.identifier, 'qa');
    assert.equal(c.write, undefined);
    assert.throws(() => configuration(profileEnvironment({ ...source, WHMCS_QA_API_SECRET: undefined })));
});
test('exact API route, numeric form booleans, arrays, reserved parameters and separate credentials', async () => {
    assert.deepEqual(
        Object.fromEntries(
            encodeForm({
                flag: false,
                n: 0,
                yes: true,
                list: [false, true],
                absent: undefined,
                items: { 123: 'line' },
            })
        ),
        { flag: '0', n: '0', yes: '1', 'list[0]': '0', 'list[1]': '1', 'items[123]': 'line' }
    );
    for (const name of [
        'action',
        'responsetype',
        'secret',
        'ACCESSKEY',
        'username',
        'identifier',
        'password',
        'x[1]',
    ])
        assert.throws(() => encodeForm({ [name]: 'bad' }));
    const requests = [];
    const client = new WhmcsApiClient(config, async (url, init) => {
        requests.push([url, init]);
        return ok({ orders_pending: 1 });
    });
    await client.call('GetStats', {});
    await client.call('AddInvoicePayment', {}, true);
    assert.equal(requests.length, 2);
    assert.equal(requests[0][0], 'https://billing.example.invalid/whmcs/includes/api.php');
    assert.equal(requests[0][1].body.get('identifier'), 'test-id');
    assert.equal(requests[1][1].body.get('identifier'), 'write-id');
    assert.equal(requests[1][1].redirect, 'error');
    assert.equal(requests[0][1].method, 'POST');
    assert.ok(requests[0][1].signal);
});
test('uncertain payment outcomes never silently succeed or auto-replay', async () => {
    for (const response of [
        Response.json({ unexpected: true }),
        new Response('not JSON'),
        new Response('', { status: 502 }),
        Response.json({ result: 'ok' }),
    ]) {
        let calls = 0;
        const client = new WhmcsApiClient(config, async () => {
            calls++;
            return response;
        });
        await assert.rejects(client.call('AddInvoicePayment', {}, true), UnknownOutcome);
        assert.equal(calls, 1);
    }
    await assert.rejects(fixture(ok({})).call('CreateInvoice', {}, true), UnknownOutcome);
    await assert.rejects(
        fixture(ok({ invoiceid: 8 })).call('UpdateInvoice', { invoiceid: 9 }, true),
        UnknownOutcome
    );
});
test('hide upstream errors and bound JSON size even without a content length', async () => {
    await assert.rejects(
        fixture(Response.json({ result: 'error', message: 'PRIVATE' })).call('GetStats', {}),
        (e) => !e.message.includes('PRIVATE') && e.message.includes('rejected')
    );
    await assert.rejects(
        fixture(new Response('x'.repeat(config.responseBytes + 1))).call('GetStats', {}),
        /too large/
    );
    await assert.rejects(fixture(ok({})).call('GetStats', {}), /contract/);
    await assert.rejects(fixture(ok({})).call('GetInvoices', {}), /contract/);
    await assert.rejects(fixture(Response.json({})).call('GetAdminUsers', {}), /contract/);
    await assert.rejects(fixture(ok({})).call('GetStats', {}, false, AbortSignal.abort()), /cancelled/);
});
test('flat and nested WHMCS rows, empty pages and exceptions', async () => {
    const r = await fixture(
        ok({
            totalresults: '1',
            numreturned: '1',
            'domains[domain][0][id]': '1',
            'domains[domain][0][userid]': '3',
        })
    ).call('GetClientsDomains', { clientid: 3 });
    assert.equal(r.domains.domain[0].id, '1');
    assert.equal('domains[domain][0][id]' in r, false);
    assert.deepEqual((await fixture(ok({ totalresults: 0 })).call('GetInvoices', {})).invoices.invoice, []);
    assert.deepEqual(
        (await fixture(Response.json({ count: 0, admin_users: [] })).call('GetAdminUsers', {})).admin_users,
        []
    );
    assert.deepEqual((await fixture(Response.json([])).call('GetRegistrars', {})).registrars, []);
    const whois = await fixture(ok({ Registrant: JSON.stringify({ First_Name: 'A', Email: 'PRIVATE' }) })).call(
        'DomainGetWhoisInfo',
        {}
    );
    assert.deepEqual(project('DomainGetWhoisInfo', whois, false).Registrant, { 'First Name': 'A' });
});
test('project allowlisted fields and reject out-of-scope rows instead of partial results', () => {
    for (const [action, outer, inner, key, filter] of [
        ['GetInvoices', 'invoices', 'invoice', 'userid', 'userid'],
        ['GetOrders', 'orders', 'order', 'userid', 'userid'],
        ['GetClientsProducts', 'products', 'product', 'clientid', 'clientid'],
        ['GetTickets', 'tickets', 'ticket', 'userid', 'clientid'],
    ]) {
        const row = {
            [key]: 7,
            id: 1,
            password: 'PRIVATE',
            c: 'PRIVATE',
            transfersecret: 'PRIVATE',
            notes: 'PRIVATE',
            customfields: [{ value: 'PRIVATE' }],
        };
        const data = { result: 'success', [outer]: { [inner]: [row] } };
        const clean = project(action, validateResponse(action, data, { [filter]: 7 }, false), false);
        assert.ok(!JSON.stringify(clean).includes('PRIVATE'));
        data[outer][inner].push({ ...row, [key]: 9 });
        assert.throws(() => validateResponse(action, data, { [filter]: 7 }, false), /scope/);
    }
});

test('registrar status exception cannot turn malformed responses, upstream errors or writes into success', async () => {
    for (const data of [
        {},
        { registrars: [] },
        { status: 'error', registrars: [] },
        { status: 'success', result: 'error', registrars: [] },
        { status: 'error', result: 'success', registrars: [] },
        { status: 'success', registrars: [{ module: '' }] },
        { status: 'success', registrars: [{ module: 'sample' }], count: 2 },
        { status: 'success', registrars: [{ module: 'sample' }], message: 'denied' },
        { registrars: 'invalid' },
        { registrars: [null] },
        { registrars: [{ module: '' }] },
        { registrars: [{ module: 'ok' }], message: 'denied' },
        { registrars: [], error: 'denied' },
        { registrars: [], result: 'error' },
        { registrars: [], result: 'unexpected' },
    ]) {
        await assert.rejects(fixture(Response.json(data)).call('GetRegistrars', {}));
    }
    for (const action of ['DomainRenew', 'DomainRegister', 'GetRegistrars']) {
        await assert.rejects(
            fixture(Response.json({ status: 'success', registrars: [{ module: 'example' }] })).call(
                action,
                {},
                true
            ),
            UnknownOutcome
        );
    }
    await assert.rejects(fixture(Response.json({ registrars: [] })).call('GetStats', {}));
    assert.deepEqual(
        (await fixture(Response.json({ status: 'success', registrars: [] })).call('GetRegistrars', {})).registrars,
        []
    );
});
