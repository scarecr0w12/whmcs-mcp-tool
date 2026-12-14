import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readdirSync, readFileSync, rmSync, chmodSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generateKeyPairSync, sign } from 'node:crypto';
import { createServer } from '../dist/server.js';

const setup = (t, fetcher = async () => Response.json({ result: 'success' })) => {
    const dir = mkdtempSync(join(tmpdir(), 'synthetic-approval-'));
    const { privateKey, publicKey } = generateKeyPairSync('ed25519');
    const pub = join(dir, 'approver.pub');
    writeFileSync(pub, publicKey.export({ format: 'pem', type: 'spki' }));
    const cfg = {
        WHMCS_API_URL: 'https://fixture.invalid/test/',
        WHMCS_API_IDENTIFIER: 'fixture-reader',
        WHMCS_API_SECRET: 'fixture-reader-secret',
        WHMCS_READ_ONLY: 'false',
        WHMCS_ALLOWED_ACTIONS: 'AddTicketNote,LogActivity',
        WHMCS_WRITE_ACTIONS: 'AddTicketNote,LogActivity',
        WHMCS_WRITE_IDENTIFIER: 'fixture-writer',
        WHMCS_WRITE_SECRET: 'fixture-writer-secret',
        WHMCS_APPROVAL_PUBLIC_KEY_FILE: pub,
        WHMCS_APPROVAL_DIR: dir,
        WHMCS_AUDIT: 'false',
    };
    const calls = [];
    const { engine } = createServer(cfg, async (url, init) => {
        assert.equal(url, 'https://fixture.invalid/test/includes/api.php');
        assert.equal(init.body.get('identifier'), 'fixture-writer');
        calls.push(init.body.get('action'));
        return fetcher(url, init);
    });
    t.after(() => {
        engine.close();
        rmSync(dir, { force: true, recursive: true });
    });
    const requests = () =>
        readdirSync(dir)
            .filter((f) => f.endsWith('.json'))
            .map((f) => join(dir, f));
    const invoke = (params = {}, signal) =>
        engine.invoke('log_activity', { clientid: 71, description: 'Synthetic test', ...params }, signal);
    const approve = (file = requests()[0], key = privateKey) =>
        writeFileSync(file + '.sig', sign(null, readFileSync(file), key), { flag: 'wx' });
    return { cfg, dir, privateKey, pub, engine, calls, requests, invoke, approve };
};

test('operator request layout, wrong key, altered file and cross-account replay fail without dispatch', async (t) => {
    const f = setup(t);
    await assert.rejects(f.invoke(), /Approval required/);
    const first = f.requests()[0];
    const body = readFileSync(first, 'utf8');
    assert.doesNotMatch(body, /fixture-writer|fixture-reader/);
    assert.equal(statSync(first).mode & 0o077, 0);
    const request = JSON.parse(body);
    assert.equal(request.action, 'LogActivity');
    assert.equal(request.input.clientid, 71);
    const wrong = generateKeyPairSync('ed25519').privateKey;
    f.approve(first, wrong);
    await assert.rejects(f.invoke(), /Invalid operator/);
    await assert.rejects(f.invoke(), /Approval required/);
    const altered = f.requests()[0];
    const details = JSON.parse(readFileSync(altered));
    details.input.clientid = 72;
    writeFileSync(altered, JSON.stringify(details));
    f.approve(altered);
    await assert.rejects(f.invoke(), /Invalid operator/);
    assert.equal(f.calls.length, 0);
    await assert.rejects(f.invoke(), /Approval required/);
    f.approve();
    await assert.rejects(f.invoke({ clientid: 72 }), /Approval required/);
    assert.equal(f.calls.length, 0);
    await f.invoke();
    assert.deepEqual(f.calls, ['LogActivity']);
    await assert.rejects(f.invoke(), /Approval required/);
    assert.equal(f.calls.length, 1);
});

test('a cancelled call creates no approval and does not consume an existing signed request', async (t) => {
    const f = setup(t);
    const signal = AbortSignal.abort();
    await assert.rejects(f.invoke({}, signal), /cancelled/);
    assert.deepEqual(f.requests(), []);
    await assert.rejects(f.invoke(), /Approval required/);
    f.approve();
    await assert.rejects(f.invoke({}, signal), /cancelled/);
    assert.equal(f.calls.length, 0);
    await f.invoke();
    assert.equal(f.calls.length, 1);
});

test('overlapping attempts with one approval result in exactly one synthetic dispatch', async (t) => {
    const { promise, resolve } = Promise.withResolvers();
    const f = setup(t, async () => {
        await promise;
        return Response.json({ result: 'success' });
    });
    await assert.rejects(f.invoke(), /Approval required/);
    f.approve();
    const first = f.invoke();
    try {
        await assert.rejects(f.invoke(), /in progress/);
    } finally {
        resolve();
    }
    await first;
    assert.equal(f.calls.length, 1);
    await assert.rejects(f.invoke(), /Approval required/);
});

test('uncertain simulated outcome consumes its signature and does not replay automatically', async (t) => {
    const f = setup(t, async () => Response.json({ unexpected: 'PRIVATE' }));
    await assert.rejects(f.invoke(), /Approval required/);
    f.approve();
    await assert.rejects(f.invoke(), /unknown/i);
    assert.equal(f.calls.length, 1);
    assert.equal(f.requests().length, 0);
    await assert.rejects(f.invoke(), /Approval required/);
    assert.equal(f.calls.length, 1);
});

test('reject insecure queue permissions, a signing key instead of a public key, and malformed approvals', async (t) => {
    const f = setup(t);
    chmodSync(f.dir, 0o755);
    assert.throws(() => createServer(f.cfg), /private approval/);
    chmodSync(f.dir, 0o700);
    const keyFile = join(f.dir, 'private-test.pem');
    writeFileSync(keyFile, f.privateKey.export({ format: 'pem', type: 'pkcs8' }));
    assert.throws(
        () => createServer({ ...f.cfg, WHMCS_APPROVAL_PUBLIC_KEY_FILE: keyFile }),
        /public verification/
    );
    await assert.rejects(f.invoke(), /Approval required/);
    writeFileSync(f.requests()[0] + '.sig', 'invalid');
    await assert.rejects(f.invoke(), /Invalid operator/);
    assert.deepEqual(f.calls, []);
    assert.equal(f.requests().length, 0);
});

test('approval queue is bounded, expiry is enforced and shutdown clears request material', async (t) => {
    const f = setup(t);
    for (let i = 0; i < 32; i++) await assert.rejects(f.invoke({ clientid: i + 1 }), /Approval required/);
    assert.equal(f.requests().length, 32);
    await assert.rejects(f.invoke({ clientid: 40 }), /queue full/);
    const now = Date.now();
    t.mock.method(Date, 'now', () => now + 300001);
    await assert.rejects(f.invoke({ clientid: 40 }), /Approval required/);
    assert.equal(f.requests().length, 1);
    f.engine.close();
    assert.equal(f.requests().length, 0);
    assert.equal(f.calls.length, 0);
});

test('pending signatures and in-memory grants are not reusable after shutdown', async (t) => {
    const f = setup(t);
    await assert.rejects(f.invoke(), /Approval required/);
    f.approve();
    f.engine.close();
    await assert.rejects(f.invoke(), /not available/);
    assert.equal(f.requests().length, 0);
    assert.deepEqual(f.calls, []);
});

test('operator approval IDs survive MCP privacy filtering while denied inputs stay private', async (t) => {
    const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
    const { InMemoryTransport } = await import('@modelcontextprotocol/sdk/inMemory.js');
    const f = setup(t);
    let dispatched = 0;
    const { server } = createServer(f.cfg, async (_, o) => {
        assert.equal(o.body.get('action'), 'LogActivity');
        assert.equal(o.body.get('clientid'), '71');
        dispatched++;
        return Response.json({ result: 'success' });
    });
    const [l, r] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'fixture', version: '1' });
    await server.connect(r);
    await client.connect(l);
    try {
        const req = { name: 'whmcs_log_activity', arguments: { clientid: 71, description: 'PRIVATE_TEST_ENTRY' } };
        const denied = await client.callTool(req);
        assert.equal(denied.isError, true);
        assert.doesNotMatch(JSON.stringify(denied), /PRIVATE_TEST_ENTRY|fixture-writer/);
        const id = JSON.parse(readFileSync(f.requests()[0])).id;
        assert.ok(denied.content[0].text.includes(`Approval required: ${id}`));
        assert.equal(dispatched, 0);
        f.approve();
        const allowed = await client.callTool(req);
        assert.equal(allowed.structuredContent.result, 'success');
        assert.equal(dispatched, 1);
        const repeated = await client.callTool(req);
        assert.equal(repeated.isError, true);
        assert.ok(!repeated.content[0].text.includes(id));
        assert.equal(dispatched, 1);
    } finally {
        await client.close();
        await server.close();
    }
    assert.deepEqual(f.requests(), []);
});
