import type { Entry } from './types.js';
import { z } from 'zod';

const success = z.literal('success');
const count = z.int().nonnegative();
const id = z.int().positive();
const wireId = z.union([
    id,
    z
        .string()
        .regex(/^0*[1-9]\d*$/)
        .refine((value) => Number.isSafeInteger(Number(value))),
]);
// Client handlers preserve approved scalar values as supplied by WHMCS and omit absent or non-scalar values.
const scalar = z.union([z.string(), z.number(), z.boolean()]).optional();
function scalars<K extends string>(...keys: K[]): Record<K, typeof scalar> {
    return Object.fromEntries(keys.map((key) => [key, scalar])) as Record<K, typeof scalar>;
}

const pageOutput = { result: success, totalresults: count, startnumber: count, numreturned: count };
const pageFields = {
    limitstart: 'Zero-based row offset; defaults to 0.',
    limitnum: 'Maximum rows per page, 1–100; defaults to 25.',
};
const sorting = 'Sort direction: ASC (ascending) or DESC (descending).';
const clientStatus = 'Client account status: Active, Inactive or Closed.';
const accountId = 'Positive WHMCS client account ID, not a user login ID.';
const loginId = 'Positive WHMCS user login ID, not a client account ID.';
const profileFields = {
    firstname: 'First name on the client account.',
    lastname: 'Last name on the client account.',
    email: 'Client account email address, not a sign-in email change for a linked user.',
    address1: 'First line of the client billing address.',
    city: 'City or locality of the client billing address.',
    state: 'State, province or region of the client billing address.',
    postcode: 'Postal or ZIP code as text; preserve leading zeros.',
    country: 'Two-letter uppercase country code, such as US.',
    phonenumber: 'Client phone number as text, up to 50 characters; include the country code where applicable.',
    companyname: 'Company or organization name on the client account.',
    address2: 'Optional second address line, such as an apartment or suite.',
    currency: 'Positive numeric WHMCS currency ID, not a three-letter currency code.',
    groupid: 'WHMCS client group ID; 0 means no group.',
    language: 'WHMCS language name for the client account, such as english.',
    tax_id: 'Client tax registration identifier as text; send an empty string to request clearing it.',
    marketingoptin: 'Whether the client opted into marketing communications.',
    notes: 'Internal client account notes, up to 8,000 characters; do not include credentials.',
};
const permissionFields = { user_id: loginId, client_id: accountId };
const permission = z.enum([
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
]);
const summaryFields = scalars('id', 'firstname', 'lastname', 'companyname', 'datecreated', 'groupid', 'status');
const clientDetails = z
    .strictObject({
        ...summaryFields,
        id: wireId.optional(),
        client_id: wireId.optional(),
        ...scalars('owner_user_id', 'fullname', 'currency', 'currency_code', 'language', 'taxexempt', 'credit'),
    })
    .refine((client) => client.id !== undefined || client.client_id !== undefined);
const clientStats = z.strictObject(
    scalars(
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
        'numactivetickets'
    )
);
const service = z.strictObject({
    id: wireId,
    clientid: wireId,
    ...scalars(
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
        'status'
    ),
});
const firstPage = { result: 'success', totalresults: 1, startnumber: 0, numreturned: 1 };

export const clientsCatalog: Record<string, Entry> = {
    get_clients: {
        title: 'List Client Accounts',
        description:
            'Find a client account ID by listing one page of account summaries. Search matches the start of a name, company or email; it is not an exact lookup. Contact details and admin notes are omitted. For an exact lookup, use whmcs_get_client_details.',
        fields: {
            ...pageFields,
            sorting,
            status: 'Restrict results to accounts with this status: Active, Inactive or Closed.',
            search: 'Prefix of the client’s name, company or email address; not a substring search.',
            orderby: 'Account field to sort by, such as id, datecreated or lastname.',
        },
        example: { search: 'Juniper Studio', orderby: 'id', sorting: 'ASC', limitstart: 0, limitnum: 10 },
        response: {
            ...firstPage,
            clients: {
                client: [
                    {
                        id: '71',
                        firstname: 'Tess',
                        lastname: 'Morgan',
                        companyname: 'Juniper Studio',
                        status: 'Active',
                    },
                ],
            },
        },
        output: z.strictObject({
            ...pageOutput,
            clients: z.strictObject({ client: z.array(z.strictObject(summaryFields)) }),
        }),
    },
    get_client_details: {
        title: 'Get Client Account Details',
        description:
            'Look up one client account by exactly one clientid or email. Set stats: true to include reported billing, service, domain, quote and ticket totals. Returns a limited profile; no contact details, tax identifiers, custom fields or admin notes.',
        scoped: 'Get the summary and optional statistics for one approved clientid (account ID). If WHMCS reports a verified owner_user_id, that login can be used to look up the owner’s permissions for this client within five minutes on the same server process.',
        fields: {
            clientid: 'Exact positive WHMCS client account ID, not a login ID.',
            email: 'Exact client account email address; use instead of clientid in unrestricted mode.',
            stats: 'Set true to include available billing, service, domain, quote and support statistics.',
        },
        example: { clientid: 71, stats: true },
        response: {
            result: 'success',
            client: {
                id: '71',
                owner_user_id: '82',
                firstname: 'Tess',
                lastname: 'Morgan',
                companyname: 'Juniper Studio',
                status: 'Active',
                currency: 1,
                currency_code: 'USD',
                credit: '0.00',
            },
            stats: { numdueinvoices: 1, dueinvoicesbalance: '12.00', productsnumactive: 1, numtickets: 1 },
        },
        output: z.strictObject({ result: success, client: clientDetails, stats: clientStats.optional() }),
    },
    get_client_groups: {
        title: 'List Client Groups',
        description:
            'Find group IDs and review account-level settings such as discounts and separate invoicing before assigning a client to a group. Lists available groups, not their members.',
        fields: {},
        example: {},
        response: {
            result: 'success',
            totalresults: 1,
            groups: {
                group: [
                    { id: '91', groupname: 'Studio Partners', discountpercent: '5.00', separateinvoices: '0' },
                ],
            },
        },
        output: z.strictObject({
            result: success,
            totalresults: count,
            groups: z.strictObject({
                group: z.array(
                    z.strictObject(
                        scalars(
                            'id',
                            'groupname',
                            'groupcolour',
                            'discountpercent',
                            'susptermexempt',
                            'separateinvoices'
                        )
                    )
                ),
            }),
        }),
    },
    add_client: {
        title: 'Create a Client Account',
        description:
            'Create a billing account and link an existing owner login, or create a new owner using a configured security question. New-owner credentials are generated privately; use WHMCS password reset for access. New-owner welcome email is suppressed unless noemail is false.',
        fields: {
            ...profileFields,
            owner_user_id: 'Existing owner’s positive user login ID; provide this or securityqid, not both.',
            securityqid:
                'Configured WHMCS security question ID for a new owner; provide this or owner_user_id, not both.',
            noemail:
                'Set true to suppress the welcome email. Defaults to true for a new owner; for an existing owner, an omitted value is left to WHMCS.',
        },
        example: {
            firstname: 'Tess',
            lastname: 'Morgan',
            companyname: 'Juniper Studio',
            email: 'billing@example.invalid',
            address1: '123 Sample Avenue',
            city: 'Phoenix',
            state: 'AZ',
            postcode: '85004',
            country: 'US',
            phonenumber: '+1.4805550141',
            owner_user_id: 82,
            noemail: true,
        },
        response: { result: 'success', clientid: 71, owner_user_id: 82 },
    },
    update_client: {
        title: 'Update a Client Account Profile',
        description:
            'Change one or more profile, group, status or tax settings on an existing client account. Review the target and billing impact first. Does not edit login credentials or adjust the credit balance.',
        fields: {
            clientid: accountId,
            ...profileFields,
            status: clientStatus,
            taxexempt: 'Set true to mark the account tax exempt or false to remove that exemption.',
        },
        example: { clientid: 71, companyname: 'Juniper Studio LLC', groupid: 91 },
        response: { result: 'success', clientid: 71 },
    },
    delete_client: {
        title: 'Permanently Delete a Client Account',
        description:
            'Remove a client account and associated records permanently. Confirm the exact account and review retention requirements in WHMCS before proceeding. This tool does not request deletion of standalone user logins or transactions.',
        fields: { clientid: accountId },
        example: { clientid: 73 },
        response: { result: 'success' },
    },
    get_client_products: {
        title: 'List Purchased Client Services',
        description:
            'Find a purchased service or check its billing cycle and status. Scope one page by clientid, serviceid or exact domain; pid only narrows that scope. Credentials and module data are omitted.',
        scoped: 'List one page of purchased services for an approved clientid (account ID). Optionally narrow by serviceid, exact domain or pid. Returned services must belong to the requested client; credentials and module data are omitted.',
        fields: {
            ...pageFields,
            clientid: accountId,
            serviceid: 'Positive ID of a purchased service instance, not a catalog product ID.',
            domain: 'Exact domain on the service record, such as hosting.example.invalid; matched without regard to case.',
            pid: 'Positive catalog product ID; filters results in addition to a clientid, serviceid or domain.',
        },
        example: { clientid: 71, limitstart: 0, limitnum: 10 },
        response: {
            ...firstPage,
            products: {
                product: [
                    {
                        id: '93',
                        clientid: '71',
                        pid: '94',
                        name: 'Starter Hosting',
                        domain: 'hosting.example.invalid',
                        recurringamount: '12.00',
                        billingcycle: 'Monthly',
                        nextduedate: '2027-01-10',
                        status: 'Active',
                    },
                ],
            },
        },
        output: z.strictObject({ ...pageOutput, products: z.strictObject({ product: z.array(service) }) }),
    },
    get_users: {
        title: 'List User Logins',
        description:
            'Find login IDs and their linked client accounts in a bounded page. Filter by the start of a name or email. This sensitive directory read can return login email addresses; client account IDs are not login IDs.',
        fields: {
            ...pageFields,
            sorting,
            search: 'Prefix of the login’s name or email address; not a substring search.',
        },
        example: { search: 'tess@', sorting: 'ASC', limitstart: 0, limitnum: 10 },
        response: {
            ...firstPage,
            users: [
                {
                    id: '82',
                    firstname: 'Tess',
                    lastname: 'Morgan',
                    email: 'tess@example.invalid',
                    clients: [{ id: 71, isOwner: true }],
                },
            ],
        },
        output: z.strictObject({
            ...pageOutput,
            users: z.array(
                z.strictObject({
                    ...scalars('id', 'firstname', 'lastname', 'email', 'datecreated', 'language'),
                    clients: z.array(z.strictObject(scalars('id', 'isOwner', 'is_owner'))),
                })
            ),
        }),
    },
    get_client_contacts: {
        title: 'List Client Contact IDs',
        description:
            'Find contact IDs for a single client before using a contact on a ticket. The legacy userid field means client account ID. Returns one page of IDs only, not contact names or addresses.',
        scoped: 'List contact IDs for one approved client account. Pass the account ID in userid (not a login ID). Only IDs are returned; names and addresses are omitted.',
        fields: { ...pageFields, userid: 'Legacy name for the positive client account ID, not a user login ID.' },
        example: { userid: 71, limitstart: 0, limitnum: 10 },
        response: { ...firstPage, contacts: { contact: [{ id: '95', userid: '71' }] } },
        output: z.strictObject({
            ...pageOutput,
            contacts: z.strictObject({ contact: z.array(z.strictObject({ id: wireId, userid: wireId })) }),
        }),
    },
    update_user: {
        title: 'Update a User Login Profile',
        description:
            'Edit at least one name, email or language field on a user login. An email change can affect sign-in across all linked accounts. This does not update a client billing profile or reset a password.',
        fields: {
            user_id: loginId,
            firstname: 'First name on the user login profile.',
            lastname: 'Last name on the user login profile.',
            email: 'New sign-in email address for the user login across its linked accounts.',
            language: 'WHMCS language name for the login, such as english.',
        },
        example: { user_id: 83, email: 'support@example.invalid' },
        response: { result: 'success', user_id: 83 },
    },
    get_user_permissions: {
        title: 'Get User Permissions for a Client',
        description:
            'Inspect a login’s permission set for one client account, not its access across all accounts. Both response IDs must match the request; an omitted is_owner flag does not establish non-ownership.',
        scoped: 'Read permissions for the owner of an approved client_id (account ID). First call whmcs_get_client_details with the same account as clientid, then use its verified owner_user_id as user_id within five minutes on the same server process. Both response IDs must match.',
        fields: permissionFields,
        example: { client_id: 71, user_id: 82 },
        response: {
            result: 'success',
            client_id: 71,
            user_id: 82,
            is_owner: true,
            permissions: ['invoices', 'profile', 'tickets'],
        },
        output: z.strictObject({
            result: success,
            client_id: id,
            user_id: id,
            is_owner: z.boolean().optional(),
            permissions: z.array(permission),
        }),
    },
    update_user_permissions: {
        title: 'Replace User Permissions for a Client',
        description:
            'Replace a non-owner login’s entire permission set for one client account; any omitted grant is removed. The server reads back the result. If verification is inconclusive, check the current grants before retrying.',
        fields: {
            ...permissionFields,
            permissions:
                'Complete replacement list of 1–13 distinct WHMCS permission identifiers, such as profile or tickets. No wildcards or empty sets.',
        },
        example: { client_id: 71, user_id: 83, permissions: ['profile', 'tickets'] },
        response: { result: 'success' },
    },
};
