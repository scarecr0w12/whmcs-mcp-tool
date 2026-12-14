import { z } from 'zod';
import { UserError } from '../types.js';
import type { Context, Params, Tool } from '../types.js';

const id = z.number().int().positive();
const ticketid = id.describe('Internal WHMCS ticket database ID (not the public ticket number)');
const ticketnum = z
    .string()
    .regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$(?![\s\S])/)
    .describe('Public ticket number as a string; preserve leading zeros');
const ticketTarget = { ticketid: ticketid.optional(), ticketnum: ticketnum.optional() };
const oneTicket = (p: { ticketid?: number; ticketnum?: string }) =>
    (p.ticketid === undefined) !== (p.ticketnum === undefined);
const page = {
    limitstart: z.number().int().nonnegative().optional(),
    limitnum: z.number().int().min(1).max(100).optional(),
};
const text = z.string().trim().min(1).max(255);
const message = z
    .string()
    .min(1)
    .max(32000)
    .refine((v) => v.trim().length > 0, 'Provide a nonempty ticket message');
const email = z.email().max(254);
const priority = z.enum(['Low', 'Medium', 'High']);
const guest = { name: text.optional(), email: email.optional() };
const client = { clientid: id.optional(), contactid: id.optional() };
const adminusername = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.@-]{0,127}$(?![\s\S])/);
const options = { markdown: z.boolean().optional(), noemail: z.boolean().optional() };
const MIB = 1024 ** 2;
const attachmentName = z
    .string()
    .max(120)
    .regex(
        /^[A-Za-z0-9][A-Za-z0-9._ -]*\.(?:txt|log|png|jpe?g|pdf)$/i,
        'Use a simple .txt, .log, .png, .jpg, .jpeg or .pdf filename without a path'
    )
    .refine(
        (v) =>
            !v.includes('..') && !/[\r\n]/.test(v) && !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.| )/i.test(v),
        'The attachment filename is not allowed'
    );
const attachmentData = z
    .string()
    .min(4)
    .max(Math.ceil(MIB / 3) * 4)
    .refine((v) => {
        if (!/^[A-Za-z0-9+/]+={0,2}$/.test(v) || v.length % 4 !== 0) return false;
        const bytes = Buffer.from(v, 'base64');
        return bytes.length > 0 && bytes.length <= MIB && bytes.toString('base64') === v;
    }, 'Use canonical padded base64, up to 1 MiB decoded per file');
const attachments = z
    .array(z.strictObject({ name: attachmentName, data: attachmentData }))
    .min(1)
    .max(3)
    .refine(
        (files) => new Set(files.map((file) => file.name.toLowerCase())).size === files.length,
        'Use distinct attachment filenames'
    )
    .refine(
        (files) => files.reduce((n, file) => n + Buffer.byteLength(file.data, 'base64'), 0) <= 2 * MIB,
        'Attachments may total at most 2 MiB decoded'
    )
    .optional();

function isObject(value: unknown): value is Params {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}
function asCount(value: unknown): number | undefined {
    const n = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
    return typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 ? n : undefined;
}
function only(row: unknown, keys: string[]): Params {
    if (!isObject(row)) throw new UserError('WHMCS returned an unrecognized support record.');
    return Object.fromEntries(
        keys.flatMap((key) => {
            const value: unknown = row[key];
            return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
                ? [[key, value]]
                : [];
        })
    );
}
function rows(raw: unknown, singular?: string): unknown[] {
    if (singular && isObject(raw)) raw = raw[singular];
    if (raw === undefined || raw === null || raw === '') return [];
    if (!Array.isArray(raw)) throw new UserError('WHMCS returned an unrecognized support collection.');
    return raw;
}
function shapePage(result: Params, count: number, offset: number, limit: number): Params {
    const totalresults = asCount(result.totalresults);
    const startnumber = asCount(result.startnumber);
    if (
        totalresults === undefined ||
        startnumber !== offset ||
        asCount(result.numreturned) !== count ||
        count > limit ||
        (count > 0 && offset + count > totalresults) ||
        (count === 0 && offset < totalresults)
    ) {
        throw new UserError('WHMCS returned inconsistent support pagination.');
    }
    return { result: 'success', totalresults, startnumber, numreturned: count };
}
function checkTotal(result: Params, count: number) {
    if (asCount(result.totalresults) !== count) throw new UserError('WHMCS returned inconsistent support counts.');
}
function attach(params: Params): Params {
    const { attachments: files, ...rest } = params;
    if (files !== undefined) rest.attachments = Buffer.from(JSON.stringify(files), 'utf8').toString('base64');
    return rest;
}
function checkPublicText(...values: unknown[]) {
    const credential =
        /-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:password2?|api[ _-]?(?:key|secret|token)|epp[ _-]?code)\s*[:=]\s*\S|\bauthorization\s*:\s*(?:basic|bearer)\s+\S/i;
    if (values.some((v) => typeof v === 'string' && credential.test(v))) {
        throw new UserError('Remove apparent inline credentials from ticket content.');
    }
}
function lowerEmail(raw: unknown): string | undefined {
    if (typeof raw !== 'string') return undefined;
    const value = raw.trim().toLowerCase();
    return email.safeParse(value).success ? value : undefined;
}
function addressList(raw: unknown): string[] {
    if (raw === undefined || raw === null || raw === '') return [];
    const list = typeof raw === 'string' ? raw.split(/[,;]/) : raw;
    if (!Array.isArray(list) || list.length > 20)
        throw new UserError('The ticket CC addresses could not be confirmed.');
    const validated = list.map(lowerEmail);
    if (validated.some((v) => v === undefined))
        throw new UserError('The ticket CC addresses could not be confirmed.');
    return [...new Set(validated as string[])].sort();
}
function requestor(ticket: Params): string | undefined {
    return lowerEmail(ticket.requestor_email) ?? lowerEmail(ticket.email);
}
async function getTicket(p: Params, ctx: Context): Promise<Params> {
    const target = p.ticketid !== undefined ? { ticketid: p.ticketid } : { ticketnum: p.ticketnum };
    const raw = await ctx.read('GetTicket', {
        ...target,
        ...(p.repliessort !== undefined && { repliessort: p.repliessort }),
    });
    const resolved = asCount(raw.ticketid);
    if (
        !resolved ||
        (p.ticketid !== undefined && resolved !== p.ticketid) ||
        (p.ticketnum !== undefined && raw.tid !== p.ticketnum)
    ) {
        throw new UserError('WHMCS could not confirm the requested ticket identity.');
    }
    return raw;
}
async function departments(p: Params, ctx: Context): Promise<Params[]> {
    const raw = await ctx.read('GetSupportDepartments', p);
    const result = rows(raw.departments, 'department').map((r) =>
        only(r, ['id', 'name', 'awaitingreply', 'opentickets'])
    );
    checkTotal(raw, result.length);
    return result;
}
async function statuses(deptid: number | undefined, ctx: Context): Promise<Params[]> {
    const raw = await ctx.read('GetSupportStatuses', deptid === undefined ? {} : { deptid });
    const result = rows(raw.statuses, 'status').map((r) => only(r, ['title', 'count', 'color']));
    if (result.some((s) => typeof s.title !== 'string' || !s.title || asCount(s.count) === undefined)) {
        throw new UserError('WHMCS returned an unrecognized ticket status record.');
    }
    checkTotal(raw, result.length);
    return result;
}
async function checkStatus(status: unknown, deptid: number | undefined, ctx: Context): Promise<void> {
    if (status === undefined) return;
    if (!(await statuses(deptid, ctx)).some((item) => item.title === status)) {
        throw new UserError('Choose a ticket status configured in WHMCS.');
    }
}
async function checkContact(clientid: number, contactid: number, ctx: Context): Promise<void> {
    const limit = 100;
    let offset = 0;
    let total: number | undefined;
    for (let page = 0; page < 5; page++) {
        const r = await ctx.read('GetContacts', { userid: clientid, limitstart: offset, limitnum: limit });
        const contacts = rows(r.contacts, 'contact').map((c) => only(c, ['id', 'userid']));
        const info = shapePage(r, contacts.length, offset, limit);
        if (
            (total !== undefined && total !== info.totalresults) ||
            contacts.some((c) => asCount(c.userid) !== clientid)
        )
            break;
        total = info.totalresults;
        if (contacts.some((c) => asCount(c.id) === contactid)) return;
        offset += contacts.length;
        if (offset >= info.totalresults) break;
    }
    throw new UserError('Could not confirm that the contact belongs to the specified client.');
}
async function checkClient(clientid: number, userid: number | undefined, ctx: Context): Promise<void> {
    const raw = (await ctx.read('GetClientsDetails', { clientid })).client;
    if (!isObject(raw) || asCount(raw.client_id ?? raw.id) !== clientid) {
        throw new UserError('Could not confirm the specified client account.');
    }
    if (
        userid !== undefined &&
        asCount(raw.owner_user_id) !== userid &&
        !rows(raw.users, 'user').some((u) => isObject(u) && asCount(u.id) === userid)
    ) {
        throw new UserError('Could not confirm that the user is linked to the specified client.');
    }
}
async function checkLinkedResource(p: Params, ctx: Context): Promise<void> {
    if (p.serviceid !== undefined) {
        const r = await ctx.read('GetClientsProducts', {
            clientid: p.clientid,
            serviceid: p.serviceid,
            limitstart: 0,
            limitnum: 2,
        });
        const list = rows(r.products, 'product');
        shapePage(r, list.length, 0, 2);
        if (
            asCount(r.totalresults) !== 1 ||
            !isObject(list[0]) ||
            asCount(list[0].id) !== p.serviceid ||
            asCount(list[0].clientid) !== p.clientid
        ) {
            throw new UserError('Could not confirm that the service belongs to the specified client.');
        }
    }
    if (p.domainid !== undefined) {
        const r = await ctx.read('GetClientsDomains', {
            clientid: p.clientid,
            domainid: p.domainid,
            limitstart: 0,
            limitnum: 2,
        });
        const list = rows(r.domains, 'domain');
        if (asCount(r.totalresults) !== 1 || asCount(r.startnumber) !== 0 || asCount(r.numreturned) !== 1) {
            throw new UserError('Could not confirm that the domain belongs to the specified client.');
        }
        const owner = isObject(list[0]) ? list[0].userid : r['domains[domain][0][userid]'];
        const domain = isObject(list[0]) ? list[0].id : r['domains[domain][0][id]'];
        if (
            (r.domains !== undefined && list.length !== 1) ||
            asCount(owner) !== p.clientid ||
            asCount(domain) !== p.domainid
        ) {
            throw new UserError('Could not confirm that the domain belongs to the specified client.');
        }
    }
}
async function checkAdmin(username: string, deptid: number | undefined, ctx: Context): Promise<void> {
    const r = await ctx.read('GetAdminUsers', {});
    const matched = rows(r.admin_users).filter((u) => isObject(u) && u.username === username);
    const account = matched[0];
    if (
        !deptid ||
        matched.length !== 1 ||
        !isObject(account) ||
        !(account.isDisabled === false || asCount(account.isDisabled) === 0) ||
        !Array.isArray(account.supportDepartmentIds) ||
        !account.supportDepartmentIds.some((item: unknown) => asCount(item) === deptid)
    ) {
        throw new UserError('Could not confirm an enabled reply administrator assigned to the ticket department.');
    }
}
const summaryFields = [
    'id',
    'ticketid',
    'tid',
    'deptid',
    'deptname',
    'userid',
    'contactid',
    'date',
    'subject',
    'status',
    'priority',
    'requestor_type',
    'lastreply',
    'flag',
    'service',
];
const replyFields = ['replyid', 'userid', 'contactid', 'requestor_type', 'date', 'message', 'admin'];

export const support: Tool[] = [
    {
        name: 'get_tickets',
        action: 'GetTickets',
        description:
            'List tickets with bounded pagination and minimal summaries. Email filters anonymous guest tickets only.',
        input: z
            .strictObject({
                ...page,
                deptid: id.optional(),
                clientid: id.optional(),
                email: email.optional(),
                status: text.optional(),
                subject: text.optional(),
            })
            .refine(
                (p) => !(p.clientid !== undefined && p.email !== undefined),
                'Use a clientid or a non-client email, not both'
            ),
        async execute(p, ctx) {
            const q = { limitstart: 0, limitnum: 25, ...p };
            const data = await ctx.read('GetTickets', q);
            const tickets = rows(data.tickets, 'ticket').map((item) => {
                if (
                    !isObject(item) ||
                    !asCount(item.id) ||
                    (p.clientid !== undefined && asCount(item.userid) !== p.clientid) ||
                    (p.email !== undefined &&
                        (asCount(item.userid) !== 0 || requestor(item) !== lowerEmail(p.email))) ||
                    (p.deptid !== undefined && asCount(item.deptid) !== p.deptid)
                ) {
                    throw new UserError('WHMCS returned a ticket outside the requested scope.');
                }
                return only(item, summaryFields);
            });
            return { ...shapePage(data, tickets.length, q.limitstart, q.limitnum), tickets: { ticket: tickets } };
        },
    },
    {
        name: 'get_ticket',
        action: 'GetTicket',
        description:
            'Read a ticket by ticketid or public ticketnum. Supply clientid to verify ownership before returning replies. Omits access codes, addresses, attachments and private notes.',
        input: z
            .strictObject({
                ...ticketTarget,
                clientid: id
                    .optional()
                    .describe('Expected client account ID; checked locally against the response'),
                repliessort: z.enum(['ASC', 'DESC']).optional(),
            })
            .refine(oneTicket, 'Provide one ticketid or ticketnum'),
        async execute(p, ctx) {
            const data = await getTicket(p, ctx);
            if (p.clientid !== undefined && asCount(data.userid) !== p.clientid) {
                throw new UserError('Ticket does not belong to the expected client. Result withheld.');
            }
            return {
                result: 'success',
                untrustedContent: true,
                ...only(data, [...summaryFields, 'message', 'admin']),
                replies: { reply: rows(data.replies, 'reply').map((r) => only(r, replyFields)) },
            };
        },
    },
    {
        name: 'get_ticket_reply_context',
        action: 'GetTicketReplyContext',
        depends: ['GetTicket'],
        sensitive: true,
        description:
            'Preview the ticket requestor and CC recorded on a ticket for operator approval. WHMCS mail routing and preferences can affect actual delivery.',
        input: z.strictObject(ticketTarget).refine(oneTicket, 'Provide one ticketid or ticketnum'),
        async execute(p, ctx) {
            const data = await getTicket(p, ctx);
            return {
                result: 'success',
                ...only(data, ['ticketid', 'tid', 'deptid', 'userid']),
                requestor_email: requestor(data) ?? null,
                cc: addressList(data.cc),
            };
        },
    },
    {
        name: 'get_ticket_notes',
        action: 'GetTicketNotes',
        sensitive: true,
        description:
            'Read private administrator notes for an internal ticket ID. Never include these notes in customer-facing replies.',
        input: z.strictObject({ ticketid }),
        async execute(p, ctx) {
            const data = await ctx.read('GetTicketNotes', p);
            const notes = rows(data.notes, 'note').map((note) =>
                only(note, ['id', 'noteid', 'admin', 'date', 'message'])
            );
            checkTotal(data, notes.length);
            return {
                result: 'success',
                untrustedContent: true,
                ticketid: p.ticketid,
                totalresults: notes.length,
                notes: { note: notes },
            };
        },
    },
    {
        name: 'open_ticket',
        action: 'OpenTicket',
        write: true,
        depends: [
            'GetSupportDepartments',
            'GetClientsDetails',
            'GetContacts',
            'GetClientsProducts',
            'GetClientsDomains',
        ],
        description:
            'Open a client or guest ticket. For a client, optional userid is a user login and contactid is a client contact; supply at most one. Admin opening is unavailable via the remote API. WHMCS can send email unless noemail is true.',
        input: z
            .strictObject({
                deptid: id,
                subject: text,
                message,
                ...client,
                userid: id.optional(),
                ...guest,
                priority: priority.optional(),
                serviceid: id.optional(),
                domainid: id.optional(),
                admin: z.literal(false).optional(),
                ...options,
                preventClientClosure: z.boolean().optional(),
                attachments,
            })
            .superRefine((p, ctx) => {
                if (
                    p.clientid === undefined
                        ? !p.name ||
                          !p.email ||
                          p.userid !== undefined ||
                          p.contactid !== undefined ||
                          p.serviceid !== undefined ||
                          p.domainid !== undefined
                        : p.name !== undefined ||
                          p.email !== undefined ||
                          (p.userid !== undefined && p.contactid !== undefined)
                ) {
                    ctx.addIssue({
                        code: 'custom',
                        message:
                            'Choose a client (optionally one linked user or contact), or a guest name and email',
                    });
                }
                if (p.serviceid !== undefined && p.domainid !== undefined) {
                    ctx.addIssue({ code: 'custom', message: 'Associate a service or domain, not both' });
                }
            }),
        async prepare(p, ctx) {
            checkPublicText(p.subject, p.message);
            if (!(await departments({}, ctx)).some((dept) => asCount(dept.id) === p.deptid)) {
                throw new UserError(
                    'The ticket department could not be confirmed within the API account assignments.'
                );
            }
            if (p.clientid !== undefined) await checkClient(p.clientid, p.userid, ctx);
            if (p.contactid !== undefined) await checkContact(p.clientid, p.contactid, ctx);
            await checkLinkedResource(p, ctx);
            return attach(p);
        },
    },
    {
        name: 'add_ticket_reply',
        action: 'AddTicketReply',
        write: true,
        depends: ['GetTicket', 'GetSupportStatuses', 'GetContacts', 'GetAdminUsers'],
        description:
            'Reply on a ticket by its internal ID. Choose one author: assigned admin, ticket client (optionally their contact), or the ticket guest. Admin replies that can send email require confirmed requestor and CC; set noemail to suppress mail.',
        input: z
            .strictObject({
                ticketid,
                message,
                ...client,
                ...guest,
                adminusername: adminusername.optional(),
                status: text.optional(),
                ...options,
                attachments,
                expected_requestor_email: email.optional(),
                expected_cc: z.array(email).max(20).optional(),
            })
            .superRefine((p, ctx) => {
                const isAdmin = p.adminusername !== undefined;
                const isClient = p.clientid !== undefined;
                const isGuest = p.name !== undefined || p.email !== undefined;
                if (
                    Number(isAdmin) + Number(isClient) + Number(isGuest) !== 1 ||
                    (isGuest && (!p.name || !p.email)) ||
                    (p.contactid !== undefined && !isClient)
                ) {
                    ctx.addIssue({
                        code: 'custom',
                        message:
                            'Specify one author: adminusername, clientid (optionally contactid), or guest name and email',
                    });
                }
                const confirmRouting = isAdmin && p.noemail !== true;
                if (
                    confirmRouting
                        ? p.expected_requestor_email === undefined
                        : p.expected_requestor_email !== undefined || p.expected_cc !== undefined
                ) {
                    ctx.addIssue({
                        code: 'custom',
                        message:
                            'Confirm requestor email (and any CC) only for an admin reply that may send email',
                    });
                }
            }),
        async prepare(p, ctx) {
            checkPublicText(p.message);
            const data = await getTicket(p, ctx);
            const deptid = asCount(data.deptid);
            if (p.adminusername !== undefined) {
                await checkAdmin(p.adminusername, deptid, ctx);
                if (
                    p.noemail !== true &&
                    (requestor(data) !== lowerEmail(p.expected_requestor_email) ||
                        addressList(data.cc).join(',') !== addressList(p.expected_cc).join(','))
                ) {
                    throw new UserError('The recorded requestor or CC differs from approval; no reply sent.');
                }
            } else if (p.clientid !== undefined) {
                if (asCount(data.userid) !== p.clientid)
                    throw new UserError('The ticket does not belong to the reply client.');
                if (p.contactid !== undefined) await checkContact(p.clientid, p.contactid, ctx);
            } else if (asCount(data.userid) !== 0 || requestor(data) !== lowerEmail(p.email)) {
                throw new UserError('The reply guest does not match the ticket requestor.');
            }
            await checkStatus(p.status, deptid, ctx);
            const { expected_requestor_email, expected_cc, ...api } = p;
            return attach(api);
        },
    },
    {
        name: 'add_ticket_note',
        action: 'AddTicketNote',
        write: true,
        description:
            'Add a private administrator note by internal ticket ID or public ticket number. Notes are not customer replies and do not send a reply email.',
        input: z
            .strictObject({ ...ticketTarget, message, markdown: z.boolean().optional(), attachments })
            .refine(oneTicket, 'Provide one ticketid or ticketnum'),
        prepare: attach,
    },
    {
        name: 'update_ticket',
        action: 'UpdateTicket',
        write: true,
        depends: ['GetSupportStatuses', 'GetSupportDepartments'],
        description:
            'Update ticket properties by internal ID. Use a configured status. Here userid means client account ID, not a user login.',
        input: z
            .strictObject({
                ticketid,
                deptid: id.optional(),
                subject: text.optional(),
                userid: id.optional(),
                ...guest,
                priority: priority.optional(),
                status: text.optional(),
                flag: id.optional(),
                removeFlag: z.literal(true).optional(),
                preventClientClosure: z.boolean().optional(),
            })
            .superRefine(({ ticketid, ...p }, ctx) => {
                if (!Object.keys(p).length)
                    ctx.addIssue({ code: 'custom', message: 'Provide at least one ticket change' });
                if (
                    (p.userid !== undefined && (p.name !== undefined || p.email !== undefined)) ||
                    (p.name === undefined) !== (p.email === undefined)
                ) {
                    ctx.addIssue({
                        code: 'custom',
                        message: 'Provide the client account ID or a paired guest name and email',
                    });
                }
                if (p.flag !== undefined && p.removeFlag)
                    ctx.addIssue({ code: 'custom', message: 'Set or remove a flag, not both' });
            }),
        async prepare(p, ctx) {
            checkPublicText(p.subject);
            if (
                p.deptid !== undefined &&
                !(await departments({}, ctx)).some((dept) => asCount(dept.id) === p.deptid)
            ) {
                throw new UserError(
                    'The ticket department could not be confirmed within the API account assignments.'
                );
            }
            await checkStatus(p.status, p.deptid, ctx);
            return p;
        },
    },
    {
        name: 'delete_ticket',
        action: 'DeleteTicket',
        write: true,
        description:
            'Permanently delete a ticket and its replies by internal ticket ID. A public number cannot be used as the ID.',
        input: z.strictObject({ ticketid }),
    },
    {
        name: 'get_support_departments',
        action: 'GetSupportDepartments',
        description:
            'List support departments and counts visible within the WHMCS API account assignments. Bypassing department assignments is not available.',
        input: z.strictObject({ ignore_dept_assignments: z.literal(false).optional() }),
        async execute(p, ctx) {
            const list = await departments(p, ctx);
            return { result: 'success', totalresults: list.length, departments: { department: list } };
        },
    },
    {
        name: 'get_support_statuses',
        action: 'GetSupportStatuses',
        description: 'List configured ticket statuses and counts, optionally scoped to a department.',
        input: z.strictObject({ deptid: id.optional() }),
        async execute(p, ctx) {
            const list = await statuses(p.deptid, ctx);
            return { result: 'success', totalresults: list.length, statuses: { status: list } };
        },
    },
];
