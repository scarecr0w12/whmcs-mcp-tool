import test from 'node:test';
import assert from 'node:assert/strict';
import { tools, resources } from '../dist/registry.js';
import { createServer } from '../dist/server.js';
import { z } from 'zod';
const env = {
    WHMCS_API_URL: 'https://example.invalid/',
    WHMCS_API_IDENTIFIER: 'fixture',
    WHMCS_API_SECRET: 'fixture',
    WHMCS_AUDIT: 'false',
};
const collection = (plural, singular, fields) => ({
    result: 'success',
    totalresults: 1,
    numreturned: 1,
    startnumber: 0,
    [plural]: { [singular]: [fields] },
});

test('each registry entry has a strict schema, a unique name, an action and an explicit safe classification', () => {
    const names = new Set();
    for (const tool of tools) {
        assert.match(tool.action, /^[A-Z][A-Za-z0-9]+$/);
        assert.ok(!names.has(tool.name), tool.name);
        names.add(tool.name);
        const input = z.toJSONSchema(tool.input, { io: 'input', target: 'draft-7' });
        assert.equal(input.additionalProperties, false, tool.name);
        assert.equal(tool.input.safeParse({ unknown_input_key: 'not allowed' }).success, false);
        if (!tool.write)
            assert.match(tool.action, /^(Get|DomainGet|DomainWhois|OverdueReport|CatalogGroupIds|PaymentReport)/);
        assert.ok(!tool.write || !tool.execute);
    }
    for (const name of Object.values(resources)) {
        const read = tools.find((t) => t.name === name);
        assert.ok(read && !read.write && read.input.safeParse({}).success, name);
    }
});

test('all default resources use strict projections; privileged views need explicit opt-in', async () => {
    const data = {
        GetStats: {
            result: 'success',
            income_today: '1.00',
            timeline_data: { income: { '2026-01-01': '5.70' }, private: 'PRIVATE' },
        },
        GetProducts: collection('products', 'product', {
            pid: 4,
            gid: 1,
            pricing: { USD: { monthly: '1', internal: 'PRIVATE' } },
        }),
        GetSupportDepartments: collection('departments', 'department', { id: 1, name: 'Example' }),
        GetPaymentMethods: collection('paymentmethods', 'paymentmethod', {
            module: 'mailin',
            displayname: 'Mail',
        }),
        GetCurrencies: collection('currencies', 'currency', { id: 1, code: 'USD' }),
        GetServers: {
            result: 'success',
            servers: [{ id: 3, ipaddress: 'PRIVATE', status: { http: true, secret: 'PRIVATE' } }],
        },
        GetAdminUsers: { count: 1, admin_users: [{ id: 1, notes: 'PRIVATE', email: 'PRIVATE' }] },
        GetTLDPricing: {
            result: 'success',
            currency: { id: 1, code: 'USD' },
            pricing: { com: { register: { 1: '10.00', private: 'PRIVATE' } } },
        },
        GetPromotions: collection('promotions', 'promotion', { id: 1, code: 'SPRING', notes: 'PRIVATE' }),
        GetSupportStatuses: collection('statuses', 'status', { title: 'Open', count: 3 }),
        GetToDoItems: collection('items', 'item', { id: 1, title: 'Example', description: 'PRIVATE' }),
    };
    const { engine } = createServer(
        { ...env, WHMCS_SENSITIVE_ACTIONS: 'GetServers,GetAdminUsers,GetPromotions,GetToDoItems' },
        async (_, o) =>
            Response.json({ ...data[o.body.get('action')], customfields: 'PRIVATE', password: 'PRIVATE' })
    );
    for (const name of Object.values(resources)) {
        const result = await engine.invoke(name, {});
        assert.equal(result.result, 'success');
        assert.doesNotMatch(JSON.stringify(result), /PRIVATE/);
    }
    assert.deepEqual((await engine.invoke('get_stats', { timeline_days: 1 })).timeline_data.income, {
        '2026-01-01': '5.70',
    });
});

test('WHMCS 9.1 registrar envelope without result returns only enabled module IDs', async () => {
    const { engine } = createServer(
        { ...env, WHMCS_READ_ONLY: 'true', WHMCS_ALLOWED_ACTIONS: 'GetRegistrars' },
        async (_, o) => {
            assert.equal(o.body.get('action'), 'GetRegistrars');
            return Response.json({
                status: 'success',
                registrars: [
                    { module: 'sample', configuration: 'PRIVATE' },
                    { module: 'disabled', disabled: 1 },
                    { module: 'sample', password: 'PRIVATE' },
                    { module: 'example', active: true },
                ],
            });
        }
    );
    assert.deepEqual(await engine.invoke('get_registrars', {}), {
        result: 'success',
        registrars: ['sample', 'example'],
    });
});

test('queue accepts both 9.1 snake_case and documented camelCase, with no raw error or private fields', async () => {
    const plain = {
        id: 1,
        service_type: 'service',
        service_id: 5,
        module_name: 'testmodule',
        module_action: 'CreateAccount',
        last_attempt: '2026-01-01 00:00:00',
        last_attempt_error: 'PRIVATE',
        num_retries: 1,
        completed: 0,
        created_at: '2025-12-31 10:00:00',
        updated_at: '2026-01-01 00:00:01',
        custom_data: 'PRIVATE',
    };
    const normalized = {
        id: 1,
        serviceType: 'service',
        serviceId: 5,
        moduleName: 'testmodule',
        moduleAction: 'CreateAccount',
        lastAttempt: plain.last_attempt,
        numRetries: 1,
        completed: 0,
        createdAt: plain.created_at,
        updatedAt: plain.updated_at,
    };
    const input = {
        relatedId: 5,
        serviceType: 'service',
        moduleName: 'testmodule',
        moduleAction: 'CreateAccount',
    };
    const { engine } = createServer({ ...env, WHMCS_SENSITIVE_ACTIONS: 'GetModuleQueue' }, async () =>
        Response.json({
            result: 'success',
            count: 2,
            queue: [plain, { ...normalized, id: 2, lastAttemptError: 'PRIVATE' }],
        })
    );
    const response = await engine.invoke('get_module_queue', input);
    assert.deepEqual(response.queue, [normalized, { ...normalized, id: 2 }]);
    assert.doesNotMatch(JSON.stringify(response), /PRIVATE/);
    for (const wrong of [
        { relatedId: 9 },
        { serviceType: 'domain' },
        { moduleName: 'wrong' },
        { moduleAction: 'wrong' },
    ])
        await assert.rejects(engine.invoke('get_module_queue', { ...input, ...wrong }), /scope/);
});
test('queue handles flat reference rows and rejects ambiguous aliases and wrong counts', async () => {
    const invoke = async (data) => {
        const { engine } = createServer({ ...env, WHMCS_SENSITIVE_ACTIONS: 'GetModuleQueue' }, async () =>
            Response.json({ result: 'success', count: 1, ...data })
        );
        return engine.invoke('get_module_queue', {});
    };
    assert.deepEqual(
        (
            await invoke({
                'queue[0][id]': '5',
                'queue[0][serviceId]': '4',
                'queue[0][lastAttemptError]': 'PRIVATE',
            })
        ).queue,
        [{ id: '5', serviceId: '4' }]
    );
    await assert.rejects(invoke({ queue: [{ id: 1, serviceId: 5, service_id: 6 }] }));
    await assert.rejects(invoke({ queue: [{ id: 1 }], count: 2 }));
    await assert.rejects(invoke({ queue: [{ id: 1, service_type: { secret: 'PRIVATE' } }] }));
});
test('9.1 server capacity fields survive projection, while infrastructure details stay private', async () => {
    const summary = {
        id: 3,
        name: 'Example',
        module: 'sample',
        active: true,
        activeServices: 3,
        maxAllowedServices: 100,
        percentUsed: 3,
    };
    const { engine } = createServer({ ...env, WHMCS_SENSITIVE_ACTIONS: 'GetServers' }, async (_, init) => {
        assert.equal(init.body.has('fetchStatus'), false);
        return Response.json({
            result: 'success',
            servers: [{ ...summary, hostname: 'PRIVATE', ipaddress: 'PRIVATE', password: 'PRIVATE' }],
        });
    });
    assert.deepEqual((await engine.invoke('get_servers', {})).servers, [summary]);
});
test('9.1 empty promotion and client group lists and unpriced TLDs are not errors or made-up zero prices', async () => {
    const { engine } = createServer({ ...env, WHMCS_SENSITIVE_ACTIONS: 'GetPromotions' }, async (_, o) =>
        Response.json(
            o.body.get('action') === 'GetTLDPricing'
                ? {
                      result: 'success',
                      currency: { id: 1, code: 'USD' },
                      pricing: {
                          net: { register: { 1: '0.00' } },
                          example: { tld: 'example', addons: { dns: true } },
                      },
                  }
                : { result: 'success', totalresults: 0 }
        )
    );
    assert.deepEqual((await engine.invoke('get_promotions', {})).promotions.promotion, []);
    assert.deepEqual((await engine.invoke('get_client_groups', {})).groups.group, []);
    assert.deepEqual((await engine.invoke('get_tld_pricing', {})).pricing, {
        net: { register: { 1: '0.00' } },
        example: {},
    });
});

test('scoped permission reads retain the WHMCS 9.1 owner flag and never relabel a different account pair', async () => {
    const pair = { user_id: 37, client_id: 82 };
    const read = async (payload) => {
        const { engine } = createServer(
            { ...env, WHMCS_SENSITIVE_ACTIONS: 'GetUserPermissions', WHMCS_ALLOWED_ACTIONS: 'GetUserPermissions' },
            async (_, opts) => {
                assert.equal(opts.body.get('user_id'), '37');
                assert.equal(opts.body.get('client_id'), '82');
                return Response.json({ result: 'success', permissions: ['tickets'], ...payload });
            }
        );
        return engine.invoke('get_user_permissions', pair);
    };
    for (const flag of [true, false]) {
        const response = await read({ user_id: '37', client_id: '82', is_owner: flag, notes: 'PRIVATE' });
        assert.deepEqual(response, { result: 'success', ...pair, is_owner: flag, permissions: ['tickets'] });
    }
    for (const payload of [
        { ...pair, user_id: 77 },
        { ...pair, client_id: 91 },
        { ...pair, user_id: [37] },
        { user_id: 37 },
        { client_id: 82 },
        { ...pair, is_owner: 'unknown' },
        { ...pair, is_owner: true, isOwner: false },
    ])
        await assert.rejects(read(payload));
});

test('client details reject conflicting IDs even when the primary ID matches', async () => {
    for (const account of [
        { id: 82, client_id: 82, userid: 53 },
        { id: 82, client_id: 53 },
        { id: 82, client_id: 82, userid: [82] },
    ]) {
        const { engine } = createServer(env, async () => Response.json({ result: 'success', client: account }));
        await assert.rejects(engine.invoke('get_client_details', { clientid: 82 }));
    }
});

test('scoped ticket detail checks the client locally without forwarding an unsupported API filter', async () => {
    let checks = 0;
    const { engine } = createServer(env, async (_, opts) => {
        assert.equal(opts.body.get('action'), 'GetTicket');
        assert.equal(opts.body.get('ticketid'), '10');
        assert.equal(opts.body.has('clientid'), false);
        checks++;
        return Response.json({
            result: 'success',
            ticketid: 10,
            userid: '82',
            status: 'Closed',
            c: 'PRIVATE',
            notes: { note: [{ message: 'PRIVATE' }] },
            replies: { reply: [{ replyid: 0, message: 'Synthetic', email: 'PRIVATE' }] },
        });
    });
    const result = await engine.invoke('get_ticket', { ticketid: 10, clientid: 82 });
    assert.equal(result.userid, '82');
    assert.doesNotMatch(JSON.stringify(result), /PRIVATE/);
    await assert.rejects(engine.invoke('get_ticket', { ticketid: 10, clientid: 53 }), /scope|client/);
    assert.equal(checks, 2);
});

test('zero expiry dates remain unknown, not expired, upcoming, or reconstructed from billing dates', async () => {
    const { engine } = createServer(env, async () =>
        Response.json({
            result: 'success',
            totalresults: 2,
            startnumber: 0,
            numreturned: 2,
            domains: {
                domain: [
                    {
                        id: 10,
                        userid: 82,
                        domainname: 'inactive.example',
                        status: 'Cancelled',
                        expirydate: '0000-00-00',
                        nextduedate: '2026-01-11',
                    },
                    {
                        id: 11,
                        userid: 82,
                        domainname: 'sample.example',
                        status: 'Active',
                        expirydate: '2026-01-25',
                        nextduedate: '2026-01-12',
                    },
                ],
            },
        })
    );
    const report = await engine.invoke('get_domain_expiry_report', {
        clientid: 82,
        days: 30,
        start_date: '2026-01-01',
    });
    assert.equal(report.coverage.unknown_expiry_count, 1);
    assert.equal(report.coverage.scanned, 2);
    assert.deepEqual(
        report.domains.map((x) => x.domainid),
        [11]
    );
});

test('client and linked user searches preserve pagination and hide arbitrary private fields', async () => {
    const { engine } = createServer(
        {
            ...env,
            WHMCS_READ_ONLY: 'true',
            WHMCS_ALLOWED_ACTIONS: 'GetClients,GetUsers',
            WHMCS_SENSITIVE_ACTIONS: 'GetUsers',
        },
        async (_, o) => {
            const f = o.body;
            assert.equal(f.get('search'), 'Synthetic');
            assert.equal(f.get('limitnum'), '1');
            const offset = Number(f.get('limitstart'));
            const row = {
                id: offset + 10,
                firstname: 'Synthetic',
                validationdata: 'PRIVATE',
                notes: 'PRIVATE',
                clients: [{ id: offset + 20, isOwner: true, private: 'PRIVATE' }],
            };
            return Response.json({
                result: 'success',
                startnumber: offset,
                numreturned: 1,
                totalresults: 2,
                ...(f.get('action') === 'GetUsers' ? { users: [row] } : { clients: { client: [row] } }),
            });
        }
    );
    for (const name of ['get_clients', 'get_users']) {
        const ids = [];
        for (let start = 0; start < 2; start++) {
            const d = await engine.invoke(name, { search: 'Synthetic', limitstart: start, limitnum: 1 });
            assert.equal(d.startnumber, start);
            assert.equal(d.totalresults, 2);
            assert.equal(d.numreturned, 1);
            assert.doesNotMatch(JSON.stringify(d), /PRIVATE/);
            ids.push((d.users ?? d.clients.client)[0].id);
        }
        assert.deepEqual(ids, [10, 11]);
    }
});

test('mixed-owner pages are withheld in full for contacts, services, domains, expiry and tickets', async () => {
    const { engine } = createServer(env, async (_, o) => {
        const [plural, singular, ownership] = {
            GetContacts: ['contacts', 'contact', 'userid'],
            GetTickets: ['tickets', 'ticket', 'userid'],
            GetClientsProducts: ['products', 'product', 'clientid'],
            GetClientsDomains: ['domains', 'domain', 'userid'],
        }[o.body.get('action')];
        return Response.json({
            result: 'success',
            startnumber: 0,
            numreturned: 2,
            totalresults: 2,
            [plural]: {
                [singular]: [91, 92].map((c, i) => ({
                    id: i + 1,
                    [ownership]: c,
                    domainname: 'sample.example',
                    notes: 'PRIVATE',
                })),
            },
        });
    });
    for (const name of [
        'get_client_contacts',
        'get_client_products',
        'get_client_domains',
        'get_domain_expiry_report',
        'get_tickets',
    ]) {
        const params =
            name === 'get_client_contacts'
                ? { userid: 91 }
                : name === 'get_domain_expiry_report'
                  ? { clientid: 91, days: 30 }
                  : { clientid: 91 };
        await assert.rejects(engine.invoke(name, params), /scope/);
    }
});
