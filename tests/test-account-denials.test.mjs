import { createTestScope } from '../dist/security/test-scope.js';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { tools } from '../dist/registry.js';
import { createServer } from '../dist/server.js';
import { UserError } from '../dist/types.js';

const apiUrl = 'https://fixture.invalid/';
const env = {
    WHMCS_API_URL: apiUrl,
    WHMCS_API_IDENTIFIER: 'fixture-reader-identifier',
    WHMCS_API_SECRET: 'fixture-reader-placeholder',
    WHMCS_AUDIT: 'false',
};
const readable = {
    GetClientsDetails: 'get_client_details',
    GetTickets: 'get_tickets',
    GetTicket: 'get_ticket',
    GetInvoices: 'get_invoices',
    GetInvoice: 'get_invoice',
    GetQuotes: 'get_quotes',
    GetCurrencies: 'get_currencies',
};
const writable = {
    AddTicketNote: 'add_ticket_note',
    UpdateClient: 'update_client',
    CreateInvoice: 'create_invoice',
    UpdateInvoice: 'update_invoice',
    CreateQuote: 'create_quote',
    DeleteQuote: 'delete_quote',
};
const allowedActions = Object.keys({ ...readable, ...writable }).join(',');
const sensitive = 'GetInvoice,GetInvoices,GetQuotes';
const note = { clientid: 1, ticketid: 7, message: '[MCP-TEST] sample' };
const marker = { clientid: 1, operation: 'append', marker: 'sample01' };
const testDraft = { clientid: 1, marker: 'sample01', currency: 'USD' };
const testInvoiceEdit = { ...testDraft, invoiceid: 9, new_marker: 'sample02' };
const testQuote = { ...testDraft, validuntil: '2099-01-01' };
const testQuoteDelete = { ...testDraft, quoteid: 11 };
const quoteTerms = {
    subject: '[MCP-TEST] sample',
    validuntil: '2099-01-01',
    expected_total: '10.00',
    lineitems: [
        { description: '[MCP-TEST] sample', quantity: 1, unitprice: '10.00', discount: '0', taxable: false },
    ],
};
const billingScope = { clientid: 1, invoiceid: 9, currency: 'USD', expected_balance: '10.00' };
const registrarCheck = {
    domainid: 5,
    registrar: 'fixture',
    regperiod: 1,
    expected_amount: '10.00',
    currency_code: 'USD',
};
const attachment = [{ name: 'fixture.txt', data: 'dGVzdA==' }];

// Independent action inventory; the arguments must be accepted by the ordinary registry schema.
const forbidden = {
    AddClient: [
        'add_client',
        {
            firstname: 'Fixture',
            lastname: 'Client',
            email: 'client@fixture.invalid',
            address1: '1 Test Street',
            city: 'Test City',
            state: 'Test State',
            postcode: '12345',
            country: 'US',
            phonenumber: '5550100',
            owner_user_id: 3,
        },
    ],
    DeleteClient: ['delete_client', { clientid: 1 }],
    UpdateUser: ['update_user', { user_id: 3, firstname: 'Fixture' }],
    UpdateUserPermissions: ['update_user_permissions', { client_id: 1, user_id: 3, permissions: ['tickets'] }],
    AddInvoicePayment: [
        'add_payment',
        {
            ...billingScope,
            transid: 'fixture-transaction',
            gateway: 'fixture',
            date: '2026-01-01 00:00:00',
            amount: '1.00',
            noemail: true,
        },
    ],
    ApplyCredit: ['apply_credit', { ...billingScope, expected_credit: '5.00', amount: '1.00', noemail: true }],
    AddCredit: [
        'add_credit',
        {
            clientid: 1,
            currency: 'USD',
            type: 'add',
            amount: '1.00',
            expected_credit: '0.00',
            reference: 'fixture01',
            description: 'Synthetic adjustment',
        },
    ],
    AcceptQuote: ['accept_quote', { clientid: 1, quoteid: 11, currency: 'USD', expected: quoteTerms }],
    OpenTicket: [
        'open_ticket',
        { clientid: 1, deptid: 3, subject: 'Fixture', message: 'Synthetic ticket', noemail: true },
    ],
    AddTicketReply: ['add_ticket_reply', { clientid: 1, ticketid: 7, message: 'Synthetic reply', noemail: true }],
    UpdateTicket: ['update_ticket', { ticketid: 7, subject: 'Fixture' }],
    DeleteTicket: ['delete_ticket', { ticketid: 7 }],
    DomainRegister: ['register_domain', registrarCheck],
    DomainTransfer: ['transfer_domain', registrarCheck],
    DomainRenew: ['renew_domain', { ...registrarCheck, expected_expirydate: '2099-01-01' }],
    DomainUpdateNameservers: [
        'update_domain_nameservers',
        { domainid: 5, ns1: 'ns1.fixture.invalid', ns2: 'ns2.fixture.invalid' },
    ],
    DomainUpdateLockingStatus: ['update_domain_lock_status', { domainid: 5, lockstatus: true }],
    ModuleCreate: ['module_create', { serviceid: 12 }],
    ModuleSuspend: ['module_suspend', { serviceid: 12, suspendreason: 'fixture' }],
    ModuleUnsuspend: ['module_unsuspend', { serviceid: 12 }],
    ModuleTerminate: ['module_terminate', { serviceid: 12 }],
    ModuleChangePw: ['module_change_password', { serviceid: 12 }],
    UpdateClientProduct: ['update_client_product', { serviceid: 12, domain: 'fixture.invalid' }],
    UpgradeProduct: [
        'upgrade_product',
        {
            serviceid: 12,
            newproductid: 3,
            newproductbillingcycle: 'Monthly',
            paymentmethod: 'fixture',
            calconly: true,
        },
    ],
    AcceptOrder: [
        'accept_order',
        { orderid: 3, expectedStatus: 'Pending', sendregistrar: false, autosetup: false, sendemail: false },
    ],
    CancelOrder: ['cancel_order', { orderid: 3, expectedStatus: 'Pending', cancelsub: false, noemail: true }],
    DeleteOrder: ['delete_order', { orderid: 3, expectedStatus: 'Cancelled' }],
    FraudOrder: ['fraud_order', { orderid: 3, expectedStatus: 'Pending', cancelsub: false }],
    PendingOrder: ['pending_order', { orderid: 3, expectedStatus: 'Cancelled' }],
    LogActivity: ['log_activity', { clientid: 1, description: 'Synthetic activity' }],
    SendEmail: [
        'send_email',
        { id: 1, clientid: 1, type: 'general', customsubject: 'Fixture', custommessage: 'Synthetic email' },
    ],
    AffiliateActivate: ['activate_affiliate', { userid: 1 }],
};
const allWrites = {
    ...writable,
    ...Object.fromEntries(Object.entries(forbidden).map(([action, [name]]) => [action, name])),
};
const allActions = tools.map(({ action }) => action).join(',');
const allSensitiveActions = tools
    .filter((tool) => tool.sensitive)
    .map(({ action }) => action)
    .join(',');
const mcpName = (name) => `whmcs_${name}`;

function settings(t) {
    const directory = mkdtempSync(join(tmpdir(), 'whmcs-test-account-denials-'));
    const approvals = join(directory, 'approvals');
    const keyFile = join(directory, 'public.pem');
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    mkdirSync(approvals, { mode: 0o700 });
    const { publicKey } = generateKeyPairSync('ed25519');
    writeFileSync(keyFile, publicKey.export({ format: 'pem', type: 'spki' }));
    createTestScope(keyFile, apiUrl, '1,82');
    return {
        ...env,
        WHMCS_TEST_ACCOUNT_WRITES: 'true',
        WHMCS_READ_ONLY: 'false',
        WHMCS_ALLOWED_CLIENT_IDS: '1,82',
        WHMCS_ALLOWED_ACTIONS: allowedActions,
        WHMCS_SENSITIVE_ACTIONS: sensitive,
        WHMCS_WRITE_ACTIONS: Object.keys(writable).join(','),
        WHMCS_WRITE_IDENTIFIER: 'fixture-writer-identifier',
        WHMCS_WRITE_SECRET: 'fixture-writer-placeholder',
        WHMCS_APPROVAL_DIR: approvals,
        WHMCS_APPROVAL_PUBLIC_KEY_FILE: keyFile,
    };
}

async function session(t, source, respond) {
    const actions = [];
    const { server, engine } = createServer(source, async (url, init) => {
        actions.push(init?.body?.get?.('action'));
        const params = Object.fromEntries(init.body);
        assert.equal(url, `${apiUrl}includes/api.php`);
        assert.ok(respond, `Unexpected fixture request for ${params.action}`);
        return respond(params);
    });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const client = new Client(
        { name: 'test-account-denials', version: '1' },
        { enforceStrictCapabilities: false }
    );
    t.after(async () => {
        engine.close();
        await client.close();
        await server.close();
    });
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    const assertNoApprovals = (message) => assert.deepEqual(readdirSync(source.WHMCS_APPROVAL_DIR), [], message);
    return { client, engine, actions, assertNoApprovals };
}

async function assertDenied(profile, name, args, { mayRead = false, label = name } = {}) {
    const { client, engine, actions, assertNoApprovals } = profile;
    const before = actions.length;
    await assert.rejects(engine.invoke(name, args), { constructor: UserError }, `Engine: ${label}`);
    assertNoApprovals(`Engine denial reached approval: ${label}`);
    if (!mayRead) assert.equal(actions.length, before, `Engine denial attempted HTTP: ${label}`);
    const result = await client.callTool({ name: mcpName(name), arguments: args });
    assert.equal(result.isError, true, `MCP: ${label}`);
    assert.equal(result.structuredContent, undefined, `MCP: ${label}`);
    assertNoApprovals(`MCP denial reached approval: ${label}`);
    if (!mayRead) assert.equal(actions.length, before, `MCP denial attempted HTTP: ${label}`);
}

async function assertToolDiscovery({ client, engine }, names) {
    assert.deepEqual(
        engine
            .list()
            .map(({ name }) => name)
            .sort(),
        [...names].sort()
    );
    const listed = (await client.listTools()).tools;
    assert.deepEqual(listed.map(({ name }) => name).sort(), names.map(mcpName).sort());
    return new Map(listed.map((tool) => [tool.name, tool]));
}

test('fixture pins the 38 writes, with valid ordinary inputs for each of the 32 forbidden writes', () => {
    assert.equal(Object.keys(allWrites).length, 38);
    assert.equal(Object.keys(forbidden).length, 32);
    assert.deepEqual(
        Object.fromEntries(tools.filter(({ write }) => write).map(({ action, name }) => [action, name])),
        allWrites
    );
    for (const [action, [name, args]] of Object.entries(forbidden)) {
        const parsed = tools.find((tool) => tool.action === action).input.safeParse(args);
        assert.ok(parsed.success, `${name}: ${parsed.error?.message ?? ''}`);
    }
});

test('test-account discovery exposes only explicit reads and the six narrow writes; all 32 other writes are denied', async (t) => {
    const profile = await session(t, settings(t));
    const listed = await assertToolDiscovery(profile, [...Object.values(readable), ...Object.values(writable)]);
    const narrowExamples = {
        add_ticket_note: note,
        update_client: marker,
        create_invoice: testDraft,
        update_invoice: testInvoiceEdit,
        create_quote: testQuote,
        delete_quote: testQuoteDelete,
    };
    for (const name of Object.values(writable)) {
        const { annotations, inputSchema } = listed.get(mcpName(name));
        const args = narrowExamples[name];
        assert.deepEqual(Object.keys(inputSchema.properties).sort(), Object.keys(args).sort(), name);
        const { input } = profile.engine.list().find((tool) => tool.name === name);
        assert.equal(input.safeParse(args).success, true, `Narrow fixture input: ${name}`);
        assert.equal(annotations.readOnlyHint, false, name);
        assert.ok(inputSchema.required?.includes('clientid'), name);
        assert.ok(!Object.hasOwn(inputSchema.properties, 'userid'), name);
        assert.equal(inputSchema.additionalProperties, false, name);
    }
    assert.deepEqual(
        (await profile.client.listResources()).resources.map(({ uri }) => uri),
        ['whmcs://currencies']
    );
    assert.deepEqual(profile.actions, [], 'Discovery must not attempt HTTP');
    for (const [name, args] of Object.values(forbidden)) await assertDenied(profile, name, args);
    await assertDenied(profile, 'get_stats', {});
    await assertDenied(profile, 'get_users', {});
});

test('default client-restricted mode hides all 38 writes even with broad explicit grants', async (t) => {
    const profile = await session(t, {
        ...settings(t),
        WHMCS_TEST_ACCOUNT_WRITES: undefined,
        WHMCS_READ_ONLY: undefined,
        WHMCS_ALLOWED_ACTIONS: allActions,
        WHMCS_SENSITIVE_ACTIONS: allSensitiveActions,
        WHMCS_WRITE_ACTIONS: Object.keys(allWrites).join(','),
    });
    const engineNames = new Set(profile.engine.list().map(({ name }) => name));
    const mcpNames = new Set((await profile.client.listTools()).tools.map(({ name }) => name));
    assert.ok(engineNames.has('get_client_details'));
    assert.ok(mcpNames.has('whmcs_get_client_details'));
    for (const name of Object.values(allWrites)) {
        assert.ok(!engineNames.has(name), `Engine discovered ${name}`);
        assert.ok(!mcpNames.has(mcpName(name)), `MCP discovered ${name}`);
    }
    await assertDenied(profile, 'add_ticket_note', note);
    await assertDenied(profile, 'update_client', marker);
    assert.deepEqual(profile.actions, []);
});

test('unsafe test-account startup policies are rejected without HTTP or approval requests', (t) => {
    const source = settings(t);
    const attempts = [];
    const reject = (label, overrides) => {
        assert.throws(() => {
            const { engine } = createServer({ ...source, ...overrides }, (...args) => {
                attempts.push(args);
                throw new Error('Unexpected fixture request');
            });
            engine.close();
        }, label);
        assert.deepEqual(readdirSync(source.WHMCS_APPROVAL_DIR), [], label);
    };
    reject('requires affirmative flag to write in a client-restricted profile', {
        WHMCS_TEST_ACCOUNT_WRITES: undefined,
    });
    reject('rejects invalid opt-in spelling', { WHMCS_TEST_ACCOUNT_WRITES: 'TRUE' });
    reject('rejects explicit read-only mode', { WHMCS_READ_ONLY: 'true' });
    reject('requires explicit read-only override', { WHMCS_READ_ONLY: undefined });
    for (const value of [undefined, '', '1,2', '431', '0', '*']) {
        reject(`invalid client scope ${JSON.stringify(value)}`, { WHMCS_ALLOWED_CLIENT_IDS: value });
    }
    reject('an explicit false flag cannot turn on test writes', { WHMCS_TEST_ACCOUNT_WRITES: 'false' });
    reject('mismatched grant sets are rejected rather than widening discovery', {
        WHMCS_WRITE_ACTIONS: 'UpdateClient',
    });
    reject('sensitive preflight reads require independent grants', { WHMCS_SENSITIVE_ACTIONS: undefined });
    reject('an out-of-scope write cannot appear in the overall grant set', {
        WHMCS_ALLOWED_ACTIONS: allowedActions + ',SendEmail',
    });
    reject('requires explicit overall allowlist', { WHMCS_ALLOWED_ACTIONS: undefined });
    reject('rejects empty overall allowlist', { WHMCS_ALLOWED_ACTIONS: '' });
    reject('rejects wildcard overall allowlist', { WHMCS_ALLOWED_ACTIONS: '*' });
    reject('a write grant cannot substitute for the overall allowlist', {
        WHMCS_WRITE_ACTIONS: 'AddTicketNote',
        WHMCS_ALLOWED_ACTIONS: 'GetClientsDetails,GetTickets,GetTicket',
    });
    reject('requires an explicit preflight read in the overall allowlist', {
        WHMCS_WRITE_ACTIONS: 'AddTicketNote',
        WHMCS_ALLOWED_ACTIONS: 'AddTicketNote,GetClientsDetails,GetTicket',
    });
    for (const value of [undefined, '', '*', 'addticketnote', 'GetTickets', 'AddTicketNote,SendEmail']) {
        reject(`invalid write grant ${JSON.stringify(value)}`, {
            WHMCS_WRITE_ACTIONS: value,
            WHMCS_ALLOWED_ACTIONS: `${allowedActions},AddTicketReply,SendEmail`,
        });
    }
    for (const action of Object.keys(forbidden)) {
        reject(`categorically forbidden write grant ${action}`, {
            WHMCS_WRITE_ACTIONS: `AddTicketNote,${action}`,
            WHMCS_ALLOWED_ACTIONS: allActions,
            WHMCS_SENSITIVE_ACTIONS: allSensitiveActions,
        });
    }
    for (const key of [
        'WHMCS_API_IDENTIFIER',
        'WHMCS_API_SECRET',
        'WHMCS_WRITE_IDENTIFIER',
        'WHMCS_WRITE_SECRET',
        'WHMCS_APPROVAL_DIR',
        'WHMCS_APPROVAL_PUBLIC_KEY_FILE',
    ])
        reject(`requires ${key}`, { [key]: undefined });
    reject('rejects reused identifier', { WHMCS_WRITE_IDENTIFIER: source.WHMCS_API_IDENTIFIER });
    reject('rejects reused secret', { WHMCS_WRITE_SECRET: source.WHMCS_API_SECRET });
    reject('rejects combining test writes with REST', {
        WHMCS_REST_ENABLED: 'true',
        WHMCS_REST_URL: apiUrl,
        WHMCS_REST_STATE: 'fixture.rest.state',
    });
    assert.deepEqual(attempts, []);
});

test('a one-account, one-write grant has no implicit actions or access to the other test account', async (t) => {
    const profile = await session(t, {
        ...settings(t),
        WHMCS_ALLOWED_CLIENT_IDS: '82',
        WHMCS_ALLOWED_ACTIONS: 'GetClientsDetails,UpdateClient',
        WHMCS_SENSITIVE_ACTIONS: undefined,
        WHMCS_WRITE_ACTIONS: 'UpdateClient',
    });
    await assertToolDiscovery(profile, ['get_client_details', 'update_client']);
    await assertDenied(profile, 'update_client', marker, { label: 'valid marker from excluded test account 1' });
    await assertDenied(profile, 'add_ticket_note', { ...note, clientid: 82 });
    await assertDenied(profile, 'get_currencies', {});
    await assertDenied(profile, 'get_quotes', { clientid: 82 });
});

test('the overall allowlist alone does not expose sensitive reads in the test profile', async (t) => {
    const profile = await session(t, {
        ...settings(t),
        WHMCS_ALLOWED_ACTIONS: [...Object.keys(readable), 'UpdateClient'].join(','),
        WHMCS_WRITE_ACTIONS: 'UpdateClient',
        WHMCS_SENSITIVE_ACTIONS: undefined,
    });
    await assertToolDiscovery(profile, [
        'get_client_details',
        'get_tickets',
        'get_ticket',
        'get_currencies',
        'update_client',
    ]);
    await assertDenied(profile, 'get_invoices', { clientid: 1 });
    await assertDenied(profile, 'get_invoice', { clientid: 1, invoiceid: 9 });
    await assertDenied(profile, 'get_quotes', { clientid: 1 });
    await assertDenied(profile, 'add_ticket_note', note);
});

test('client IDs outside the two test accounts fail before HTTP and approvals', async (t) => {
    const profile = await session(t, settings(t));
    const clientid = 2;
    const denied = [
        ['add_ticket_note', { ...note, clientid }],
        ['update_client', { ...marker, clientid }],
        ['create_invoice', { ...testDraft, clientid }],
        ['update_invoice', { ...testInvoiceEdit, clientid }],
        ['create_quote', { ...testQuote, clientid }],
        ['delete_quote', { ...testQuoteDelete, clientid }],
        ['get_client_details', { clientid }],
        ['get_tickets', { clientid }],
        ['get_ticket', { clientid, ticketid: note.ticketid }],
        ['get_invoices', { clientid }],
        ['get_invoice', { clientid, invoiceid: testInvoiceEdit.invoiceid }],
        ['get_quotes', { clientid }],
        ['get_quotes', { userid: clientid }],
    ];
    for (const [name, args] of denied) await assertDenied(profile, name, args);
});

test('narrow tools reject broad selectors, customer-facing changes, attachments and arbitrary client edits', async (t) => {
    const profile = await session(t, settings(t));
    const denied = [
        ['get_client_details', { email: 'client@fixture.invalid' }, 'email-only account lookup'],
        ['get_invoices', { all_clients: true }, 'global invoice listing'],
        ['get_tickets', {}, 'global ticket listing'],
        ['get_quotes', {}, 'global quote listing'],
        ['get_ticket', { clientid: 1, ticketnum: 'TICKET-7' }, 'ticket lookup by public number'],
        ['add_ticket_note', { userid: 1, ticketid: 7, message: note.message }, 'login ID in place of client ID'],
        ['add_ticket_note', { ...note, message: 'Unmarked note' }, 'missing note marker prefix'],
        ['add_ticket_note', { ...note, attachments: attachment }, 'attachment on a test note'],
        ['add_ticket_note', { clientid: 1, ticketnum: 'TICKET-7', message: note.message }, 'public ticket number'],
        ['add_ticket_reply', { ...note, noemail: true }, 'ticket reply even with email suppressed'],
        ['update_client', { clientid: 1, email: 'changed@fixture.invalid' }, 'arbitrary profile change'],
        ['update_client', { ...marker, firstname: 'Changed' }, 'arbitrary profile change alongside marker'],
        ['update_client', { ...marker, userid: 82 }, 'conflicting login ID alias'],
        ['create_invoice', { ...testDraft, sendinvoice: true }, 'invoice email on creation'],
        ['create_invoice', { ...testDraft, autoapplycredit: true }, 'automatic credit application'],
        [
            'create_invoice',
            { ...testDraft, lineitems: [{ description: 'Invoice charge', amount: '5.00', taxed: false }] },
            'arbitrary invoice line',
        ],
        ['update_invoice', { ...testInvoiceEdit, publish: true }, 'publish a draft'],
        ['update_invoice', { ...testInvoiceEdit, publishandsendemail: true }, 'publish and send invoice email'],
        ['update_invoice', { ...testInvoiceEdit, sendemail: true }, 'generic email flag'],
        [
            'create_quote',
            {
                ...testQuote,
                prospect: {
                    firstname: 'Fixture',
                    lastname: 'Prospect',
                    email: 'prospect@fixture.invalid',
                    country: 'US',
                    currency: 1,
                },
            },
            'prospective customer',
        ],
        ['delete_quote', { ...testQuoteDelete, clientid: 0 }, 'delete a prospect quote'],
    ];
    const enabled = new Map(profile.engine.list().map((tool) => [tool.name, tool]));
    for (const [name, args, label] of denied) {
        const tool = enabled.get(name);
        if (tool?.write) assert.equal(tool.input.safeParse(args).success, false, `Write schema: ${label}`);
        await assertDenied(profile, name, args, { label });
    }
});

test('another allowed account’s ticket cannot be the target of a test note', async (t) => {
    const profile = await session(t, settings(t), (params) => {
        if (params.action === 'GetTickets') {
            const rows =
                (params.clientid ?? params.userid) === '82'
                    ? [{ id: 7, userid: 82, tid: 'FIXTURE-7', status: 'Open' }]
                    : [];
            return Response.json({
                result: 'success',
                totalresults: rows.length,
                startnumber: 0,
                numreturned: rows.length,
                tickets: { ticket: rows },
            });
        }
        if (params.action === 'GetClientsDetails') {
            const clientid = Number(params.clientid);
            return Response.json({
                result: 'success',
                client: {
                    id: clientid,
                    owner_user_id: clientid + 500,
                    status: 'Active',
                    currency: 1,
                    currency_code: 'USD',
                },
            });
        }
        assert.equal(params.action, 'GetTicket', 'Only ownership reads may reach the fixture');
        assert.equal(params.ticketid, '7');
        return Response.json({
            result: 'success',
            ticketid: 7,
            userid: 82,
            status: 'Open',
            replies: { reply: [] },
        });
    });
    // Seed the fixture's ownership proof: the claimed client is 1, but the real target is under 82.
    await profile.engine.invoke('get_tickets', { clientid: 82 });
    assert.deepEqual(profile.actions, ['GetTickets']);
    await assertDenied(profile, 'add_ticket_note', note, {
        mayRead: true,
        label: 'ticket 7 belongs to 82, not 1',
    });
    assert.ok(
        profile.actions.every((action) => ['GetClientsDetails', 'GetTickets', 'GetTicket'].includes(action))
    );
});
