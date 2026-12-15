// Zod refinements remain authoritative. Mirror representable combinations in
// draft-7 for clients that build forms and tool calls before running the server.
const required = (...keys: string[]) => ({ required: keys });
const any = (...names: string[]) => ({ anyOf: names.map((name) => required(name)) });
const one = (...names: string[]) => ({ oneOf: names.map((name) => required(name)) });
const without = (...names: string[]) => ({ not: any(...names) });
const exclusiveScope = (all: string, ...keys: string[]) => ({ oneOf: [any(...keys), required(all)] });
const ticket = one('ticketid', 'ticketnum');
const invoiceScope = exclusiveScope('all_clients', 'clientid', 'userid');
const service = one('serviceid', 'accountid');
const invoiceChanges = ['paymentmethod', 'date', 'duedate', 'notes'];
export const selectors: Record<string, object> = {
    get_client_details: one('clientid', 'email'),
    get_client_products: any('clientid', 'serviceid', 'domain'),
    get_invoices: invoiceScope,
    overdue_report: invoiceScope,
    get_transactions: any('invoiceid', 'clientid', 'transid'),
    get_orders: exclusiveScope('all', 'id', 'userid', 'requestor_id'),
    get_ticket: ticket,
    get_ticket_reply_context: ticket,
    get_tickets: { not: required('clientid', 'email') },
    get_servers: { not: required('serviceId', 'addonId') },
    get_module_queue: { dependencies: { relatedId: ['serviceType'] } },
    add_client: one('owner_user_id', 'securityqid'),
    update_client: { minProperties: 2 },
    update_user: { minProperties: 2 },
    create_quote: one('userid', 'prospect'),
    update_invoice: {
        oneOf: [
            any(...invoiceChanges),
            required('draft_edit'),
            required('status'),
            required('publish'),
            required('publishandsendemail'),
        ],
        if: any('publish', 'publishandsendemail'),
        then: required('expected'),
        else: without('expected'),
    },
    add_ticket_note: ticket,
    open_ticket: {
        oneOf: [
            { ...required('clientid'), ...without('name', 'email') },
            {
                ...required('name', 'email'),
                ...without('clientid', 'userid', 'contactid', 'serviceid', 'domainid'),
            },
        ],
        allOf: [{ not: required('userid', 'contactid') }, { not: required('serviceid', 'domainid') }],
    },
    add_ticket_reply: {
        oneOf: [required('clientid'), required('adminusername'), required('name', 'email')],
        dependencies: { name: ['email'], email: ['name'], contactid: ['clientid'] },
        if: {
            ...required('adminusername'),
            not: { ...required('noemail'), properties: { noemail: { const: true } } },
        },
        then: required('expected_requestor_email'),
        else: without('expected_requestor_email', 'expected_cc'),
    },
    update_ticket: {
        minProperties: 2,
        dependencies: { name: ['email'], email: ['name'] },
        allOf: [{ not: required('userid', 'email') }, { not: required('flag', 'removeFlag') }],
    },
    register_domain: one('domainid', 'domain'),
    update_domain_nameservers: { dependencies: { ns5: ['ns4'], ns4: ['ns3'] } },
    module_create: service,
    module_suspend: service,
    module_unsuspend: service,
    module_terminate: service,
    module_change_password: service,
    update_client_product: {
        ...any('domain', 'nextduedate', 'paymentmethod', 'billingcycle'),
        dependencies: { billingcycle: ['autorecalc'] },
    },
    send_email: {
        oneOf: [required('messagename'), required('customsubject', 'custommessage')],
        dependencies: { customsubject: ['custommessage'], custommessage: ['customsubject'] },
        if: { properties: { type: { const: 'invoice' } } },
        then: required('currency', 'expectedBalance'),
        else: without('currency', 'expectedBalance'),
    },
};

// Only fixed, reviewed text may cross the protocol boundary. Never include
// submitted keys, data, URLs, validation internals or hidden action names.
const invoiceHint =
    'Specify a client account (clientid or userid) or explicitly set all_clients to true, never both scopes.';
const ticketHint = 'Supply exactly one internal ticketid or public ticketnum, preserving any leading zeros.';
const serviceHint = 'Supply exactly one serviceid or legacy accountid, not both.';
const hints: Record<string, string> = {
    get_client_details: 'Supply exactly one clientid or email.',
    get_client_products: 'Supply a clientid, serviceid or exact domain. A product ID alone is not a scope.',
    get_invoices: invoiceHint,
    overdue_report: invoiceHint,
    get_orders: 'Specify id, userid or requestor_id, or explicitly set all to true for a global list.',
    get_transactions: 'Supply an invoiceid, clientid or exact transid.',
    get_ticket: ticketHint,
    get_ticket_reply_context: ticketHint,
    add_ticket_note: ticketHint,
    get_tickets: 'Use clientid for account tickets or email for guest tickets, never both.',
    module_create: serviceHint,
    module_suspend: serviceHint,
    module_unsuspend: serviceHint,
    module_terminate: serviceHint,
    module_change_password: serviceHint,
    update_invoice: 'Select one change: metadata, draft lines, status, or publication with reviewed terms.',
    payment_report: 'Use clientid and inclusive YYYY-MM-DD dates, from no later than to.',
};
export function inputHint(name: string, restricted: boolean, write: boolean) {
    if (restricted && write) return 'Use only the test fields and approved account shown in this tool’s schema.';
    if (restricted && name !== 'get_currencies') {
        if (name === 'get_invoice')
            return 'Supply clientid and the internal invoiceid from this account’s recent invoice list.';
        if (name === 'get_ticket')
            return 'Supply clientid and the internal ticketid from this account’s recent ticket list.';
        if (name === 'get_user_permissions')
            return 'Supply client_id and its verified owner user_id from recent client details.';
        if (name === 'payment_report') return hints.payment_report;
        if (['get_orders', 'get_client_contacts', 'get_quotes'].includes(name))
            return 'Use userid for the approved client account, not the user login.';
        return 'Use the approved clientid and only the fields shown in the scoped schema.';
    }
    return hints[name] ?? 'Check required fields, allowed values and input formats in the enabled tool schema.';
}
