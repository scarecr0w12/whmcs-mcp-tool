import { createHash, createPublicKey, type KeyObject } from 'node:crypto';
import { lstatSync, readFileSync, writeFileSync } from 'node:fs';
import { z } from 'zod';
import { UserError } from '../types.js';
import { parseClientIds } from './accounts.js';

// The operator defines the ceiling independently of the deployment environment.
// No WHMCS installation or customer IDs are built into the distributed server.
const ceiling = z.strictObject({
    version: z.literal(1),
    endpoint: z.url(),
    publicKeySha256: z.string().regex(/^[a-f0-9]{64}$/),
    clients: z
        .array(z.int().positive())
        .min(1)
        .max(2)
        .refine((ids) => new Set(ids).size === ids.length),
});
function fingerprint(key: KeyObject) {
    if (key.type !== 'public' || key.asymmetricKeyType !== 'ed25519')
        throw new UserError('Expected an Ed25519 verification key.');
    return createHash('sha256')
        .update(key.export({ type: 'spki', format: 'der' }))
        .digest('hex');
}
export function adminEndpoint(base: string) {
    const url = new URL(base);
    if (
        url.protocol !== 'https:' ||
        url.username ||
        url.password ||
        url.search ||
        url.hash ||
        /\/includes\/api\.php\/*$/i.test(url.pathname)
    ) {
        throw new UserError('Use the HTTPS installation base URL without credentials, query or fragment.');
    }
    url.pathname = url.pathname.replace(/\/+$/, '') + '/includes/api.php';
    return url.href;
}
export function createTestScope(keyFile: string, base: string, ids: string) {
    const pem = readFileSync(keyFile, 'utf8').trim();
    if (!/^-----BEGIN PUBLIC KEY-----[A-Za-z0-9+/=\s]+-----END PUBLIC KEY-----$/.test(pem))
        throw new UserError('Supply a public verification key only.');
    const clients = parseClientIds(ids);
    if (!clients || clients.size !== ids.split(',').length)
        throw new UserError('Choose one or two different client IDs.');
    const scope = ceiling.parse({
        version: 1,
        endpoint: adminEndpoint(base),
        publicKeySha256: fingerprint(createPublicKey(pem)),
        clients: [...clients].sort((a, b) => a - b),
    });
    writeFileSync(keyFile + '.policy.json', JSON.stringify(scope, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
}
export function loadTestScope(keyFile: string, key: KeyObject, endpoint: string) {
    try {
        const path = keyFile + '.policy.json';
        const st = lstatSync(path);
        if (!st.isFile() || st.size > 4096 || (process.platform !== 'win32' && (st.mode & 0o022) !== 0))
            throw Error();
        const scope = ceiling.parse(JSON.parse(readFileSync(path, 'utf8')));
        if (scope.endpoint !== endpoint || scope.publicKeySha256 !== fingerprint(key)) throw Error();
        return new Set(scope.clients);
    } catch {
        throw new UserError(
            'Missing or invalid test-account policy beside the public key. Check the installation URL, key fingerprint, permissions and approved IDs.'
        );
    }
}
