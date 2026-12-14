import { Decimal } from 'decimal.js';
import { serialize } from 'php-serialize';
import { z } from 'zod';
import { ledgerGateway } from './common.js';
import type { Context, Params, Tool } from '../types.js';
import { UserError } from '../types.js';

const invoiceStates = [
    'Draft',
    'Unpaid',
    'Paid',
    'Cancelled',
    'Refunded',
    'Collections',
    'Payment Pending',
] as const;
const quoteStages = ['Draft', 'Delivered', 'On Hold', 'Accepted', 'Lost', 'Dead'] as const;
const id = z.number().int().positive();
const boundedText = (max: number) =>
    z
        .string()
        .min(1)
        .max(max)
        .refine((s) => s.trim().length > 0 && !s.includes('\0'), 'Enter nonblank text without NUL characters');
const notes = z
    .string()
    .max(8000)
    .refine((s) => !s.includes('\0'), 'Notes cannot contain NUL characters');
const currency = z.string().regex(/^[A-Z]{3}$/, 'Use a three-letter uppercase currency code');
const gateway = z
    .string()
    .max(75)
    .regex(/^[a-zA-Z0-9_][a-zA-Z0-9_-]*$/, 'Use the configured gateway module name');
const transactionId = z
    .string()
    .min(1)
    .max(191)
    .refine((s) => s === s.trim() && !/[\u0000-\u001f\u007f]/.test(s), 'Use an exact, nonblank transaction ID');
const reference = z
    .string()
    .regex(/^[A-Za-z0-9][A-Za-z0-9_-]{5,63}$/, 'Use a stable 6–64 character adjustment reference');
const amountPattern = /^(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$/;
const money = z
    .union([z.number(), z.string()])
    .refine(
        (v) => amountPattern.test(String(v)),
        'Use a nonnegative decimal amount with up to two decimal places'
    );
const positiveMoney = money.refine(
    (v) => amountPattern.test(String(v)) && new Decimal(v).gt(0),
    'Amount must be greater than zero'
);
function noMoreThan(a: string | number, b: string | number): boolean {
    // Invalid formats are reported by the field schema; refinements must not throw on them.
    return !amountPattern.test(String(a)) || !amountPattern.test(String(b)) || new Decimal(a).lte(b);
}
const ratePattern = /^(?:0|[1-9]\d{0,2})(?:\.\d{1,3})?$/;
const rate = z
    .union([z.number(), z.string()])
    .refine(
        (v) => ratePattern.test(String(v)) && new Decimal(v).lte(100),
        'Use a tax percentage between 0 and 100 with up to three decimal places'
    );
const offset = z.number().int().min(0).max(1_000_000);
const pagination = { limitstart: offset.optional(), limitnum: z.number().int().min(1).max(100).optional() };

function validDate(value: string): boolean {
    if (!/^[1-9]\d{3}-\d{2}-\d{2}$/.test(value)) return false;
    const d = new Date(`${value}T00:00:00Z`);
    return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === value;
}
const date = z.string().refine(validDate, 'Use a real calendar date in YYYY-MM-DD format');
const timestamp = z
    .string()
    .refine(
        (s) => /^\d{4}-\d{2}-\d{2} (?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d$/.test(s) && validDate(s.slice(0, 10)),
        'Use a valid YYYY-MM-DD HH:mm:ss timestamp in the WHMCS installation timezone'
    );
const invoiceLine = z.strictObject({ description: boundedText(2000), amount: money, taxed: z.boolean() });
const invoiceTerms = {
    lineitems: z.array(invoiceLine).min(1).max(50),
    expected_total: money,
    expected_tax: money,
    expected_tax2: money,
};
const identifiedLine = invoiceLine.extend({ id });
const draftEdit = z
    .strictObject({
        before: z.strictObject({ ...invoiceTerms, lineitems: z.array(identifiedLine).min(1).max(50) }),
        after: z.strictObject({
            ...invoiceTerms,
            lineitems: z
                .array(invoiceLine.extend({ id: id.optional() }))
                .min(1)
                .max(50),
        }),
        delete_ids: z.array(id).max(50),
    })
    .refine((edit) => {
        const before = new Set(edit.before.lineitems.map((line) => line.id));
        const keep = edit.after.lineitems.flatMap((line) => (line.id === undefined ? [] : [line.id]));
        const all = [...keep, ...edit.delete_ids];
        return (
            before.size === edit.before.lineitems.length &&
            all.length === before.size &&
            new Set(all).size === before.size &&
            all.every((k) => before.has(k))
        );
    }, 'Retain or explicitly delete every existing line ID exactly once. Omit id only for new lines.');

const quoteLine = z.strictObject({
    description: boundedText(2000),
    quantity: z.number().int().min(1).max(10000),
    unitprice: money,
    discount: rate,
    taxable: z.boolean(),
});
const quoteTerms = {
    subject: boundedText(255),
    validuntil: date,
    lineitems: z.array(quoteLine).min(1).max(50),
    expected_total: money,
    proposal: notes.optional(),
    customernotes: notes.optional(),
};
const clientScope = { userid: id.optional(), clientid: id.optional(), all_clients: z.literal(true).optional() };
function validScope(p: Params): boolean {
    if (p.userid !== undefined && p.clientid !== undefined && p.userid !== p.clientid) return false;
    return ((p.userid ?? p.clientid) !== undefined) !== (p.all_clients === true);
}
const scopeMessage =
    'Give userid or clientid (matching if both), or explicitly set all_clients:true, not both scopes';
const writeScope = { invoiceid: id, clientid: id, currency, expected_balance: positiveMoney };

function fail(message: string): never {
    throw new UserError(message);
}
const unconfirmed =
    'WHMCS did not confirm the expected billing change. Do not repeat it; reconcile the record in WHMCS first.';
const paymentUnconfirmed =
    'Payment outcome is not verified. Do not replay it; look up the same transaction ID and reconcile the invoice and gateway record.';
function requireCheck(condition: unknown, message: string): asserts condition {
    if (!condition) fail(message);
}
function record(value: unknown): value is Params {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}
function scalars(data: Params, keys: string): Params {
    return Object.fromEntries(
        keys.split(' ').flatMap((key) => {
            const v = data[key];
            return typeof v === 'string' || typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v))
                ? [[key, v]]
                : [];
        })
    );
}
function integer(value: unknown): number | undefined {
    if (typeof value !== 'number' && !(typeof value === 'string' && /^(?:0|[1-9]\d*)$/.test(value)))
        return undefined;
    const number = Number(value);
    return Number.isSafeInteger(number) && number >= 0 ? number : undefined;
}
function decimal(value: unknown, message: string, signed = false): Decimal {
    requireCheck(typeof value === 'number' || typeof value === 'string', message);
    const text = String(value);
    requireCheck(amountPattern.test(signed && text.startsWith('-') ? text.slice(1) : text), message);
    return new Decimal(text);
}
function percentage(value: unknown, message: string): Decimal {
    requireCheck(
        (typeof value === 'number' || typeof value === 'string') && ratePattern.test(String(value)),
        message
    );
    const result = new Decimal(value);
    requireCheck(result.lte(100), message);
    return result;
}
function flag(value: unknown): boolean | undefined {
    if (value === true || value === 1 || value === '1' || value === 'true') return true;
    if (value === false || value === 0 || value === '0' || value === 'false') return false;
    return undefined;
}

// WHMCS's examples use collections nested under a singular key. Two references also show bracketed keys.
function rows(
    data: Params,
    plural: string,
    singular: string,
    message: string,
    empty = false,
    flat = false
): Params[] {
    const container = data[plural];
    if (flat && container === undefined) {
        const fields = new Map<number, Params>();
        const pattern = new RegExp(`^${plural}\\[${singular}\\]\\[(0|[1-9]\\d*)\\]\\[([a-z_]+)\\]$`);
        for (const [k, value] of Object.entries(data)) {
            const match = k.match(pattern);
            if (!match) continue;
            const index = integer(match[1]);
            requireCheck(index !== undefined, message);
            const row: Params = fields.get(index) ?? Object.create(null);
            row[match[2]] = value;
            fields.set(index, row);
        }
        if (fields.size) {
            const entries = [...fields].sort(([a], [b]) => a - b);
            requireCheck(
                entries.every(([index], i) => index === i),
                message
            );
            return entries.map(([, row]) => row);
        }
    }
    const values = record(container) ? container[singular] : container;
    if (empty && (values === undefined || values === null || values === '')) return [];
    requireCheck(Array.isArray(values) && values.every(record), message);
    return values;
}
function page(data: Params, plural: string, singular: string, start: number, message: string, max?: number) {
    const total = integer(data.totalresults);
    const count = integer(data.numreturned);
    requireCheck(total !== undefined && count !== undefined && integer(data.startnumber) === start, message);
    requireCheck((count === 0 || start + count <= total) && (max === undefined || count <= max), message);
    const entries = rows(data, plural, singular, message, count === 0);
    requireCheck(entries.length === count, message);
    return { total, count, entries };
}
const invoiceReadError = 'Cannot verify the requested invoice, owner, or status.';
const ownerError = 'WHMCS did not return the requested client or a verifiable currency.';
const invoicePageError = 'WHMCS returned invalid invoice paging or a row outside the requested client scope.';
const quoteReadError = 'Cannot verify the requested quote, owner, or stage.';
const transactionReadError = 'WHMCS returned invalid transaction metadata or a row outside the requested scope.';
const creditReadError = 'WHMCS did not return a verifiable credit history for the requested client.';

async function client(ctx: Context, clientid: number, expectedCurrency?: string, message = ownerError) {
    const data = await ctx.read('GetClientsDetails', { clientid, stats: false });
    const row = data.client;
    requireCheck(record(row), message);
    const ids = [row.client_id, row.userid, row.id].filter((v) => v !== undefined);
    requireCheck(ids.length > 0 && ids.every((v) => integer(v) === clientid), message);
    requireCheck(
        currency.safeParse(row.currency_code).success &&
            (expectedCurrency === undefined || row.currency_code === expectedCurrency),
        message
    );
    return { row, code: row.currency_code as string, currencyid: integer(row.currency) };
}
async function invoice(ctx: Context, invoiceid: number, userid?: number, message = invoiceReadError) {
    const data = await ctx.read('GetInvoice', { invoiceid });
    const owner = integer(data.userid);
    requireCheck(
        integer(data.invoiceid) === invoiceid &&
            owner !== undefined &&
            owner > 0 &&
            (userid === undefined || owner === userid) &&
            invoiceStates.some((s) => s === data.status),
        message
    );
    return { data, owner };
}
function matchingInvoiceCurrency(data: Params, expected: string, message: string) {
    const codes = [data.currencycode, data.currency_code].filter((v) => v !== undefined);
    requireCheck(
        codes.every((v) => v === expected),
        message
    );
}
function reportedCurrency(data: Params, message: string): string | undefined {
    const code = data.currencycode ?? data.currency_code;
    if (code === undefined) return undefined;
    requireCheck(currency.safeParse(code).success, message);
    matchingInvoiceCurrency(data, code, message);
    return code;
}
async function invoiceAccount(ctx: Context, p: Params, message = invoiceReadError) {
    const current = await invoice(ctx, p.invoiceid, p.clientid, message);
    matchingInvoiceCurrency(current.data, p.currency, message);
    const account = await client(ctx, p.clientid, p.currency, message);
    return { ...current, account };
}
async function configuredGateway(ctx: Context, module: string) {
    const response = await ctx.read('GetPaymentMethods');
    const message = 'The requested payment gateway could not be verified as active in WHMCS.';
    const total = integer(response.totalresults);
    const entries = rows(response, 'paymentmethods', 'paymentmethod', message, total === 0);
    requireCheck(total === entries.length && entries.some((row) => row.module === module), message);
}
function today(timezone: string): string {
    const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: timezone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
    }).formatToParts();
    const get = (type: string) => parts.find((p) => p.type === type)?.value;
    return `${get('year')}-${get('month')}-${get('day')}`;
}
function localDate(iso: string, format: Context['dateFormat']): string {
    const [y, m, d] = iso.split('-');
    return format === 'DD/MM/YYYY' ? `${d}/${m}/${y}` : format === 'MM/DD/YYYY' ? `${m}/${d}/${y}` : iso;
}
function sameLines(actual: unknown[][], expected: unknown[][]): boolean {
    const keys = (entries: unknown[][]) => entries.map((line) => JSON.stringify(line)).sort();
    return JSON.stringify(keys(actual)) === JSON.stringify(keys(expected));
}
function verifyInvoiceTerms(data: Params, p: Params, message: string) {
    const items = rows(data, 'items', 'item', message);
    const actual = items.map((row) => [row.description, decimal(row.amount, message).toFixed(2), flag(row.taxed)]);
    const expected = p.lineitems.map((row: z.infer<typeof invoiceLine>) => [
        row.description,
        new Decimal(row.amount).toFixed(2),
        row.taxed,
    ]);
    requireCheck(sameLines(actual, expected), message);
    requireCheck(
        decimal(data.tax, message).eq(p.expected_tax) &&
            decimal(data.tax2, message).eq(p.expected_tax2) &&
            decimal(data.total, message).eq(p.expected_total),
        message
    );
    for (const key of ['taxrate', 'taxrate2']) {
        if (p[key] !== undefined) requireCheck(percentage(data[key], message).eq(p[key]), message);
    }
}

/** Match amounts to their *specific* WHMCS line IDs, not just the unordered set of terms. */
function verifyDraft(data: Params, terms: Params, deleted: number[], message: string) {
    requireCheck(data.status === 'Draft' && decimal(data.credit, message).isZero(), message);
    verifyInvoiceTerms(data, terms, message);
    const actual = rows(data, 'items', 'item', message);
    const seen = new Set<number>();
    for (const line of actual) {
        const lineId = integer(line.id);
        requireCheck(lineId && !seen.has(lineId) && !deleted.includes(lineId), message);
        seen.add(lineId);
    }
    for (const line of terms.lineitems) {
        if (line.id === undefined) continue;
        const current = actual.find((row) => integer(row.id) === line.id);
        requireCheck(
            current &&
                current.description === line.description &&
                decimal(current.amount, message).eq(line.amount) &&
                flag(current.taxed) === line.taxed,
            message
        );
    }
}
function draftRequest(invoiceid: number, edit: z.infer<typeof draftEdit>): Params {
    const output: Params = { invoiceid };
    if (edit.delete_ids.length) output.deletelineids = edit.delete_ids;
    let inserted = 0;
    for (const line of edit.after.lineitems) {
        const prefix = line.id === undefined ? 'newitem' : 'item';
        const key = line.id ?? inserted++;
        for (const [suffix, value] of Object.entries({
            description: line.description,
            amount: new Decimal(line.amount).toFixed(2),
            taxed: line.taxed,
        })) {
            const name = prefix + suffix;
            output[name] ??= {};
            output[name][key] = value;
        }
    }
    return output;
}

const invoiceTools: Tool[] = [
    {
        name: 'get_invoices',
        action: 'GetInvoices',
        sensitive: true,
        description:
            'List one bounded page of invoices for an explicit client (userid or clientid) or for an explicitly requested global listing.',
        input: z
            .strictObject({
                ...pagination,
                ...clientScope,
                status: z.enum([...invoiceStates, 'Overdue']).optional(),
                orderby: z.enum(['id', 'invoicenumber', 'date', 'duedate', 'total', 'status']).optional(),
                order: z.enum(['asc', 'desc']).optional(),
            })
            .refine(validScope, scopeMessage),
        async execute(p, ctx) {
            const { all_clients: _all, clientid, userid: requested, ...params } = p;
            const userid = requested ?? clientid;
            const data = await ctx.read('GetInvoices', { ...params, ...(userid !== undefined ? { userid } : {}) });
            const { total, count, entries } = page(
                data,
                'invoices',
                'invoice',
                p.limitstart ?? 0,
                invoicePageError,
                p.limitnum ?? 25
            );
            requireCheck(
                entries.every(
                    (row) =>
                        (integer(row.userid) ?? 0) > 0 &&
                        (integer(row.id) ?? 0) > 0 &&
                        (userid === undefined || integer(row.userid) === userid)
                ),
                invoicePageError
            );
            return {
                result: 'success',
                totalresults: total,
                startnumber: p.limitstart ?? 0,
                numreturned: count,
                invoices: {
                    invoice: entries.map((row) =>
                        scalars(
                            row,
                            'id userid invoicenum date duedate datepaid subtotal tax tax2 credit total balance status paymentmethod currencycode'
                        )
                    ),
                },
            };
        },
    },
    {
        name: 'get_invoice',
        action: 'GetInvoice',
        sensitive: true,
        depends: ['GetClientsDetails'],
        description:
            'Read an invoice by ID; optionally assert its client ID. Use balance, not total, to assess amounts still due.',
        input: z.strictObject({ invoiceid: id, clientid: id.optional() }),
        async execute(p, ctx) {
            const { data, owner } = await invoice(ctx, p.invoiceid, p.clientid);
            const code = reportedCurrency(data, invoiceReadError) ?? (await client(ctx, owner)).code;
            return {
                result: 'success',
                ...scalars(
                    data,
                    'invoiceid invoicenum userid date duedate datepaid status paymentmethod subtotal credit tax tax2 total balance taxrate taxrate2'
                ),
                currencycode: code,
                items: {
                    item: rows(data, 'items', 'item', invoiceReadError, true).map((row) =>
                        scalars(row, 'id type relid description amount taxed')
                    ),
                },
                untrustedContent: true,
            };
        },
    },
    {
        name: 'create_invoice',
        action: 'CreateInvoice',
        write: true,
        depends: ['GetClientsDetails', 'GetInvoice', 'GetPaymentMethods'],
        description:
            'Create and verify a draft invoice only. Confirm line items, currency, tax amounts and total; this tool never publishes, emails, or applies account credit.',
        input: z
            .strictObject({
                userid: id,
                currency,
                ...invoiceTerms,
                draft: z.literal(true).optional(),
                status: z.literal('Draft').optional(),
                sendinvoice: z.literal(false).optional(),
                autoapplycredit: z.literal(false).optional(),
                paymentmethod: gateway.optional(),
                taxrate: rate.optional(),
                taxrate2: rate.optional(),
                date: date.optional(),
                duedate: date.optional(),
                notes: notes.optional(),
            })
            .refine((p) => !p.date || !p.duedate || p.duedate >= p.date, 'Due date cannot precede invoice date'),
        async prepare(p, ctx) {
            await client(ctx, p.userid, p.currency);
            if (p.paymentmethod) await configuredGateway(ctx, p.paymentmethod);
            const out: Params = { userid: p.userid, draft: true, autoapplycredit: false };
            for (const key of ['paymentmethod', 'date', 'duedate', 'notes'])
                if (p[key] !== undefined) out[key] = p[key];
            for (const key of ['taxrate', 'taxrate2'])
                if (p[key] !== undefined) out[key] = new Decimal(p[key]).toFixed(3);
            p.lineitems.forEach((line: z.infer<typeof invoiceLine>, i: number) => {
                out[`itemdescription${i + 1}`] = line.description;
                out[`itemamount${i + 1}`] = new Decimal(line.amount).toFixed(2);
                out[`itemtaxed${i + 1}`] = line.taxed ? 1 : 0;
            });
            return out;
        },
        async verify(result, p, ctx) {
            const invoiceid = integer(result.invoiceid);
            requireCheck(invoiceid && result.status === 'Draft', unconfirmed);
            const { data } = await invoiceAccount(
                ctx,
                { invoiceid, clientid: p.userid, currency: p.currency },
                unconfirmed
            );
            requireCheck(data.status === 'Draft', unconfirmed);
            verifyInvoiceTerms(data, p, unconfirmed);
            requireCheck(decimal(data.credit, unconfirmed).eq(0), unconfirmed);
            for (const key of ['date', 'duedate', 'paymentmethod', 'notes']) {
                if (p[key] !== undefined) requireCheck(data[key] === p[key], unconfirmed);
            }
        },
    },
    {
        name: 'update_invoice',
        action: 'UpdateInvoice',
        write: true,
        depends: ['GetInvoice', 'GetClientsDetails', 'GetPaymentMethods'],
        description:
            'Update metadata, edit reviewed draft lines, change an eligible status or publish a verified draft. Line edits never publish. No marking paid, refunding or cancelling.',
        input: z
            .strictObject({
                invoiceid: id,
                clientid: id,
                currency,
                status: z.enum(['Unpaid', 'Collections', 'Payment Pending']).optional(),
                paymentmethod: gateway.optional(),
                date: date.optional(),
                duedate: date.optional(),
                notes: notes.optional(),
                publish: z.literal(true).optional(),
                publishandsendemail: z.literal(true).optional(),
                expected: z.strictObject(invoiceTerms).optional(),
                draft_edit: draftEdit.optional(),
            })
            .refine((p) => {
                const changes = [p.paymentmethod, p.date, p.duedate, p.notes].some((v) => v !== undefined);
                const publishing = Boolean(p.publish || p.publishandsendemail);
                if (p.draft_edit)
                    return !changes && !publishing && p.status === undefined && p.expected === undefined;
                if (publishing)
                    return (
                        !changes &&
                        p.status === undefined &&
                        Boolean(p.expected) &&
                        !(p.publish && p.publishandsendemail)
                    );
                if (p.expected !== undefined) return false;
                return p.status !== undefined ? !changes : changes;
            }, 'Choose one: metadata, draft lines, a standalone status change, or publication with reviewed terms'),
        async prepare(p, ctx) {
            const { data } = await invoiceAccount(ctx, p);
            if (p.draft_edit) {
                verifyDraft(
                    data,
                    p.draft_edit.before,
                    [],
                    'Draft line IDs, contents, taxes, credit or total changed. Review again.'
                );
                return draftRequest(p.invoiceid, p.draft_edit);
            }
            if (p.publish || p.publishandsendemail) {
                requireCheck(data.status === 'Draft', 'Only a verified draft invoice can be published.');
                verifyInvoiceTerms(
                    data,
                    p.expected,
                    'The draft no longer matches the reviewed line items, taxes, or total.'
                );
                requireCheck(
                    decimal(data.credit, invoiceReadError).eq(0),
                    'The draft already has credit applied; review it in WHMCS before publishing.'
                );
                return {
                    invoiceid: p.invoiceid,
                    ...(p.publishandsendemail ? { publishandsendemail: true } : { publish: true }),
                };
            }
            if (p.status !== undefined) {
                requireCheck(
                    (data.status === 'Unpaid' && ['Collections', 'Payment Pending'].includes(p.status)) ||
                        (ctx.compliance !== 'full' && data.status === 'Collections' && p.status === 'Unpaid'),
                    'Review this transition in WHMCS. Do not release pending payments through a status edit.'
                );
                return { invoiceid: p.invoiceid, status: p.status };
            }
            requireCheck(
                data.status === 'Draft' || data.status === 'Unpaid',
                'Metadata changes are limited to drafts and Unpaid invoices; review other states in WHMCS.'
            );
            requireCheck(
                data.status === 'Draft' ||
                    ctx.compliance !== 'full' ||
                    (p.date === undefined && p.notes === undefined),
                'Published invoice date and notes are protected by this policy. Review the original in WHMCS and use the approved reissue or adjustment workflow.'
            );
            if (p.date !== undefined || p.duedate !== undefined) {
                const issued = p.date ?? data.date;
                const due = p.duedate ?? data.duedate;
                requireCheck(
                    typeof issued === 'string' &&
                        validDate(issued) &&
                        typeof due === 'string' &&
                        validDate(due) &&
                        issued <= due,
                    'Cannot confirm a due date on or after the invoice date.'
                );
            }
            if (p.paymentmethod) await configuredGateway(ctx, p.paymentmethod);
            const out: Params = { invoiceid: p.invoiceid };
            for (const key of ['paymentmethod', 'date', 'duedate', 'notes'])
                if (p[key] !== undefined) out[key] = p[key];
            return out;
        },
        async verify(result, p, ctx) {
            requireCheck(integer(result.invoiceid) === p.invoiceid, unconfirmed);
            const { data } = await invoiceAccount(ctx, p, unconfirmed);
            if (p.draft_edit) {
                verifyDraft(data, p.draft_edit.after, p.draft_edit.delete_ids, unconfirmed);
                return;
            }
            if (p.publish || p.publishandsendemail) {
                requireCheck(data.status === 'Unpaid', unconfirmed);
                verifyInvoiceTerms(data, p.expected, unconfirmed);
            }
            for (const key of ['status', 'paymentmethod', 'date', 'duedate', 'notes']) {
                if (p[key] !== undefined) requireCheck(data[key] === p[key], unconfirmed);
            }
        },
    },
];

async function transactionPage(ctx: Context, filter: Params, message = transactionReadError) {
    const data = await ctx.read('GetTransactions', filter);
    const response = page(data, 'transactions', 'transaction', 0, message);
    requireCheck(
        response.entries.every(
            (row) =>
                (filter.invoiceid === undefined || integer(row.invoiceid) === filter.invoiceid) &&
                (filter.clientid === undefined || integer(row.userid) === filter.clientid) &&
                (filter.transid === undefined || row.transid === filter.transid)
        ),
        message
    );
    return response;
}
async function creditLog(ctx: Context, clientid: number, message = creditReadError) {
    const data = await ctx.read('GetCredits', { clientid });
    const total = integer(data.totalresults);
    const entries = rows(data, 'credits', 'credit', message, total === 0, true);
    requireCheck(integer(data.clientid) === clientid && total === entries.length, message);
    const ids = new Set<number>();
    for (const row of entries) {
        const rowid = integer(row.id);
        requireCheck(
            rowid &&
                !ids.has(rowid) &&
                typeof row.date === 'string' &&
                validDate(row.date) &&
                (row.clientid === undefined || integer(row.clientid) === clientid) &&
                (row.userid === undefined || integer(row.userid) === clientid),
            message
        );
        decimal(row.amount, message, true);
        ids.add(rowid);
    }
    return entries;
}
function balanceForPayment(data: Params, expected: unknown) {
    const message =
        'Invoice must still be Unpaid with the reviewed positive balance. Pending payments must be reconciled in WHMCS before recording another payment or credit.';
    const balance = decimal(data.balance, message);
    requireCheck(data.status === 'Unpaid' && balance.gt(0) && balance.eq(decimal(expected, message)), message);
    return balance;
}
function verifySettledBalance(data: Params, expectedBalance: Decimal, message: string) {
    requireCheck(
        decimal(data.balance, message).eq(expectedBalance) &&
            data.status === (expectedBalance.isZero() ? 'Paid' : 'Unpaid'),
        message
    );
}
function adjustmentPrefix(p: Params) {
    return `[MCP:${p.reference}] `;
}
function signedAdjustment(p: Params) {
    const requested = new Decimal(p.amount);
    return p.type === 'remove' ? requested.negated() : requested;
}

const paymentAndCreditTools: Tool[] = [
    {
        name: 'get_transactions',
        action: 'GetTransactions',
        sensitive: true,
        description:
            'Reconcile transactions by exact transaction ID, invoice, or client. A null gateway means no module was recorded. Check coverage; no upstream date or paging filters.',
        input: z
            .strictObject({ invoiceid: id.optional(), clientid: id.optional(), transid: transactionId.optional() })
            .refine(
                (p) => p.invoiceid !== undefined || p.clientid !== undefined || p.transid !== undefined,
                'Give an invoice ID, client ID, or exact transaction ID'
            ),
        async execute(p, ctx) {
            const response = await transactionPage(ctx, p);
            // Check the entire upstream page, not just the first 100 projected rows.
            const seen = new Set<number>();
            for (const row of response.entries) {
                const recordId = integer(row.id);
                requireCheck(recordId && !seen.has(recordId), transactionReadError);
                seen.add(recordId);
            }
            const entries = response.entries.slice(0, 100).map((row) => {
                const rowid = integer(row.id);
                const userid = integer(row.userid);
                const invoiceid = integer(row.invoiceid);
                const currencyid = integer(row.currency);
                const refundid = integer(row.refundid);
                requireCheck(
                    rowid &&
                        userid !== undefined &&
                        invoiceid !== undefined &&
                        currencyid !== undefined &&
                        refundid !== undefined &&
                        timestamp.safeParse(row.date).success,
                    transactionReadError
                );
                return {
                    id: rowid,
                    userid,
                    invoiceid,
                    currency: currencyid,
                    gateway: ledgerGateway(row.gateway),
                    date: row.date,
                    refundid,
                    amountin: decimal(row.amountin, transactionReadError, true).toFixed(2),
                    amountout: decimal(row.amountout, transactionReadError, true).toFixed(2),
                    fees: decimal(row.fees, transactionReadError, true).toFixed(2),
                    ...(p.transid === undefined ? {} : { transid: p.transid }),
                };
            });
            return {
                result: 'success',
                totalresults: response.total,
                startnumber: 0,
                numreturned: entries.length,
                transactions: { transaction: entries },
                coverage: {
                    returned: entries.length,
                    upstreamReturned: response.count,
                    upstreamTotal: response.total,
                    completeForFilter: entries.length === response.total,
                    dateRangeSupported: false,
                },
            };
        },
    },
    {
        name: 'add_payment',
        action: 'AddInvoicePayment',
        write: true,
        depends: ['GetInvoice', 'GetClientsDetails', 'GetPaymentMethods', 'GetTransactions'],
        description:
            'Record an already-received payment without charging a card. Check exact transaction ID, configured gateway, client, currency, current balance and timestamp; verify the ledger and balance after recording.',
        input: z
            .strictObject({
                ...writeScope,
                transid: transactionId,
                gateway,
                date: timestamp,
                amount: positiveMoney.optional(),
                full_payment: z.literal(true).optional(),
                fees: money.optional(),
                noemail: z.boolean().optional(),
            })
            .refine(
                (p) => (p.amount !== undefined) !== (p.full_payment === true),
                'Give an amount or explicitly set full_payment:true, not both'
            )
            .refine(
                (p) => p.fees === undefined || noMoreThan(p.fees, p.amount ?? p.expected_balance),
                'Transaction fees cannot exceed the payment amount'
            ),
        async prepare(p, ctx) {
            // A transid-only query catches duplicates on *other* invoices/accounts too.
            const existing = await transactionPage(ctx, { transid: p.transid }, paymentUnconfirmed);
            requireCheck(
                existing.total === 0 && existing.count === 0,
                'This transaction ID already exists in WHMCS. No payment was submitted; reconcile the existing entry rather than replaying it.'
            );
            await configuredGateway(ctx, p.gateway);
            const { data } = await invoiceAccount(ctx, p);
            const balance = balanceForPayment(data, p.expected_balance);
            const amount = p.full_payment ? balance : new Decimal(p.amount);
            requireCheck(
                amount.lte(balance),
                'Payment exceeds the reviewed invoice balance. Review overpayments separately in WHMCS.'
            );
            // Send even for full payment: omission delegates the choice to a potentially changed invoice.
            return {
                invoiceid: p.invoiceid,
                transid: p.transid,
                gateway: p.gateway,
                date: p.date,
                amount: amount.toFixed(2),
                fees: new Decimal(p.fees ?? 0).toFixed(2),
                noemail: p.noemail ?? true,
            };
        },
        async verify(_result, p, ctx) {
            const amount = new Decimal(p.amount ?? p.expected_balance);
            const response = await transactionPage(ctx, { transid: p.transid }, paymentUnconfirmed);
            requireCheck(response.total === 1 && response.count === 1, paymentUnconfirmed);
            const row = response.entries[0];
            requireCheck(
                (integer(row.id) ?? 0) > 0 &&
                    integer(row.userid) === p.clientid &&
                    integer(row.invoiceid) === p.invoiceid &&
                    row.gateway === p.gateway &&
                    row.date === p.date &&
                    integer(row.refundid) === 0 &&
                    decimal(row.amountin, paymentUnconfirmed).eq(amount) &&
                    decimal(row.amountout, paymentUnconfirmed).isZero() &&
                    decimal(row.fees, paymentUnconfirmed).eq(p.fees ?? 0),
                paymentUnconfirmed
            );
            const { data, account } = await invoiceAccount(ctx, p, paymentUnconfirmed);
            const recordedCurrency = integer(row.currency);
            // A zero currency identifies the invoice/account currency in WHMCS's documented example.
            requireCheck(
                recordedCurrency === 0 ||
                    (recordedCurrency !== undefined && recordedCurrency === account.currencyid),
                paymentUnconfirmed
            );
            verifySettledBalance(data, new Decimal(p.expected_balance).minus(amount), paymentUnconfirmed);
        },
    },
    {
        name: 'apply_credit',
        action: 'ApplyCredit',
        write: true,
        depends: ['GetInvoice', 'GetClientsDetails'],
        description:
            'Apply an explicit amount from a reviewed account credit balance to an Unpaid invoice. May generate a credit note; this is not a cash payment.',
        input: z
            .strictObject({
                ...writeScope,
                expected_credit: positiveMoney,
                amount: positiveMoney,
                noemail: z.boolean().optional(),
            })
            .refine(
                (p) => noMoreThan(p.amount, p.expected_balance) && noMoreThan(p.amount, p.expected_credit),
                'Credit amount cannot exceed the reviewed invoice balance or account credit'
            ),
        async prepare(p, ctx) {
            const { data, account } = await invoiceAccount(ctx, p);
            balanceForPayment(data, p.expected_balance);
            const message = 'The account credit no longer matches the reviewed available amount.';
            requireCheck(decimal(account.row.credit, message).eq(p.expected_credit), message);
            return {
                invoiceid: p.invoiceid,
                amount: new Decimal(p.amount).toFixed(2),
                noemail: p.noemail ?? true,
            };
        },
        async verify(result, p, ctx) {
            const remaining = new Decimal(p.expected_balance).minus(p.amount);
            requireCheck(
                integer(result.invoiceid) === p.invoiceid &&
                    decimal(result.amount, unconfirmed).eq(p.amount) &&
                    flag(result.invoicepaid) === remaining.isZero(),
                unconfirmed
            );
            const { data, account } = await invoiceAccount(ctx, p, unconfirmed);
            verifySettledBalance(data, remaining, unconfirmed);
            requireCheck(
                decimal(account.row.credit, unconfirmed).eq(new Decimal(p.expected_credit).minus(p.amount)),
                unconfirmed
            );
        },
    },
    {
        name: 'get_credits',
        action: 'GetCredits',
        sensitive: true,
        depends: ['GetClientsDetails'],
        description:
            'Get current account credit and a bounded newest-first account credit history, without staff justification text. Not an invoice credit/debit note ledger.',
        input: z.strictObject({ clientid: id, limitnum: z.number().int().min(1).max(100).optional() }),
        async execute(p, ctx) {
            const account = await client(ctx, p.clientid);
            const entries = await creditLog(ctx, p.clientid);
            const selected = entries
                .sort((a, b) => b.date.localeCompare(a.date) || Number(b.id) - Number(a.id))
                .slice(0, p.limitnum ?? 25);
            return {
                result: 'success',
                clientid: p.clientid,
                currency: account.code,
                credit: decimal(account.row.credit, creditReadError, true).toFixed(2),
                totalresults: entries.length,
                numreturned: selected.length,
                credits: {
                    credit: selected.map((row) => {
                        const relid = integer(row.relid);
                        requireCheck(relid !== undefined, creditReadError);
                        return {
                            id: Number(row.id),
                            date: row.date,
                            amount: decimal(row.amount, creditReadError, true).toFixed(2),
                            relid,
                        };
                    }),
                },
                coverage: {
                    returned: selected.length,
                    upstreamTotal: entries.length,
                    complete: selected.length === entries.length,
                },
            };
        },
    },
    {
        name: 'add_credit',
        action: 'AddCredit',
        write: true,
        depends: ['GetClientsDetails', 'GetCredits'],
        description:
            'Add or remove account credit with a staff-only justification and unique adjustment reference. This does not charge a card, apply credit to an invoice, or issue a credit note.',
        input: z
            .strictObject({
                clientid: id,
                currency,
                type: z.enum(['add', 'remove']),
                amount: positiveMoney,
                expected_credit: money,
                reference,
                description: boundedText(500),
                date: date.optional(),
            })
            .refine(
                (p) => p.type !== 'remove' || noMoreThan(p.amount, p.expected_credit),
                'Cannot remove more than the reviewed credit balance'
            ),
        async prepare(p, ctx) {
            const log = await creditLog(ctx, p.clientid);
            const prefix = adjustmentPrefix(p);
            requireCheck(
                log.every((row) => typeof row.description === 'string'),
                creditReadError
            );
            requireCheck(
                !log.some((row) => row.description.startsWith(prefix)),
                'This adjustment reference already exists in WHMCS. No change was submitted; reconcile the existing credit record.'
            );
            const account = await client(ctx, p.clientid, p.currency);
            const message = 'The account credit no longer matches the reviewed balance.';
            requireCheck(decimal(account.row.credit, message).eq(p.expected_credit), message);
            return {
                clientid: p.clientid,
                type: p.type,
                amount: new Decimal(p.amount).toFixed(2),
                description: prefix + p.description,
                ...(p.date ? { date: p.date } : {}),
            };
        },
        async verify(result, p, ctx) {
            const expected = new Decimal(p.expected_credit).plus(signedAdjustment(p));
            requireCheck(decimal(result.newbalance, unconfirmed).eq(expected), unconfirmed);
            const account = await client(ctx, p.clientid, p.currency, unconfirmed);
            requireCheck(decimal(account.row.credit, unconfirmed).eq(expected), unconfirmed);
            const prefix = adjustmentPrefix(p);
            const matched = (await creditLog(ctx, p.clientid, unconfirmed)).filter(
                (row) => typeof row.description === 'string' && row.description.startsWith(prefix)
            );
            requireCheck(
                matched.length === 1 &&
                    matched[0].description === prefix + p.description &&
                    (p.date === undefined || matched[0].date === p.date) &&
                    decimal(matched[0].amount, unconfirmed, true).eq(signedAdjustment(p)),
                unconfirmed
            );
        },
    },
];

async function lookupQuote(ctx: Context, quoteid: number, message = quoteReadError): Promise<Params | undefined> {
    const data = await ctx.read('GetQuotes', { quoteid, limitstart: 0, limitnum: 2 });
    const response = page(data, 'quotes', 'quote', 0, message, 2);
    if (response.total === 0 && response.count === 0) return undefined;
    requireCheck(response.total === 1 && response.count === 1, message);
    const row = response.entries[0];
    requireCheck(
        integer(row.id) === quoteid &&
            integer(row.userid) !== undefined &&
            quoteStages.some((s) => s === row.stage),
        message
    );
    return row;
}
async function currentQuote(ctx: Context, quoteid: number, message = quoteReadError) {
    const row = await lookupQuote(ctx, quoteid, message);
    requireCheck(row, message);
    return row;
}
function verifyQuoteTerms(quote: Params, expected: Params, message: string) {
    requireCheck(
        quote.subject === expected.subject &&
            quote.validuntil === expected.validuntil &&
            (quote.proposal ?? '') === (expected.proposal ?? '') &&
            (quote.customernotes ?? '') === (expected.customernotes ?? '') &&
            decimal(quote.total, message).eq(expected.expected_total),
        message
    );
    const lines = rows(quote, 'items', 'item', message);
    const actualLines = lines.map((line) => [
        line.description,
        integer(line.quantity),
        decimal(line.unitprice, message).toFixed(2),
        percentage(line.discount, message).toFixed(3),
        flag(line.taxable),
    ]);
    const expectedLines = expected.lineitems.map((line: z.infer<typeof quoteLine>) => [
        line.description,
        line.quantity,
        new Decimal(line.unitprice).toFixed(2),
        new Decimal(line.discount).toFixed(3),
        line.taxable,
    ]);
    requireCheck(sameLines(actualLines, expectedLines), message);
}
function configuredCurrencies(data: Params, message: string) {
    const total = integer(data.totalresults);
    const list = rows(data, 'currencies', 'currency', message, total === 0, true);
    requireCheck(total === list.length, message);
    const codes = new Set<string>();
    const ids = new Set<number>();
    return list.map((row) => {
        const id = integer(row.id);
        requireCheck(id && !ids.has(id) && currency.safeParse(row.code).success && !codes.has(row.code), message);
        codes.add(row.code);
        ids.add(id);
        return { id, code: row.code as string };
    });
}
const prospect = z.strictObject({
    firstname: boundedText(100),
    lastname: boundedText(100),
    companyname: boundedText(150).optional(),
    email: z.email().max(254),
    address1: boundedText(200).optional(),
    address2: boundedText(200).optional(),
    city: boundedText(100).optional(),
    state: boundedText(100).optional(),
    postcode: boundedText(25).optional(),
    country: z.string().regex(/^[A-Z]{2}$/),
    phonenumber: boundedText(50).optional(),
    tax_id: boundedText(100).optional(),
    currency: id,
});
const quoteTools: Tool[] = [
    {
        name: 'get_quotes',
        action: 'GetQuotes',
        sensitive: true,
        description:
            'Read one bounded page of quotes. Date filters use YYYY-MM-DD; CreateQuote localizes dates before sending.',
        input: z.strictObject({
            ...pagination,
            quoteid: id.optional(),
            userid: id.optional(),
            subject: boundedText(255).optional(),
            stage: z.enum(quoteStages).optional(),
            datecreated: date.optional(),
            lastmodified: date.optional(),
            validuntil: date.optional(),
        }),
        async execute(p, ctx) {
            const data = await ctx.read('GetQuotes', p);
            const { total, count, entries } = page(
                data,
                'quotes',
                'quote',
                p.limitstart ?? 0,
                quoteReadError,
                p.limitnum ?? 25
            );
            requireCheck(
                entries.every(
                    (row) =>
                        (integer(row.id) ?? 0) > 0 &&
                        integer(row.userid) !== undefined &&
                        (p.quoteid === undefined || integer(row.id) === p.quoteid) &&
                        (p.userid === undefined || integer(row.userid) === p.userid) &&
                        ['stage', 'datecreated', 'lastmodified', 'validuntil'].every(
                            (key) => p[key] === undefined || row[key] === p[key]
                        )
                ),
                quoteReadError
            );
            return {
                result: 'success',
                totalresults: total,
                startnumber: p.limitstart ?? 0,
                numreturned: count,
                quotes: {
                    quote: entries.map((row) => ({
                        ...scalars(
                            row,
                            'id subject stage validuntil userid datecreated lastmodified datesent dateaccepted subtotal tax1 tax2 total currency proposal customernotes'
                        ),
                        items: {
                            item: rows(row, 'items', 'item', quoteReadError, true).map((line) =>
                                scalars(line, 'id description quantity unitprice discount taxable')
                            ),
                        },
                    })),
                },
                untrustedContent: true,
            };
        },
    },
    {
        name: 'create_quote',
        action: 'CreateQuote',
        write: true,
        depends: ['GetQuotes', 'GetClientsDetails', 'GetCurrencies'],
        description:
            'Create a draft quote with reviewed terms and total. Give an existing client or prospective customer details; input dates are canonical ISO and converted to the WHMCS date format.',
        input: z
            .strictObject({
                ...quoteTerms,
                stage: z.literal('Draft').optional(),
                datecreated: date.optional(),
                userid: id.optional(),
                prospect: prospect.optional(),
                currency_code: currency,
                adminnotes: notes.optional(),
            })
            .refine(
                (p) => (p.userid !== undefined) !== (p.prospect !== undefined),
                'Give an existing client or a prospect, not both'
            )
            .refine(
                (p) => p.datecreated === undefined || p.datecreated <= p.validuntil,
                'The valid-until date cannot precede creation'
            ),
        async prepare(p, ctx) {
            requireCheck(
                p.validuntil >= today(ctx.timezone),
                'A new quote cannot already be expired in the WHMCS installation timezone.'
            );
            if (p.userid !== undefined) {
                const account = await client(ctx, p.userid, p.currency_code);
                requireCheck(account.currencyid, ownerError);
            } else {
                const message = 'Cannot verify the prospective quote currency in WHMCS.';
                const currencies = configuredCurrencies(await ctx.read('GetCurrencies'), message);
                requireCheck(
                    currencies.some((row) => row.id === p.prospect.currency && row.code === p.currency_code),
                    message
                );
            }
            const lineitems = p.lineitems.map((line: z.infer<typeof quoteLine>) => ({
                desc: line.description,
                qty: line.quantity,
                up: new Decimal(line.unitprice).toFixed(2),
                discount: new Decimal(line.discount).toFixed(3),
                taxable: line.taxable,
            }));
            const out: Params = {
                subject: p.subject,
                stage: 'Draft',
                validuntil: localDate(p.validuntil, ctx.dateFormat),
                ...(p.userid !== undefined ? { userid: p.userid } : p.prospect),
                lineitems: Buffer.from(serialize(lineitems), 'utf8').toString('base64'),
            };
            if (p.datecreated !== undefined) out.datecreated = localDate(p.datecreated, ctx.dateFormat);
            for (const key of ['proposal', 'customernotes', 'adminnotes'])
                if (p[key] !== undefined) out[key] = p[key];
            return out;
        },
        async verify(result, p, ctx) {
            const quoteid = integer(result.quoteid);
            requireCheck(quoteid, unconfirmed);
            const quote = await currentQuote(ctx, quoteid, unconfirmed);
            requireCheck(quote.stage === 'Draft' && integer(quote.userid) === (p.userid ?? 0), unconfirmed);
            if (p.userid !== undefined) {
                const account = await client(ctx, p.userid, p.currency_code, unconfirmed);
                requireCheck(account.currencyid && integer(quote.currency) === account.currencyid, unconfirmed);
            } else {
                requireCheck(integer(quote.currency) === p.prospect.currency, unconfirmed);
                for (const key of [
                    'firstname',
                    'lastname',
                    'email',
                    'companyname',
                    'country',
                    'address1',
                    'address2',
                    'city',
                    'state',
                    'postcode',
                    'phonenumber',
                    'tax_id',
                ]) {
                    if (p.prospect[key] !== undefined) requireCheck(quote[key] === p.prospect[key], unconfirmed);
                }
            }
            if (p.datecreated !== undefined) requireCheck(quote.datecreated === p.datecreated, unconfirmed);
            if (p.adminnotes !== undefined) requireCheck(quote.adminnotes === p.adminnotes, unconfirmed);
            verifyQuoteTerms(quote, p, unconfirmed);
        },
    },
    {
        name: 'accept_quote',
        action: 'AcceptQuote',
        write: true,
        depends: ['GetQuotes', 'GetInvoice', 'GetClientsDetails'],
        description:
            'Convert a delivered, unexpired quote for an existing client to an invoice. Confirm the exact reviewed terms and verify acceptance plus the resulting invoice.',
        input: z.strictObject({ quoteid: id, clientid: id, currency, expected: z.strictObject(quoteTerms) }),
        async prepare(p, ctx) {
            const quote = await currentQuote(ctx, p.quoteid);
            requireCheck(
                quote.stage === 'Delivered' && integer(quote.userid) === p.clientid,
                'Only a delivered quote for the reviewed existing client can be accepted here.'
            );
            requireCheck(
                typeof quote.validuntil === 'string' &&
                    validDate(quote.validuntil) &&
                    quote.validuntil >= today(ctx.timezone),
                'The quote has expired or its validity could not be verified.'
            );
            verifyQuoteTerms(quote, p.expected, 'The quote terms no longer match what was reviewed.');
            const account = await client(ctx, p.clientid, p.currency);
            requireCheck(account.currencyid && integer(quote.currency) === account.currencyid, quoteReadError);
            return { quoteid: p.quoteid };
        },
        async verify(result, p, ctx) {
            const message =
                'Quote conversion could not be verified. Do not accept again; reconcile the quote and resulting invoice in WHMCS.';
            const invoiceid = integer(result.invoiceid);
            requireCheck(
                invoiceid && (result.quoteid === undefined || integer(result.quoteid) === p.quoteid),
                message
            );
            const quote = await currentQuote(ctx, p.quoteid, message);
            requireCheck(quote.stage === 'Accepted' && integer(quote.userid) === p.clientid, message);
            verifyQuoteTerms(quote, p.expected, message);
            const { data, account } = await invoiceAccount(ctx, { ...p, invoiceid }, message);
            requireCheck(
                account.currencyid &&
                    integer(quote.currency) === account.currencyid &&
                    decimal(data.total, message).eq(p.expected.expected_total),
                message
            );
        },
    },
    {
        name: 'delete_quote',
        action: 'DeleteQuote',
        write: true,
        depends: ['GetQuotes'],
        description:
            'Permanently delete a specifically reviewed draft quote only, then verify absence. Use clientid:0 for a prospect quote.',
        input: z.strictObject({
            quoteid: id,
            clientid: z.number().int().nonnegative(),
            subject: boundedText(255),
            validuntil: date,
            expected_total: money,
        }),
        async prepare(p, ctx) {
            const quote = await currentQuote(ctx, p.quoteid);
            requireCheck(
                quote.stage === 'Draft' &&
                    integer(quote.userid) === p.clientid &&
                    quote.subject === p.subject &&
                    quote.validuntil === p.validuntil &&
                    decimal(quote.total, quoteReadError).eq(p.expected_total),
                'Only the specifically reviewed draft quote can be deleted here.'
            );
            return { quoteid: p.quoteid };
        },
        async verify(_result, p, ctx) {
            requireCheck((await lookupQuote(ctx, p.quoteid, unconfirmed)) === undefined, unconfirmed);
        },
    },
];

const overdueReport: Tool = {
    name: 'overdue_report',
    action: 'OverdueReport',
    sensitive: true,
    depends: ['GetInvoices', 'GetInvoice', 'GetClientsDetails'],
    description:
        'Report verified overdue balances by client and currency. Reads at most five bounded pages, sends no email, and discloses incomplete coverage.',
    input: z
        .strictObject({
            ...clientScope,
            days_overdue: z.number().int().min(1).max(36500).optional(),
            page_size: z.number().int().min(1).max(25).optional(),
            max_pages: z.number().int().min(1).max(5).optional(),
        })
        .refine(validScope, scopeMessage),
    async execute(p, ctx) {
        const userid = p.userid ?? p.clientid;
        const limitnum = p.page_size ?? 25;
        const maxPages = p.max_pages ?? 3;
        const minDays = p.days_overdue ?? 1;
        const asOf = today(ctx.timezone);
        const asOfMs = Date.parse(asOf);
        const candidates = new Map<number, { clientid: number; code?: string }>();
        const accounts = new Map<number, string>();
        let start = 0,
            pages = 0,
            lastTotal = 0,
            duplicates = 0;
        const totalsSeen = new Set<number>();
        let shortPage = false;
        do {
            const data = await ctx.read('GetInvoices', {
                status: 'Overdue',
                orderby: 'id',
                order: 'asc',
                limitstart: start,
                limitnum,
                ...(userid !== undefined ? { userid } : {}),
            });
            const response = page(data, 'invoices', 'invoice', start, invoicePageError, limitnum);
            pages++;
            lastTotal = response.total;
            totalsSeen.add(lastTotal);
            for (const row of response.entries) {
                const invoiceid = integer(row.id);
                const clientid = integer(row.userid);
                requireCheck(
                    invoiceid && clientid && (userid === undefined || clientid === userid),
                    invoicePageError
                );
                const code = reportedCurrency(row, invoicePageError);
                const previous = candidates.get(invoiceid);
                if (previous) {
                    requireCheck(previous.clientid === clientid && previous.code === code, invoicePageError);
                    duplicates++;
                } else candidates.set(invoiceid, { clientid, code });
            }
            if (response.count === 0 && start < lastTotal) {
                shortPage = true;
                break;
            }
            start += response.count;
        } while (pages < maxPages && start < lastTotal);

        const groups = new Map<string, { clientid: number; currency: string; sum: Decimal; invoices: Params[] }>();
        const sums = new Map<string, Decimal>();
        let excluded = 0;
        for (const [invoiceid, { clientid, code: listedCode }] of candidates) {
            const { data } = await invoice(ctx, invoiceid, clientid);
            if (data.status !== 'Unpaid') {
                excluded++;
                continue;
            }
            requireCheck(
                typeof data.duedate === 'string' && validDate(data.duedate),
                'An overdue candidate has an invalid due date; no partial report was returned.'
            );
            const days = (asOfMs - Date.parse(data.duedate)) / 86_400_000;
            if (days < minDays) {
                excluded++;
                continue;
            }
            const balance = decimal(
                data.balance,
                'An overdue candidate has an unverifiable balance; no partial report was returned.',
                true
            );
            if (balance.lte(0)) {
                excluded++;
                continue;
            }
            let code = reportedCurrency(data, invoiceReadError) ?? accounts.get(clientid);
            if (code === undefined) {
                code = (await client(ctx, clientid)).code;
                accounts.set(clientid, code);
            }
            requireCheck(
                listedCode === undefined || listedCode === code,
                'An overdue candidate has a conflicting currency; no partial report was returned.'
            );
            const key = `${clientid}:${code}`;
            const group = groups.get(key) ?? { clientid, currency: code, sum: new Decimal(0), invoices: [] };
            group.sum = group.sum.plus(balance);
            group.invoices.push({
                invoiceid,
                dueDate: data.duedate,
                daysOverdue: days,
                balance: balance.toFixed(2),
            });
            groups.set(key, group);
            sums.set(code, (sums.get(code) ?? new Decimal(0)).plus(balance));
        }
        return {
            result: 'success',
            asOf,
            timezone: ctx.timezone,
            daysOverdue: minDays,
            coveredClient: userid ?? null,
            groups: [...groups.values()].map(({ sum, ...group }) => ({ ...group, balance: sum.toFixed(2) })),
            totalsByCurrency: [...sums].map(([currency, sum]) => ({ currency, balance: sum.toFixed(2) })),
            coverage: {
                complete: start === lastTotal && totalsSeen.size === 1 && duplicates === 0 && !shortPage,
                pages,
                rowsScanned: start,
                upstreamTotal: lastTotal,
                uniqueCandidates: candidates.size,
                duplicates,
                excluded,
                snapshot: false,
            },
        };
    },
};

export const billing: Tool[] = [...invoiceTools, ...paymentAndCreditTools, ...quoteTools, overdueReport];
