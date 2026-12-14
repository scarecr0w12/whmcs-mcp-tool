import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { generateKeyPairSync } from 'node:crypto';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createTestScope, loadTestScope, adminEndpoint } from '../dist/security/test-scope.js';

function fixture(t) {
    const dir = mkdtempSync(join(tmpdir(), 'whmcs-scope-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const pub = join(dir, 'fixture.pub');
    const { publicKey } = generateKeyPairSync('ed25519');
    writeFileSync(pub, publicKey.export({ format: 'pem', type: 'spki' }));
    return { pub, publicKey, base: 'https://fixture.invalid/billing/' };
}
test('operator test ceiling is independent of runtime account selection and bound to URL and key', (t) => {
    const { pub, base, publicKey } = fixture(t);
    const endpoint = adminEndpoint(base);
    assert.throws(() => loadTestScope(pub, publicKey, endpoint));
    createTestScope(pub, base, '82,71');
    assert.deepEqual([...loadTestScope(pub, publicKey, endpoint)], [71, 82]);
    assert.throws(() => createTestScope(pub, base, '91'));
    assert.throws(() => loadTestScope(pub, publicKey, adminEndpoint('https://other.invalid/billing')));
    assert.throws(() => loadTestScope(pub, publicKey, adminEndpoint('https://fixture.invalid/other')));
    assert.throws(() => loadTestScope(pub, generateKeyPairSync('ed25519').publicKey, endpoint));
    const data = JSON.parse(readFileSync(pub + '.policy.json', 'utf8'));
    data.clients.push(91);
    writeFileSync(pub + '.policy.json', JSON.stringify(data));
    assert.throws(() => loadTestScope(pub, publicKey, endpoint));
});
test('test policy cannot infer safe client IDs and rejects wildcards and duplicate entries', (t) => {
    const { pub, base } = fixture(t);
    for (const ids of ['', '*', '0', '9,9', '3,4,5', '1.25', '-1', '07'])
        assert.throws(() => createTestScope(pub, base, ids));
    for (const url of [
        'http://example.invalid',
        'https://example.invalid/includes/api.php',
        'https://example.invalid/?client=4',
    ])
        assert.throws(() => createTestScope(pub, url, '91'));
    createTestScope(pub, base, '91');
});
