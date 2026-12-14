import { z } from 'zod';
import { Decimal } from 'decimal.js';
import { UserError, type Context, type Params, type Tool } from '../types.js';
import { id, label, page, toggle, date } from './common.js';
const emailType = z.enum(['general', 'invoice', 'product', 'domain', 'support', 'affiliate']);
const related = {
    id,
    clientid: id,
    type: emailType,
    messagename: label.optional(),
    customsubject: label.optional(),
    custommessage: z.string().min(1).max(24000).optional(),
    expectedBalance: z
        .string()
        .regex(/^\d{1,12}(\.\d{1,4})?$/)
        .optional(),
    currency: z
        .string()
        .regex(/^[A-Z]{3}$/)
        .optional(),
};
const email = z
    .strictObject(related)
    .refine(
        (p) => (p.messagename ? !p.customsubject && !p.custommessage : !!(p.customsubject && p.custommessage)),
        'Provide a named template or a complete custom email, not both.'
    )
    .refine((p) =>
        p.type === 'invoice' ? !!(p.currency && p.expectedBalance) : !p.currency && !p.expectedBalance
    );
async function prepareEmail(p: Params, ctx: Context) {
    const { type, id, clientid, currency, expectedBalance, ...message } = p;
    let owner: unknown;
    switch (type) {
        case 'general': {
            const client = (await ctx.read('GetClientsDetails', { clientid: id })).client;
            owner = client.id ?? client.client_id;
            break;
        }
        case 'invoice': {
            const invoice = await ctx.read('GetInvoice', { invoiceid: id });
            owner = invoice.userid;
            if (Number(owner) !== clientid) throw new UserError('Invoice owner differs from reviewed client.');
            const code =
                invoice.currencycode ??
                invoice.currency_code ??
                (await ctx.read('GetClientsDetails', { clientid })).client.currency_code;
            if (
                invoice.status !== 'Unpaid' ||
                !new Decimal(invoice.balance).isPositive() ||
                new Decimal(invoice.balance).isZero() ||
                !new Decimal(invoice.balance).eq(expectedBalance) ||
                code !== currency
            ) {
                throw new UserError(
                    'Invoice is not unpaid or the expected balance or currency changed. Review the invoice.'
                );
            }
            break;
        }
        case 'product':
            owner = (await ctx.read('GetClientsProducts', { serviceid: id })).products.product[0]?.clientid;
            break;
        case 'domain':
            owner = (await ctx.read('GetClientsDomains', { domainid: id })).domains.domain[0]?.userid;
            break;
        case 'support':
            owner = (await ctx.read('GetTicket', { ticketid: id })).userid;
            break;
        case 'affiliate': {
            const row = (await ctx.read('GetAffiliates', { userid: clientid })).affiliates.affiliate.find(
                (a: Params) => Number(a.id) === id
            );
            owner = row?.clientid ?? row?.userid;
            break;
        }
    }
    if (Number(owner) !== clientid) throw new UserError('Email target does not match the intended client.');
    if (message.messagename) {
        const templates = await ctx.read('GetEmailTemplates', { type });
        if (
            !templates.emailtemplates.emailtemplate.some(
                (t: Params) => t.name === message.messagename && (!t.type || t.type === type)
            )
        ) {
            throw new UserError('Template is not available for this related record type.');
        }
    }
    return { id, ...message, ...(!message.messagename ? { customtype: type } : {}) };
}
export const system: Tool[] = [
    {
        name: 'get_stats',
        action: 'GetStats',
        description: 'WHMCS business metrics and optional daily history (up to 90 days).',
        input: z.strictObject({ timeline_days: z.int().min(1).max(90).optional() }),
    },
    {
        name: 'get_admin_users',
        action: 'GetAdminUsers',
        sensitive: true,
        description: 'Administrator identifiers, display names, roles and disabled flags only.',
        input: z.strictObject({ roleid: id.optional(), include_disabled: toggle }),
    },
    {
        name: 'get_payment_methods',
        action: 'GetPaymentMethods',
        description: 'Installed payment method system names and display labels.',
        input: z.strictObject({}),
    },
    {
        name: 'get_currencies',
        action: 'GetCurrencies',
        description: 'WHMCS currency codes and configured rates.',
        input: z.strictObject({}),
    },
    {
        name: 'get_activity_log',
        action: 'GetActivityLog',
        sensitive: true,
        description: 'Activity event metadata, excluding log text, email and IP values.',
        input: z.strictObject({
            ...page,
            clientid: id.optional(),
            date: date.optional(),
            description: label.optional(),
            user: label.optional(),
            ipaddress: z.union([z.ipv4(), z.ipv6()]).optional(),
        }),
        prepare: (p, ctx) => {
            if (!p.date || ctx.dateFormat === 'YYYY-MM-DD') return p;
            const [y, m, d] = p.date.split('-');
            return { ...p, date: ctx.dateFormat === 'DD/MM/YYYY' ? `${d}/${m}/${y}` : `${m}/${d}/${y}` };
        },
    },
    {
        name: 'log_activity',
        action: 'LogActivity',
        write: true,
        description: 'Write a short, non-sensitive activity entry for an optional client.',
        input: z.strictObject({ clientid: id.optional(), description: label }),
    },
    {
        name: 'get_email_templates',
        action: 'GetEmailTemplates',
        description: 'Names of available client email templates by type and language.',
        input: z.strictObject({ type: emailType.optional(), language: label.optional() }),
    },
    {
        name: 'send_email',
        action: 'SendEmail',
        write: true,
        description:
            'Send one named or custom email after checking client ownership. Supply the related record id, not always the client ID. Invoice mail requires the exact current balance and currency.',
        input: email,
        prepare: prepareEmail,
        depends: [
            'GetClientsDetails',
            'GetInvoice',
            'GetClientsProducts',
            'GetClientsDomains',
            'GetTicket',
            'GetAffiliates',
            'GetEmailTemplates',
        ],
    },
    {
        name: 'get_todo_items',
        action: 'GetToDoItems',
        sensitive: true,
        description: 'Administrative task summaries.',
        input: z.strictObject({
            ...page,
            status: z.enum(['Incomplete', 'New', 'Pending', 'In Progress', 'Completed']).optional(),
        }),
    },
    {
        name: 'get_affiliates',
        action: 'GetAffiliates',
        description: 'Affiliate balance summaries; userid denotes a client.',
        input: z.strictObject({ ...page, userid: id.optional() }),
    },
    {
        name: 'activate_affiliate',
        action: 'AffiliateActivate',
        write: true,
        description: 'Activate a client as an affiliate if not already active.',
        input: z.strictObject({ userid: id }),
        depends: ['GetAffiliates'],
        prepare: async (p, ctx) => {
            const data = await ctx.read('GetAffiliates', p);
            if (data.affiliates.affiliate.length) throw new UserError('Client already has an affiliate record.');
            return p;
        },
    },
    {
        name: 'get_promotions',
        action: 'GetPromotions',
        sensitive: true,
        description: 'Promotion details and validity by coupon code.',
        input: z.strictObject({ code: label.optional() }),
    },
];
