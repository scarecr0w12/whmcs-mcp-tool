import { createTestScope } from '../dist/security/test-scope.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mkdirSync, mkdtempSync, writeFileSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createServer } from '../dist/server.js';
import { UnknownOutcome } from '../dist/types.js';

const writeNames = [
    'UpdateClient',
    'AddTicketNote',
    'CreateInvoice',
    'UpdateInvoice',
    'CreateQuote',
    'DeleteQuote',
];
const readNames = ['GetClientsDetails', 'GetTickets', 'GetTicket', 'GetInvoices', 'GetInvoice', 'GetQuotes'];
const tag = (label) => `[MCP-TEST] ${label}`;
const ok = (payload) => Response.json({ result: 'success', ...payload });
const page = (outer, inner, list) =>
    ok({ totalresults: list.length, numreturned: list.length, startnumber: 0, [outer]: { [inner]: list } });
function setup(t, override = {}) {
    const root = mkdtempSync(join(tmpdir(), 'whmcs-operator-fixture-'));
    const dir = join(root, 'pending');
    mkdirSync(dir, { mode: 0o700 });
    const pair = generateKeyPairSync('ed25519');
    const keyFile = join(root, 'signer.pub');
    writeFileSync(keyFile, pair.publicKey.export({ format: 'pem', type: 'spki' }));
    createTestScope(keyFile, 'https://fixture.invalid/billing/', '1,82');
    const env = {
        WHMCS_API_URL: 'https://fixture.invalid/billing/',
        WHMCS_API_IDENTIFIER: 'mock-reader',
        WHMCS_API_SECRET: 'reader-only-secret',
        WHMCS_READ_ONLY: 'false',
        WHMCS_ALLOWED_CLIENT_IDS: '1,82',
        WHMCS_TEST_ACCOUNT_WRITES: 'true',
        WHMCS_ALLOWED_ACTIONS: [...writeNames, ...readNames].join(','),
        WHMCS_WRITE_ACTIONS: writeNames.join(','),
        WHMCS_SENSITIVE_ACTIONS: 'GetInvoice,GetInvoices,GetQuotes',
        WHMCS_APPROVAL_DIR: dir,
        WHMCS_APPROVAL_PUBLIC_KEY_FILE: keyFile,
        WHMCS_WRITE_IDENTIFIER: 'mock-writer',
        WHMCS_WRITE_SECRET: 'writer-only-secret',
        WHMCS_AUDIT: 'false',
        WHMCS_TIMEZONE: 'America/Phoenix',
        ...override,
    };
    const state = {
        notes: new Map([
            [1, ''],
            [82, ''],
        ]),
        tickets: [{ id: 77, userid: 82, status: 'Open', tid: '77' }],
        owner: 99,
        invoice: null,
        quote: null,
        requests: [],
        writes: [],
        fail: null,
    };
    const fetcher = async (url, o) => {
        assert.equal(url, 'https://fixture.invalid/billing/includes/api.php');
        assert.equal(o.redirect, 'error');
        const { identifier, secret, action, responsetype, ...p } = Object.fromEntries(o.body);
        const write = writeNames.includes(action);
        assert.equal(identifier, write ? 'mock-writer' : 'mock-reader');
        assert.equal(secret, write ? 'writer-only-secret' : 'reader-only-secret');
        assert.equal(responsetype, 'json');
        state.requests.push(action);
        if (write) {
            state.writes.push({ action, ...p });
            if (state.fail) return state.fail(action, p);
        }
        switch (action) {
            case 'GetClientsDetails':
                assert.ok(['1', '82'].includes(p.clientid));
                return ok({
                    client: {
                        id: p.clientid,
                        owner_user_id: state.owner,
                        currency_code: 'USD',
                        currency: 2,
                        status: state.accountStatus ?? 'Active',
                        notes: state.notes.get(+p.clientid),
                        email: 'PRIVATE',
                    },
                });
            case 'GetTickets':
                return page(
                    'tickets',
                    'ticket',
                    state.tickets.filter((r) => r.userid === Number(p.clientid))
                );
            case 'GetTicket': {
                const row = state.tickets.find((r) => r.id === +p.ticketid);
                return ok({ ...row, ticketid: row.id, subject: 'PRIVATE', c: 'PRIVATE' });
            }
            case 'AddTicketNote':
                return ok({});
            case 'UpdateClient':
                state.notes.set(+p.clientid, p.notes);
                return ok({ clientid: p.clientid });
            case 'CreateInvoice':
                state.invoice = {
                    invoiceid: 65,
                    userid: p.userid,
                    status: 'Draft',
                    credit: '0.00',
                    total: '0.00',
                    subtotal: '0.00',
                    tax: '0.00',
                    tax2: '0.00',
                    balance: '0.00',
                    currencycode: 'USD',
                    items: {
                        item: [
                            {
                                id: 55,
                                description: p.itemdescription1,
                                amount: p.itemamount1,
                                taxed: p.itemtaxed1,
                            },
                        ],
                    },
                };
                return ok({ invoiceid: 65, status: 'Draft' });
            case 'GetInvoices':
                return page(
                    'invoices',
                    'invoice',
                    state.invoice && String(state.invoice.userid) === p.userid
                        ? [
                              {
                                  id: state.invoice.invoiceid,
                                  userid: state.invoice.userid,
                                  status: state.invoice.status,
                              },
                          ]
                        : []
                );
            case 'GetInvoice':
                assert.equal(p.invoiceid, '65');
                return ok(state.invoice);
            case 'UpdateInvoice':
                state.invoice.items.item[0].description = p['itemdescription[55]'];
                return ok({ invoiceid: 65 });
            case 'CreateQuote':
                state.quote = {
                    id: 42,
                    userid: p.userid,
                    currency: 2,
                    stage: p.stage,
                    subject: p.subject,
                    total: '0.00',
                    validuntil: '2099-05-14',
                    items: {
                        item: [
                            {
                                id: 44,
                                description: p.subject,
                                quantity: 1,
                                unitprice: '0.00',
                                taxable: 0,
                                discount: '0.00',
                            },
                        ],
                    },
                };
                return ok({ quoteid: 42 });
            case 'GetQuotes':
                assert.ok(['1', '82'].includes(p.userid));
                assert.equal(p.quoteid, '42');
                return page('quotes', 'quote', state.quote ? [state.quote] : []);
            case 'DeleteQuote':
                state.quote = null;
                return ok({});
            default:
                throw Error('Unexpected action');
        }
    };
    const api = createServer(env, fetcher);
    const pending = () =>
        readdirSync(dir)
            .filter((f) => f.endsWith('.json'))
            .map((f) => join(dir, f));
    function approve(file = pending()[0], key = pair.privateKey) {
        const data = readFileSync(file);
        writeFileSync(file + '.sig', sign(null, data, key), { flag: 'wx' });
    }
    async function request(name, p) {
        const before = state.writes.length;
        await assert.rejects(api.engine.invoke(name, p), /Approval required/);
        assert.equal(state.writes.length, before);
        const file = pending().find(
            (f) =>
                JSON.parse(readFileSync(f)).input.clientid === p.clientid &&
                JSON.parse(readFileSync(f)).tool === name
        );
        assert.ok(file);
        const body = JSON.parse(readFileSync(file));
        assert.equal(body.testPolicy.clientid, p.clientid);
        assert.deepEqual(
            body.testPolicy.allowedClients,
            env.WHMCS_ALLOWED_CLIENT_IDS.split(',')
                .map(Number)
                .sort((a, b) => a - b)
        );
        assert.equal(body.testPolicy.mode, 'test-account-v1');
        assert.match(body.testPolicy.formHash, /^[a-f0-9]{64}$/);
        assert.match(body.testPolicy.state, /^[a-f0-9]{64}$/);
        assert.doesNotMatch(JSON.stringify(body), /PRIVATE|mock-writer|mock-reader|only-secret/);
        return file;
    }
    async function run(name, p) {
        approve(await request(name, p));
        return api.engine.invoke(name, p);
    }
    t.after(() => {
        api.engine.close();
        rmSync(root, { recursive: true, force: true });
    });
    return { ...api, state, env, pending, approve, request, run, fetcher };
}
const marker = { clientid: 1, operation: 'append', marker: 'synthetic01' };
const note = { clientid: 82, ticketid: 77, message: tag('Synthetic note') };
const invoice = { clientid: 1, marker: 'synthetic02', currency: 'USD' };
const edit = { ...invoice, invoiceid: 65, new_marker: 'updated02' };
const quote = { clientid: 82, marker: 'synthetic03', currency: 'USD', validuntil: '2099-05-14' };
const remove = { clientid: 82, quoteid: 42, marker: 'synthetic03', currency: 'USD' };

test('test marker needs separate approvals to append and remove, with no other fields on the wire', async (t) => {
    const f = setup(t);
    const { state } = f;
    assert.equal((await f.run('update_client', marker)).markerOperation, 'append');
    assert.equal(state.notes.get(1), tag(marker.marker));
    assert.deepEqual(state.writes[0], { action: 'UpdateClient', clientid: '1', notes: tag(marker.marker) });
    await assert.rejects(f.engine.invoke('update_client', marker));
    await assert.rejects(f.engine.invoke('update_client', { ...marker, clientid: 82, operation: 'remove' }));
    const p = { ...marker, operation: 'remove' };
    await f.run('update_client', p);
    assert.deepEqual(state.writes[1], { action: 'UpdateClient', clientid: '1', notes: '' });
    assert.equal(state.notes.get(1), '');
    assert.equal(f.pending().length, 0);
});

test('occupied notes, changed ownership and other tests never overwrite client history', async (t) => {
    const f = setup(t);
    f.state.notes.set(1, 'PRIVATE');
    await assert.rejects(f.engine.invoke('update_client', marker));
    assert.equal(f.pending().length, 0);
    f.state.notes.set(1, '');
    const file = await f.request('update_client', marker);
    f.approve(file);
    f.state.owner = 101;
    await assert.rejects(f.engine.invoke('update_client', marker), /changed/);
    assert.equal(f.pending().length, 0);
    assert.deepEqual(f.state.writes, []);
    await f.run('update_client', marker);
    f.state.notes.set(1, tag(marker.marker) + ' human changes');
    await assert.rejects(f.engine.invoke('update_client', { ...marker, operation: 'remove' }));
    assert.equal(f.state.writes.length, 1);
});

test('ticket note needs same-client listing and fresh ownership, contains no reply or attachment flags', async (t) => {
    const f = setup(t);
    await assert.rejects(f.engine.invoke('add_ticket_note', note), /scope/);
    assert.deepEqual(f.state.requests, []);
    await f.engine.invoke('get_tickets', { clientid: 82 });
    await assert.rejects(f.engine.invoke('add_ticket_note', { ...note, clientid: 1 }), /scope/);
    const file = await f.request('add_ticket_note', note);
    f.approve(file);
    f.state.tickets[0].userid = 1;
    await assert.rejects(f.engine.invoke('add_ticket_note', note));
    assert.equal(f.pending().length, 0);
    assert.equal(f.state.writes.length, 0);
    f.state.tickets[0].userid = 82;
    const res = await f.run('add_ticket_note', note);
    assert.equal(res.acknowledged, true);
    assert.equal(res.contentVerified, false);
    assert.deepEqual(f.state.writes, [
        { action: 'AddTicketNote', ticketid: '77', message: note.message, markdown: '0' },
    ]);
});

test('only a verified process-created invoice is editable; all line IDs, flags and amounts are fixed', async (t) => {
    const f = setup(t);
    await assert.rejects(f.engine.invoke('update_invoice', edit));
    assert.deepEqual(f.state.requests, []);
    const created = await f.run('create_invoice', invoice);
    assert.equal(created.status, 'Draft');
    assert.deepEqual(f.state.writes[0], {
        action: 'CreateInvoice',
        userid: '1',
        draft: '1',
        autoapplycredit: '0',
        itemdescription1: tag(invoice.marker),
        itemamount1: '0.00',
        itemtaxed1: '0',
    });
    await assert.rejects(f.engine.invoke('update_invoice', { ...edit, clientid: 82 }));
    const changed = await f.run('update_invoice', edit);
    assert.equal(changed.status, 'Draft');
    assert.deepEqual(f.state.writes[1], {
        action: 'UpdateInvoice',
        invoiceid: '65',
        'itemdescription[55]': tag(edit.new_marker),
        'itemamount[55]': '0.00',
        'itemtaxed[55]': '0',
    });
    const next = { ...edit, marker: edit.new_marker, new_marker: 'third001' };
    const file = await f.request('update_invoice', next);
    f.approve(file);
    f.state.invoice.status = 'Unpaid';
    await assert.rejects(f.engine.invoke('update_invoice', next));
    assert.equal(f.state.writes.length, 2);
    assert.equal(f.pending().length, 0);
});

test('quote creation is a no-charge draft, and cleanup checks provenance, isolation and a new signature', async (t) => {
    const f = setup(t);
    await assert.rejects(f.engine.invoke('delete_quote', remove));
    assert.deepEqual(f.state.requests, []);
    const created = await f.run('create_quote', quote);
    assert.equal(created.quoteid, 42);
    const sent = f.state.writes[0];
    assert.equal(sent.stage, 'Draft');
    assert.equal(sent.userid, '82');
    assert.equal(sent.validuntil, '14/05/2099');
    assert.ok(!('email' in sent));
    assert.ok(!('sendemail' in sent));
    const line = Buffer.from(sent.lineitems, 'base64').toString();
    assert.match(line, /0\.00/);
    assert.ok(line.includes(tag(quote.marker)));
    const other = createServer(f.env, f.fetcher);
    await assert.rejects(other.engine.invoke('delete_quote', remove));
    other.engine.close();
    await assert.rejects(f.engine.invoke('delete_quote', { ...remove, clientid: 1 }));
    const result = await f.run('delete_quote', remove);
    assert.equal(result.deleted, true);
    assert.equal(f.state.quote, null);
    assert.deepEqual(f.state.writes[1], { action: 'DeleteQuote', quoteid: '42' });
});

test('a changed quote is never deleted; customer edits invalidate a pending approval', async (t) => {
    const f = setup(t);
    await f.run('create_quote', quote);
    const file = await f.request('delete_quote', remove);
    f.approve(file);
    f.state.quote.adminnotes = 'changed in WHMCS';
    await assert.rejects(f.engine.invoke('delete_quote', remove));
    assert.equal(f.pending().length, 0);
    assert.equal(f.state.writes.length, 1);
});

test('unconfirmed test writes pause the process and do not follow a foreign invoice ID', async (t) => {
    const f = setup(t);
    f.state.fail = () => ok({ invoiceid: 3000, status: 'Draft' });
    f.approve(await f.request('create_invoice', invoice));
    await assert.rejects(f.engine.invoke('create_invoice', invoice), UnknownOutcome);
    assert.ok(!f.state.requests.includes('GetInvoice'));
    await assert.rejects(f.engine.invoke('update_client', marker), /paused/);
    assert.equal(f.state.writes.length, 1);
});

test('MCP test schema only exposes six fixed contracts, signed requests are scoped and single-use', async (t) => {
    const f = setup(t);
    const [l, r] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'synthetic', version: '1' });
    await f.server.connect(r);
    await client.connect(l);
    try {
        const writes = (await client.listTools()).tools.filter((x) => !x.annotations.readOnlyHint);
        assert.equal(writes.length, 6);
        for (const tool of writes) {
            assert.ok(tool.inputSchema.required.includes('clientid'));
            assert.equal(tool.inputSchema.additionalProperties, false);
            assert.match(tool.description, /approval/);
        }
        const call = () => client.callTool({ name: 'whmcs_update_client', arguments: marker });
        const first = await call();
        assert.equal(first.isError, true);
        assert.match(first.content[0].text, /Approval required/);
        f.approve();
        assert.equal((await call()).structuredContent.markerOperation, 'append');
        assert.equal((await call()).isError, true);
        assert.equal(f.state.writes.length, 1);
    } finally {
        await client.close();
        await f.server.close();
    }
});

test('test signatures cannot authorize another client or a changed input, and wrong keys make no write', async (t) => {
    const f = setup(t);
    const original = await f.request('update_client', marker);
    f.approve(original);
    const sig = readFileSync(original + '.sig');
    const alternate = { ...marker, clientid: 82 };
    const next = await f.request('update_client', alternate);
    writeFileSync(next + '.sig', sig);
    await assert.rejects(f.engine.invoke('update_client', alternate), /Invalid operator/);
    const other = { ...marker, clientid: 82, marker: 'other123' };
    const different = await f.request('update_client', other);
    f.approve(different, generateKeyPairSync('ed25519').privateKey);
    await assert.rejects(f.engine.invoke('update_client', other), /Invalid operator/);
    assert.deepEqual(f.state.writes, []);
    await f.engine.invoke('update_client', marker);
    assert.equal(f.state.writes.length, 1);
    await assert.rejects(f.engine.invoke('update_client', marker));
    assert.equal(f.state.writes.length, 1);
});

test('an expired test signature cannot be consumed; cancelled calls never reach upstream', async (t) => {
    const f = setup(t);
    await assert.rejects(f.engine.invoke('update_client', marker, AbortSignal.abort()), /cancelled/);
    assert.deepEqual(f.state.requests, []);
    const file = await f.request('update_client', marker);
    f.approve(file);
    const when = Date.now();
    t.mock.method(Date, 'now', () => when + 301000);
    await assert.rejects(f.engine.invoke('update_client', marker), /Approval required/);
    assert.equal(f.state.writes.length, 0);
    assert.notEqual(file, f.pending()[0]);
    assert.equal(f.pending().length, 1);
});

test('at most one simultaneous call consumes a signed operation', async (t) => {
    const f = setup(t);
    f.approve(await f.request('update_client', marker));
    const results = await Promise.allSettled([
        f.engine.invoke('update_client', marker),
        f.engine.invoke('update_client', marker),
    ]);
    assert.equal(results.filter((x) => x.status === 'fulfilled').length, 1);
    assert.equal(f.state.writes.length, 1);
});

test('a lost reply pauses other signed writes and clears outstanding approvals', async (t) => {
    const f = setup(t);
    f.approve(await f.request('update_client', marker));
    f.approve(await f.request('create_quote', quote));
    f.state.fail = () => {
        throw Error('SYNTHETIC_LOST_REPLY');
    };
    await assert.rejects(f.engine.invoke('update_client', marker), UnknownOutcome);
    assert.deepEqual(f.pending(), []);
    await assert.rejects(f.engine.invoke('create_quote', quote), /paused/);
    assert.equal(f.state.writes.length, 1);
    assert.equal((await f.engine.invoke('get_client_details', { clientid: 82 })).client.id, '82');
});

test('existing invoices and quotes are never eligible just because a read linked them to a test ID', async (t) => {
    const f = setup(t);
    f.state.invoice = { invoiceid: 65, userid: 1, status: 'Draft' };
    await f.engine.invoke('get_invoices', { clientid: 1 });
    await assert.rejects(f.engine.invoke('update_invoice', edit));
    f.state.quote = {
        id: 42,
        userid: 82,
        stage: 'Draft',
        subject: tag(quote.marker),
        total: '0.00',
        validuntil: quote.validuntil,
    };
    await f.engine.invoke('get_quotes', { userid: 82, quoteid: 42 });
    await assert.rejects(f.engine.invoke('delete_quote', remove));
    assert.equal(f.pending().length, 0);
    assert.deepEqual(f.state.writes, []);
});

test('inactive accounts and conflicting target aliases never create a test approval', async (t) => {
    const f = setup(t);
    f.state.accountStatus = 'Closed';
    await assert.rejects(f.engine.invoke('update_client', marker));
    assert.equal(f.pending().length, 0);
    f.state.accountStatus = 'Active';
    await f.engine.invoke('get_tickets', { clientid: 82 });
    f.state.tickets[0].clientid = 1;
    await assert.rejects(f.engine.invoke('add_ticket_note', note));
    assert.equal(f.pending().length, 0);
    assert.deepEqual(f.state.writes, []);
});

test('single-account profile advertises only the permitted client ID in the write schemas', async (t) => {
    const f = setup(t, { WHMCS_ALLOWED_CLIENT_IDS: '82' });
    const [l, r] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'synthetic', version: '1' });
    await f.server.connect(r);
    await client.connect(l);
    try {
        const writes = (await client.listTools()).tools.filter((t) => !t.annotations.readOnlyHint);
        assert.equal(writes.length, 6);
        for (const item of writes) assert.equal(item.inputSchema.properties.clientid.const, 82);
        await assert.rejects(f.engine.invoke('update_client', marker));
        assert.deepEqual(f.state.requests, []);
    } finally {
        await client.close();
        await f.server.close();
    }
});

test('explicit existing-pair mode requires independent signature and allows only the specified internal note', async (t) => {
    const f = setup(t);
    const cfg = {
        ...f.env,
        WHMCS_ALLOWED_CLIENT_IDS: '82',
        WHMCS_TEST_REUSE_API_CREDENTIAL: 'true',
        WHMCS_WRITE_IDENTIFIER: undefined,
        WHMCS_WRITE_SECRET: undefined,
        WHMCS_ALLOWED_ACTIONS: 'GetClientsDetails,GetTickets,GetTicket,AddTicketNote',
        WHMCS_WRITE_ACTIONS: 'AddTicketNote',
        WHMCS_SENSITIVE_ACTIONS: undefined,
    };
    const recorded = [];
    const { engine } = createServer(cfg, async (url, opts) => {
        const p = Object.fromEntries(opts.body);
        assert.equal(url, 'https://fixture.invalid/billing/includes/api.php');
        assert.equal(p.identifier, cfg.WHMCS_API_IDENTIFIER);
        assert.equal(p.secret, cfg.WHMCS_API_SECRET);
        recorded.push(p.action);
        if (p.action === 'GetClientsDetails') {
            assert.equal(p.clientid, '82');
            return ok({ client: { id: 82, status: 'Active', owner_user_id: 15 } });
        }
        if (p.action === 'GetTickets') {
            assert.equal(p.clientid, '82');
            return page('tickets', 'ticket', [{ id: 77, userid: 82, status: 'Open' }]);
        }
        if (p.action === 'GetTicket') {
            assert.equal(p.ticketid, '77');
            return ok({ ticketid: 77, userid: 82, status: 'Open' });
        }
        assert.equal(p.action, 'AddTicketNote');
        assert.equal(p.ticketid, '77');
        assert.equal(p.message, note.message);
        assert.equal(p.markdown, '0');
        return ok({});
    });
    t.after(() => engine.close());
    assert.deepEqual(
        engine
            .list()
            .filter((x) => x.write)
            .map((x) => x.action),
        ['AddTicketNote']
    );
    await assert.rejects(engine.invoke('add_ticket_note', { ...note, clientid: 1 }));
    await assert.rejects(engine.invoke('add_ticket_note', { ...note, clientid: 52 }));
    await assert.rejects(engine.invoke('send_email', {}));
    assert.deepEqual(recorded, []);
    await engine.invoke('get_tickets', { clientid: 82 });
    await assert.rejects(engine.invoke('add_ticket_note', note), /Approval required/);
    const [file] = f.pending();
    const body = readFileSync(file, 'utf8');
    assert.equal(JSON.parse(body).testPolicy.credentialMode, 'existing-api-pair');
    assert.equal(body.includes(cfg.WHMCS_API_SECRET), false);
    assert.equal(body.includes(cfg.WHMCS_API_IDENTIFIER), false);
    assert.equal(recorded.includes('AddTicketNote'), false);
    f.approve(file, generateKeyPairSync('ed25519').privateKey);
    await assert.rejects(engine.invoke('add_ticket_note', note), /Invalid operator/);
    assert.equal(recorded.includes('AddTicketNote'), false);
    await assert.rejects(engine.invoke('add_ticket_note', note), /Approval required/);
    f.approve();
    assert.equal((await engine.invoke('add_ticket_note', note)).acknowledged, true);
    await assert.rejects(engine.invoke('add_ticket_note', note));
    assert.equal(recorded.filter((a) => a === 'AddTicketNote').length, 1);
});

test('single-pair mode fails closed without every mandatory test and signing control', async (t) => {
    const f = setup(t);
    const cfg = {
        ...f.env,
        WHMCS_TEST_REUSE_API_CREDENTIAL: 'true',
        WHMCS_WRITE_IDENTIFIER: undefined,
        WHMCS_WRITE_SECRET: undefined,
    };
    for (const override of [
        { WHMCS_TEST_ACCOUNT_WRITES: 'false', WHMCS_ALLOWED_CLIENT_IDS: undefined },
        { WHMCS_TEST_REUSE_API_CREDENTIAL: 'TRUE' },
        { WHMCS_READ_ONLY: 'true' },
        { WHMCS_REST_ENABLED: 'true' },
        { WHMCS_WRITE_IDENTIFIER: 'conflict' },
        { WHMCS_WRITE_SECRET: 'conflict' },
        { WHMCS_APPROVAL_DIR: undefined },
        { WHMCS_APPROVAL_PUBLIC_KEY_FILE: undefined },
        { WHMCS_ALLOWED_CLIENT_IDS: undefined },
        { WHMCS_ALLOWED_CLIENT_IDS: '1,82,2' },
        { WHMCS_WRITE_ACTIONS: 'AddInvoicePayment' },
        { WHMCS_ALLOWED_ACTIONS: undefined },
        { WHMCS_TEST_REUSE_API_CREDENTIAL: undefined },
        { WHMCS_TEST_REUSE_API_CREDENTIAL: 'false' },
    ])
        assert.throws(() => createServer({ ...cfg, ...override }, f.fetcher));
    assert.throws(() =>
        createServer(
            {
                ...f.env,
                WHMCS_WRITE_IDENTIFIER: f.env.WHMCS_API_IDENTIFIER,
                WHMCS_WRITE_SECRET: f.env.WHMCS_API_SECRET,
            },
            f.fetcher
        )
    );
    assert.equal(f.state.requests.length, 0);
    assert.equal(f.pending().length, 0);
});
