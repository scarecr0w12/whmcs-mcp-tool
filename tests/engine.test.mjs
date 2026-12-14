import assert from 'node:assert/strict';
import { test } from 'node:test';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync, readdirSync, rmSync } from 'node:fs';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createServer } from '../dist/server.js';
import { tools } from '../dist/registry.js';
import { configuration } from '../dist/config.js';
import { Engine } from '../dist/security/engine.js';

const env = {
    WHMCS_API_URL: 'https://billing.example.invalid/whmcs/',
    WHMCS_API_IDENTIFIER: 'mock-reader',
    WHMCS_API_SECRET: 'mock-read-secret',
    WHMCS_AUDIT: 'false',
};
const version = JSON.parse(readFileSync(new URL('../package.json', import.meta.url))).version;
const success = (data) => Response.json({ result: 'success', ...data });
const uncalled = async () => {
    throw Error('Unexpected HTTP request');
};
const accounts = { WHMCS_SENSITIVE_ACTIONS: 'GetInvoices,GetInvoice,GetTransactions,GetQuotes,GetAdminUsers' };
async function session(t, props = {}, fetcher = uncalled) {
    const { server, engine } = createServer({ ...env, ...props }, fetcher);
    const [c, s] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'test', version: '1' });
    await server.connect(s);
    await client.connect(c);
    t.after(async () => {
        engine.close();
        await client.close();
        await server.close();
    });
    return { client, engine };
}
function signed(t, actions, other = {}) {
    const dir = mkdtempSync(join(tmpdir(), 'whmcs-test-'));
    const { privateKey, publicKey } = generateKeyPairSync('ed25519');
    const path = join(dir, 'public.pem');
    writeFileSync(path, publicKey.export({ format: 'pem', type: 'spki' }));
    const settings = {
        ...env,
        WHMCS_READ_ONLY: 'false',
        WHMCS_WRITE_ACTIONS: actions,
        WHMCS_WRITE_IDENTIFIER: 'mock-writer',
        WHMCS_WRITE_SECRET: 'mock-write-secret',
        WHMCS_APPROVAL_DIR: dir,
        WHMCS_APPROVAL_PUBLIC_KEY_FILE: path,
        ...other,
    };
    t.after(() => rmSync(dir, { force: true, recursive: true }));
    const pending = () =>
        readdirSync(dir)
            .filter((f) => f.endsWith('.json'))
            .map((f) => join(dir, f));
    const approve = (file = pending()[0]) => {
        const bytes = readFileSync(file);
        const sig = sign(null, bytes, privateKey);
        writeFileSync(file + '.sig', sig);
        return sig;
    };
    return { settings, pending, approve, dir };
}

test('all registered schemas discoverable, action dependencies resolve, read-only annotations correct', async (t) => {
    const { client, engine } = await session(t);
    const { tools: list } = await client.listTools();
    assert.equal(client.getServerVersion().version, version);
    assert.ok(list.length > 10);
    assert.ok(list.every((x) => x.annotations.readOnlyHint && !x.annotations.destructiveHint));
    assert.ok(list.every((t) => t.inputSchema.type === 'object' && t.inputSchema.additionalProperties === false));
    assert.ok(!list.some((t) => /terminate|add_client|get_admin_users/.test(t.name)));
    assert.ok(!(await client.listResources()).resources.some((r) => r.uri.includes('admin-users')));
    await assert.rejects(engine.invoke('module_terminate', { serviceid: 1 }), /not available/);
    const denied = await client.callTool({ name: 'whmcs_delete_client', arguments: { clientid: 9 } });
    assert.equal(denied.isError, true);
    for (const tool of tools)
        for (const dependency of tool.depends ?? [])
            assert.ok(
                tools.some((t) => !t.write && t.action === dependency),
                `${tool.name}: ${dependency}`
            );
});
test('operator can discover all enabled schemas and every resource uses its associated tool policy', async (t) => {
    const { settings, dir } = signed(
        t,
        tools
            .filter((t) => t.write)
            .map((t) => t.action)
            .join(','),
        {
            WHMCS_SENSITIVE_ACTIONS: tools
                .filter((t) => t.sensitive)
                .map((t) => t.action)
                .join(','),
        }
    );
    const { client, engine } = await session(t, {
        ...settings,
        WHMCS_SERVICE_PASSWORD_FILE: join(dir, 'private'),
    });
    const listed = (await client.listTools()).tools;
    assert.deepEqual(
        engine
            .list()
            .map((t) => t.name)
            .sort(),
        tools.map((t) => t.name).sort()
    );
    assert.equal(listed.length, tools.length);
    assert.equal((await client.listResources()).resources.length, 11);
    assert.equal((await client.listPrompts()).prompts.length, 8);
    for (const item of listed)
        assert.equal(item.annotations.readOnlyHint, !tools.find((t) => 'whmcs_' + t.name === item.name).write);
});
test('allowlist applies to discovery and execution, including dependencies and resources', async (t) => {
    let calls = 0;
    const { client, engine } = await session(
        t,
        { ...accounts, WHMCS_ALLOWED_ACTIONS: 'GetStats,GetInvoice' },
        async () => {
            calls++;
            return success({ orders_pending: 1, password: 'PRIVATE' });
        }
    );
    assert.deepEqual(
        (await client.listTools()).tools.map((k) => k.name),
        ['whmcs_get_stats']
    );
    assert.deepEqual(
        (await client.listResources()).resources.map((k) => k.uri),
        ['whmcs://stats']
    );
    await assert.rejects(engine.invoke('get_admin_users', {}));
    await assert.rejects(engine.invoke('get_invoice', { invoiceid: 1 }));
    await assert.rejects(client.readResource({ uri: 'whmcs://admin-users' }));
    assert.equal(calls, 0);
    const res = await client.readResource({ uri: 'whmcs://stats' });
    assert.ok(!JSON.stringify(res).includes('PRIVATE'));
    assert.equal(calls, 1);
});
test('customer invoice alias reaches WHMCS, mixed owners fail, no global reads by typo', async (t) => {
    let mixed = false;
    const sent = [];
    const { client } = await session(t, accounts, async (_, options) => {
        const args = Object.fromEntries(options.body);
        sent.push(args);
        const invoice = [
            { id: 1, userid: 7, total: '42.00', notes: 'PRIVATE', customfields: [{ password: 'PRIVATE' }] },
        ];
        if (mixed) invoice.push({ id: 2, userid: 8 });
        return success({
            numreturned: invoice.length,
            totalresults: invoice.length,
            startnumber: 0,
            invoices: { invoice },
        });
    });
    const call = (p) => client.callTool({ name: 'whmcs_get_invoices', arguments: p });
    for (const input of [
        {},
        { client_id: 7 },
        { clientid: 7, userid: 9 },
        { clientid: 7, all_clients: true },
        { userid: 0 },
        { userid: 1.5 },
        { userid: 7, limitnum: 101 },
    ])
        assert.equal((await call(input)).isError, true);
    assert.equal(sent.length, 0);
    const result = await call({ clientid: 7, status: 'Overdue' });
    assert.ok(!result.isError, JSON.stringify(result));
    assert.equal(sent[0].userid, '7');
    assert.equal(sent[0].clientid, undefined);
    assert.equal(sent[0].status, 'Overdue');
    assert.ok(!JSON.stringify(result).includes('PRIVATE'));
    mixed = true;
    assert.equal((await call({ userid: 7 })).isError, true);
});
test('resource denial is a protocol error, never a successful JSON error document', async (t) => {
    const { client } = await session(t, {}, async () => Response.json({ result: 'error', message: 'PRIVATE' }));
    await assert.rejects(
        client.readResource({ uri: 'whmcs://stats' }),
        (e) => e.message.includes('unavailable') && !e.message.includes('PRIVATE')
    );
});
test('string prompt arguments work and fraud investigation requires a real target', async (t) => {
    const { client } = await session(t, accounts);
    const get = (name, args) => client.getPrompt({ name, arguments: args });
    for (const value of ['true', 'false']) {
        const p = await get('revenue-report', { period: 'week', includeForecasting: value });
        assert.equal(p.messages[0].content.text.includes('forecast'), value === 'true');
    }
    assert.match((await get('client-health-check', { clientId: '7' })).messages[0].content.text, /userid=7/);
    await assert.rejects(get('fraud-investigation', {}));
});
test('approval is signed, scoped, one-use and never interchangeable; denied calls send zero HTTP', async (t) => {
    const { settings, pending, approve } = signed(t, 'DeleteClient');
    const calls = [];
    const engine = new Engine(configuration(settings), tools, async (_, options) => {
        calls.push(Object.fromEntries(options.body));
        return success({ clientid: 7, secret: 'PRIVATE' });
    });
    const call = (id) => engine.invoke('delete_client', { clientid: id });
    await assert.rejects(call(0), /Invalid/);
    assert.equal(pending().length, 0);
    await assert.rejects(call(7), /Approval required/);
    const request = pending()[0];
    const body = JSON.parse(readFileSync(request));
    assert.equal(body.action, 'DeleteClient');
    assert.equal(body.input.clientid, 7);
    assert.ok(!JSON.stringify(body).includes('mock-write-secret'));
    const sig = approve();
    await assert.rejects(call(8), /Approval required/);
    assert.equal(calls.length, 0);
    const second = pending().find((p) => p !== request);
    writeFileSync(second + '.sig', sig);
    await assert.rejects(call(8), /Invalid operator/);
    const result = await call(7);
    assert.deepEqual(result, { result: 'success', clientid: 7 });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].identifier, 'mock-writer');
    assert.equal(calls[0].clientid, '7');
    await assert.rejects(call(7), /Approval required/);
    assert.equal(calls.length, 1);
    engine.close();
    assert.deepEqual(pending(), []);
});
test('module operations require preflight after approval and use serviceid, never accountid', async (t) => {
    const { settings, approve } = signed(t, 'ModuleSuspend');
    const sent = [];
    const { engine } = await session(t, settings, async (_, o) => {
        const p = Object.fromEntries(o.body);
        sent.push(p);
        return p.action === 'GetClientsProducts'
            ? success({ products: { product: [{ id: 7, clientid: 6, status: 'Active' }] } })
            : success({});
    });
    const call = () => engine.invoke('module_suspend', { accountid: 7, suspendreason: 'Customer request' });
    await assert.rejects(call(), /Approval required/);
    assert.equal(sent.length, 0);
    approve();
    await call();
    assert.deepEqual(
        sent.map((r) => r.action),
        ['GetClientsProducts', 'ModuleSuspend']
    );
    assert.equal(sent[0].identifier, 'mock-reader');
    assert.equal(sent[1].serviceid, '7');
    assert.equal(sent[1].accountid, undefined);
});
test('REST profile cannot discover administrative tools, resources or credentials', async (t) => {
    const { client } = await session(t, {
        WHMCS_REST_ENABLED: 'true',
        WHMCS_REST_URL: 'https://customer.invalid/',
        WHMCS_REST_STATE: 'test.state.token',
    });
    const entries = (await client.listTools()).tools;
    assert.equal(entries.length, 2);
    assert.ok(entries.every((t) => t.name.startsWith('whmcs_rest_')));
    assert.ok(!(await client.callTool({ name: 'whmcs_get_clients', arguments: {} })).structuredContent);
    assert.equal(client.getServerCapabilities().resources, undefined);
});

test('recipient context and private notes cannot be recovered through ordinary ticket tools', async (t) => {
    const { engine } = await session(t, {}, async () =>
        success({
            ticketid: 4,
            tid: '100',
            userid: 7,
            status: 'Open',
            email: 'hidden@example.invalid',
            cc: 'copy@example.invalid',
            c: 'PRIVATE',
            notes: { note: [{ message: 'PRIVATE' }] },
            replies: { reply: [{ date: '2026-12-01', message: 'Customer request' }] },
        })
    );
    const result = await engine.invoke('get_ticket', { ticketid: 4 });
    assert.doesNotMatch(JSON.stringify(result), /PRIVATE|@example.invalid/);
    await assert.rejects(engine.invoke('get_ticket_reply_context', { ticketid: 4 }), /not available/);
    await assert.rejects(engine.invoke('get_ticket_notes', { ticketid: 4 }), /not available/);
});

test('operator signature is required before any email preflight; stale balance and duplicates block delivery', async (t) => {
    const { settings, approve } = signed(t, 'SendEmail', { WHMCS_SENSITIVE_ACTIONS: 'GetInvoice' });
    let sends = 0,
        balance = '8.00';
    const { engine } = await session(t, settings, async (_, opts) => {
        const p = Object.fromEntries(opts.body);
        if (p.action === 'GetInvoice') return success({ invoiceid: 4, userid: 7, status: 'Unpaid', balance });
        if (p.action === 'GetClientsDetails') return success({ client: { id: 7, currency_code: 'USD' } });
        if (p.action === 'GetEmailTemplates')
            return success({
                totalresults: 1,
                emailtemplates: { emailtemplate: [{ name: 'Reminder', type: 'invoice' }] },
            });
        if (p.action === 'SendEmail' && p.id === '4' && p.messagename === 'Reminder' && !p.clientid) {
            sends++;
            return success({});
        }
        return Response.json({ result: 'error' });
    });
    const call = () =>
        engine.invoke('send_email', {
            type: 'invoice',
            id: 4,
            clientid: 7,
            currency: 'USD',
            expectedBalance: '10.00',
            messagename: 'Reminder',
        });
    await assert.rejects(call(), /Approval required/);
    approve();
    await assert.rejects(call(), /balance/);
    assert.equal(sends, 0);
    balance = '10.00';
    await assert.rejects(call(), /Approval required/);
    approve();
    await call();
    assert.equal(sends, 1);
    await assert.rejects(call(), /Duplicate/);
    assert.equal(sends, 1);
});

test('operator and client cannot confuse password change with the legacy unsupported action', async (t) => {
    const { settings, dir, approve, pending } = signed(t, 'ModuleChangePw');
    const secret = join(dir, 'service.txt');
    writeFileSync(secret, 'synthetic-password-only', { mode: 0o600 });
    const sent = [];
    const { engine } = await session(t, { ...settings, WHMCS_SERVICE_PASSWORD_FILE: secret }, async (_, o) => {
        const p = Object.fromEntries(o.body);
        sent.push(p);
        return p.action === 'GetClientsProducts'
            ? success({ products: { product: [{ id: 7, clientid: 6, status: 'Active' }] } })
            : success({});
    });
    const call = () => engine.invoke('module_change_password', { serviceid: 7 });
    await assert.rejects(call(), /Approval required/);
    assert.doesNotMatch(readFileSync(pending()[0], 'utf8'), /synthetic-password-only/);
    approve();
    writeFileSync(secret, 'replacement-password-only');
    await assert.rejects(call(), /Approval required/);
    assert.equal(sent.length, 0);
    for (const f of pending()) if (!readdirSync(dir).includes(f.split('/').pop() + '.sig')) approve(f);
    assert.deepEqual(await call(), { result: 'success' });
    assert.equal(sent.at(-1).action, 'ModuleChangePw');
    assert.equal(sent.at(-1).servicepassword, 'replacement-password-only');
});

test('payment report uses decimal arithmetic, does not combine currencies and discloses missing pages', async (t) => {
    const scope = { WHMCS_SENSITIVE_ACTIONS: 'PaymentReport,GetTransactions' };
    const { engine } = await session(t, scope, async (_, o) => {
        const action = o.body.get('action');
        if (action === 'GetClientsDetails')
            return success({ client: { id: 7, currency: 1, currency_code: 'USD' } });
        if (action === 'GetCurrencies')
            return success({
                currencies: {
                    currency: [
                        { id: 1, code: 'USD' },
                        { id: 2, code: 'EUR' },
                    ],
                },
            });
        const base = {
            date: '2026-03-05 18:00:00',
            userid: 7,
            currency: 0,
            gateway: 'stripe',
            amountin: '0.10',
            fees: '0.00',
            amountout: '0.00',
        };
        return success({
            startnumber: 0,
            totalresults: 8,
            numreturned: 4,
            transactions: {
                transaction: [
                    { ...base, id: 1 },
                    { ...base, id: 2, amountin: '0.20' },
                    { ...base, id: 3, currency: 2, fees: '0.01' },
                    { ...base, id: 4, date: '2026-04-01' },
                ],
            },
        });
    });
    const report = await engine.invoke('payment_report', { clientid: 7, from: '2026-03-01', to: '2026-03-31' });
    assert.equal(report.groups.length, 2);
    assert.equal(report.groups[0].net, '0.3');
    assert.equal(report.groups[1].net, '0.09');
    assert.equal(report.coverage.completeForClient, false);
});

test('catalog group summaries are partial and make only the documented product request', async (t) => {
    const called = [];
    const { engine } = await session(t, {}, async (_, o) => {
        called.push(o.body.get('action'));
        return success({ totalresults: 3, products: { product: [{ gid: 6 }, { gid: '6' }, { gid: 2 }] } });
    });
    assert.deepEqual(await engine.invoke('get_product_groups', {}), {
        result: 'success',
        partial: true,
        productgroups: { productgroup: [{ id: 6 }, { id: 2 }] },
    });
    assert.deepEqual(called, ['GetProducts']);
});

test('unsafe order transitions and invalid account aliases are rejected before approval or dispatch', async (t) => {
    const { settings, pending } = signed(t, 'DeleteOrder,CancelOrder,ModuleTerminate');
    let count = 0;
    const { engine } = await session(t, settings, async () => {
        count++;
        return success({});
    });
    for (const [name, params] of [
        ['delete_order', { orderid: 2, expectedStatus: 'Active' }],
        ['cancel_order', { orderid: 2, expectedStatus: 'Active', cancelsub: false, noemail: true }],
        ['module_terminate', { accountid: 1.5 }],
        ['module_terminate', { serviceid: 2, accountid: 3 }],
    ]) {
        await assert.rejects(engine.invoke(name, params), /Invalid/);
    }
    assert.equal(count, 0);
    assert.equal(pending().length, 0);
});

test('unknown WHOIS and registrar lock states never masquerade as available or unlocked', async (t) => {
    const { engine } = await session(t, {}, async () =>
        success({ status: 'unsupported', lockstatus: 'unsupported' })
    );
    assert.equal(
        (await engine.invoke('check_domain_availability', { domain: 'example.invalid' })).status,
        'unknown'
    );
    assert.equal((await engine.invoke('get_domain_lock_status', { domainid: 5 })).lockstatus, 'unknown');
});

test('pending approvals expire without action or credential disclosure', async (t) => {
    const { settings, approve, pending } = signed(t, 'AddTicketNote');
    const { engine } = await session(t, settings);
    const call = () =>
        engine.invoke('add_ticket_note', {
            ticketid: 2,
            message: 'private note',
            attachments: [{ name: 'info.txt', data: 'SEVMTE8=' }],
        });
    await assert.rejects(call(), /Approval required/);
    const file = pending()[0];
    const content = readFileSync(file, 'utf8');
    assert.doesNotMatch(content, /SEVMTE8=|mock-read-secret|mock-write-secret/);
    approve(file);
    const now = Date.now();
    t.mock.method(Date, 'now', () => now + 301000);
    await assert.rejects(call(), /Approval required/);
    assert.notEqual(pending()[0], file);
    assert.equal(pending().length, 1);
});

test('cash-flow report separates unspecified gateways from named modules in every currency', async (t) => {
    const scope = {
        WHMCS_ALLOWED_ACTIONS: 'GetClientsDetails,GetCurrencies,GetTransactions,PaymentReport',
        WHMCS_SENSITIVE_ACTIONS: 'GetTransactions,PaymentReport',
    };
    const rows = [
        { id: 1, gateway: '', amountin: '2.50', fees: '0.15', amountout: '0.00', currency: 0 },
        { id: 2, gateway: '', amountin: '0.00', fees: '0.00', amountout: '0.35', currency: 0 },
        { id: 3, gateway: 'unspecified', amountin: '1.25', fees: '0.00', amountout: '0.00', currency: 0 },
        { id: 4, gateway: '', amountin: '1.00', fees: '0.00', amountout: '0.00', currency: 2 },
    ];
    const { engine } = await session(t, scope, async (_, opts) => {
        const action = opts.body.get('action');
        if (action === 'GetClientsDetails')
            return success({ client: { id: 7, currency: 1, currency_code: 'USD' } });
        if (action === 'GetCurrencies')
            return success({
                currencies: {
                    currency: [
                        { id: 1, code: 'USD' },
                        { id: 2, code: 'EUR' },
                    ],
                },
            });
        assert.equal(action, 'GetTransactions');
        assert.equal(opts.body.get('clientid'), '7');
        return success({
            startnumber: 0,
            totalresults: rows.length,
            numreturned: rows.length,
            transactions: {
                transaction: rows.map((r) => ({
                    ...r,
                    date: '2025-01-01 00:00:00',
                    userid: 7,
                    description: 'PRIVATE',
                    transid: 'PRIVATE',
                })),
            },
        });
    });
    const input = { clientid: 7, from: '2025-01-01', to: '2025-01-31' };
    const report = await engine.invoke('payment_report', input);
    assert.equal(report.coverage.completeForClient, true);
    assert.deepEqual(
        report.groups.map((g) => [g.currency, g.gateway, g.entries, g.net]),
        [
            ['USD', null, 2, '2'],
            ['USD', 'unspecified', 1, '1.25'],
            ['EUR', null, 1, '1'],
        ]
    );
    assert.doesNotMatch(JSON.stringify(report), /PRIVATE/);
    const filtered = await engine.invoke('payment_report', { ...input, currency: 'EUR' });
    assert.deepEqual(filtered.groups, [report.groups[2]]);
    for (const invalid of [null, undefined, ' ', 'bad gateway']) {
        rows[0].gateway = invalid;
        await assert.rejects(engine.invoke('payment_report', input), /gateway/);
    }
    rows[0].gateway = '';
    rows[1].id = 1;
    await assert.rejects(engine.invoke('payment_report', input), /duplicate/);
});
