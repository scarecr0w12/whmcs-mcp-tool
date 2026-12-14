import { createHash, randomBytes, verify } from 'node:crypto';
import { lstatSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Config } from '../config.js';
import { UserError, type Params, type Tool } from '../types.js';

function canonical(value: any): any {
    if (Array.isArray(value)) return value.map(canonical);
    if (value && typeof value === 'object')
        return Object.fromEntries(
            Object.keys(value)
                .sort()
                .map((k) => [k, canonical(value[k])])
        );
    return value;
}
const hash = (data: string) => createHash('sha256').update(data).digest('hex');
function cleanup(path: string) {
    try {
        unlinkSync(path);
    } catch {
        /* Never reuse a nonce, even when the volume is read-only. */
    }
}

/** A request is inert until an independent operator signs its exact bytes outside MCP. */
export interface TestReview {
    mode: 'test-account-v1';
    credentialMode: 'existing-api-pair' | 'dedicated-writer';
    clientid: number;
    allowedClients: number[];
    state: string;
    formHash: string;
}
export class Approvals {
    private pending = new Map<string, { id: string; body: string; expires: number; review?: string }>();
    constructor(private config: Config) {
        if (!config.approval) return;
        const stat = lstatSync(config.approval.directory);
        if (!stat.isDirectory() || stat.mode & 0o077 || (process.getuid && stat.uid !== process.getuid())) {
            throw new UserError('Use a private approval directory owned by the server (mode 0700).');
        }
    }
    private remove(key: string) {
        const request = this.pending.get(key);
        if (!request) return;
        this.pending.delete(key);
        const path = join(this.config.approval!.directory, request.id + '.json');
        cleanup(path);
        cleanup(path + '.sig');
    }
    close() {
        for (const key of this.pending.keys()) this.remove(key);
    }
    private requestKey(tool: Tool, input: Params, binding?: string) {
        const { endpoint, profile, write, compliance, dateFormat, timezone, testAccountWrites } = this.config;
        return hash(
            JSON.stringify(
                canonical({
                    endpoint,
                    profile,
                    identity: hash(write?.identifier ?? ''),
                    action: tool.action,
                    tool: tool.name,
                    input,
                    binding,
                    compliance,
                    dateFormat,
                    timezone,
                    testAccountWrites: !!testAccountWrites,
                    testReuseCredential: !!this.config.testReuseCredential,
                })
            )
        );
    }
    invalidate(tool: Tool, input: Params) {
        this.remove(this.requestKey(tool, input));
    }
    consume(tool: Tool, input: Params, binding?: string, review?: TestReview) {
        const { approval, endpoint, profile, write, compliance, dateFormat, timezone } = this.config;
        if (!approval || !write) throw new UserError('Write access is disabled.');
        const now = Date.now();
        for (const [key, req] of this.pending) if (req.expires <= now) this.remove(key);
        if (!!review !== !!this.config.testAccountWrites) throw new UserError('Approval policy mismatch.');
        const key = this.requestKey(tool, input, binding);
        const reviewed = review ? hash(JSON.stringify(canonical(review))) : undefined;
        let req = this.pending.get(key);
        if (req && req.review !== reviewed) {
            this.remove(key);
            throw new UserError('The reviewed test target changed. Approval discarded; no write sent.');
        }
        if (!req) {
            if (this.pending.size >= 32)
                throw new UserError('Approval queue full. Wait for pending requests to expire.');
            const id = randomBytes(16).toString('hex');
            const expires = now + 300000;
            const body = JSON.stringify(
                {
                    id,
                    expires,
                    endpoint,
                    profile,
                    tool: tool.name,
                    action: tool.action,
                    effect: tool.description,
                    compliance,
                    timezone,
                    dateFormat,
                    input: canonical(input),
                    ...(review ? { testPolicy: review } : {}),
                    digest: key,
                },
                (k, v) =>
                    typeof v === 'string' &&
                    /^(data|contentBase64|base64|eppcode|secret|password|servicepassword|password2)$/i.test(k)
                        ? { sha256: hash(v), bytes: Buffer.byteLength(v) }
                        : v,
                2
            );
            writeFileSync(join(approval.directory, id + '.json'), body, { mode: 0o600, flag: 'wx' });
            req = { id, body, expires, review: reviewed };
            this.pending.set(key, req);
            const timer = setTimeout(() => {
                if (this.pending.get(key)?.id === id) this.remove(key);
            }, 300001);
            timer.unref();
        }
        const sig = join(approval.directory, req.id + '.json.sig');
        let bytes: Buffer;
        try {
            const stat = lstatSync(sig);
            if (!stat.isFile() || stat.size !== 64) throw new Error('Invalid signature file.');
            bytes = readFileSync(sig);
        } catch (err) {
            if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
                throw new UserError(
                    `Approval required: ${req.id}. No write sent. Have an operator review the pending file, then repeat the identical request within five minutes.`
                );
            }
            this.remove(key);
            throw new UserError('Invalid operator approval. No write sent.');
        }
        // All operations through removal are synchronous. A competing call cannot reuse a signature.
        this.remove(key);
        if (
            req.expires <= Date.now() ||
            bytes.length !== 64 ||
            !verify(null, Buffer.from(req.body), approval.publicKey, bytes)
        ) {
            throw new UserError('Invalid operator approval. No write sent.');
        }
    }
}
