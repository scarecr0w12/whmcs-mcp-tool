#!/usr/bin/env node
import { createPrivateKey, createPublicKey, generateKeyPairSync, sign } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';
import { basename } from 'node:path';
import { createTestScope, loadTestScope } from './security/test-scope.js';
import { testOperation } from './security/test-profile.js';

// Run outside the MCP host. Never supply a private key to the server or a tool call.
async function main() {
    const [request, path, base, ids] = process.argv.slice(2);
    if (!request || !path) throw Error('usage');
    if (request === '--test-policy') {
        if (!base || !ids) throw Error('usage');
        createTestScope(path, base, ids);
        console.log(
            'Created .policy.json beside the public key. Keep a copy with the signer; copy the policy and public key only to the server.'
        );
        return;
    }
    if (request === '--init') {
        const pair = generateKeyPairSync('ed25519');
        writeFileSync(path, pair.privateKey.export({ format: 'pem', type: 'pkcs8' }), { flag: 'wx', mode: 0o600 });
        writeFileSync(path + '.pub', pair.publicKey.export({ format: 'pem', type: 'spki' }), {
            flag: 'wx',
            mode: 0o644,
        });
        console.log('Created signing key and .pub verification key. Keep the signing key outside the MCP host.');
        return;
    }
    if (!process.stdin.isTTY || !process.stdout.isTTY) throw Error('tty');
    const body = readFileSync(request);
    const details = JSON.parse(body.toString('utf8'));
    if (
        !/^[a-f0-9]{32}$/.test(details.id) ||
        basename(request) !== details.id + '.json' ||
        !(details.expires > Date.now())
    )
        throw Error('request');
    const signingKey = createPrivateKey(readFileSync(path));
    if (signingKey.asymmetricKeyType !== 'ed25519') throw Error('wrong key');
    if (details.testPolicy) {
        const ceiling = loadTestScope(path + '.pub', createPublicKey(signingKey), details.endpoint);
        const review = details.testPolicy;
        const op = testOperation(details.action);
        if (review.credentialMode === 'existing-api-pair')
            console.log('Shared WHMCS API credential: confirm this restricted operation independently.');
        if (
            review.mode !== 'test-account-v1' ||
            !['existing-api-pair', 'dedicated-writer'].includes(review.credentialMode) ||
            !op ||
            op.name !== details.tool ||
            op.description !== details.effect ||
            !ceiling.has(review.clientid) ||
            review.clientid !== details.input?.clientid ||
            !Array.isArray(review.allowedClients) ||
            !review.allowedClients.every((id: number) => ceiling.has(id)) ||
            !review.allowedClients.includes(review.clientid) ||
            !op.input.safeParse(details.input).success ||
            !/^[a-f0-9]{64}$/.test(review.formHash) ||
            !/^[a-f0-9]{64}$/.test(review.state)
        )
            throw Error('request');
        console.log('TEST ACCOUNT ONLY: verify the installation, client, record and hook effects independently.');
    }
    console.log(JSON.stringify(details, null, 2).replace(/[\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, '?'));
    const tty = createInterface({ input: process.stdin, output: process.stdout });
    try {
        if (details.testPolicy) {
            const target = await tty.question('Confirm the approved test client ID: ');
            if (target !== String(details.testPolicy.clientid)) throw Error('declined');
        }
        const answer = await tty.question(
            'Review the target and all effects. Type the complete request ID to approve: '
        );
        if (answer !== details.id || Date.now() >= details.expires) throw Error('declined');
        writeFileSync(request + '.sig', sign(null, body, signingKey), { flag: 'wx', mode: 0o600 });
        console.log(
            'Signed. Deliver the .sig beside the original pending file. Repeat the identical tool call before expiry.'
        );
    } finally {
        tty.close();
    }
}
main().catch(() => {
    console.error(
        'Not approved. Check paths, expiry, key, terminal and confirmation. Usage: whmcs-approve --init <private-key> | --test-policy <public-key> <https-base-url> <ids> | <request.json> <private-key>'
    );
    process.exitCode = 1;
});
