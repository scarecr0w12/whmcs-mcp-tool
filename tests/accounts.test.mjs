import assert from 'node:assert/strict';
import test from 'node:test';
import { clients } from '../dist/tools/clients.js';
import { domains } from '../dist/tools/domains.js';
import { support } from '../dist/tools/support.js';

const registry = new Map([...clients, ...domains, ...support].map((tool) => [tool.name, tool]));
const toolFor = (name) => {
    const tool = registry.get(name);
    assert.ok(tool, `Missing tool ${name}`);
    return tool;
};
const accepted = (name, args) => toolFor(name).input.parse(args);
const rejected = (name, args) => assert.equal(toolFor(name).input.safeParse(args).success, false);
function context(fixtures = {}, dateFormat = 'YYYY-MM-DD') {
    return {
        dateFormat,
        compliance: 'full',
        timezone: 'America/Phoenix',
        calls: [],
        async read(action, params) {
            this.calls.push([action, params]);
            assert.ok(Object.hasOwn(fixtures, action), `Unexpected read of ${action}`);
            const fixture = fixtures[action];
            return { result: 'success', ...(typeof fixture === 'function' ? fixture(params) : fixture) };
        },
    };
}
const run = (name, args, ctx) => toolFor(name).execute(accepted(name, args), ctx);
const prepare = (name, args, ctx) => toolFor(name).prepare(accepted(name, args), ctx);
const verify = (name, args, ctx) => toolFor(name).verify({ result: 'success' }, accepted(name, args), ctx);
const page = (key, rows, total = rows.length, start = 0) => ({
    totalresults: total,
    startnumber: start,
    numreturned: rows.length,
    [key]: rows,
});
const clientProfile = {
    firstname: 'Demo',
    lastname: 'Client',
    email: 'client@example.test',
    address1: '1 Test St',
    city: 'Test',
    state: 'Test',
    postcode: '12345',
    country: 'US',
    phonenumber: '+1.5555550100',
    tax_id: 'synthetic-tax-id',
};

test('AddClient links existing owners or generates a secure credential server-side', () => {
    rejected('add_client', clientProfile);
    rejected('add_client', { ...clientProfile, owner_user_id: 9, securityqid: 3 });
    rejected('add_client', { ...clientProfile, owner_user_id: 9, password2: 'inline' });
    rejected('add_client', { ...clientProfile, securityqid: 3, securityqans: 'inline' });
    assert.deepEqual(prepare('add_client', { ...clientProfile, owner_user_id: 9 }), {
        ...clientProfile,
        owner_user_id: 9,
    });
    const a = prepare('add_client', { ...clientProfile, securityqid: 3 });
    const b = prepare('add_client', { ...clientProfile, securityqid: 3 });
    assert.match(a.password2, /^Aa1![A-Za-z0-9_-]{43}$/);
    assert.equal(a.noemail, true);
    assert.equal(prepare('add_client', { ...clientProfile, securityqid: 3, noemail: false }).noemail, false);
    assert.notEqual(a.password2, b.password2);
    assert.notEqual(a.securityqans, b.securityqans);
    assert.notEqual(a.securityqans, a.password2);
    rejected('update_client', { clientid: 7, password2: 'inline' });
    rejected('update_client', { clientid: 7, credit: '100' });
    assert.deepEqual(accepted('update_client', { clientid: 7, groupid: 0, tax_id: '', taxexempt: false }), {
        clientid: 7,
        groupid: 0,
        tax_id: '',
        taxexempt: false,
    });
    rejected('delete_client', { clientid: 7, deleteusers: true });
});

test('client projections use nested details, disallow broad service filters, and fail closed on wrong owners', async () => {
    rejected('get_client_details', {});
    rejected('get_client_products', { pid: 3 });
    rejected('get_clients', { limitnum: 101 });
    const ctx = context({
        GetClientsDetails: {
            firstname: 'deprecated',
            notes: 'hidden',
            client: {
                client_id: 7,
                firstname: 'Nested',
                notes: 'hidden',
                email: 'client@example.test',
                address1: 'hidden',
                tax_id: 'hidden',
                owner_user_id: 2,
            },
        },
        GetClientsProducts: (p) =>
            page('products', [
                { id: 19, clientid: 7, pid: 3, password: 'hidden', customfields: { boilerplate: 'hidden' } },
            ]),
    });
    assert.deepEqual(await run('get_client_details', { clientid: 7 }, ctx), {
        result: 'success',
        client: { client_id: 7, firstname: 'Nested', owner_user_id: 2 },
    });
    assert.deepEqual((await run('get_client_products', { clientid: 7, pid: 3 }, ctx)).products.product, [
        { id: 19, clientid: 7, pid: 3 },
    ]);
    await assert.rejects(run('get_client_products', { clientid: 8 }, ctx), /outside the requested scope/);
    await assert.rejects(run('get_client_details', { clientid: 8 }, ctx), /could not confirm/);
});

test('user permission changes encode the entire set and verify the stored state', async () => {
    const request = { user_id: 3, client_id: 7, permissions: ['tickets', 'profile'] };
    assert.equal(toolFor('get_user_permissions').sensitive, true);
    assert.deepEqual(prepare('update_user_permissions', request), { ...request, permissions: 'tickets,profile' });
    rejected('update_user_permissions', { ...request, permissions: ['profile', 'profile'] });
    rejected('update_user_permissions', { ...request, permissions: ['*'] });
    rejected('update_user', { user_id: 3, password: 'inline' });
    const ctx = context({
        GetUserPermissions: { permissions: { tickets: 1, profile: true, orders: false }, unrelated: 'hidden' },
    });
    assert.deepEqual(await run('get_user_permissions', { user_id: 3, client_id: 7 }, ctx), {
        result: 'success',
        user_id: 3,
        client_id: 7,
        permissions: ['profile', 'tickets'],
    });
    await verify('update_user_permissions', request, ctx);
    await assert.rejects(
        verify('update_user_permissions', { ...request, permissions: ['profile'] }, ctx),
        /could not be confirmed|outcome unknown/
    );
    await assert.rejects(
        run('get_user_permissions', { user_id: 3, client_id: 7 }, context({ GetUserPermissions: {} })),
        /recognizable permission set/
    );
});

const record = {
    id: '17',
    userid: '7',
    domainname: 'example.test',
    registrar: 'testregistrar',
    regperiod: '1',
    regtype: 'Register',
    status: 'Active',
    firstpaymentamount: '20.00',
    recurringamount: '24.00',
    expirydate: '2027-02-05',
    nextduedate: '2027-01-29',
    donotrenew: '0',
    eppcode: 'hidden',
    notes: 'hidden',
};
const expected = {
    domainid: 17,
    registrar: 'testregistrar',
    regperiod: 1,
    expected_amount: '24',
    currency_code: 'USD',
    expected_expirydate: '2027-02-05',
};
function registrarContext(overrides = {}) {
    return context({
        GetClientsDomains: page('domains', [record]),
        GetRegistrars: { registrars: ['testregistrar'] },
        GetClientsDetails: { client: { client_id: 7, currency_code: 'USD' } },
        DomainGetLockingStatus: { lockstatus: 'unlocked' },
        ...overrides,
    });
}

test('domain expiry report handles flattened and nested pages, dates and partial coverage', async () => {
    const flat = Object.fromEntries(Object.entries(record).map(([k, v]) => [`domains[domain][0][${k}]`, v]));
    const ctx = context(
        {
            GetClientsDomains: (p) =>
                p.limitstart === 0
                    ? { totalresults: '3', startnumber: '0', numreturned: '1', ...flat }
                    : page(
                          'domains',
                          [
                              { ...record, id: '18', expirydate: '0000-00-00' },
                              {
                                  ...record,
                                  id: '19',
                                  expirydate: '06/02/2027',
                                  nextduedate: '01/02/2027',
                                  donotrenew: '1',
                              },
                          ],
                          3,
                          p.limitstart
                      ),
        },
        'DD/MM/YYYY'
    );
    const params = { clientid: 7, days: 4, start_date: '2027-02-03' };
    const partial = await run('get_domain_expiry_report', { ...params, max_pages: 1 }, ctx);
    assert.deepEqual(partial.coverage, {
        totalresults: 3,
        start_offset: 0,
        scanned: 1,
        pages: 1,
        unknown_expiry_count: 0,
        next_offset: 1,
        complete: false,
    });
    const full = await run('get_domain_expiry_report', params, ctx);
    assert.deepEqual(
        full.domains.map((d) => [d.domainid, d.expirydate, d.nextduedate, d.do_not_renew]),
        [
            [17, '2027-02-05', '2027-01-29', false],
            [19, '2027-02-06', '2027-02-01', true],
        ]
    );
    assert.equal(full.coverage.complete, true);
    assert.equal(full.coverage.unknown_expiry_count, 1);
    assert.doesNotMatch(JSON.stringify(full), /hidden/);
});

test('renewal, registrar availability, and unlock are checked independently', async () => {
    rejected('renew_domain', { domainid: 17 });
    rejected('update_domain_nameservers', { domainid: 17, ns1: 'ns1.example.test' });
    rejected('update_domain_nameservers', { domainid: 17, ns1: 'ns1.example.test', ns2: 'NS1.example.test' });
    rejected('update_domain_lock_status', { domainid: 17 });
    const ctx = registrarContext();
    assert.deepEqual(await prepare('renew_domain', expected, ctx), { domainid: 17, regperiod: 1 });
    await assert.rejects(prepare('renew_domain', { ...expected, regperiod: 2 }, ctx), /term or stored amount/);
    await assert.rejects(
        prepare('renew_domain', expected, registrarContext({ GetRegistrars: { registrars: [] } })),
        /confirmed active/
    );
    await assert.rejects(verify('renew_domain', expected, ctx), /outcome unknown/);
    await verify(
        'renew_domain',
        expected,
        registrarContext({ GetClientsDomains: page('domains', [{ ...record, expirydate: '2028-02-05' }]) })
    );
    assert.deepEqual(await prepare('update_domain_lock_status', { domainid: 17, lockstatus: false }, ctx), {
        domainid: 17,
        lockstatus: 0,
    });
    await verify('update_domain_lock_status', { domainid: 17, lockstatus: false }, ctx);
    await assert.rejects(
        verify('update_domain_lock_status', { domainid: 17, lockstatus: true }, ctx),
        /outcome unknown/
    );
    assert.equal(toolFor('get_domain_whois').action, 'DomainGetWhoisInfo');
    assert.equal(toolFor('get_domain_whois').sensitive, true);
    assert.deepEqual(
        await run(
            'check_domain_availability',
            { domain: 'EXAMPLE.test' },
            context({ DomainWhois: { status: 'unavailable', whois: 'hidden' } })
        ),
        { result: 'success', domain: 'example.test', status: 'unavailable' }
    );
});

const ticket = {
    ticketid: '42',
    tid: '004251',
    userid: '7',
    deptid: '3',
    subject: 'Test ticket',
    c: 'access-code',
    requestor_email: 'requestor@example.test',
    cc: 'copy@example.test',
    notes: [{ message: 'hidden' }],
    replies: { reply: [{ replyid: '0', message: 'Public message', email: 'hidden', attachment: 'hidden' }] },
};

test('ticket reads preserve public numbers but separate access codes, addresses and private notes', async () => {
    rejected('get_ticket', { ticketid: '004251' });
    rejected('get_ticket', { ticketid: 42, ticketnum: '004251' });
    const ctx = context({
        GetTicket: ticket,
        GetTicketNotes: {
            totalresults: 1,
            notes: { note: [{ id: '1', message: 'Internal', attachment: 'hidden' }] },
        },
    });
    const output = await run('get_ticket', { ticketnum: '004251' }, ctx);
    assert.deepEqual(ctx.calls[0], ['GetTicket', { ticketnum: '004251' }]);
    assert.equal(output.tid, '004251');
    assert.doesNotMatch(JSON.stringify(output), /hidden|access-code|@example/);
    assert.deepEqual(output.replies.reply, [{ replyid: '0', message: 'Public message' }]);
    assert.equal(toolFor('get_ticket_notes').sensitive, true);
    assert.deepEqual((await run('get_ticket_notes', { ticketid: 42 }, ctx)).notes.note, [
        { id: '1', message: 'Internal' },
    ]);
    assert.equal(toolFor('get_ticket_reply_context').sensitive, true);
});

test('ticket attachment input is bounded and encoded with the documented two base64 layers', async () => {
    const args = { ticketnum: '004251', message: 'A note' };
    const data = Buffer.from('test content').toString('base64');
    const good = [{ name: 'sample.txt', data }];
    for (const item of [
        { name: '../sample.txt', data },
        { name: 'sample.exe', data },
        { name: 'sample.txt\n', data },
        { name: 'sample.txt', data: 'Zh==' },
        { name: 'sample.txt', path: 'file:///tmp/sample.txt', data },
        { name: 'sample.txt', data: Buffer.alloc(1024 ** 2 + 1).toString('base64') },
    ]) {
        rejected('add_ticket_note', { ...args, attachments: [item] });
    }
    assert.deepEqual(
        JSON.parse(Buffer.from(prepare('add_ticket_note', { ...args, attachments: good }).attachments, 'base64')),
        good
    );
    rejected('open_ticket', {
        deptid: 3,
        clientid: 7,
        serviceid: 2,
        domainid: 4,
        subject: 'Test',
        message: 'Test',
    });
    rejected('open_ticket', { deptid: 3, clientid: 7, admin: true, subject: 'Test', message: 'Test' });
});

test('admin replies require approval of current addresses, validate configured status and strip local fields', async () => {
    const base = { ticketid: 42, message: 'An example reply', adminusername: 'operator', status: 'Custom Status' };
    const reviewed = {
        ...base,
        expected_requestor_email: 'requestor@example.test',
        expected_cc: ['copy@example.test'],
    };
    rejected('add_ticket_reply', base);
    rejected('add_ticket_reply', { ...reviewed, clientid: 7 });
    const ctx = context({
        GetTicket: ticket,
        GetAdminUsers: { admin_users: [{ username: 'operator', isDisabled: 0, supportDepartmentIds: ['3'] }] },
        GetSupportStatuses: { totalresults: 1, statuses: { status: [{ title: 'Custom Status', count: 0 }] } },
    });
    assert.deepEqual(await prepare('add_ticket_reply', reviewed, ctx), base);
    await assert.rejects(
        prepare('add_ticket_reply', { ...reviewed, expected_cc: [] }, ctx),
        /differs from approval/
    );
    await assert.rejects(prepare('add_ticket_reply', { ...reviewed, status: 'Unknown' }, ctx), /configured/);
    await assert.rejects(
        prepare('add_ticket_reply', { ...reviewed, message: 'API key: not-for-a-ticket' }, ctx),
        /inline credentials/
    );
    assert.deepEqual(await prepare('add_ticket_reply', { ...base, noemail: true }, ctx), {
        ...base,
        noemail: true,
    });
});

test('department assignment bypass is unavailable and omitted/false stay distinct', async () => {
    rejected('get_support_departments', { ignore_dept_assignments: true });
    const ctx = context({ GetSupportDepartments: { totalresults: 0, departments: [] } });
    await run('get_support_departments', {}, ctx);
    await run('get_support_departments', { ignore_dept_assignments: false }, ctx);
    assert.deepEqual(ctx.calls, [
        ['GetSupportDepartments', {}],
        ['GetSupportDepartments', { ignore_dept_assignments: false }],
    ]);
});

test('ticket opens verify account, user, contact and purchased resource relationships', async () => {
    const args = { deptid: 3, clientid: 7, userid: 4, subject: 'Example', message: 'Example', noemail: false };
    const ctx = context({
        GetSupportDepartments: { totalresults: 1, departments: { department: [{ id: 3 }] } },
        GetClientsDetails: { client: { id: 7, owner_user_id: 9, users: { user: [{ id: 4 }] } } },
        GetClientsProducts: page('products', [{ id: 2, clientid: 7 }]),
        GetContacts: page('contacts', [{ id: 5, userid: 7, email: 'hidden' }]),
    });
    assert.deepEqual(await prepare('open_ticket', { ...args, serviceid: 2 }, ctx), { ...args, serviceid: 2 });
    await assert.rejects(prepare('open_ticket', { ...args, userid: 3 }, ctx), /user is linked/);
    await assert.rejects(prepare('open_ticket', { ...args, serviceid: 3 }, ctx), /service belongs/);
    const { userid, ...client } = args;
    assert.deepEqual(await prepare('open_ticket', { ...client, contactid: 5 }, ctx), { ...client, contactid: 5 });
    await assert.rejects(prepare('open_ticket', { ...client, contactid: 6 }, ctx), /contact belongs/);
    assert.deepEqual((await run('get_client_contacts', { userid: 7 }, ctx)).contacts.contact, [
        { id: 5, userid: 7 },
    ]);
});
