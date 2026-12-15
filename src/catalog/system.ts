import type { Entry } from './types.js';
import { z } from 'zod';

const success = z.literal('success');
// The admin projection preserves scalar types as received and omits missing or non-scalar values.
const scalar = z.union([z.string(), z.number(), z.boolean()]).optional();
const listFields = {
    result: success,
    count: scalar,
    totalresults: scalar,
    startnumber: scalar,
    numreturned: scalar,
};
const pagination = {
    limitstart: 'Zero-based offset of the first record to return (0–10,000,000).',
    limitnum: 'Maximum number of records to return in this page (1–100).',
};
const emailType = 'Email category: general, invoice, product, domain, support, or affiliate.';
const currencyDescription =
    'Look up configured currency codes, display settings, and conversion rates before interpreting amounts. Rates are installation settings, not live market quotes.';

const decimal = /^-?\d+(\.\d+)?$/;
const dailySeries = z
    .record(
        z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        z.union([z.string().regex(decimal), z.number().refine((value) => decimal.test(String(value)))])
    )
    .refine((series) => Object.keys(series).length <= 90);

export const systemCatalog: Record<string, Entry> = {
    get_stats: {
        title: 'Get WHMCS Business Statistics',
        description:
            'Use for an installation-wide snapshot of income, orders, support queues, and other operational counts. Request up to 90 days of daily history; this is not a client-level ledger.',
        fields: { timeline_days: 'Number of days of daily history to request (1–90).' },
        example: { timeline_days: 2 },
        response: {
            result: 'success',
            income_today: '24.00',
            orders_today_total: 2,
            tickets_open: 3,
            timeline_data: {
                new_orders: { '2026-07-15': 1, '2026-07-16': 2 },
                income: { '2026-07-15': '12.00', '2026-07-16': '24.00' },
            },
        },
        output: z.strictObject({
            result: success,
            income_today: scalar,
            income_thismonth: scalar,
            income_thisyear: scalar,
            income_alltime: scalar,
            orders_pending: scalar,
            orders_today_cancelled: scalar,
            orders_today_pending: scalar,
            orders_today_fraud: scalar,
            orders_today_active: scalar,
            orders_today_total: scalar,
            orders_yesterday_cancelled: scalar,
            orders_yesterday_pending: scalar,
            orders_yesterday_fraud: scalar,
            orders_yesterday_active: scalar,
            orders_yesterday_total: scalar,
            orders_thismonth_total: scalar,
            orders_thisyear_total: scalar,
            tickets_allactive: scalar,
            tickets_open: scalar,
            tickets_awaitingreply: scalar,
            tickets_flaggedtickets: scalar,
            cancellations_pending: scalar,
            todoitems_due: scalar,
            networkissues_open: scalar,
            billableitems_uninvoiced: scalar,
            quotes_valid: scalar,
            timeline_data: z.strictObject({
                new_orders: dailySeries.optional(),
                accepted_orders: dailySeries.optional(),
                income: dailySeries.optional(),
                expenditure: dailySeries.optional(),
                new_tickets: dailySeries.optional(),
            }),
        }),
    },
    get_admin_users: {
        title: 'List WHMCS Administrators',
        description:
            'Find administrator IDs for assignments, optionally filtering by role. Results include only IDs, display names, roles, and disabled flags.',
        fields: {
            roleid: 'Filter by positive administrator role ID (returned as roleId).',
            include_disabled: 'Set to true to include disabled administrators.',
        },
        example: { roleid: 73, include_disabled: false },
        response: {
            result: 'success',
            count: 1,
            admin_users: [{ id: 76, roleId: 73, fullName: 'Morgan Example', isDisabled: false }],
        },
        output: z.strictObject({
            ...listFields,
            admin_users: z.array(
                z.strictObject({ id: scalar, roleId: scalar, fullName: scalar, isDisabled: scalar })
            ),
        }),
    },
    get_payment_methods: {
        title: 'List WHMCS Payment Methods',
        description:
            'Find the configured gateway module name, rather than the display label, for billing calls. Returns only module names and display labels, not gateway settings.',
        fields: {},
        example: {},
        response: {
            result: 'success',
            paymentmethods: { paymentmethod: [{ module: 'banktransfer', displayname: 'Bank Transfer' }] },
        },
        output: z.strictObject({
            ...listFields,
            paymentmethods: z.strictObject({
                paymentmethod: z.array(z.strictObject({ module: scalar, displayname: scalar })),
            }),
        }),
    },
    get_currencies: {
        title: 'List Configured WHMCS Currencies',
        description: currencyDescription,
        scoped: currencyDescription,
        fields: {},
        example: {},
        response: {
            result: 'success',
            currencies: {
                currency: [
                    { id: 71, code: 'USD', prefix: '$', suffix: ' USD', rate: '1.00000', default: 1, format: 1 },
                    { id: 72, code: 'EUR', prefix: '€', suffix: ' EUR', rate: '0.92000', default: 0, format: 2 },
                ],
            },
        },
        output: z.strictObject({
            ...listFields,
            currencies: z.strictObject({
                currency: z.array(
                    z.strictObject({
                        id: scalar,
                        code: scalar,
                        prefix: scalar,
                        suffix: scalar,
                        rate: scalar,
                        default: scalar,
                        format: scalar,
                    })
                ),
            }),
        }),
    },
    get_activity_log: {
        title: 'List Activity Log Metadata',
        description:
            'Use to locate activity events by client, date, or other supplied filters. Returns one page of IDs and timestamps, without log text, email addresses, or IP addresses.',
        fields: {
            ...pagination,
            clientid: 'Positive client account ID to filter by (not a user login ID).',
            date: 'Activity date in YYYY-MM-DD; converted to the installation’s API date format when needed.',
            description: 'Log description search text, up to 200 characters; log text is not returned.',
            user: 'User value to search for in the log, up to 200 characters.',
            ipaddress: 'IPv4 or IPv6 address to filter by; the address is not returned.',
        },
        example: { limitstart: 0, limitnum: 25, clientid: 71, date: '2026-07-16' },
        response: {
            result: 'success',
            totalresults: 1,
            startnumber: 0,
            numreturned: 1,
            activity: { entry: [{ id: 91, clientId: 71, adminId: 76, date: '2026-07-16 09:15:00' }] },
        },
        output: z.strictObject({
            ...listFields,
            activity: z.strictObject({
                entry: z.array(
                    z.strictObject({ id: scalar, clientId: scalar, userId: scalar, adminId: scalar, date: scalar })
                ),
            }),
        }),
    },
    log_activity: {
        title: 'Record a WHMCS Activity Entry',
        description:
            'Add one short operational note to the WHMCS activity log, optionally linked to a client. Use non-sensitive text; the result acknowledges the write without returning the note.',
        fields: {
            clientid: 'Positive client account ID to associate with the entry; omit for a general log entry.',
            description: 'Activity note of 1–200 characters. Do not include secrets or private details.',
        },
        example: {
            clientid: 71,
            description: 'Completed the scheduled configuration review for hosting.example.invalid.',
        },
        response: { result: 'success' },
    },
    get_email_templates: {
        title: 'List Client Email Templates',
        description:
            'Find the exact template name to use before sending a client email. Filter by category or language; the response contains template metadata, not message bodies.',
        fields: {
            type: emailType,
            language: 'WHMCS template language name, such as english; omit for no language filter.',
        },
        example: { type: 'invoice', language: 'english' },
        response: {
            result: 'success',
            totalresults: 1,
            emailtemplates: {
                emailtemplate: [
                    { id: 81, name: 'Invoice Payment Reminder', type: 'invoice', language: 'english', custom: 0 },
                ],
            },
        },
        output: z.strictObject({
            ...listFields,
            emailtemplates: z.strictObject({
                emailtemplate: z.array(
                    z.strictObject({ id: scalar, name: scalar, type: scalar, language: scalar, custom: scalar })
                ),
            }),
        }),
    },
    send_email: {
        title: 'Send One Client Email',
        description:
            'Send one template or custom message after verifying the related record belongs to the intended client. Invoice mail requires an unpaid invoice with the exact reviewed positive balance and currency. Check delivery before retrying an uncertain send.',
        fields: {
            id: 'Positive ID of the client (general), invoice, service (product), domain, ticket (support), or affiliate record, as selected by type.',
            clientid:
                'Positive account ID of the intended client, not a user login ID. For general mail, repeat this ID in id.',
            type: emailType,
            messagename:
                'Exact name of an available template for this category (up to 200 characters). Do not supply custom fields with it.',
            customsubject: 'Custom subject (1–200 characters). Supply custommessage with it and omit messagename.',
            custommessage:
                'Custom message body (1–24,000 characters). Supply customsubject with it and omit messagename.',
            expectedBalance:
                'Invoice mail only: exact reviewed positive outstanding balance as a decimal string, with up to 12 digits before and 4 after the decimal point.',
            currency: 'Invoice mail only: exact three-letter uppercase currency code, such as USD.',
        },
        example: {
            id: 84,
            clientid: 71,
            type: 'invoice',
            messagename: 'Invoice Payment Reminder',
            expectedBalance: '24.00',
            currency: 'USD',
        },
        response: { result: 'success' },
    },
    get_todo_items: {
        title: 'List Administrative To-Do Items',
        description:
            'Use to review administrative tasks, optionally filtered by status. Each page contains task titles, dates, statuses, and assignment metadata, not task descriptions.',
        fields: {
            ...pagination,
            status: 'Task status: Incomplete, New, Pending, In Progress, or Completed.',
        },
        example: { limitstart: 0, limitnum: 25, status: 'In Progress' },
        response: {
            result: 'success',
            totalresults: 1,
            startnumber: 0,
            numreturned: 1,
            items: {
                item: [
                    {
                        id: 93,
                        date: '2026-07-15',
                        title: 'Review renewal settings',
                        status: 'In Progress',
                        duedate: '2026-07-20',
                        admin: 76,
                    },
                ],
            },
        },
        output: z.strictObject({
            ...listFields,
            items: z.strictObject({
                item: z.array(
                    z.strictObject({
                        id: scalar,
                        date: scalar,
                        title: scalar,
                        status: scalar,
                        duedate: scalar,
                        admin: scalar,
                    })
                ),
            }),
        }),
    },
    get_affiliates: {
        title: 'List Affiliate Account Summaries',
        description:
            'Look up affiliate records, commission balances, and withdrawals. To check one client’s enrollment, filter by client account ID using userid; results are paginated.',
        fields: {
            ...pagination,
            userid: 'Positive client account ID, not the affiliate record ID or a user login ID. Returned rows can identify the client as clientid or userid.',
        },
        example: { limitstart: 0, limitnum: 25, userid: 71 },
        response: {
            result: 'success',
            totalresults: 1,
            startnumber: 0,
            numreturned: 1,
            affiliates: {
                affiliate: [
                    {
                        id: 94,
                        clientid: 71,
                        date: '2026-06-22',
                        visitors: 14,
                        balance: '18.00',
                        withdrawn: '0.00',
                    },
                ],
            },
        },
        output: z.strictObject({
            ...listFields,
            affiliates: z.strictObject({
                affiliate: z.array(
                    z.strictObject({
                        id: scalar,
                        userid: scalar,
                        clientid: scalar,
                        date: scalar,
                        visitors: scalar,
                        paytype: scalar,
                        payamount: scalar,
                        balance: scalar,
                        withdrawn: scalar,
                    })
                ),
            }),
        }),
    },
    activate_affiliate: {
        title: 'Activate Client as an Affiliate',
        description:
            'Enroll one existing client in the affiliate program. The tool checks for an existing affiliate record first and refuses to activate the client again.',
        fields: { userid: 'Positive client account ID to enroll, not a user login ID or affiliate record ID.' },
        example: { userid: 72 },
        response: { result: 'success', affiliateid: 95 },
    },
    get_promotions: {
        title: 'List Promotion Rules',
        description:
            'Look up configured coupon discounts, validity dates, and usage limits, optionally by code. This does not apply the promotion or confirm checkout eligibility.',
        fields: { code: 'Promotion code to look up (up to 200 characters); omit to list promotions.' },
        example: { code: 'SUMMER26' },
        response: {
            result: 'success',
            totalresults: 1,
            promotions: {
                promotion: [
                    {
                        id: 96,
                        code: 'SUMMER26',
                        type: 'Percentage',
                        recurring: 0,
                        value: '10.00',
                        startdate: '2026-07-01',
                        expirationdate: '2026-08-31',
                        maxuses: 100,
                        uses: 12,
                    },
                ],
            },
        },
        output: z.strictObject({
            ...listFields,
            promotions: z.strictObject({
                promotion: z.array(
                    z.strictObject({
                        id: scalar,
                        code: scalar,
                        type: scalar,
                        recurring: scalar,
                        value: scalar,
                        cycles: scalar,
                        startdate: scalar,
                        expirationdate: scalar,
                        maxuses: scalar,
                        uses: scalar,
                    })
                ),
            }),
        }),
    },
};
