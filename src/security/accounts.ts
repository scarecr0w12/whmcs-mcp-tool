import { UserError, type Params, type Tool } from '../types.js';
import { z } from 'zod';

// No fallback for new actions. Only calls with an unambiguous account boundary
// (plus the currency metadata needed by reports) are usable in this profile.
const bindings = new Map<string, string[]>([
    ['GetClientsDetails', ['clientid']],
    ['GetContacts', ['userid']],
    ['GetClientsProducts', ['clientid']],
    ['GetClientsDomains', ['clientid']],
    ['GetDomainExpiryReport', ['clientid']],
    ['GetInvoices', ['userid', 'clientid']],
    ['GetInvoice', ['clientid']],
    ['OverdueReport', ['userid', 'clientid']],
    ['GetCredits', ['clientid']],
    ['GetTransactions', ['clientid']],
    ['GetQuotes', ['userid']],
    ['PaymentReport', ['clientid']],
    ['GetTickets', ['clientid']],
    ['GetTicket', ['clientid']],
    ['GetUserPermissions', ['client_id']],
    ['GetOrders', ['userid']],
    ['GetCurrencies', []],
]);

// Tighten discovery as well as runtime policy. Engine.begin/before/after remain
// authoritative, including for callers which bypass MCP schema validation.
export function scopedInput(tool: Tool): z.ZodType {
    const fields = bindings.get(tool.action);
    if (!fields?.length) return tool.input;
    if (!(tool.input instanceof z.ZodObject))
        throw new UserError('Restricted tools require strict object schemas.');
    const shape: z.ZodRawShape = { ...tool.input.shape };
    const scope = fields.includes('clientid') ? 'clientid' : fields[0];
    const tightened: Record<string, z.ZodType> = { ...shape } as Record<string, z.ZodType>;
    tightened[scope] = z.int().positive().describe('Required approved client account ID, not a login ID');
    for (const alias of fields) if (alias !== scope) delete tightened[alias];
    delete tightened.all_clients;
    delete tightened.all;
    // Guest ticket searches cannot be combined with a mandatory client account.
    if (tool.action === 'GetClientsDetails' || tool.action === 'GetTickets') delete tightened.email;
    if (tool.action === 'GetTransactions') delete tightened.transid;
    if (tool.action === 'GetTicket') {
        delete tightened.ticketnum;
        tightened.ticketid = z.int().positive().describe('Internal ID from the same client’s recent ticket list');
    }
    // The engine always re-validates the original refinement rules before any dispatch.
    return z.strictObject(tightened);
}

export function parseClientIds(value: string | undefined) {
    if (value === undefined) return undefined;
    const ids = value.split(',').map((v) => v.trim());
    if (ids.length > 100 || ids.some((id) => !/^[1-9]\d*$/.test(id) || !Number.isSafeInteger(Number(id)))) {
        throw new UserError('WHMCS_ALLOWED_CLIENT_IDS requires 1–100 positive integer account IDs.');
    }
    return new Set(ids.map(Number));
}
function check(ok: unknown): asserts ok {
    if (!ok)
        throw new UserError(
            'Account scope could not be verified. Use an approved client ID and list its records first.'
        );
}
function positive(value: unknown): number {
    check(
        (typeof value === 'number' || typeof value === 'string') &&
            /^[1-9]\d*$/.test(String(value)) &&
            Number.isSafeInteger(Number(value))
    );
    return Number(value);
}

// A proof permits a narrower read, never a mutation. It is local to this process
// and short-lived; every detail response must independently confirm its owner.
export class AccountScope {
    private proofs = new Map<string, { client: number; expires: number }>();
    constructor(private ids: ReadonlySet<number>) {}
    permits(tool: Tool) {
        return !tool.write && bindings.has(tool.action);
    }
    prerequisite(action: string) {
        if (action === 'GetInvoice') return 'GetInvoices';
        if (action === 'GetTicket') return 'GetTickets';
        if (action === 'GetUserPermissions') return 'GetClientsDetails';
        return undefined;
    }
    clear() {
        this.proofs.clear();
    }
    private remember(key: string, client: number) {
        this.proofs.delete(key);
        if (this.proofs.size >= 4096) this.proofs.delete(this.proofs.keys().next().value!);
        this.proofs.set(key, { client, expires: Date.now() + 300_000 });
    }
    private confirm(key: string, client: number) {
        const proof = this.proofs.get(key);
        check(proof && proof.client === client && proof.expires > Date.now());
    }
    private account(action: string, p: Params) {
        const fields = bindings.get(action);
        check(fields);
        if (action === 'GetCurrencies') return 0;
        const values = fields.filter((key) => p[key] !== undefined).map((key) => positive(p[key]));
        const client = values[0];
        check(this.ids.has(client) && values.every((v) => v === client) && !p.all_clients && !p.all);
        return client;
    }
    begin(tool: Tool, p: Params) {
        check(this.permits(tool));
        const client = this.account(tool.action, p);
        if (tool.action === 'GetTicket') check(p.ticketid !== undefined && p.ticketnum === undefined);
        if (tool.action === 'GetTransactions') check(p.transid === undefined);
        if (tool.action === 'GetUserPermissions') this.confirm(`owner:${client}:${positive(p.user_id)}`, client);
        if (p.invoiceid !== undefined) this.confirm(`invoice:${positive(p.invoiceid)}`, client);
        if (p.ticketid !== undefined) this.confirm(`ticket:${positive(p.ticketid)}`, client);
        return client;
    }
    before(client: number, action: string, p: Params) {
        if (action === 'GetCurrencies') {
            check(Object.keys(p).length === 0);
            return;
        }
        check(this.ids.has(client));
        if (action === 'GetInvoice') {
            this.confirm(`invoice:${positive(p.invoiceid)}`, client);
            return;
        }
        if (action === 'GetTicket') {
            this.confirm(`ticket:${positive(p.ticketid)}`, client);
            return;
        }
        check(this.account(action, p) === client);
        if (action === 'GetUserPermissions') this.confirm(`owner:${client}:${positive(p.user_id)}`, client);
    }
    after(client: number, action: string, data: Params) {
        if (action === 'GetTicket' || action === 'GetInvoice') check(positive(data.userid) === client);
        if (action === 'GetClientsDetails') {
            check(positive(data.client?.id ?? data.client?.client_id) === client);
            // Only the account owner can be looked up in this profile. No user directory search.
            if (
                data.client.owner_user_id != null &&
                data.client.owner_user_id !== 0 &&
                data.client.owner_user_id !== '0'
            ) {
                const owner = positive(data.client.owner_user_id);
                this.remember(`owner:${client}:${owner}`, client);
            }
        }
        if (action === 'GetInvoices' || action === 'GetTickets') {
            const [kind, rows] =
                action === 'GetInvoices' ? ['invoice', data.invoices?.invoice] : ['ticket', data.tickets?.ticket];
            check(Array.isArray(rows));
            const ids = rows.map((row) => {
                check(positive(row.userid) === client);
                return positive(row.id);
            });
            for (const id of ids) this.remember(`${kind}:${id}`, client);
        }
    }
}
