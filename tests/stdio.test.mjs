import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const program = fileURLToPath(new URL('../dist/index.js', import.meta.url));
const mock = new URL('fixtures/stdio-fetch.mjs', import.meta.url).href;
function run(t, env, requests) {
    const cwd = mkdtempSync(join(tmpdir(), 'whmcs-stdio-'));
    t.after(() => rmSync(cwd, { recursive: true, force: true }));
    const messages = [
        {
            id: 1,
            method: 'initialize',
            params: {
                protocolVersion: '2025-11-25',
                clientInfo: { name: 'synthetic', version: '1' },
                capabilities: {},
            },
        },
        { method: 'notifications/initialized' },
        ...requests,
    ];
    return spawnSync(process.execPath, ['--import', mock, program], {
        cwd,
        env: { PATH: process.env.PATH, ...env },
        encoding: 'utf8',
        timeout: 10000,
        maxBuffer: 2 ** 20,
        input: messages.map((m) => JSON.stringify({ jsonrpc: '2.0', ...m })).join('\n') + '\n',
    });
}
test('actual stdio tool and resource requests: scoped forms, withheld secrets and redacted audit events', (t) => {
    const call = (id, name, args) => ({
        id,
        method: 'tools/call',
        params: { name: `whmcs_${name}`, arguments: args },
    });
    const child = run(
        t,
        {
            WHMCS_API_URL: 'https://stdio.example.invalid/sub/',
            WHMCS_API_IDENTIFIER: 'stdio-fixture',
            WHMCS_API_SECRET: 'stdio-test-secret',
            WHMCS_SENSITIVE_ACTIONS: 'GetInvoices',
        },
        [
            call(2, 'get_invoices', { clientid: 7 }),
            call(3, 'get_invoices', { client_id: 7 }),
            call(4, 'get_client_products', { clientid: 7 }),
            call(5, 'get_orders', { id: 8 }),
            call(6, 'get_stats', {}),
            call(7, 'get_clients', { search: 'NEVER_LOG_ME' }),
            { id: 8, method: 'resources/read', params: { uri: 'whmcs://stats' } },
            call(9, 'module_terminate', { serviceid: 3 }),
        ]
    );
    assert.equal(child.status, 0, child.stderr);
    const rows = child.stdout
        .trim()
        .split('\n')
        .map((x) => JSON.parse(x));
    assert.equal(rows.length, 9);
    const result = (id) => rows.find((r) => r.id === id).result;
    assert.equal(result(2).structuredContent.invoices.invoice[0].userid, '7');
    assert.equal(result(3).isError, true);
    assert.equal(result(4).structuredContent.products.product[0].id, 9);
    assert.equal(result(5).structuredContent.orders.order[0].id, 8);
    assert.equal(result(6).structuredContent.income_today, '10.00');
    assert.equal(result(7).isError, true);
    assert.equal(JSON.parse(result(8).contents[0].text).income_today, '10.00');
    assert.equal(result(9).isError, true);
    assert.doesNotMatch(child.stderr + child.stdout, /PRIVATE|NEVER_LOG_ME|stdio-test-secret|stdio-fixture/);
    assert.match(child.stderr, /"action":"GetInvoices"/);
});
test('unconfigured executable exits before serving any tool, without logging settings', (t) => {
    const child = run(t, { WHMCS_API_SECRET: 'PRIVATE' }, []);
    assert.equal(child.status, 1);
    assert.equal(child.stdout, '');
    assert.doesNotMatch(child.stderr, /PRIVATE/);
});

test('oversized frame never reaches a tool and the next valid stdio message still succeeds', (t) => {
    const child = run(
        t,
        {
            WHMCS_API_URL: 'https://stdio.example.invalid/sub/',
            WHMCS_API_IDENTIFIER: 'stdio-fixture',
            WHMCS_API_SECRET: 'stdio-test-secret',
        },
        [
            {
                id: 2,
                method: 'tools/call',
                params: { name: 'whmcs_get_clients', arguments: { search: 'X'.repeat(4 * 1024 * 1024) } },
            },
            { id: 3, method: 'tools/call', params: { name: 'whmcs_get_stats', arguments: {} } },
        ]
    );
    assert.equal(child.status, 0);
    assert.match(child.stderr, /frame limit/);
    assert.doesNotMatch(child.stderr, /GetClients|XXXXXX|stdio-test-secret/);
    const lines = child.stdout
        .trim()
        .split('\n')
        .map((s) => JSON.parse(s));
    assert.equal(lines.length, 2);
    assert.equal(lines.find((x) => x.id === 3).result.structuredContent.income_today, '10.00');
});
