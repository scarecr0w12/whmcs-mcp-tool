import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createServer } from '../dist/server.js';
import { configuration, profileEnvironment } from '../dist/config.js';
import { tools } from '../dist/registry.js';
const env = {
    WHMCS_API_URL: 'https://example.invalid/whmcs/',
    WHMCS_API_IDENTIFIER: 'mock-only-reader-identifier',
    WHMCS_API_SECRET: 'mock-only-reader-secret',
    WHMCS_ACCESS_KEY: 'mock-access-fixture-only',
    WHMCS_AUDIT: 'false',
};
const limited = {
    ...env,
    WHMCS_ALLOWED_CLIENT_IDS: '71,82',
    WHMCS_SENSITIVE_ACTIONS: tools
        .filter((t) => t.sensitive)
        .map((t) => t.action)
        .join(','),
};
const success = (data) => Response.json({ result: 'success', ...data });
const page = (outer, inner, row) =>
    success({ totalresults: 1, startnumber: 0, numreturned: 1, [outer]: { [inner]: [row] } });
function fixture() {
    const calls = [];
    let different = false;
    const fetcher = async (_, o) => {
        const input = Object.fromEntries(o.body);
        const a = input.action;
        calls.push(a);
        switch (a) {
            case 'GetClientsDetails':
                return success({
                    client: { id: input.clientid, owner_user_id: 91, currency: '1', currency_code: 'USD' },
                });
            case 'GetUserPermissions':
                return success({ user_id: 91, client_id: 71, is_owner: true, permissions: ['tickets'] });
            case 'GetInvoices':
                return page('invoices', 'invoice', {
                    id: 15,
                    userid: 71,
                    status: 'Unpaid',
                    duedate: '2023-11-04',
                    currencycode: 'USD',
                });
            case 'GetInvoice':
                return success({
                    invoiceid: 15,
                    userid: different ? 82 : 71,
                    status: 'Unpaid',
                    balance: '6.00',
                    duedate: '2023-11-04',
                    currencycode: 'USD',
                });
            case 'GetTickets':
                return page('tickets', 'ticket', { id: 3, userid: 71, tid: 'PUBLIC', status: 'Open' });
            case 'GetTicket':
                return success({
                    ticketid: 3,
                    userid: different ? 82 : 71,
                    status: 'Open',
                    replies: { reply: [] },
                });
            case 'GetContacts':
                return page('contacts', 'contact', { id: 12, userid: input.userid });
            case 'GetQuotes':
                return success({ totalresults: 0, numreturned: 0, startnumber: 0 });
            default:
                throw new Error('Unexpected fixture request');
        }
    };
    return {
        calls,
        fetcher,
        changeOwner() {
            different = true;
        },
    };
}
async function session(t, environment, fetcher) {
    const { engine, server } = createServer(environment, fetcher);
    const [left, right] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'scope-check', version: '1' });
    await server.connect(right);
    await client.connect(left);
    t.after(async () => {
        await client.close();
        await server.close();
        engine.close();
    });
    return { client, engine };
}
test('an empty profile, incomplete client allowlist or attempted write-mode combination fails closed', () => {
    assert.throws(() => profileEnvironment({ ...env, WHMCS_PROFILE: '' }));
    for (const value of ['', '0', '01', '8,', 'all', '71, -1', '1.4', '2e2', '9007199254740992'])
        assert.throws(() => configuration({ ...env, WHMCS_ALLOWED_CLIENT_IDS: value }));
    assert.throws(() => configuration({ ...limited, WHMCS_READ_ONLY: 'false' }), /read.only/i);
    assert.throws(() =>
        createServer({
            ...limited,
            WHMCS_REST_ENABLED: 'true',
            WHMCS_REST_URL: 'https://example.invalid/',
            WHMCS_REST_STATE: 'mock-rest',
        })
    );
});
test('client allowlist rejects unapproved, unscoped and global requests before transport, including resources', async (t) => {
    const fixtureData = fixture();
    const { engine, client } = await session(t, limited, fixtureData.fetcher);
    const names = (await client.listTools()).tools.map((r) => r.name);
    for (const name of [
        'get_clients',
        'get_users',
        'get_admin_users',
        'get_stats',
        'get_ticket_notes',
        'get_ticket_reply_context',
        'get_domain_whois',
        'get_module_queue',
        'get_products',
        'get_servers',
    ])
        assert.ok(!names.includes('whmcs_' + name));
    assert.deepEqual(
        (await client.listResources()).resources.map((r) => r.uri),
        ['whmcs://currencies']
    );
    await assert.rejects(client.readResource({ uri: 'whmcs://stats' }));
    const denied = [
        ['get_clients', {}],
        ['get_client_details', { email: 'fake@example.invalid' }],
        ['get_client_details', { clientid: 73 }],
        ['get_client_products', { serviceid: 120 }],
        ['get_client_domains', { domainid: 1 }],
        ['get_invoices', { all_clients: true }],
        ['get_invoice', { invoiceid: 15, clientid: 71 }],
        ['get_transactions', { invoiceid: 15 }],
        ['get_transactions', { clientid: 71, transid: 'some-ref' }],
        ['get_credits', { clientid: 73 }],
        ['get_quotes', {}],
        ['overdue_report', { all_clients: true }],
        ['get_tickets', {}],
        ['get_ticket', { ticketid: 3, clientid: 71 }],
        ['get_user_permissions', { client_id: 71, user_id: 91 }],
        ['get_orders', { all: true }],
        ['payment_report', { clientid: 73, from: '2025-01-01', to: '2025-01-31' }],
        ['get_domain_expiry_report', { clientid: 90, days: 30 }],
    ];
    for (const [name, args] of denied) await assert.rejects(engine.invoke(name, args), /scope|available/i, name);
    assert.deepEqual(fixtureData.calls, []);
    assert.equal((await engine.invoke('get_client_contacts', { userid: 82 })).contacts.contact[0].userid, '82');
    assert.equal((await engine.invoke('get_quotes', { userid: 71 })).numreturned, 0);
});
test('scoped client links are instance-bound, owner-specific, time-limited and rechecked after response', async (t) => {
    const source = fixture();
    const { engine } = createServer(limited, source.fetcher);
    await engine.invoke('get_client_details', { clientid: 71 });
    assert.equal((await engine.invoke('get_user_permissions', { user_id: 91, client_id: 71 })).is_owner, true);
    await assert.rejects(engine.invoke('get_user_permissions', { user_id: 91, client_id: 82 }), /scope/);
    await engine.invoke('get_invoices', { clientid: 71 });
    await engine.invoke('get_tickets', { clientid: 71 });
    const invoice = () => engine.invoke('get_invoice', { invoiceid: 15, clientid: 71 });
    const ticket = () => engine.invoke('get_ticket', { ticketid: 3, clientid: 71 });
    assert.equal((await invoice()).userid, 71);
    assert.equal((await ticket()).userid, 71);
    const before = source.calls.length;
    await assert.rejects(engine.invoke('get_ticket', { ticketid: 3, clientid: 82 }), /scope/);
    await assert.rejects(engine.invoke('get_invoice', { invoiceid: 15, clientid: 82 }), /scope/);
    const other = createServer(limited, source.fetcher);
    await assert.rejects(other.engine.invoke('get_invoice', { invoiceid: 15, clientid: 71 }), /scope/);
    assert.equal(source.calls.length, before);
    source.changeOwner();
    await assert.rejects(invoice(), /scope|owner/);
    await assert.rejects(ticket(), /scope|owner/);
    const now = Date.now(),
        seen = source.calls.length;
    t.mock.method(Date, 'now', () => now + 300001);
    await assert.rejects(invoice(), /scope/);
    await assert.rejects(ticket(), /scope/);
    assert.equal(source.calls.length, seen);
});
test('scoped overdue report can resolve matched invoice links internally but not global summaries', async () => {
    const f = fixture();
    const { engine } = createServer(limited, f.fetcher);
    const r = await engine.invoke('overdue_report', { clientid: 71 });
    assert.equal(r.coveredClient, 71);
    assert.equal(r.groups.length, 1);
    assert.deepEqual(f.calls, ['GetInvoices', 'GetInvoice']);
});
test('never echo configured credential material projected through a permitted free-text field', async () => {
    for (const field of ['WHMCS_API_IDENTIFIER', 'WHMCS_API_SECRET', 'WHMCS_ACCESS_KEY']) {
        const { engine } = createServer(env, async () =>
            success({ ticketid: 9, userid: 71, status: 'Open', subject: 'Synthetic ' + env[field] })
        );
        await assert.rejects(engine.invoke('get_ticket', { ticketid: 9 }), (e) => !e.message.includes(env[field]));
    }
});
test('unrecognized MCP names, keys and protocol errors do not echo input markers', async (t) => {
    const marker = 'PRIVATE_FIELD_SENTINEL';
    const { client } = await session(t, env, async () => {
        throw Error('unexpected request');
    });
    for (const req of [
        { name: 'whmcs_get_stats', arguments: { [marker]: 'extra' } },
        { name: 'whmcs_' + marker, arguments: {} },
    ]) {
        const resp = await client.callTool(req);
        assert.equal(resp.isError, true);
        assert.equal(JSON.stringify(resp).includes(marker), false);
    }
    await assert.rejects(client.getPrompt({ name: marker, arguments: {} }), (e) => !e.message.includes(marker));
    await assert.rejects(
        client.readResource({ uri: 'whmcs://' + marker.toLowerCase() }),
        (e) => !e.message.includes(marker.toLowerCase())
    );
});

test('a disallowed prerequisite hides a scoped detail read even if its own action is allowed', () => {
    const f = fixture();
    const { engine } = createServer(
        { ...limited, WHMCS_ALLOWED_ACTIONS: 'GetClientsDetails,GetInvoice,GetTicket' },
        f.fetcher
    );
    assert.deepEqual(
        engine.list().map((t) => t.name),
        ['get_client_details']
    );
    assert.deepEqual(f.calls, []);
});

test('scoped aliases and private approvals cannot be enabled by a profile naming accident', () => {
    const profile = profileEnvironment({
        ...env,
        WHMCS_PROFILE: 'SAMPLE',
        WHMCS_SAMPLE_API_URL: 'https://example.invalid',
        WHMCS_SAMPLE_API_IDENTIFIER: 'sample-identity',
        WHMCS_SAMPLE_API_SECRET: 'sample-secret',
        WHMCS_SAMPLE_ALLOWED_CLIENT_IDS: '9,10',
        WHMCS_ALLOWED_CLIENT_IDS: '77',
        WHMCS_READ_ONLY: 'false',
    });
    const policy = configuration(profile);
    assert.deepEqual([...policy.clientIds], [9, 10]);
    assert.equal(policy.write, undefined);
    assert.equal(policy.read.identifier, 'sample-identity');
});

test('metadata-only audit events never include inputs, credential values, response data or arbitrary action names', async (t) => {
    const lines = [];
    t.mock.method(console, 'error', (...args) => lines.push(args.join(' ')));
    const { engine } = createServer({ ...env, WHMCS_AUDIT: 'true' }, async () =>
        Response.json({ result: 'error', message: 'PRIVATE_FAKE_RAW_ERROR' })
    );
    await assert.rejects(engine.invoke('get_clients', { search: 'PRIVATE_QUERY' }));
    await assert.rejects(engine.invoke('PRIVATE_ACTION', {}));
    await assert.rejects(engine.invoke('get_admin_users', {}));
    assert.equal(lines.length, 3);
    for (const line of lines) {
        const parsed = JSON.parse(line);
        assert.deepEqual(Object.keys(parsed).sort(), ['action', 'elapsedMs', 'profile', 'state', 'time']);
        assert.doesNotMatch(line, /PRIVATE|mock-only/);
    }
});

test('bounded stdio accepts split frames, rejects oversize data and resumes at the next newline', async () => {
    const { BoundedFrames } = await import('../dist/security/protocol.js');
    const s = new BoundedFrames(8);
    let oversize = 0;
    const seen = [];
    s.on('oversized', () => oversize++);
    s.on('data', (chunk) => seen.push(chunk.toString()));
    const finished = new Promise((resolve) => s.once('end', resolve));
    s.write('12');
    s.write('34\n12345678\n12345');
    s.write('6789\nX\n012345678');
    s.end('ignored\nOK\n');
    await finished;
    assert.equal(oversize, 2);
    assert.deepEqual(seen, ['1234\n', '12345678\n', 'X\n', 'OK\n']);
});

test('restricted discovery and prompts require one account and do not suggest global operations', async (t) => {
    const f = fixture();
    const { client } = await session(t, limited, f.fetcher);
    const { tools } = await client.listTools();
    for (const tool of tools) {
        const schema = tool.inputSchema;
        if (tool.name !== 'whmcs_get_currencies')
            assert.ok(
                schema.required?.some((k) => ['userid', 'clientid', 'client_id'].includes(k)),
                tool.name
            );
        assert.ok(!('all_clients' in schema.properties) && !('all' in schema.properties));
        if (tool.name === 'whmcs_get_transactions') assert.ok(!('transid' in schema.properties));
        if (tool.name === 'whmcs_get_ticket') assert.ok(!('ticketnum' in schema.properties));
    }
    for (const p of (await client.listPrompts()).prompts) {
        assert.ok(
            p.arguments.some((x) => x.name === 'clientId' && x.required),
            p.name
        );
        const args = {
            clientId: '71',
            ticketId: '3',
            issueType: 'technical',
            daysOverdue: '10',
            daysUntilExpiry: '30',
        };
        const preview = await client.getPrompt({
            name: p.name,
            arguments: Object.fromEntries(
                p.arguments.map((x) => [x.name, args[x.name]]).filter(([, v]) => v !== undefined)
            ),
        });
        assert.match(preview.messages[0].content.text, /clientid=71/);
        assert.doesNotMatch(preview.messages[0].content.text, /all_clients|send_email/i);
    }
    assert.equal(
        (await client.callTool({ name: 'whmcs_get_invoices', arguments: { all_clients: true } })).isError,
        true
    );
    assert.equal(f.calls.length, 0);
    const listed = await client.callTool({ name: 'whmcs_get_invoices', arguments: { clientid: 71 } });
    assert.equal(listed.structuredContent.totalresults, 1);
    const details = await client.callTool({
        name: 'whmcs_get_invoice',
        arguments: { clientid: 71, invoiceid: 15 },
    });
    assert.equal(details.structuredContent.userid, 71);
});
