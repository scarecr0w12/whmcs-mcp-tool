import { createHash } from 'node:crypto';
import { serialize } from 'php-serialize';
import type { Config } from '../config.js';
import { UnknownOutcome, UserError, type Params, type Tool } from '../types.js';
import type { AccountScope } from './accounts.js';
import type { Approvals } from './approval.js';
import { testOperation } from './test-profile.js';

// This path builds a new, fixed payload. It never forwards a generic admin handler's input.
type Read = (action: string, params: Params) => Promise<Params>;
type Dispatch = (params: Params) => Promise<Params>;
type Owned = { client: number; marker: string; fingerprint: string };
type Plan = { form: Params; state: string; verify: (response: Params) => Promise<Params> };
const hash = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex');
const tag = (marker: string) => `[MCP-TEST] ${marker}`;
function requireMatch(condition: unknown): asserts condition {
    if (!condition)
        throw new UserError('Test target or reviewed state could not be verified. No write authorized.');
}
function positive(v: unknown) {
    requireMatch(
        (typeof v === 'number' || typeof v === 'string') &&
            /^[1-9]\d*$/.test(String(v)) &&
            Number.isSafeInteger(Number(v))
    );
    return Number(v);
}
function checkOwner(data: Params, client: number) {
    requireMatch(positive(data.userid) === client);
    for (const field of ['clientid', 'client_id'])
        if (Object.hasOwn(data, field)) requireMatch(positive(data[field]) === client);
    if (data.client != null) {
        requireMatch(typeof data.client === 'object' && !Array.isArray(data.client));
        for (const field of ['id', 'userid', 'clientid', 'client_id'])
            if (Object.hasOwn(data.client, field)) requireMatch(positive(data.client[field]) === client);
    }
}
function zero(v: unknown) {
    return (typeof v === 'string' || typeof v === 'number') && /^0(?:\.0+)?$/.test(String(v));
}
function single(container: unknown) {
    requireMatch(
        Array.isArray(container) && container.length === 1 && container[0] && typeof container[0] === 'object'
    );
    return container[0] as Params;
}
function calendarDate(date: string, format: Config['dateFormat']) {
    const [year, month, day] = date.split('-');
    return format === 'DD/MM/YYYY'
        ? `${day}/${month}/${year}`
        : format === 'MM/DD/YYYY'
          ? `${month}/${day}/${year}`
          : date;
}
function invoiceState(data: Params, client: number, id: number, marker: string, currency: string) {
    checkOwner(data, client);
    requireMatch(positive(data.invoiceid) === id && data.status === 'Draft');
    for (const k of ['currency_code', 'currencycode']) if (data[k] != null) requireMatch(data[k] === currency);
    for (const k of ['credit', 'subtotal', 'total', 'balance', 'tax', 'tax2']) requireMatch(zero(data[k]));
    const line = single(data.items?.item);
    requireMatch(line.description === tag(marker) && zero(line.amount) && [false, '0', 0].includes(line.taxed));
    requireMatch(!line.relid || zero(line.relid));
    const rowId = positive(line.id);
    return { rowId, fingerprint: hash(data) };
}
function quoteState(row: Params, client: number, id: number, marker: string, currencyId: number) {
    requireMatch(
        positive(row.id) === id && positive(row.userid) === client && positive(row.currency) === currencyId
    );
    requireMatch(row.stage === 'Draft' && row.subject === tag(marker) && zero(row.total));
    const line = single(row.items?.item);
    requireMatch(
        line.description === tag(marker) &&
            positive(line.quantity) === 1 &&
            zero(line.unitprice) &&
            zero(line.discount) &&
            [0, '0', false].includes(line.taxable)
    );
    return hash(row);
}

export class TestWrites {
    // Only IDs verified from this process's successful create-and-read-back are eligible.
    private owned = new Map<string, Owned>();
    private dispatched = new Set<string>();
    private paused = false;
    constructor(
        private config: Config,
        private accounts: AccountScope,
        private approvals: Approvals
    ) {}
    close() {
        this.paused = true;
        this.owned.clear();
        this.dispatched.clear();
    }
    begin(tool: Tool, p: Params) {
        if (this.paused)
            throw new UserError('Test writes paused. Reconcile in WHMCS before restarting this process.');
        requireMatch(
            this.config.testAccountWrites &&
                testOperation(tool.action) === tool &&
                this.config.writes.has(tool.action)
        );
        const client = positive(p.clientid);
        requireMatch(this.config.testScope?.has(client) && this.config.clientIds?.has(client));
        if (tool.action === 'AddTicketNote') this.accounts.before(client, 'GetTicket', { ticketid: p.ticketid });
        if (tool.action === 'UpdateInvoice') {
            this.ownedRecord(`invoice:${p.invoiceid}`, p);
            this.accounts.before(client, 'GetInvoice', { invoiceid: p.invoiceid });
        }
        if (tool.action === 'DeleteQuote') this.ownedRecord(`quote:${p.quoteid}`, p);
        if (tool.action === 'UpdateClient' && p.operation === 'remove') this.ownedRecord(`marker:${client}`, p);
        requireMatch(this.dispatched.size < 512 && !this.dispatched.has(hash([tool.action, p])));
        return client;
    }
    private ownedRecord(key: string, p: Params) {
        const record = this.owned.get(key);
        requireMatch(record && record.marker === p.marker && record.client === p.clientid);
        return record;
    }
    private async plan(tool: Tool, p: Params, read: Read): Promise<Plan> {
        const client = this.begin(tool, p);
        const account = async () => {
            const data = (await read('GetClientsDetails', { clientid: client, stats: false })).client;
            requireMatch(positive(data?.id ?? data?.client_id) === client);
            if (p.currency) requireMatch(data.currency_code === p.currency);
            return data;
        };
        const profile = await account();
        requireMatch(profile.status === 'Active');
        const identity = [
            client,
            positive(profile.owner_user_id),
            profile.status,
            profile.currency,
            profile.currency_code,
        ];
        const label = tag(p.marker);
        const receipt = (extra: Params = {}) => ({ result: 'success', clientid: client, ...extra });
        const ticket = async () => {
            const data = await read('GetTicket', { ticketid: p.ticketid });
            checkOwner(data, client);
            requireMatch(positive(data.ticketid) === p.ticketid);
            return data;
        };
        const quote = async (id: number) => {
            const data = await read('GetQuotes', { userid: client, quoteid: id, limitstart: 0, limitnum: 2 });
            const rows = data.quotes?.quote;
            requireMatch(
                Array.isArray(rows) &&
                    rows.length <= 1 &&
                    String(data.totalresults) === String(rows.length) &&
                    String(data.numreturned) === String(rows.length) &&
                    String(data.startnumber) === '0'
            );
            if (!rows.length) return undefined;
            const row = single(rows);
            checkOwner(row, client);
            requireMatch(positive(row.id) === id);
            return row;
        };
        switch (tool.action) {
            case 'AddTicketNote': {
                const before = await ticket();
                return {
                    form: { ticketid: p.ticketid, message: p.message, markdown: false },
                    state: hash([identity, before]),
                    verify: async () => {
                        // AddTicketNote returns no note ID. Verify the parent, not an invented note receipt.
                        await ticket();
                        return receipt({ ticketid: p.ticketid, acknowledged: true, contentVerified: false });
                    },
                };
            }
            case 'UpdateClient': {
                const key = `marker:${client}`;
                const append = p.operation === 'append';
                requireMatch(typeof profile.notes === 'string');
                if (append) requireMatch(profile.notes === '' && !this.owned.has(key));
                else
                    requireMatch(
                        profile.notes === label && this.ownedRecord(key, p).fingerprint === hash([identity, label])
                    );
                const notes = append ? label : '';
                return {
                    form: { clientid: client, notes },
                    state: hash([identity, profile.notes]),
                    verify: async (response) => {
                        requireMatch(positive(response.clientid) === client);
                        const after = await account();
                        requireMatch(after.notes === notes && positive(after.owner_user_id) === identity[1]);
                        if (append)
                            this.owned.set(key, {
                                client,
                                marker: p.marker,
                                fingerprint: hash([identity, notes]),
                            });
                        else this.owned.delete(key);
                        return receipt({ markerOperation: p.operation });
                    },
                };
            }
            case 'CreateInvoice': {
                return {
                    form: {
                        userid: client,
                        draft: true,
                        autoapplycredit: false,
                        itemdescription1: label,
                        itemamount1: '0.00',
                        itemtaxed1: false,
                    },
                    state: hash(identity),
                    verify: async (response) => {
                        const id = positive(response.invoiceid);
                        requireMatch(!this.owned.has(`invoice:${id}`));
                        if (response.status != null) requireMatch(response.status === 'Draft');
                        // Never follow a write response's bare invoice ID. First confirm it in the owner's list.
                        const matches = await read('GetInvoices', {
                            userid: client,
                            status: 'Draft',
                            limitstart: 0,
                            limitnum: 25,
                            orderby: 'id',
                            order: 'desc',
                        });
                        requireMatch(
                            matches.invoices?.invoice?.some(
                                (row: Params) =>
                                    positive(row.id) === id &&
                                    positive(row.userid) === client &&
                                    row.status === 'Draft'
                            )
                        );
                        const resulting = await read('GetInvoice', { invoiceid: id });
                        const { fingerprint } = invoiceState(resulting, client, id, p.marker, p.currency);
                        this.owned.set(`invoice:${id}`, { client, marker: p.marker, fingerprint });
                        return receipt({ invoiceid: id, status: 'Draft' });
                    },
                };
            }
            case 'UpdateInvoice': {
                const id = p.invoiceid;
                const saved = this.ownedRecord(`invoice:${id}`, p);
                const draft = await read('GetInvoice', { invoiceid: id });
                const { rowId, fingerprint } = invoiceState(draft, client, id, p.marker, p.currency);
                requireMatch(saved.fingerprint === fingerprint);
                return {
                    form: {
                        invoiceid: id,
                        itemdescription: { [rowId]: tag(p.new_marker) },
                        itemamount: { [rowId]: '0.00' },
                        itemtaxed: { [rowId]: false },
                    },
                    state: hash([identity, fingerprint]),
                    verify: async (response) => {
                        requireMatch(positive(response.invoiceid) === id);
                        const verified = invoiceState(
                            await read('GetInvoice', { invoiceid: id }),
                            client,
                            id,
                            p.new_marker,
                            p.currency
                        );
                        requireMatch(verified.rowId === rowId);
                        this.owned.set(`invoice:${id}`, {
                            client,
                            marker: p.new_marker,
                            fingerprint: verified.fingerprint,
                        });
                        return receipt({ invoiceid: id, status: 'Draft' });
                    },
                };
            }
            case 'CreateQuote': {
                const currencyId = positive(profile.currency);
                const today = new Intl.DateTimeFormat('en-CA', {
                    timeZone: this.config.timezone,
                    year: 'numeric',
                    month: '2-digit',
                    day: '2-digit',
                }).format(new Date());
                requireMatch(p.validuntil >= today);
                const lines = [{ desc: label, qty: 1, up: '0.00', discount: '0.000', taxable: false }];
                const form = {
                    userid: client,
                    stage: 'Draft',
                    subject: label,
                    validuntil: calendarDate(p.validuntil, this.config.dateFormat),
                    lineitems: Buffer.from(serialize(lines), 'utf8').toString('base64'),
                };
                return {
                    form,
                    state: hash(identity),
                    verify: async (response) => {
                        const id = positive(response.quoteid);
                        requireMatch(!this.owned.has(`quote:${id}`));
                        const row = await quote(id);
                        requireMatch(row && row.validuntil === p.validuntil);
                        const fingerprint = quoteState(row, client, id, p.marker, currencyId);
                        this.owned.set(`quote:${id}`, { client, marker: p.marker, fingerprint });
                        return receipt({ quoteid: id, stage: 'Draft' });
                    },
                };
            }
            case 'DeleteQuote': {
                const id = p.quoteid;
                const saved = this.ownedRecord(`quote:${id}`, p);
                const row = await quote(id);
                requireMatch(row);
                const fingerprint = quoteState(row, client, id, p.marker, positive(profile.currency));
                requireMatch(saved.fingerprint === fingerprint);
                return {
                    form: { quoteid: id },
                    state: hash([identity, fingerprint]),
                    verify: async () => {
                        requireMatch((await quote(id)) === undefined);
                        this.owned.delete(`quote:${id}`);
                        return receipt({ quoteid: id, deleted: true });
                    },
                };
            }
            default:
                throw new UserError('Unsupported test operation.');
        }
    }
    async run(
        tool: Tool,
        input: Params,
        read: Read,
        dispatch: Dispatch,
        assertActive: () => void
    ): Promise<Params> {
        let plan: Plan;
        try {
            plan = await this.plan(tool, input, read);
            assertActive();
            this.begin(tool, input);
        } catch (error) {
            this.approvals.invalidate(tool, input);
            throw error;
        }
        this.approvals.consume(tool, input, undefined, {
            mode: 'test-account-v1',
            credentialMode: this.config.testReuseCredential ? 'existing-api-pair' : 'dedicated-writer',
            clientid: input.clientid,
            allowedClients: [...this.config.clientIds!].sort((a, b) => a - b),
            state: plan.state,
            formHash: hash(plan.form),
        });
        assertActive();
        this.begin(tool, input);
        this.dispatched.add(hash([tool.action, input]));
        try {
            const response = await dispatch(plan.form);
            for (const field of ['invoiceid', 'quoteid', 'ticketid']) {
                if (Object.hasOwn(response, field) && Object.hasOwn(input, field))
                    requireMatch(positive(response[field]) === input[field]);
            }
            for (const field of ['userid', 'clientid', 'client_id'])
                if (Object.hasOwn(response, field)) requireMatch(positive(response[field]) === input.clientid);
            const receipt = await plan.verify(response);
            assertActive();
            return receipt;
        } catch (error) {
            this.paused = true;
            this.approvals.close();
            if (
                error instanceof UserError &&
                !(error instanceof UnknownOutcome) &&
                error.message.startsWith('WHMCS rejected the request.')
            )
                throw new UserError(
                    'WHMCS rejected the test write. Test writes paused; reconcile before restarting.'
                );
            throw new UnknownOutcome();
        }
    }
}
