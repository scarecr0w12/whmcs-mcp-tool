import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { UserError, UnknownOutcome } from '../types.js';
import type { Context, Params, Tool } from '../types.js';

const id = z.number().int().positive();
const text = z.string().trim().min(1).max(255);
const email = z.email().max(254);
const page = {
    limitstart: z.number().int().nonnegative().optional(),
    limitnum: z.number().int().min(1).max(100).optional(),
};
const sorting = z.enum(['ASC', 'DESC']).optional();
const status = z.enum(['Active', 'Inactive', 'Closed']);
const country = z.string().regex(/^[A-Z]{2}$/);
const groupid = z.number().int().nonnegative().describe('Client group ID; 0 means no group');
const profile = {
    firstname: text,
    lastname: text,
    email,
    address1: text,
    city: text,
    state: text,
    postcode: text,
    country,
    phonenumber: z.string().trim().min(1).max(50),
};
const optionalProfile = {
    companyname: z.string().max(255).optional(),
    address2: z.string().max(255).optional(),
    currency: id.optional(),
    groupid: groupid.optional(),
    language: text.optional(),
    tax_id: z.string().max(255).optional(),
    marketingoptin: z.boolean().optional(),
    notes: z.string().max(8000).optional(),
};
const permissions = [
    'profile',
    'contacts',
    'products',
    'manageproducts',
    'productsso',
    'domains',
    'managedomains',
    'invoices',
    'quotes',
    'tickets',
    'affiliates',
    'emails',
    'orders',
] as const;
const permissionId = z.enum(permissions);
const permissionTarget = { user_id: id, client_id: id };

function isObject(value: unknown): value is Params {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}
function scalarFields(source: unknown, keys: string[]): Params {
    if (!isObject(source)) throw new UserError('WHMCS returned an unrecognized account record.');
    return Object.fromEntries(
        keys.flatMap((key) => {
            const value: unknown = source[key];
            return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
                ? [[key, value]]
                : [];
        })
    );
}
function numeric(value: unknown): number | undefined {
    const n = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
    return typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 ? n : undefined;
}
function collection(data: unknown, child?: string): unknown[] {
    if (child && isObject(data)) data = data[child];
    if (Array.isArray(data)) return data;
    if (data === '' || data === null || data === undefined) return [];
    throw new UserError('WHMCS returned an unrecognized account collection.');
}
function paged(result: Params, rows: unknown[], p: Params): Params {
    const totalresults = numeric(result.totalresults);
    const startnumber = numeric(result.startnumber);
    if (
        totalresults === undefined ||
        startnumber === undefined ||
        startnumber !== (p.limitstart ?? 0) ||
        numeric(result.numreturned) !== rows.length ||
        rows.length > (p.limitnum ?? 25) ||
        (rows.length > 0 && startnumber + rows.length > totalresults) ||
        (rows.length === 0 && startnumber < totalresults)
    ) {
        throw new UserError('WHMCS returned inconsistent account pagination.');
    }
    return { result: 'success', totalresults, startnumber, numreturned: rows.length };
}
const summaryFields = ['id', 'firstname', 'lastname', 'companyname', 'datecreated', 'groupid', 'status'];
const statFields = [
    'numdueinvoices',
    'dueinvoicesbalance',
    'numoverdueinvoices',
    'overdueinvoicesbalance',
    'numDraftInvoices',
    'draftInvoicesBalance',
    'numunpaidinvoices',
    'unpaidinvoicesamount',
    'numpaidinvoices',
    'paidinvoicesamount',
    'numcancelledinvoices',
    'cancelledinvoicesamount',
    'numrefundedinvoices',
    'refundedinvoicesamount',
    'numcollectionsinvoices',
    'collectionsinvoicesamount',
    'numpaymentpendinginvoices',
    'paymentpendinginvoicesamount',
    'creditbalance',
    'incredit',
    'productsnumactive',
    'productsnumtotal',
    'numactivedomains',
    'numdomains',
    'numacceptedquotes',
    'numquotes',
    'numtickets',
    'numactivetickets',
];

function decodePermissions(response: Params): string[] {
    const raw: unknown = response.permissions;
    let values: unknown[];
    if (typeof raw === 'string') values = raw === '' ? [] : raw.split(',').map((v) => v.trim());
    else if (Array.isArray(raw)) values = raw;
    else if (isObject(raw)) {
        values = Object.entries(raw).flatMap(([key, value]) => {
            if (!permissionId.safeParse(key).success)
                throw new UserError('WHMCS returned an unrecognized permission identifier.');
            if (value === true || value === 1 || value === '1') return [key];
            if (value === false || value === 0 || value === '0') return [];
            throw new UserError('WHMCS returned an unrecognized permission state.');
        });
    } else throw new UserError('WHMCS did not return a recognizable permission set.');
    if (values.some((value) => !permissionId.safeParse(value).success)) {
        throw new UserError('WHMCS returned an unrecognized permission identifier.');
    }
    return [...new Set(values as string[])].sort();
}

export const clients: Tool[] = [
    {
        name: 'get_clients',
        action: 'GetClients',
        description:
            'List client accounts with bounded pagination. Search matches the start of an email, name, or company; output is a minimal summary.',
        input: z.strictObject({
            ...page,
            sorting,
            status: status.optional(),
            search: text.optional(),
            orderby: z
                .enum(['id', 'firstname', 'lastname', 'companyname', 'email', 'groupid', 'datecreated', 'status'])
                .optional(),
        }),
        async execute(p, ctx) {
            const r = await ctx.read('GetClients', { limitstart: 0, limitnum: 25, ...p });
            const rows = collection(r.clients, 'client').map((row) => scalarFields(row, summaryFields));
            return { ...paged(r, rows, p), clients: { client: rows } };
        },
    },
    {
        name: 'get_client_details',
        action: 'GetClientsDetails',
        description:
            'Look up exactly one client account by client ID or email. Returns account summary and optional statistics, not contact, tax, custom fields or admin notes.',
        input: z
            .strictObject({ clientid: id.optional(), email: email.optional(), stats: z.boolean().optional() })
            .refine(
                (p) => (p.clientid === undefined) !== (p.email === undefined),
                'Specify exactly one clientid or email'
            ),
        async execute(p, ctx) {
            const r = await ctx.read('GetClientsDetails', p);
            const account: unknown = r.client;
            const client = scalarFields(account, [
                ...summaryFields,
                'client_id',
                'owner_user_id',
                'fullname',
                'currency',
                'currency_code',
                'language',
                'taxexempt',
                'credit',
            ]);
            const clientId = numeric(client.client_id ?? client.id);
            if (
                !clientId ||
                (p.clientid !== undefined && p.clientid !== clientId) ||
                (p.email !== undefined &&
                    (!isObject(account) ||
                        typeof account.email !== 'string' ||
                        account.email.toLowerCase() !== p.email.toLowerCase()))
            ) {
                throw new UserError('WHMCS could not confirm the requested client account.');
            }
            return {
                result: 'success',
                client,
                ...(p.stats === true && { stats: scalarFields(r.stats, statFields) }),
            };
        },
    },
    {
        name: 'get_client_groups',
        action: 'GetClientGroups',
        description: 'List available client groups and their account-level settings.',
        input: z.strictObject({}),
        async execute(p, ctx) {
            const r = await ctx.read('GetClientGroups', p);
            const rows = collection(r.groups, 'group').map((row) =>
                scalarFields(row, [
                    'id',
                    'groupname',
                    'groupcolour',
                    'discountpercent',
                    'susptermexempt',
                    'separateinvoices',
                ])
            );
            if (numeric(r.totalresults) !== rows.length)
                throw new UserError('WHMCS returned inconsistent client groups.');
            return { result: 'success', totalresults: rows.length, groups: { group: rows } };
        },
    },
    {
        name: 'add_client',
        action: 'AddClient',
        write: true,
        description:
            'Create a client account. Set owner_user_id to link an existing login, or supply the configured security question ID to create a new owner with a generated credential. Use WHMCS password reset for new owner access. New-owner welcome email is suppressed unless noemail is explicitly false.',
        input: z
            .strictObject({
                ...profile,
                ...optionalProfile,
                owner_user_id: id.optional(),
                securityqid: id.optional(),
                noemail: z.boolean().optional(),
            })
            .refine(
                (p) => (p.owner_user_id === undefined) !== (p.securityqid === undefined),
                'Provide owner_user_id for an existing owner or securityqid for a new owner, not both'
            ),
        prepare(p) {
            if (p.owner_user_id !== undefined) return p;
            return {
                ...p,
                noemail: p.noemail ?? true,
                password2: `Aa1!${randomBytes(32).toString('base64url')}`,
                securityqans: randomBytes(32).toString('base64url'),
            };
        },
    },
    {
        name: 'update_client',
        action: 'UpdateClient',
        write: true,
        description:
            'Edit a client account profile, group or tax settings. Does not change a user login, password, or credit balance.',
        input: z
            .strictObject({
                clientid: id,
                firstname: text.optional(),
                lastname: text.optional(),
                email: email.optional(),
                address1: text.optional(),
                city: text.optional(),
                state: text.optional(),
                postcode: text.optional(),
                country: country.optional(),
                phonenumber: profile.phonenumber.optional(),
                ...optionalProfile,
                status: status.optional(),
                taxexempt: z.boolean().optional(),
            })
            .refine(
                ({ clientid, ...changes }) => Object.keys(changes).length > 0,
                'Provide at least one client change'
            ),
    },
    {
        name: 'delete_client',
        action: 'DeleteClient',
        write: true,
        description:
            'Permanently delete a client record and associated data. This tool does not request deletion of user logins or transactions.',
        input: z.strictObject({ clientid: id }),
    },
    {
        name: 'get_client_products',
        action: 'GetClientsProducts',
        description:
            'List purchased services scoped to a client ID, service ID or exact domain. A product ID is an additional filter, not an ownership scope.',
        input: z
            .strictObject({
                ...page,
                clientid: id.optional(),
                serviceid: id.optional(),
                domain: text.optional(),
                pid: id.optional(),
            })
            .refine(
                (p) => p.clientid !== undefined || p.serviceid !== undefined || p.domain !== undefined,
                'Specify a clientid, serviceid or exact domain'
            ),
        async execute(p, ctx) {
            const r = await ctx.read('GetClientsProducts', { limitstart: 0, limitnum: 25, ...p });
            const rows = collection(r.products, 'product').map((row) =>
                scalarFields(row, [
                    'id',
                    'clientid',
                    'orderid',
                    'ordernumber',
                    'pid',
                    'qty',
                    'name',
                    'groupname',
                    'domain',
                    'regdate',
                    'firstpaymentamount',
                    'recurringamount',
                    'billingcycle',
                    'nextduedate',
                    'status',
                ])
            );
            for (const row of rows) {
                if (
                    !numeric(row.id) ||
                    !numeric(row.clientid) ||
                    (p.clientid !== undefined && numeric(row.clientid) !== p.clientid) ||
                    (p.serviceid !== undefined && numeric(row.id) !== p.serviceid) ||
                    (p.pid !== undefined && numeric(row.pid) !== p.pid) ||
                    (p.domain !== undefined &&
                        (typeof row.domain !== 'string' || row.domain.toLowerCase() !== p.domain.toLowerCase()))
                ) {
                    throw new UserError('WHMCS returned a service outside the requested scope.');
                }
            }
            return { ...paged(r, rows, p), products: { product: rows } };
        },
    },
    {
        name: 'get_users',
        action: 'GetUsers',
        sensitive: true,
        description:
            'List user logins and their linked client IDs. Optional search matches the start of the name or email. User IDs are not client account IDs.',
        input: z.strictObject({ ...page, sorting, search: text.optional() }),
        async execute(p, ctx) {
            const r = await ctx.read('GetUsers', { limitstart: 0, limitnum: 25, ...p });
            const rows = collection(r.users, 'user').map((user) => {
                const summary = scalarFields(user, [
                    'id',
                    'firstname',
                    'lastname',
                    'email',
                    'datecreated',
                    'language',
                ]);
                const links = collection((user as Params).clients, 'client').map((row) =>
                    scalarFields(row, ['id', 'isOwner', 'is_owner'])
                );
                return { ...summary, clients: links };
            });
            return { ...paged(r, rows, p), users: rows };
        },
    },
    {
        name: 'get_client_contacts',
        action: 'GetContacts',
        description:
            'List contact identifiers for one client account. The legacy userid parameter is the client account ID. No contact names or addresses are returned.',
        input: z.strictObject({ ...page, userid: id }),
        async execute(p, ctx) {
            const r = await ctx.read('GetContacts', { limitstart: 0, limitnum: 25, ...p });
            const rows = collection(r.contacts, 'contact').map((row) => scalarFields(row, ['id', 'userid']));
            if (rows.some((row) => !numeric(row.id) || numeric(row.userid) !== p.userid)) {
                throw new UserError('WHMCS returned a contact outside the requested client scope.');
            }
            return { ...paged(r, rows, p), contacts: { contact: rows } };
        },
    },
    {
        name: 'update_user',
        action: 'UpdateUser',
        write: true,
        sensitive: true,
        description:
            'Edit a user login identity by user_id. Email changes can affect sign-in across every linked client account; passwords are not accepted.',
        input: z
            .strictObject({
                user_id: id,
                firstname: text.optional(),
                lastname: text.optional(),
                email: email.optional(),
                language: text.optional(),
            })
            .refine(
                ({ user_id, ...changes }) => Object.keys(changes).length > 0,
                'Provide at least one user change'
            ),
    },
    {
        name: 'get_user_permissions',
        action: 'GetUserPermissions',
        sensitive: true,
        description:
            'Read permissions for one verified user and client pair. Returns is_owner when supplied by WHMCS. Missing permissions are not treated as an empty set.',
        input: z.strictObject(permissionTarget),
        async execute(p, ctx) {
            const response = await ctx.read('GetUserPermissions', p);
            return {
                result: 'success',
                ...p,
                ...(typeof response.is_owner === 'boolean' && { is_owner: response.is_owner }),
                permissions: decodePermissions(response),
            };
        },
    },
    {
        name: 'update_user_permissions',
        action: 'UpdateUserPermissions',
        write: true,
        sensitive: true,
        description:
            'Replace (not merge) the complete nonempty permission set for a non-owner user on one client account, then read it back.',
        input: z.strictObject({
            ...permissionTarget,
            permissions: z
                .array(permissionId)
                .min(1)
                .max(permissions.length)
                .refine((v) => new Set(v).size === v.length, 'Permission identifiers must be unique'),
        }),
        depends: ['GetUserPermissions'],
        prepare(p) {
            return { ...p, permissions: p.permissions.join(',') };
        },
        async verify(_result: Params, p: Params, ctx: Context) {
            try {
                const result = await ctx.read('GetUserPermissions', {
                    user_id: p.user_id,
                    client_id: p.client_id,
                });
                if (decodePermissions(result).join(',') === [...p.permissions].sort().join(',')) return;
            } catch {
                /* An unreadable permission set does not establish the write failed. */
            }
            throw new UnknownOutcome();
        },
    },
];
