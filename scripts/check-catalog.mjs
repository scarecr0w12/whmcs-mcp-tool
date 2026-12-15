import { format, resolveConfig } from 'prettier';
import assert from 'node:assert/strict';
import { generateKeyPairSync, createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import Ajv from 'ajv';
import addFormats from 'ajv-formats';
import { parse } from 'dotenv';
import { catalog, presentation } from '../dist/catalog/index.js';
import { profiles, previewEnvironment } from '../dist/catalog/profiles.js';
import { tools } from '../dist/registry.js';
import { restTools } from '../dist/rest.js';
import { createServer, createDiscoveryServer } from '../dist/server.js';
import { createTestScope } from '../dist/security/test-scope.js';
import { testOperation } from '../dist/security/test-profile.js';

// Local, deterministic release gates; these do not estimate an external TDQS grade.
const ajv = addFormats(new Ajv({ strict: false }));
const definitions = [...tools, ...restTools(previewEnvironment('rest-cart'))];
const byName = new Map(definitions.map((t) => ['whmcs_' + t.name, t]));
assert.equal(byName.size, 84);
assert.deepEqual(Object.keys(catalog).sort(), definitions.map((t) => t.name).sort());
const totals = { fields: 0, nested: 0, examples: 0 };
function fields(schema, name, base, depth = 0) {
    for (const [key, field] of Object.entries(schema.properties ?? {})) {
        assert.ok(field.description?.trim().length >= 8, `Missing description: ${name}.${key}`);
        if (base) totals[depth ? 'nested' : 'fields']++;
        fields(field, name + '.' + key, base, depth + 1);
    }
    if (schema.items) fields(schema.items, name, base, depth);
    for (const s of [...(schema.oneOf ?? []), ...(schema.anyOf ?? []), ...(schema.allOf ?? [])])
        fields(s, name, base, depth);
}
function checkDefinition(t, base, restricted, test) {
    const tool = byName.get(t.name);
    assert.ok(tool, t.name);
    const entry = catalog[tool.name];
    assert.ok(t.title && t.title.length >= 6 && t.title !== t.name, t.name);
    assert.ok(t.description.length >= 50 && t.description.length <= 550, `Review length: ${t.name}`);
    assert.doesNotMatch(t.description, /Read get |Use the required client account field|\bTODO\b/);
    assert.equal(t.annotations.readOnlyHint, !tool.write);
    assert.equal(t.annotations.destructiveHint, !!tool.write);
    if (tool.write) assert.match(t.description, /approval/);
    for (const schema of [t.inputSchema, t.outputSchema]) {
        assert.equal(schema.type, 'object', t.name);
        assert.equal(schema.additionalProperties, false, t.name);
    }
    fields(t.inputSchema, t.name, base);
    const current = test && tool.write ? testOperation(tool.action) : tool;
    const contract = presentation(current, restricted ? new Set([71, 82]) : undefined, test);
    const accepts = ajv.compile(t.inputSchema);
    const returns = ajv.compile(t.outputSchema);
    assert.equal(accepts({}), contract.inputSchema.safeParse({}).success, `Empty request mismatch: ${t.name}`);
    assert.equal(accepts({ unexpected_private_field: 'not accepted' }), false, t.name);
    if (test && tool.write) return;
    assert.ok(accepts(entry.example), `${t.name}: ${ajv.errorsText(accepts.errors)}`);
    assert.ok(contract.inputSchema.safeParse(entry.example).success, t.name);
    assert.ok(tool.input.safeParse(entry.example).success, t.name);
    assert.ok(returns(entry.response), `${t.name}: ${ajv.errorsText(returns.errors)}`);
    assert.ok(contract.outputSchema.safeParse(entry.response).success, t.name);
    assert.equal(returns({ ...entry.response, unexpected_raw_property: true }), false, t.name);
    assert.doesNotMatch(
        JSON.stringify([entry.example, entry.response]),
        /-----BEGIN |(?:WHMCS_API_SECRET|password2|accesskey|X-Api-State)"\s*:/i
    );
    if (base) totals.examples++;
}
let attempted = false;
const offline = async () => {
    attempted = true;
    throw Error('Catalog checks may not use the network');
};
async function inspect(server) {
    const [a, b] = InMemoryTransport.createLinkedPair();
    const c = new Client({ name: 'catalog-check', version: '1' });
    try {
        await server.connect(a);
        await c.connect(b);
        const caps = c.getServerCapabilities();
        const listed = (await c.listTools()).tools;
        const resources = caps.resources ? (await c.listResources()).resources.map((r) => r.uri).sort() : [];
        const prompts = caps.prompts ? (await c.listPrompts()).prompts.map((p) => p.name).sort() : [];
        for (const prop of ['title', 'description', 'name']) {
            const values = listed.map((t) => t[prop].trim().toLowerCase());
            assert.equal(new Set(values).size, values.length, `Duplicate ${prop}`);
        }
        return { listed, resources, prompts };
    } finally {
        await c.close();
        await server.close();
    }
}
const snapshots = {};
async function check(name, source, { base = false, restricted = false, test = false, preview = false } = {}) {
    const actual = await inspect(createServer(source, offline).server);
    if (preview) assert.deepEqual(await inspect(createDiscoveryServer(name)), actual, `Preview differs: ${name}`);
    const { listed, resources, prompts } = actual;
    for (const t of listed) {
        checkDefinition(t, base, restricted, test);
        if (preview) assert.ok(t.annotations.readOnlyHint);
    }
    snapshots[name] = {
        tools: listed.map((t) => t.name).sort(),
        resources,
        prompts,
        contractSha256: createHash('sha256').update(JSON.stringify(listed)).digest('hex'),
    };
    return actual;
}
const scratch = mkdtempSync(join(tmpdir(), 'whmcs-catalog-'));
try {
    const expected = {
        connectivity: 1,
        domains: 3,
        support: 4,
        starter: 6,
        billing: 8,
        restricted: 17,
        standard: 25,
        extended: 43,
        rest: 2,
        'rest-cart': 3,
    };
    for (const [name, policy] of Object.entries(profiles)) {
        const actual = await check(name, previewEnvironment(name), {
            preview: true,
            restricted: !!policy.WHMCS_ALLOWED_CLIENT_IDS,
            base: name === 'rest-cart',
        });
        assert.equal(actual.listed.length, expected[name], name);
    }
    const basic = {
        WHMCS_API_URL: 'https://example.invalid/',
        WHMCS_API_IDENTIFIER: 'offline',
        WHMCS_API_SECRET: 'fixture',
        WHMCS_AUDIT: 'false',
    };
    const example = parse(readFileSync(new URL('../.env.example', import.meta.url)));
    assert.deepEqual(
        await inspect(createServer({ ...example, ...basic }, offline).server),
        await inspect(createDiscoveryServer('starter'))
    );
    assert.deepEqual(
        await inspect(createServer(basic, offline).server),
        await inspect(createDiscoveryServer('standard'))
    );
    // Public key only. No signer or live key, no calls and no approval requests.
    const keyFile = join(scratch, 'operator.pub');
    writeFileSync(keyFile, generateKeyPairSync('ed25519').publicKey.export({ format: 'pem', type: 'spki' }));
    const operator = {
        ...basic,
        WHMCS_READ_ONLY: 'false',
        WHMCS_WRITE_IDENTIFIER: 'fixture-writer',
        WHMCS_WRITE_SECRET: 'stub-writer',
        WHMCS_APPROVAL_DIR: scratch,
        WHMCS_APPROVAL_PUBLIC_KEY_FILE: keyFile,
        WHMCS_SENSITIVE_ACTIONS: tools
            .filter((t) => t.sensitive)
            .map((t) => t.action)
            .join(','),
    };
    const all = await check(
        'admin-with-approvals',
        {
            ...operator,
            WHMCS_WRITE_ACTIONS: tools
                .filter((t) => t.write)
                .map((t) => t.action)
                .join(','),
            WHMCS_SERVICE_PASSWORD_FILE: join(scratch, 'not-used'),
        },
        { base: true }
    );
    assert.equal(all.listed.length, 81);
    createTestScope(keyFile, basic.WHMCS_API_URL, '71,82');
    const grants = tools
        .filter((t) => testOperation(t.action))
        .map((t) => t.action)
        .join(',');
    const signed = await check(
        'signed-test',
        {
            ...operator,
            WHMCS_ALLOWED_CLIENT_IDS: '71,82',
            WHMCS_TEST_ACCOUNT_WRITES: 'true',
            WHMCS_ALLOWED_ACTIONS: profiles.restricted.WHMCS_ALLOWED_ACTIONS + ',' + grants,
            WHMCS_WRITE_ACTIONS: grants,
        },
        { restricted: true, test: true }
    );
    assert.equal(signed.listed.filter((t) => !t.annotations.readOnlyHint).length, 6);
    assert.equal(totals.examples, 84);
    assert.equal(totals.fields, 377);
    assert.equal(attempted, false);
    const file = new URL('../tests/fixtures/catalog.snapshot.json', import.meta.url);
    const json = await format(JSON.stringify(snapshots), { ...(await resolveConfig(file)), parser: 'json' });
    if (process.argv.includes('--update')) writeFileSync(file, json);
    else
        assert.equal(
            json,
            readFileSync(file, 'utf8'),
            'Discovery drift. Review the changes, then run npm run catalog:update.'
        );
    console.log(
        `SDK verified ${totals.examples} input/output example pairs, ${totals.fields} top-level + ${totals.nested} nested input descriptions, ${Object.keys(snapshots).length} discovery snapshots. No remote calls.`
    );
} finally {
    rmSync(scratch, { force: true, recursive: true });
}
