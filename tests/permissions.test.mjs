import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { ErrorCode } from '@modelcontextprotocol/sdk/types.js';
import { tools, resources } from '../dist/registry.js';
import { createServer } from '../dist/server.js';
import { UserError } from '../dist/types.js';

const adminUrl = 'https://admin.example.invalid/whmcs/';
const customerUrl = 'https://customer.example.invalid/whmcs/';
const env = {
    WHMCS_API_URL: adminUrl,
    WHMCS_API_IDENTIFIER: 'synthetic-reader',
    WHMCS_API_SECRET: 'synthetic-reader-placeholder',
    WHMCS_AUDIT: 'false',
};
const writes = tools.filter((tool) => tool.write);
const reads = tools.filter((tool) => !tool.write);
const sensitiveActions = tools.filter((tool) => tool.sensitive).map((tool) => tool.action);
const byName = new Map(tools.map((tool) => [tool.name, tool]));
const mcpName = (name) => `whmcs_${name}`;
const resourceUri = (path) => `whmcs://${path}`;

// Pin the current policy surface separately from the registry flags under test.
const expectedWriteActions = `
    AddClient UpdateClient DeleteClient UpdateUser UpdateUserPermissions
    CreateInvoice UpdateInvoice AddInvoicePayment ApplyCredit AddCredit CreateQuote AcceptQuote DeleteQuote
    OpenTicket AddTicketReply AddTicketNote UpdateTicket DeleteTicket
    DomainRegister DomainTransfer DomainRenew DomainUpdateNameservers DomainUpdateLockingStatus
    ModuleCreate ModuleSuspend ModuleUnsuspend ModuleTerminate ModuleChangePw UpdateClientProduct UpgradeProduct
    AcceptOrder CancelOrder DeleteOrder FraudOrder PendingOrder LogActivity SendEmail AffiliateActivate
`
    .trim()
    .split(/\s+/);
const sensitiveReadNames = new Set(
    `
    get_users get_user_permissions get_invoices get_invoice get_transactions get_credits get_quotes overdue_report
    get_ticket_reply_context get_ticket_notes get_domain_whois get_servers get_module_queue get_admin_users
    get_activity_log get_todo_items get_promotions payment_report
`
        .trim()
        .split(/\s+/)
);
const sensitiveResourcePaths = ['servers', 'admin-users', 'promotions', 'admin/todo'];
const compositeReads = {
    get_invoice: ['GetClientsDetails'],
    get_credits: ['GetClientsDetails'],
    overdue_report: ['GetInvoices', 'GetInvoice', 'GetClientsDetails'],
    get_ticket_reply_context: ['GetTicket'],
    get_domain_expiry_report: ['GetClientsDomains'],
    get_product_groups: ['GetProducts'],
    payment_report: ['GetTransactions', 'GetClientsDetails', 'GetCurrencies'],
};
const usableArgs = {
    delete_client: { clientid: 7 },
    delete_ticket: { ticketid: 9 },
    module_terminate: { serviceid: 12 },
    module_change_password: { serviceid: 12 },
    update_user_permissions: { client_id: 7, user_id: 3, permissions: ['tickets'] },
    get_user_permissions: { client_id: 7, user_id: 3 },
    get_invoices: { clientid: 7 },
    get_invoice: { invoiceid: 4 },
    get_transactions: { clientid: 7 },
    get_credits: { clientid: 7 },
    overdue_report: { clientid: 7 },
    get_ticket_reply_context: { ticketid: 9 },
    get_ticket_notes: { ticketid: 9 },
    get_domain_expiry_report: { clientid: 7, days: 14 },
    get_domain_whois: { domainid: 5 },
    payment_report: { clientid: 7, from: '2026-01-01', to: '2026-01-02' },
};

async function session(t, source, fetcher) {
    const requests = [];
    const { server, engine } = createServer(source, async (url, init) => {
        requests.push({ url, init });
        assert.ok(fetcher, `Unexpected upstream request to ${url}`);
        return fetcher(url, init);
    });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    // Requests must reach the server even when it advertises no resource capability.
    const client = new Client({ name: 'permissions-fixture', version: '1' }, { enforceStrictCapabilities: false });
    t.after(async () => {
        engine.close();
        await client.close();
        await server.close();
        if (!fetcher) assert.deepEqual(requests, [], 'Denied calls and discovery must not attempt upstream I/O');
    });
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    return { client, engine, requests };
}

async function assertToolDiscovery({ client, engine }, names) {
    assert.deepEqual(
        engine
            .list()
            .map(({ name }) => name)
            .sort(),
        [...names].sort()
    );
    const listed = (await client.listTools()).tools.map(({ name }) => name).sort();
    assert.deepEqual(listed, names.map(mcpName).sort());
}

async function assertToolDenied({ client, engine }, name, args = usableArgs[name] ?? {}) {
    await assert.rejects(
        engine.invoke(name, args),
        { constructor: UserError, message: 'Tool not available under this profile.' },
        name
    );
    const result = await client.callTool({ name: mcpName(name), arguments: args });
    assert.equal(result.isError, true, name);
    assert.equal(result.structuredContent, undefined, name);
    assert.ok(
        result.content.some(
            ({ type, text }) =>
                type === 'text' &&
                (text === 'Invalid request or unavailable tool. Check the enabled schemas.' ||
                    (text === 'Invalid request or unavailable tool. Check the enabled schemas.' &&
                        !text.includes(mcpName(name))))
        ),
        `${name}: ${JSON.stringify(result.content)}`
    );
}

async function assertResourceDenied(client, uri) {
    await assert.rejects(client.readResource({ uri }), { code: ErrorCode.InvalidParams }, uri);
}

function writeSettings(t) {
    const directory = mkdtempSync(join(tmpdir(), 'whmcs-policy-test-'));
    t.after(() => {
        try {
            assert.deepEqual(
                readdirSync(directory).sort(),
                ['public.pem', 'service-password.fixture'],
                'Denials must not create approval requests'
            );
        } finally {
            rmSync(directory, { recursive: true, force: true });
        }
    });
    const { publicKey } = generateKeyPairSync('ed25519');
    const publicKeyFile = join(directory, 'public.pem');
    const servicePasswordFile = join(directory, 'service-password.fixture');
    writeFileSync(publicKeyFile, publicKey.export({ format: 'pem', type: 'spki' }));
    writeFileSync(servicePasswordFile, 'synthetic-service-password-placeholder', { mode: 0o600 });
    return {
        WHMCS_WRITE_IDENTIFIER: 'synthetic-writer',
        WHMCS_WRITE_SECRET: 'synthetic-writer-placeholder',
        WHMCS_APPROVAL_DIR: directory,
        WHMCS_APPROVAL_PUBLIC_KEY_FILE: publicKeyFile,
        WHMCS_SERVICE_PASSWORD_FILE: servicePasswordFile,
        WHMCS_WRITE_ACTIONS: expectedWriteActions.join(','),
    };
}

test('explicit read-only hides and denies all 38 writes before input validation despite full grants', async (t) => {
    assert.equal(expectedWriteActions.length, 38);
    assert.deepEqual(writes.map(({ action }) => action).sort(), [...expectedWriteActions].sort());
    const settings = {
        ...env,
        ...writeSettings(t),
        WHMCS_ALLOWED_ACTIONS: tools.map(({ action }) => action).join(','),
        WHMCS_SENSITIVE_ACTIONS: sensitiveActions.join(','),
    };
    // Confirm the same fixture can discover every write if the read-only switch is off. Never invoke them here.
    const writable = await session(t, { ...settings, WHMCS_READ_ONLY: 'false' });
    await assertToolDiscovery(
        writable,
        tools.map(({ name }) => name)
    );

    const readonly = await session(t, { ...settings, WHMCS_READ_ONLY: 'true' });
    await assertToolDiscovery(
        readonly,
        reads.map(({ name }) => name)
    );
    assert.deepEqual(
        (await readonly.client.listResources()).resources.map(({ uri }) => uri).sort(),
        Object.keys(resources).map(resourceUri).sort()
    );
    assert.equal(Object.keys(resources).length, 11);
    for (const tool of writes) {
        if (Object.hasOwn(usableArgs, tool.name))
            assert.equal(tool.input.safeParse(usableArgs[tool.name]).success, true, tool.name);
        await assertToolDenied(readonly, tool.name);
    }
    const deliberatelyInvalid = { clientid: 0, unexpected: true };
    assert.equal(byName.get('delete_client').input.safeParse(deliberatelyInvalid).success, false);
    await assertToolDenied(readonly, 'delete_client', deliberatelyInvalid);
});

test('a general allowlist cannot grant sensitive reads or their resource aliases', async (t) => {
    const profile = await session(t, {
        ...env,
        WHMCS_ALLOWED_ACTIONS: reads.map(({ action }) => action).join(','),
    });
    await assertToolDiscovery(
        profile,
        reads.map(({ name }) => name).filter((name) => !sensitiveReadNames.has(name))
    );
    assert.deepEqual(
        new Set(reads.filter(({ sensitive }) => sensitive).map(({ name }) => name)),
        sensitiveReadNames
    );
    for (const name of sensitiveReadNames) {
        const args = usableArgs[name] ?? {};
        assert.equal(byName.get(name).input.safeParse(args).success, true, name);
        await assertToolDenied(profile, name, args);
    }
    assert.deepEqual(
        (await profile.client.listResources()).resources.map(({ uri }) => uri).sort(),
        Object.keys(resources)
            .filter((path) => !sensitiveResourcePaths.includes(path))
            .map(resourceUri)
            .sort()
    );
    for (const path of sensitiveResourcePaths) await assertResourceDenied(profile.client, resourceUri(path));
});

test('sensitive grants cannot override a narrower action allowlist for tools or resources', async (t) => {
    const profile = await session(t, {
        ...env,
        WHMCS_ALLOWED_ACTIONS: 'GetStats',
        WHMCS_SENSITIVE_ACTIONS: sensitiveActions.join(','),
    });
    await assertToolDiscovery(profile, ['get_stats']);
    assert.deepEqual(
        (await profile.client.listResources()).resources.map(({ uri }) => uri),
        ['whmcs://stats']
    );
    for (const [path, name] of Object.entries(resources)) {
        if (path === 'stats') continue;
        await assertToolDenied(profile, name);
        await assertResourceDenied(profile.client, resourceUri(path));
    }
});

test('an allowed composite is denied if even one prerequisite read is not permitted', async (t) => {
    assert.deepEqual(
        reads
            .filter(({ depends }) => depends?.length)
            .map(({ name }) => name)
            .sort(),
        Object.keys(compositeReads).sort()
    );
    for (const [name, dependencies] of Object.entries(compositeReads)) {
        const { action, depends, input } = byName.get(name);
        assert.deepEqual([...depends].sort(), [...dependencies].sort(), name);
        const args = usableArgs[name] ?? {};
        assert.equal(input.safeParse(args).success, true, name);
        for (const missing of dependencies) {
            await t.test(`${action} requires ${missing}`, async (subtest) => {
                const profile = await session(subtest, {
                    ...env,
                    WHMCS_ALLOWED_ACTIONS: [
                        'GetStats',
                        action,
                        ...dependencies.filter((dependency) => dependency !== missing),
                    ].join(','),
                    WHMCS_SENSITIVE_ACTIONS: sensitiveActions.join(','),
                });
                assert.ok(!profile.engine.list().some((tool) => tool.name === name));
                assert.ok(!(await profile.client.listTools()).tools.some((tool) => tool.name === mcpName(name)));
                await assertToolDenied(profile, name, args);
            });
        }
    }
    const missingSensitiveRead = await session(t, {
        ...env,
        WHMCS_ALLOWED_ACTIONS: 'GetStats,GetClientsDetails,GetCurrencies,GetTransactions,PaymentReport',
        WHMCS_SENSITIVE_ACTIONS: 'PaymentReport',
    });
    await assertToolDiscovery(missingSensitiveRead, ['get_stats', 'get_client_details', 'get_currencies']);
    await assertToolDenied(missingSensitiveRead, 'payment_report');

    const missingWritePreflight = await session(t, {
        ...env,
        ...writeSettings(t),
        WHMCS_READ_ONLY: 'false',
        WHMCS_ALLOWED_ACTIONS: 'GetStats,ModuleTerminate',
    });
    await assertToolDiscovery(missingWritePreflight, ['get_stats']);
    await assertToolDenied(missingWritePreflight, 'module_terminate');
});

test('stale action names fail closed even in read-only mode', () => {
    const fetcher = () => assert.fail('Invalid policy must not attempt upstream I/O');
    for (const setting of ['WHMCS_ALLOWED_ACTIONS', 'WHMCS_SENSITIVE_ACTIONS', 'WHMCS_WRITE_ACTIONS']) {
        assert.throws(
            () => createServer({ ...env, WHMCS_READ_ONLY: 'true', [setting]: 'RetiredFixtureAction' }, fetcher),
            { constructor: UserError, message: /Unknown action in policy/ },
            setting
        );
    }
});

test('overlapping named admin and customer profiles isolate stale settings, routes, and resource requests', async (t) => {
    const source = {
        ...env,
        WHMCS_READ_ONLY: 'false',
        WHMCS_WRITE_ACTIONS: 'DeleteClient',
        WHMCS_SENSITIVE_ACTIONS: 'GetAdminUsers',
        WHMCS_ALLOWED_ACTIONS: 'RetiredFixtureAction',
        WHMCS_REST_ENABLED: 'true',
        WHMCS_QA_API_URL: adminUrl,
        WHMCS_QA_API_IDENTIFIER: 'synthetic-qa-reader',
        WHMCS_QA_API_SECRET: 'synthetic-qa-reader-placeholder',
        WHMCS_QA_ALLOWED_ACTIONS: 'GetStats,GetAdminUsers,DeleteClient',
        WHMCS_QA_AUDIT: 'false',
        WHMCS_QA2_REST_ENABLED: 'true',
        WHMCS_QA2_REST_URL: customerUrl,
        WHMCS_QA2_REST_STATE: 'synthetic.customer.state',
        WHMCS_QA2_API_URL: adminUrl,
        WHMCS_QA2_API_IDENTIFIER: 'unused-synthetic-admin',
        WHMCS_QA2_API_SECRET: 'unused-synthetic-admin-placeholder',
        WHMCS_QA2_READ_ONLY: 'false',
        WHMCS_QA2_WRITE_ACTIONS: 'DeleteClient',
        WHMCS_QA2_SENSITIVE_ACTIONS: 'GetAdminUsers',
        WHMCS_QA2_ALLOWED_ACTIONS: 'RestGetInvoices',
        WHMCS_QA2_AUDIT: 'false',
    };
    const adminEndpoint = `${adminUrl}includes/api.php`;
    const customerEndpoint = `${customerUrl}api/v2/user/invoices?page=1&page_size=25`;
    const admin = await session(t, { ...source, WHMCS_PROFILE: 'QA' }, (url) => {
        assert.equal(url, adminEndpoint);
        return Response.json({ result: 'success', orders_pending: 1 });
    });
    const customer = await session(t, { ...source, WHMCS_PROFILE: 'QA2' }, (url) => {
        assert.equal(url, customerEndpoint);
        return Response.json({ data: [] });
    });

    await assertToolDiscovery(admin, ['get_stats']);
    await assertToolDiscovery(customer, ['rest_get_invoices']);
    await assertToolDenied(admin, 'rest_get_invoices');
    await assertToolDenied(admin, 'delete_client');
    await assertToolDenied(admin, 'get_admin_users');
    await assertToolDenied(customer, 'get_stats');
    await assertToolDenied(customer, 'get_admin_users');
    await assertToolDenied(customer, 'delete_client');
    await assertToolDenied(customer, 'rest_get_invoice', { invoice_id: 4 });
    await assertResourceDenied(admin.client, 'whmcs://admin-users');
    assert.equal(customer.client.getServerCapabilities().resources, undefined);
    assert.equal(customer.client.getServerCapabilities().prompts, undefined);
    for (const uri of ['whmcs://stats', 'whmcs://admin-users']) {
        await assert.rejects(customer.client.readResource({ uri }), { code: ErrorCode.MethodNotFound }, uri);
    }
    assert.deepEqual(admin.requests, []);
    assert.deepEqual(customer.requests, []);

    const stats = await admin.client.readResource({ uri: 'whmcs://stats' });
    assert.equal(JSON.parse(stats.contents[0].text).orders_pending, 1);
    const invoices = await customer.client.callTool({ name: 'whmcs_rest_get_invoices', arguments: {} });
    assert.deepEqual(invoices.structuredContent?.invoices, []);
    assert.deepEqual(
        admin.requests.map(({ url, init }) => [url, init.method, Object.fromEntries(init.body)]),
        [
            [
                adminEndpoint,
                'POST',
                {
                    action: 'GetStats',
                    responsetype: 'json',
                    identifier: source.WHMCS_QA_API_IDENTIFIER,
                    secret: source.WHMCS_QA_API_SECRET,
                },
            ],
        ]
    );
    assert.deepEqual(
        customer.requests.map(({ url, init }) => [url, init.method, init.headers, init.body]),
        [
            [
                customerEndpoint,
                'GET',
                { Accept: 'application/json', 'X-Api-State': source.WHMCS_QA2_REST_STATE },
                undefined,
            ],
        ]
    );
});
