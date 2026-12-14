import { z } from 'zod';
import { UserError, UnknownOutcome } from '../types.js';
import type { Context, Params, Tool } from '../types.js';

const id = z.number().int().positive();
const domainid = id.describe('WHMCS domain record ID');
const domainSchema = z
    .string()
    .trim()
    .max(253)
    .regex(
        /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?)$/i,
        'Use a fully qualified ASCII hostname (Punycode for IDNs), without a scheme or trailing dot'
    );
const registrar = z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,63}$(?![\s\S])/);
const term = z.number().int().min(1).max(10);
const amount = z
    .string()
    .regex(/^\d{1,12}(?:\.\d{1,4})?$(?![\s\S])/, 'Use a nonnegative decimal amount as a string');
const page = {
    limitstart: z.number().int().nonnegative().optional(),
    limitnum: z.number().int().min(1).max(100).optional(),
};
const expected = {
    registrar: registrar.describe('Exact configured WHMCS registrar module identifier'),
    regperiod: term.describe('Approved registration or renewal term in years; must match the current stored term'),
    expected_amount: amount.describe(
        'Approved amount matching the WHMCS record in account currency (not a registrar charge quote)'
    ),
    currency_code: z
        .string()
        .regex(/^[A-Z]{3}$(?![\s\S])/)
        .describe('Approved account currency code'),
};
const domainProjection = [
    'id',
    'userid',
    'orderid',
    'regtype',
    'domainname',
    'registrar',
    'regperiod',
    'firstpaymentamount',
    'recurringamount',
    'regdate',
    'expirydate',
    'nextduedate',
    'status',
    'donotrenew',
];

function object(v: unknown): v is Params {
    return v !== null && typeof v === 'object' && !Array.isArray(v);
}
function number(v: unknown): number | undefined {
    const n = typeof v === 'string' && /^\d+$/.test(v) ? Number(v) : v;
    return typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 ? n : undefined;
}
function normalizeFlag(raw: unknown): boolean | undefined {
    if (raw === true || raw === 1 || raw === '1' || raw === 'true' || raw === 'on') return true;
    if (raw === false || raw === 0 || raw === '0' || raw === 'false' || raw === 'off') return false;
    return undefined;
}
function lockState(raw: unknown): boolean | undefined {
    const state = typeof raw === 'string' ? raw.trim().toLowerCase() : raw;
    if (state === 'locked') return true;
    if (state === 'unlocked') return false;
    return normalizeFlag(state);
}
function domainKey(value: string): string {
    return value.toLowerCase().replace(/\.$/, '');
}

function domainPage(r: Params, offset: number, limit: number, p: Params) {
    let raw: unknown = r.domains;
    if (object(raw)) raw = raw.domain;
    const flat = new Map<number, Params>();
    for (const [key, value] of Object.entries(r)) {
        const part = /^domains\[domain\]\[(\d{1,8})\]\[([a-z0-9_]+)\]$/i.exec(key);
        if (!part || !domainProjection.includes(part[2])) continue;
        const index = Number(part[1]);
        const row = flat.get(index) ?? {};
        row[part[2]] = value;
        flat.set(index, row);
    }
    if (flat.size) {
        if (raw !== undefined && raw !== null && raw !== '')
            throw new UserError('WHMCS returned ambiguous domain data.');
        raw = [...flat].sort(([a], [b]) => a - b).map(([, row]) => row);
    }
    if (raw === undefined || raw === null || raw === '') raw = [];
    if (!Array.isArray(raw)) throw new UserError('WHMCS returned an unrecognized domain collection.');
    const totalresults = number(r.totalresults);
    const startnumber = number(r.startnumber);
    const numreturned = number(r.numreturned);
    if (
        totalresults === undefined ||
        startnumber !== offset ||
        numreturned !== raw.length ||
        raw.length > limit ||
        (raw.length > 0 && offset + raw.length > totalresults) ||
        (raw.length === 0 && offset < totalresults)
    ) {
        throw new UserError('WHMCS returned inconsistent domain pagination.');
    }
    const seen = new Set<number>();
    const rows: Params[] = raw.map((row: unknown) => {
        if (!object(row)) throw new UserError('WHMCS returned an unrecognized domain record.');
        const id = number(row.id);
        const client = number(row.userid);
        if (
            !id ||
            !client ||
            !domainSchema.safeParse(row.domainname).success ||
            seen.has(id) ||
            (p.domainid !== undefined && p.domainid !== id) ||
            (p.clientid !== undefined && p.clientid !== client) ||
            (p.domain !== undefined && domainKey(p.domain) !== domainKey(row.domainname))
        ) {
            throw new UserError('WHMCS returned duplicate, invalid, or out-of-scope domain records.');
        }
        seen.add(id);
        return {
            ...Object.fromEntries(
                domainProjection.flatMap((key) => {
                    const value: unknown = row[key];
                    return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
                        ? [[key, value]]
                        : [];
                })
            ),
            id,
            userid: client,
        };
    });
    return { totalresults, startnumber, numreturned, rows };
}

async function getDomain(p: Params, ctx: Context): Promise<Params> {
    const target = p.domainid !== undefined ? { domainid: p.domainid } : { domain: domainKey(p.domain) };
    const result = domainPage(
        await ctx.read('GetClientsDomains', { ...target, limitstart: 0, limitnum: 2 }),
        0,
        2,
        target
    );
    if (result.totalresults !== 1 || result.rows.length !== 1) {
        throw new UserError('WHMCS could not resolve a single domain record. Use its domainid.');
    }
    return result.rows[0];
}

function configuredRegistrars(r: Params): string[] {
    const list: unknown = r.registrars;
    const names: string[] = [];
    const add = (item: unknown) => {
        if (object(item) && (normalizeFlag(item.active) === false || normalizeFlag(item.disabled) === true))
            return;
        const value =
            typeof item === 'string'
                ? item
                : object(item)
                  ? (item.module ?? item.systemName ?? item.systemname ?? item.name)
                  : undefined;
        if (registrar.safeParse(value).success) names.push(String(value));
    };
    if (Array.isArray(list)) list.forEach(add);
    else if (object(list)) {
        if (Array.isArray(list.registrar)) list.registrar.forEach(add);
        else
            for (const [key, value] of Object.entries(list)) {
                if (
                    registrar.safeParse(key).success &&
                    (typeof value === 'string' ||
                        (object(value) &&
                            normalizeFlag(value.active) !== false &&
                            normalizeFlag(value.disabled) !== true))
                )
                    names.push(key);
            }
    }
    return [...new Set(names)];
}
async function checkedRegistrar(row: Params, ctx: Context, expected?: string): Promise<void> {
    if (!registrar.safeParse(row.registrar).success || (expected !== undefined && row.registrar !== expected)) {
        throw new UserError('Domain has no matching assigned registrar; no command sent.');
    }
    const active = configuredRegistrars(await ctx.read('GetRegistrars', {}));
    if (!active.includes(row.registrar))
        throw new UserError('The domain registrar could not be confirmed active; no command sent.');
}
function decimalKey(value: unknown): string | undefined {
    if (typeof value !== 'string' && typeof value !== 'number') return undefined;
    const text = String(value);
    if (!amount.safeParse(text).success) return undefined;
    const [whole, fraction = ''] = text.split('.');
    return `${whole.replace(/^0+(?=\d)/, '')}.${fraction.replace(/0+$/, '')}`;
}
async function checkedCommercialRecord(p: Params, ctx: Context, mode: 'register' | 'transfer' | 'renew') {
    const row = await getDomain(p, ctx);
    const status = typeof row.status === 'string' ? row.status.toLowerCase() : '';
    const regtype = typeof row.regtype === 'string' ? row.regtype.toLowerCase() : '';
    if (
        (mode === 'register' && (status !== 'pending' || regtype !== 'register')) ||
        (mode === 'transfer' && (status !== 'pending' || regtype !== 'transfer')) ||
        (mode === 'renew' && (status !== 'active' || normalizeFlag(row.donotrenew) !== false))
    ) {
        throw new UserError(
            'The domain status or renewal preference does not permit this operation; no command sent.'
        );
    }
    if (mode === 'renew' && p.expected_expirydate !== isoDate(row.expirydate, ctx.dateFormat)) {
        throw new UserError(
            'The stored domain expiry is unknown or differs from the approved date; no command sent.'
        );
    }
    if (
        number(row.regperiod) !== p.regperiod ||
        decimalKey(row[mode === 'renew' ? 'recurringamount' : 'firstpaymentamount']) !==
            decimalKey(p.expected_amount)
    ) {
        throw new UserError('The domain term or stored amount differs from the approved values; no command sent.');
    }
    const client = (await ctx.read('GetClientsDetails', { clientid: row.userid })).client;
    if (
        !object(client) ||
        number(client.client_id ?? client.id) !== row.userid ||
        client.currency_code !== p.currency_code
    ) {
        throw new UserError('The domain account currency could not be confirmed; no command sent.');
    }
    await checkedRegistrar(row, ctx, p.registrar);
    return row;
}

function isoDate(raw: unknown, format: Context['dateFormat']): string | undefined {
    if (typeof raw !== 'string') return undefined;
    const ymd = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
    const components = !ymd && format !== 'YYYY-MM-DD' ? /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(raw) : null;
    const y = ymd?.[1] ?? components?.[3];
    const m = ymd?.[2] ?? components?.[format === 'DD/MM/YYYY' ? 2 : 1];
    const d = ymd?.[3] ?? components?.[format === 'DD/MM/YYYY' ? 1 : 2];
    if (!y || !m || !d || Number(y) < 1000) return undefined;
    const text = `${y}-${m}-${d}`;
    const date = new Date(`${text}T00:00:00Z`);
    return Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === text ? text : undefined;
}
function todayIn(timezone: string): string {
    const parts = new Intl.DateTimeFormat('en-US', {
        timeZone: timezone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
    }).formatToParts(new Date());
    return ['year', 'month', 'day'].map((key) => parts.find((p) => p.type === key)?.value).join('-');
}
const commercialReads = ['GetClientsDomains', 'GetClientsDetails', 'GetRegistrars'];
const registrarReads = ['GetClientsDomains', 'GetRegistrars'];
const nsKeys = ['ns1', 'ns2', 'ns3', 'ns4', 'ns5'];

export const domains: Tool[] = [
    {
        name: 'get_client_domains',
        action: 'GetClientsDomains',
        description:
            'List domain records with bounded pagination. Expiry date is distinct from the billing next due date. No domain notes are included.',
        input: z.strictObject({
            ...page,
            clientid: id.optional(),
            domainid: domainid.optional(),
            domain: domainSchema.optional(),
        }),
        async execute(p, ctx) {
            const q = {
                limitstart: 0,
                limitnum: 25,
                ...p,
                ...(p.domain !== undefined && { domain: domainKey(p.domain) }),
            };
            const { rows, ...info } = domainPage(
                await ctx.read('GetClientsDomains', q),
                q.limitstart,
                q.limitnum,
                p
            );
            return { result: 'success', ...info, domains: { domain: rows } };
        },
    },
    {
        name: 'get_domain_expiry_report',
        action: 'GetDomainExpiryReport',
        depends: ['GetClientsDomains'],
        description:
            'Scan paginated WHMCS domain records and report those expiring within a calendar window. Results include scan coverage and unknown expiration counts. No emails or registrar commands.',
        input: z.strictObject({
            clientid: id.optional(),
            days: z.number().int().min(0).max(366),
            start_date: z.iso
                .date()
                .optional()
                .describe('Optional YYYY-MM-DD start; otherwise today in WHMCS timezone'),
            limitstart: z.number().int().nonnegative().optional(),
            max_pages: z.number().int().min(1).max(20).optional(),
        }),
        async execute(p, ctx) {
            const from = p.start_date ?? todayIn(ctx.timezone);
            const start = isoDate(from, 'YYYY-MM-DD');
            if (!start) throw new UserError('Could not determine the report window start.');
            const to = new Date(Date.parse(`${start}T00:00:00Z`) + p.days * 86400000).toISOString().slice(0, 10);
            if (!isoDate(to, 'YYYY-MM-DD'))
                throw new UserError('The report window is beyond the supported calendar.');
            const origin = p.limitstart ?? 0;
            let offset = origin;
            let scanned = 0;
            let unknown_expiry_count = 0;
            let total: number | undefined;
            let pages = 0;
            const rows: Params[] = [];
            const seen = new Set<number>();
            while (pages < (p.max_pages ?? 5)) {
                const q = {
                    ...(p.clientid !== undefined && { clientid: p.clientid }),
                    limitstart: offset,
                    limitnum: 100,
                };
                const batch = domainPage(await ctx.read('GetClientsDomains', q), offset, 100, p);
                if (total !== undefined && total !== batch.totalresults)
                    throw new UserError('Domain records changed during paging. Restart the report.');
                total = batch.totalresults;
                pages++;
                for (const row of batch.rows) {
                    if (seen.has(row.id))
                        throw new UserError('Domain records changed during paging. Restart the report.');
                    seen.add(row.id);
                    const expirydate = isoDate(row.expirydate, ctx.dateFormat);
                    if (!expirydate) {
                        unknown_expiry_count++;
                        continue;
                    }
                    if (expirydate < start || expirydate > to) continue;
                    rows.push({
                        domainid: row.id,
                        clientid: row.userid,
                        domain: row.domainname,
                        expirydate,
                        nextduedate: isoDate(row.nextduedate, ctx.dateFormat) ?? null,
                        status: row.status ?? null,
                        do_not_renew: normalizeFlag(row.donotrenew) ?? null,
                    });
                }
                scanned += batch.rows.length;
                offset += batch.rows.length;
                if (offset >= total) break;
            }
            rows.sort((a, b) => a.expirydate.localeCompare(b.expirydate) || a.domainid - b.domainid);
            return {
                result: 'success',
                start_date: start,
                end_date: to,
                domains: rows,
                coverage: {
                    totalresults: total,
                    start_offset: origin,
                    scanned,
                    pages,
                    unknown_expiry_count,
                    next_offset: offset < (total ?? 0) ? offset : null,
                    complete: origin === 0 && offset >= (total ?? 0),
                },
            };
        },
    },
    {
        name: 'get_registrars',
        action: 'GetRegistrars',
        description: 'List active registrar module identifiers, without registrar configuration or credentials.',
        input: z.strictObject({}),
        async execute(p, ctx) {
            return { result: 'success', registrars: configuredRegistrars(await ctx.read('GetRegistrars', p)) };
        },
    },
    {
        name: 'register_domain',
        action: 'DomainRegister',
        write: true,
        depends: commercialReads,
        description:
            'Send a paid registrar registration command for a pending domain record. Confirm registrar, stored term and first payment amount; stored WHMCS pricing does not quote registrar fees.',
        input: z
            .strictObject({ domainid: domainid.optional(), domain: domainSchema.optional(), ...expected })
            .refine(
                (p) => (p.domainid === undefined) !== (p.domain === undefined),
                'Provide one domainid or exact domain'
            ),
        async prepare(p, ctx) {
            return { domainid: (await checkedCommercialRecord(p, ctx, 'register')).id };
        },
    },
    {
        name: 'transfer_domain',
        action: 'DomainTransfer',
        write: true,
        depends: commercialReads,
        description:
            'Start a transfer for a pending domain transfer record using the authorization code already stored in WHMCS. Confirm registrar, stored term and first payment amount; do not supply EPP codes here.',
        input: z.strictObject({ domainid, ...expected }),
        async prepare(p, ctx) {
            return { domainid: (await checkedCommercialRecord(p, ctx, 'transfer')).id };
        },
    },
    {
        name: 'renew_domain',
        action: 'DomainRenew',
        write: true,
        depends: commercialReads,
        description:
            'Send a paid registrar renewal for an active domain. Confirm current expiry, exact stored term, registrar, and amount. Checks for a later WHMCS expiry after dispatch; does not quote registrar fees.',
        input: z.strictObject({ domainid, ...expected, expected_expirydate: z.iso.date() }),
        async prepare(p, ctx) {
            const row = await checkedCommercialRecord(p, ctx, 'renew');
            return { domainid: row.id, regperiod: p.regperiod };
        },
        async verify(_r, p, ctx) {
            try {
                const row = await getDomain(p, ctx);
                const expiry = isoDate(row.expirydate, ctx.dateFormat);
                if (expiry && expiry > p.expected_expirydate) return;
            } catch {
                /* A failed read-back does not establish that the registrar failed. */
            }
            throw new UnknownOutcome();
        },
    },
    {
        name: 'get_domain_whois',
        action: 'DomainGetWhoisInfo',
        sensitive: true,
        description:
            'Retrieve private registrar WHOIS contact records for a WHMCS domain ID. For name availability use check_domain_availability instead.',
        input: z.strictObject({ domainid }),
    },
    {
        name: 'check_domain_availability',
        action: 'DomainWhois',
        description:
            'Check a domain name with WHMCS WHOIS lookup. Returns available/unavailable/unknown, not the raw WHOIS response or a guarantee of registration.',
        input: z.strictObject({ domain: domainSchema }),
        async execute(p, ctx) {
            const domain = domainKey(p.domain);
            const raw = (await ctx.read('DomainWhois', { domain })).status;
            const state = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
            return {
                result: 'success',
                domain,
                status: state === 'available' || state === 'unavailable' ? state : 'unknown',
            };
        },
    },
    {
        name: 'get_domain_nameservers',
        action: 'DomainGetNameservers',
        description: 'Read nameservers currently returned by the registrar for a WHMCS domain ID.',
        input: z.strictObject({ domainid }),
    },
    {
        name: 'update_domain_nameservers',
        action: 'DomainUpdateNameservers',
        write: true,
        depends: [...registrarReads, 'DomainGetNameservers'],
        description:
            'Replace the full registrar nameserver set. Supply ns1 and ns2 and any additional nameservers to retain; absent optional slots are cleared. Reads back after the update.',
        input: z
            .strictObject({
                domainid,
                ns1: domainSchema,
                ns2: domainSchema,
                ns3: domainSchema.optional(),
                ns4: domainSchema.optional(),
                ns5: domainSchema.optional(),
            })
            .refine((p) => {
                const names = [p.ns1, p.ns2, p.ns3, p.ns4, p.ns5];
                const present = names.filter((v): v is string => v !== undefined);
                return (
                    present.length === new Set(present.map(domainKey)).size &&
                    names.slice(0, present.length).every(Boolean)
                );
            }, 'Specify unique nameservers in consecutive slots'),
        async prepare(p, ctx) {
            await checkedRegistrar(await getDomain(p, ctx), ctx);
            return {
                domainid: p.domainid,
                ...Object.fromEntries(nsKeys.map((k) => [k, p[k] ? domainKey(p[k]) : ''])),
            };
        },
        async verify(_r, p, ctx) {
            try {
                const result = await ctx.read('DomainGetNameservers', { domainid: p.domainid });
                const wanted = nsKeys.flatMap((key) => (p[key] ? [domainKey(p[key])] : [])).sort();
                const values = nsKeys.map((key) => result[key]);
                if (
                    values.every(
                        (v) =>
                            v === null ||
                            v === undefined ||
                            v === '' ||
                            (typeof v === 'string' && domainSchema.safeParse(domainKey(v)).success)
                    )
                ) {
                    const found = values.filter(Boolean).map(domainKey).sort();
                    if (found.join(',') === wanted.join(',')) return;
                }
            } catch {
                /* Reconcile at the registrar instead of retrying. */
            }
            throw new UnknownOutcome();
        },
    },
    {
        name: 'get_domain_lock_status',
        action: 'DomainGetLockingStatus',
        description: 'Read a registrar domain lock status; unrecognized values are reported as unknown.',
        input: z.strictObject({ domainid }),
        async execute(p, ctx) {
            const locked = lockState((await ctx.read('DomainGetLockingStatus', p)).lockstatus);
            return {
                result: 'success',
                domainid: p.domainid,
                lockstatus: locked === undefined ? 'unknown' : locked ? 'locked' : 'unlocked',
            };
        },
    },
    {
        name: 'update_domain_lock_status',
        action: 'DomainUpdateLockingStatus',
        write: true,
        depends: [...registrarReads, 'DomainGetLockingStatus'],
        description:
            'Lock or unlock a domain at the registrar, then read back the lock. Explicit true locks; false unlocks.',
        input: z.strictObject({ domainid, lockstatus: z.boolean() }),
        async prepare(p, ctx) {
            await checkedRegistrar(await getDomain(p, ctx), ctx);
            return { domainid: p.domainid, lockstatus: p.lockstatus ? 1 : 0 };
        },
        async verify(_r, p, ctx) {
            try {
                if (
                    lockState((await ctx.read('DomainGetLockingStatus', { domainid: p.domainid })).lockstatus) ===
                    p.lockstatus
                )
                    return;
            } catch {
                /* Reconcile at the registrar instead of retrying. */
            }
            throw new UnknownOutcome();
        },
    },
    {
        name: 'get_tld_pricing',
        action: 'GetTLDPricing',
        description:
            'Get configured public TLD pricing in the default or requested currency. Does not use a client context or quote domain-specific renewal or registrar fees.',
        input: z.strictObject({ currencyid: id.optional() }),
    },
];
