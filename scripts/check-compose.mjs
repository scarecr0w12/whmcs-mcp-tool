import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { devNull } from 'node:os';
for (const ids of [undefined, '71,82', '']) {
    const env = {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        WHMCS_API_URL: 'https://fixture.invalid/',
        WHMCS_API_IDENTIFIER: 'placeholder',
        WHMCS_API_SECRET: 'placeholder',
        WHMCS_READ_ONLY: 'false',
    };
    if (ids !== undefined) {
        env.WHMCS_ALLOWED_CLIENT_IDS = ids;
        env.WHMCS_ALLOWED_ACTIONS = ids ? 'GetInvoices,GetClientsDetails' : '';
        env.WHMCS_SENSITIVE_ACTIONS = ids ? 'GetInvoices' : '';
    }
    const output = execFileSync('docker', ['compose', '--env-file', devNull, 'config', '--format', 'json'], {
        encoding: 'utf8',
        env,
    });
    const service = JSON.parse(output).services['whmcs-mcp-server'];
    for (const key of ['WHMCS_ALLOWED_CLIENT_IDS', 'WHMCS_ALLOWED_ACTIONS', 'WHMCS_SENSITIVE_ACTIONS']) {
        assert.equal(service.environment[key] ?? undefined, env[key], key);
    }
    assert.equal(service.environment.WHMCS_READ_ONLY, 'true');
    assert.equal(service.read_only, true);
    assert.equal(service.stdin_open, true);
    assert.ok(!service.tty);
}
console.log('Compose verified: account scope is preserved; service remains read-only and non-TTY.');
