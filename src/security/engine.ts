import { createHash } from 'node:crypto';
import { lstatSync, readFileSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import type { Config } from '../config.js';
import { Approvals } from './approval.js';
import { testOperation, validateTestProfile } from './test-profile.js';
import { TestWrites } from './test-writes.js';
import { AccountScope } from './accounts.js';
import { WhmcsApiClient } from '../whmcs-client.js';
import { project } from '../client/responses.js';
import { catalog } from '../catalog/index.js';
import { writeReceipt } from '../catalog/receipts.js';
import { UnknownOutcome, UserError, type Context, type Params, type Tool } from '../types.js';

const digest = (data: string) => createHash('sha256').update(data).digest('hex');
function operatorSecret(path?: string) {
    if (!path || !isAbsolute(path))
        throw new UserError('Operator must provision an absolute service password file path.');
    const stat = lstatSync(path);
    if (!stat.isFile() || stat.size > 1024 || stat.mode & 0o077)
        throw new UserError('Service password file must be private and regular.');
    const value = readFileSync(path, 'utf8').replace(/\r?\n$/, '');
    if (value.length < 16 || /[\r\n\0]/.test(value))
        throw new UserError('Provide a strong single-line service password.');
    return value;
}

// Response field filtering alone cannot handle reflected credentials in free text.
function containsCredential(value: unknown, secrets: string[]): boolean {
    if (typeof value === 'string') return secrets.some((s) => value === s || (s.length >= 8 && value.includes(s)));
    if (!value || typeof value !== 'object') return false;
    return Object.entries(value).some(
        ([k, v]) => containsCredential(k, secrets) || containsCredential(v, secrets)
    );
}

export class Engine {
    private registry = new Map<string, Tool>();
    private actions = new Map<string, Tool>();
    private approvals: Approvals;
    private accounts?: AccountScope;
    private testWrites?: TestWrites;
    private privateValues: string[];
    private client: WhmcsApiClient;
    private busy = false;
    private closed = false;
    private emails = new Map<string, number>();
    constructor(
        private config: Config,
        tools: Tool[],
        fetcher: typeof fetch = fetch
    ) {
        validateTestProfile(config);
        if (config.clientIds) {
            if (!config.testAccountWrites && (config.write || config.approval || !config.clientIds.size))
                throw new UserError('Client-restricted mode is read-only.');
            this.accounts = new AccountScope(new Set(config.clientIds));
        }
        this.privateValues = [
            config.read.identifier,
            config.read.secret,
            config.read.accesskey,
            config.write?.identifier,
            config.write?.secret,
        ].filter((v): v is string => !!v);
        this.approvals = new Approvals(config);
        if (config.testAccountWrites && this.accounts)
            this.testWrites = new TestWrites(config, this.accounts, this.approvals);
        this.client = new WhmcsApiClient(config, fetcher);
        for (const original of tools) {
            const test = config.testAccountWrites && original.write ? testOperation(original.action) : undefined;
            if (test && test.name !== original.name) throw new UserError('Unexpected test action alias.');
            const tool = test ?? original;
            if (this.registry.has(tool.name) || (tool.write && tool.execute))
                throw new UserError('Invalid tool registration.');
            const prior = this.actions.get(tool.action);
            if (prior && (!!prior.write !== !!tool.write || !!prior.sensitive !== !!tool.sensitive))
                throw new UserError('Inconsistent action policy.');
            this.registry.set(tool.name, tool);
            this.actions.set(tool.action, tool);
        }
        for (const value of [...config.writes, ...config.sensitive, ...(config.allowed ?? [])]) {
            if (!this.actions.has(value))
                throw new UserError('Unknown action in policy; check docs/API_REFERENCE.md.');
        }
        for (const name of config.writes)
            if (!this.actions.get(name)?.write) throw new UserError('Write list must contain only write actions.');
        if (this.testWrites) {
            for (const name of config.allowed!) {
                const tool = this.actions.get(name);
                if (tool?.write && !config.writes.has(name))
                    throw new UserError('Test profile has a write outside the explicit grant list.');
            }
            for (const name of config.writes) {
                const tool = this.actions.get(name);
                if (!tool || !this.enabled(tool))
                    throw new UserError('Test profile missing a required read or sensitive grant.');
            }
        }
    }
    // Check the final projection (including resource reads) before a success is
    // audited. A malformed acknowledgement is never permission to repeat a write.
    private checkResult(tool: Tool, result: Params) {
        const output = tool.write ? writeReceipt(tool.action, !!this.testWrites) : catalog[tool.name]?.output;
        if (!output?.safeParse(result).success) {
            if (tool.write) throw new UnknownOutcome();
            throw new UserError('Result withheld: the response does not match the expected output schema.');
        }
    }
    private permitted(t: Tool): boolean {
        const c = this.config;
        if (
            this.accounts &&
            !this.accounts.permits(t) &&
            !(this.testWrites && t.write && testOperation(t.action) === t)
        )
            return false;
        if (c.allowed && !c.allowed.has(t.action)) return false;
        if (t.sensitive && !c.sensitive.has(t.action)) return false;
        if (t.action === 'ModuleChangePw' && !c.servicePasswordFile) return false;
        return !t.write || (!!c.write && !!c.approval && c.writes.has(t.action));
    }
    private readable(action: string): boolean {
        const t = this.actions.get(action);
        return !!t && !t.write && this.permitted(t);
    }
    private enabled(t: Tool) {
        const supporting = this.accounts ? this.accounts.prerequisite(t.action) : undefined;
        return (
            this.permitted(t) &&
            (!supporting || this.readable(supporting)) &&
            (t.depends ?? []).every((action) => this.readable(action))
        );
    }
    list() {
        return [...this.registry.values()].filter((t) => this.enabled(t));
    }
    close() {
        this.closed = true;
        this.approvals.close();
        this.testWrites?.close();
        this.accounts?.clear();
    }
    async invoke(name: string, raw: unknown, signal?: AbortSignal): Promise<Params> {
        const tool = this.registry.get(name);
        const started = Date.now();
        let state = 'denied';
        let acquired = false;
        try {
            if (this.closed || !tool || !this.enabled(tool))
                throw new UserError('Tool not available under this profile.');
            if (signal?.aborted) throw new UserError('Request cancelled.');
            const parsed = tool.input.safeParse(raw);
            if (!parsed.success) {
                const field = parsed.error.issues[0]?.path[0];
                const path = typeof field === 'string' && /^[a-zA-Z0-9_]{1,32}$/.test(field) ? ` at ${field}` : '';
                throw new UserError(
                    `Invalid or unexpected input${path}. Check the tool schema and required combinations.`
                );
            }
            const p = parsed.data as Params;
            const testWrite = tool.write && this.testWrites;
            const account = testWrite ? testWrite.begin(tool, p) : this.accounts?.begin(tool, p);
            const read = async (action: string, params: Params) => {
                if (signal?.aborted) throw new UserError('Request cancelled.');
                if (account !== undefined) this.accounts!.before(account, action, params);
                const data = await this.client.call(action, params, false, signal);
                if (account !== undefined) this.accounts!.after(account, action, data);
                return data;
            };
            const { dateFormat, timezone, compliance } = this.config;
            const ctx: Context = {
                dateFormat,
                timezone,
                compliance,
                read: async (action, params = {}) => {
                    if ((!tool.depends?.includes(action) && tool.action !== action) || !this.readable(action)) {
                        throw new UserError('A required read is unavailable under this profile.');
                    }
                    return read(action, params);
                },
            };
            if (testWrite) {
                if (this.busy) throw new UserError('Another test operation is in progress.');
                if (containsCredential(p, this.privateValues))
                    throw new UserError('Credentials cannot be included in a test request.');
                acquired = this.busy = true;
                const assertActive = () => {
                    if (this.closed || signal?.aborted) throw new UserError('Request cancelled.');
                    if (!this.enabled(tool)) throw new UserError('Test permission no longer available.');
                };
                state = 'preflight';
                const result = await testWrite.run(
                    tool,
                    p,
                    ctx.read,
                    async (form) => {
                        assertActive();
                        state = 'failed';
                        return this.client.call(tool.action, form, true, signal);
                    },
                    assertActive
                );
                this.checkResult(tool, result);
                state = 'success';
                return result;
            }
            let secret: string | undefined;
            let emailKey: string | undefined;
            if (tool.write) {
                if (this.busy) throw new UserError('Another write is in progress. Check its outcome first.');
                if (tool.action === 'ModuleChangePw') secret = operatorSecret(this.config.servicePasswordFile);
                if (tool.action === 'SendEmail') {
                    for (const [key, until] of this.emails) if (until <= Date.now()) this.emails.delete(key);
                    emailKey = digest(JSON.stringify(p));
                    if (this.emails.has(emailKey))
                        throw new UserError(
                            'Duplicate or uncertain email in the last 24 hours. Check delivery history.'
                        );
                }
                this.approvals.consume(tool, p, secret ? digest(secret) : undefined);
                acquired = this.busy = true;
            }
            state = 'failed';
            const prepared = tool.prepare ? await tool.prepare(p, ctx) : p;
            if (this.closed || signal?.aborted) throw new UserError('Request cancelled.');
            if (secret) prepared.servicepassword = secret;
            if (emailKey) this.emails.set(emailKey, Date.now() + 86400000);
            let result: Params;
            if (tool.execute) {
                result = await tool.execute(prepared, ctx);
                if (result?.result !== 'success') throw new UserError('Invalid composite response.');
            } else {
                const response = tool.write
                    ? await this.client.call(tool.action, prepared, true, signal)
                    : await read(tool.action, prepared);
                if (tool.verify) {
                    try {
                        await tool.verify(response, p, ctx);
                    } catch {
                        throw new UnknownOutcome();
                    }
                }
                result = project(tool.action, response, !!tool.write);
            }
            const privateValues = secret ? [...this.privateValues, secret] : this.privateValues;
            if (containsCredential(result, privateValues)) {
                if (tool.write) throw new UnknownOutcome();
                throw new UserError('Response withheld because it contained protected credentials.');
            }
            if (Buffer.byteLength(JSON.stringify(result)) > this.config.responseBytes) {
                if (tool.write) throw new UnknownOutcome();
                throw new UserError('Result exceeds output limit. Narrow the request.');
            }
            this.checkResult(tool, result);
            state = 'success';
            return result;
        } catch (error) {
            if (error instanceof UnknownOutcome) state = 'unknown';
            if (error instanceof UserError && containsCredential(error.message, this.privateValues))
                throw new UserError('Operation failed. Sensitive details withheld.');
            throw error instanceof UserError
                ? error
                : new UserError('Operation failed. Check the server configuration and WHMCS activity log.');
        } finally {
            if (acquired) this.busy = false;
            if (this.config.audit)
                console.error(
                    JSON.stringify({
                        time: new Date().toISOString(),
                        profile: this.config.profile,
                        action: tool?.action ?? 'unavailable',
                        state,
                        elapsedMs: Date.now() - started,
                    })
                );
        }
    }
}
