import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import Ajv from 'ajv';
import { z } from 'zod';
import { presentation, catalog } from '../dist/catalog/index.js';
import { previewEnvironment } from '../dist/catalog/profiles.js';
import { tools } from '../dist/registry.js';
import { createServer } from '../dist/server.js';

const cli = fileURLToPath(new URL('../dist/index.js', import.meta.url));
const marker = 'NEVER_ECHO_FIXTURE';
function temp(t) {
    const cwd = mkdtempSync(join(tmpdir(), 'whmcs-preview-'));
    t.after(() => rmSync(cwd, { force: true, recursive: true }));
    return cwd;
}
function run(cwd, args, env = {}) {
    const result = spawnSync(process.execPath, [cli, ...args], {
        cwd,
        env: { PATH: process.env.PATH, ...env },
        input: '',
        encoding: 'utf8',
        timeout: 10000,
    });
    assert.equal(result.stdout, '');
    assert.ok(!result.stderr.includes(marker));
    return result;
}

test('doctor reports only local mode and counts; flags and profile values cannot leak into errors', (t) => {
    const cwd = temp(t);
    const env = { ...previewEnvironment('restricted'), WHMCS_API_SECRET: marker };
    const valid = run(cwd, ['--doctor'], env);
    assert.equal(valid.status, 0);
    assert.match(valid.stderr, /restricted-admin; 17 reads, 0 writes/);
    assert.doesNotMatch(valid.stderr, /preview.invalid|71,82|offline-id/);
    for (const [key, value] of Object.entries({
        WHMCS_API_URL: 'bad' + marker,
        WHMCS_API_IDENTIFIER: ' ',
        WHMCS_API_SECRET: '',
        WHMCS_READ_ONLY: marker,
        WHMCS_TIMEOUT_MS: marker,
        WHMCS_TIMEZONE: marker,
    })) {
        const invalid = run(cwd, ['--doctor'], { ...env, [key]: value });
        assert.equal(invalid.status, 1);
        assert.ok(invalid.stderr.includes(key));
    }
    for (const args of [
        ['--discover', 'constructor'],
        ['--discover', '__proto__'],
        ['--discover', marker],
        ['--doctor', marker],
        [marker],
    ])
        assert.equal(run(cwd, args, env).status, 1);
    assert.equal(run(cwd, ['--help']).status, 0);
    assert.equal(run(cwd, [], {}).status, 1);
});

test('preview CLI ignores credential files and inherited policy; every call and resource read is inert', async (t) => {
    const cwd = temp(t);
    writeFileSync(join(cwd, '.env'), `WHMCS_API_URL=${marker}\nWHMCS_ALLOWED_CLIENT_IDS=bad\n`);
    const transport = new StdioClientTransport({
        command: process.execPath,
        args: [cli, '--discover', 'connectivity'],
        cwd,
        env: { WHMCS_READ_ONLY: 'false', WHMCS_PROFILE: 'bad', WHMCS_API_SECRET: marker },
        stderr: 'pipe',
    });
    let stderr = '';
    transport.stderr.on('data', (chunk) => (stderr += chunk));
    const client = new Client({ name: 'preview-check', version: '1' });
    t.after(() => client.close());
    await client.connect(transport);
    assert.match(client.getInstructions(), /Offline discovery only/);
    const list = await client.listTools();
    assert.deepEqual(
        list.tools.map((t) => t.name),
        ['whmcs_get_currencies']
    );
    const read = await client.callTool({ name: 'whmcs_get_currencies', arguments: {} });
    assert.equal(read.isError, true);
    assert.match(read.content[0].text, /Offline discovery only/);
    assert.equal(
        (await client.callTool({ name: 'whmcs_delete_client', arguments: { clientid: 71 } })).isError,
        true
    );
    assert.deepEqual(
        (await client.listResources()).resources.map((r) => r.uri),
        ['whmcs://currencies']
    );
    await assert.rejects(client.readResource({ uri: 'whmcs://currencies' }));
    assert.doesNotMatch(stderr + JSON.stringify(list), /NEVER_ECHO_FIXTURE|offline-placeholder/);
});

test('SDK hints reflect active profile, never untrusted values, unknown names or invalid fields', async (t) => {
    let requests = 0;
    const server = createServer(previewEnvironment('restricted'), async () => {
        requests++;
        throw Error('unexpected request');
    }).server;
    const [a, b] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'test', version: '1' });
    await server.connect(a);
    await client.connect(b);
    t.after(async () => {
        await client.close();
        await server.close();
    });
    const list = (await client.listTools()).tools;
    const tickets = list.find((t) => t.name === 'whmcs_get_tickets');
    assert.equal(tickets.inputSchema.properties.email, undefined);
    assert.ok(!JSON.stringify(tickets.inputSchema).includes('guest'));
    for (const [name, args, expected] of [
        ['whmcs_get_tickets', { clientid: 71, email: marker }, /approved clientid/],
        ['whmcs_get_ticket', { [marker]: true }, /internal ticketid/],
        ['whmcs_get_invoice', {}, /invoiceid/],
        ['whmcs_get_quotes', {}, /userid/],
        [marker, {}, /unavailable tool/],
    ]) {
        const result = await client.callTool({ name, arguments: args });
        assert.equal(result.isError, true);
        assert.match(result.content[0].text, expected);
        assert.ok(!JSON.stringify(result).includes(marker));
    }
    assert.equal(requests, 0);
});

test('published selectors agree with mutually exclusive targets, dependencies and mandatory scope', () => {
    const ajv = new Ajv({ strict: false, validateFormats: false });
    for (const [name, accepted, rejected] of [
        [
            'get_client_details',
            [{ clientid: 71 }, { email: 'test@example.invalid' }],
            [{ clientid: 71, email: 'test@example.invalid' }, {}],
        ],
        ['get_client_products', [{ serviceid: 4 }, { clientid: 71, pid: 5 }], [{ pid: 5 }]],
        [
            'get_invoices',
            [{ clientid: 71, userid: 71 }, { all_clients: true }],
            [{ status: 'Paid' }, { clientid: 71, all_clients: true }],
        ],
        ['get_orders', [{ all: true }, { userid: 71, id: 8 }], [{ status: 'Pending' }, { id: 8, all: true }]],
        ['get_ticket', [{ ticketnum: '001' }, { ticketid: 4 }], [{ ticketnum: '001', ticketid: 4 }]],
        ['get_tickets', [{ email: 'guest@example.invalid' }], [{ clientid: 71, email: 'guest@example.invalid' }]],
        ['module_suspend', [{ serviceid: 7, suspendreason: 'Fixture' }], [{ suspendreason: 'Fixture' }]],
        ['get_module_queue', [{ relatedId: 12, serviceType: 'service' }], [{ relatedId: 12 }]],
        [
            'update_invoice',
            [{ invoiceid: 81, clientid: 71, currency: 'USD', notes: 'Note' }],
            [{ invoiceid: 81, clientid: 71, currency: 'USD', status: 'Unpaid', notes: 'Note' }],
        ],
    ]) {
        const tool = tools.find((t) => t.name === name);
        const { inputSchema } = presentation(tool);
        const validate = ajv.compile(z.toJSONSchema(inputSchema, { target: 'draft-7', io: 'input' }));
        for (const [cases, ok] of [
            [accepted, true],
            [rejected, false],
        ])
            for (const data of cases) {
                assert.equal(validate(data), ok, name);
                assert.equal(tool.input.safeParse(data).success, ok, name);
            }
    }
});

test('projected result schemas cover empty lists, historical gateways, partial reports, and no unreviewed fields', () => {
    for (const [name, outer, inner] of [
        ['get_invoices', 'invoices', 'invoice'],
        ['get_tickets', 'tickets', 'ticket'],
        ['get_client_domains', 'domains', 'domain'],
    ]) {
        const t = catalog[name];
        assert.ok(
            t.output.safeParse({
                result: 'success',
                startnumber: 0,
                numreturned: 0,
                totalresults: 0,
                [outer]: { [inner]: [] },
            }).success
        );
        const extra = structuredClone(t.response);
        extra[outer][inner][0].private_note = marker;
        assert.ok(!t.output.safeParse(extra).success);
    }
    for (const [name, flag] of [
        ['overdue_report', 'complete'],
        ['payment_report', 'completeForClient'],
        ['get_domain_expiry_report', 'complete'],
    ]) {
        const t = catalog[name];
        const partial = structuredClone(t.response);
        partial.coverage[flag] = false;
        if (name === 'payment_report') partial.groups[0].gateway = null;
        assert.ok(t.output.safeParse(partial).success);
        delete partial.coverage[flag];
        assert.ok(!t.output.safeParse(partial).success);
    }
});
