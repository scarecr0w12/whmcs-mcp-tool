import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { devNull, tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'dotenv';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const guide = readFileSync(new URL('../docs/DOCKER.md', import.meta.url), 'utf8');
assert.doesNotMatch(
    guide,
    /--env(?:=|\s+)WHMCS_API_(?:URL|IDENTIFIER|SECRET)\b/,
    'Do not suggest forwarding only credentials'
);
assert.match(guide, /--env-file \.env/);
const image = process.argv[2];
assert.ok(image && !image.startsWith('-'), 'Supply the locally built image tag');
const docs = readFileSync(new URL('../docs/CONFIGURATION.md', import.meta.url), 'utf8');
const example = docs.split('## Optional account-restricted testing profile')[1]?.match(/```dotenv\n([\s\S]*?)```/);
assert.ok(example, 'Missing documented restricted profile');
const settings = {
    WHMCS_API_URL: 'https://example.invalid/',
    WHMCS_API_IDENTIFIER: 'synthetic-identifier',
    WHMCS_API_SECRET: 'synthetic-secret',
    ...parse(example[1]),
};
assert.ok(settings.WHMCS_ALLOWED_CLIENT_IDS && settings.WHMCS_ALLOWED_ACTIONS && settings.WHMCS_SENSITIVE_ACTIONS);
const scratch = mkdtempSync(join(tmpdir(), 'whmcs-docker-policy-'));
async function list(flags) {
    const transport = new StdioClientTransport({
        command: 'docker',
        args: ['run', '--pull=never', '--network=none', '--init', '--read-only', '-i', '--rm', ...flags, image],
        cwd: scratch,
        env: settings,
    });
    const client = new Client({ name: 'offline-docker-policy', version: '1' });
    try {
        await client.connect(transport);
        return (await client.listTools()).tools;
    } finally {
        await client.close();
    }
}
function envFile(name, values) {
    const file = join(scratch, name);
    writeFileSync(
        file,
        Object.entries(values)
            .filter(([, v]) => v != null)
            .map(([k, v]) => `${k}=${v}\n`)
            .join(''),
        { mode: 0o600 }
    );
    return ['--env-file', file];
}
try {
    // Resolve the exact service policy without inheriting a developer's .env or named profile.
    const config = JSON.parse(
        execFileSync('docker', ['compose', '--env-file', devNull, 'config', '--format', 'json'], {
            encoding: 'utf8',
            env: { PATH: process.env.PATH, HOME: process.env.HOME, ...settings },
        })
    );
    const compose = config.services['whmcs-mcp-server'].environment;
    const expected = await list(envFile('profile.env', settings));
    assert.equal(expected.length, 16);
    assert.ok(expected.every((t) => t.annotations.readOnlyHint && !t.annotations.destructiveHint));
    assert.ok(!expected.some((t) => t.name === 'whmcs_get_clients'));
    assert.deepEqual(expected.find((t) => t.name === 'whmcs_get_invoices').inputSchema.required, ['clientid']);
    assert.ok(
        !Object.hasOwn(expected.find((t) => t.name === 'whmcs_get_tickets').inputSchema.properties, 'email')
    );
    assert.deepEqual(await list(envFile('compose.env', compose)), expected);
    assert.deepEqual(await list(Object.keys(settings).flatMap((k) => ['--env', k])), expected);
    console.log(
        'Docker policy: the documented file, resolved Compose service and full explicit exports agree on all 16 scoped definitions.'
    );
} finally {
    rmSync(scratch, { recursive: true, force: true });
}
