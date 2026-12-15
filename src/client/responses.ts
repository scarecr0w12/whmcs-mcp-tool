import { UserError, type Params } from '../types.js';
import { fields } from '../tools/common.js';

// Each list declares its envelope, optional nested array, safe scalar fields and scope matchers.
// A missing projection is a hard failure, not permission to return the raw response.
type List = [string, string, string, Record<string, string>?];
const lists: Record<string, List> = {
    GetContacts: ['contacts', 'contact', 'id userid', { userid: 'userid' }],
    GetClients: ['clients', 'client', 'id firstname lastname companyname status datecreated groupid'],
    GetClientGroups: ['groups', 'group', 'id groupname discountpercent separateinvoices'],
    GetUsers: ['users', '', 'id firstname lastname datecreated'],
    GetClientsProducts: [
        'products',
        'product',
        'id clientid pid orderid name domain groupname regdate status recurringamount billingcycle nextduedate paymentmethod diskusage disklimit bwusage bwlimit',
        { clientid: 'clientid', serviceid: 'id', pid: 'pid', domain: 'domain' },
    ],
    GetClientsDomains: [
        'domains',
        'domain',
        'id userid domainname registrar regperiod regtype expirydate nextduedate donotrenew status recurringamount paymentmethod',
        { clientid: 'userid|clientid', domainid: 'id', domain: 'domainname' },
    ],
    GetProducts: [
        'products',
        'product',
        'pid gid type name module paytype slug product_url allowqty quantity_available',
        { gid: 'gid' },
    ],
    GetInvoices: [
        'invoices',
        'invoice',
        'id userid invoicenum date duedate datepaid subtotal tax tax2 credit total balance status paymentmethod currencycode',
        { userid: 'userid' },
    ],
    GetTransactions: [
        'transactions',
        'transaction',
        'id userid currency date gateway amountin amountout fees rate transid invoiceid refundid',
        { clientid: 'userid', invoiceid: 'invoiceid', transid: 'transid' },
    ],
    GetCredits: ['credits', 'credit', 'id date amount relid'],
    GetTickets: [
        'tickets',
        'ticket',
        'id tid deptid deptname userid date subject status priority lastreply flag service',
        { clientid: 'userid', deptid: 'deptid' },
    ],
    GetTicketNotes: ['notes', 'note', 'id noteid date message'],
    GetSupportDepartments: ['departments', 'department', 'id name awaitingreply opentickets'],
    GetSupportStatuses: ['statuses', 'status', 'title count color'],
    GetOrders: [
        'orders',
        'order',
        'id ordernum userid date amount invoiceid status paymentmethod paymentstatus',
        { id: 'id', userid: 'userid', requestor_id: 'requestor_id' },
    ],
    GetOrderStatuses: ['statuses', 'status', 'title count'],
    GetServers: [
        'servers',
        '',
        'id name type module active disabled maxaccounts activeServices maxAllowedServices percentUsed',
    ],
    GetModuleQueue: [
        'queue',
        '',
        'id serviceType serviceId moduleName moduleAction lastAttempt numRetries completed createdAt updatedAt',
    ],
    GetAdminUsers: ['admin_users', '', 'id roleId fullName isDisabled'],
    GetPaymentMethods: ['paymentmethods', 'paymentmethod', 'module displayname'],
    GetCurrencies: ['currencies', 'currency', 'id code prefix suffix rate default format'],
    GetActivityLog: ['activity', 'entry', 'id clientId userId adminId date', { clientid: 'clientId|userid' }],
    GetEmailTemplates: ['emailtemplates', 'emailtemplate', 'id name type language custom'],
    GetToDoItems: ['items', 'item', 'id date title status duedate admin'],
    GetAffiliates: [
        'affiliates',
        'affiliate',
        'id userid clientid date visitors paytype payamount balance withdrawn',
        { userid: 'clientid|userid' },
    ],
    GetPromotions: [
        'promotions',
        'promotion',
        'id code type recurring value cycles startdate expirationdate maxuses uses',
    ],
    GetQuotes: [
        'quotes',
        'quote',
        'id subject stage validuntil userid datecreated lastmodified datesent dateaccepted total currency',
        { userid: 'userid', quoteid: 'id' },
    ],
};
const stats =
    'income_today income_thismonth income_thisyear income_alltime orders_pending orders_today_cancelled orders_today_pending orders_today_fraud orders_today_active orders_today_total orders_yesterday_cancelled orders_yesterday_pending orders_yesterday_fraud orders_yesterday_active orders_yesterday_total orders_thismonth_total orders_thisyear_total tickets_allactive tickets_open tickets_awaitingreply tickets_flaggedtickets cancellations_pending todoitems_due networkissues_open billableitems_uninvoiced quotes_valid';
const invoice =
    'invoiceid invoicenum userid date duedate datepaid status paymentmethod subtotal credit tax tax2 total balance taxrate taxrate2 currencycode currency';
const ticket = 'ticketid tid deptid deptname userid date subject status priority lastreply flag service';
export const writeFields =
    'clientid owner_user_id user_id serviceid ticketid tid id quoteid invoiceid status amount invoicepaid newbalance affiliateid orderid newproductid price';
export const writeIds: Readonly<Record<string, string>> = {
    AddClient: 'clientid',
    UpdateClient: 'clientid',
    UpdateUser: 'user_id',
    UpdateClientProduct: 'serviceid',
    OpenTicket: 'id',
    UpdateTicket: 'ticketid',
    CreateInvoice: 'invoiceid',
    UpdateInvoice: 'invoiceid',
    CreateQuote: 'quoteid',
    AcceptQuote: 'invoiceid',
    ApplyCredit: 'invoiceid',
};
const object = (v: unknown): v is Params => !!v && typeof v === 'object' && !Array.isArray(v);
function valid(ok: unknown): asserts ok {
    if (!ok) throw new UserError('WHMCS response does not match the expected action contract.');
}
function confirmedId(value: unknown): number {
    valid((typeof value === 'string' && /^[1-9]\d*$/.test(value)) || typeof value === 'number');
    const id = Number(value);
    valid(Number.isSafeInteger(id) && id > 0);
    return id;
}
function matches(value: unknown, expected: unknown) {
    if (expected !== undefined && (value == null || String(value) !== String(expected))) {
        throw new UserError('WHMCS returned records outside the requested scope. Result withheld.');
    }
}
// The API reference uses camelCase; WHMCS 9.1 also serves snake_case queue rows.
// Translate only these fields, never arbitrary keys or the underlying module error text.
const queueAliases = {
    service_type: 'serviceType',
    service_id: 'serviceId',
    module_name: 'moduleName',
    module_action: 'moduleAction',
    last_attempt: 'lastAttempt',
    num_retries: 'numRetries',
    created_at: 'createdAt',
    updated_at: 'updatedAt',
};
function normalizeQueueRow(row: Params): Params {
    const safe = fields(row, lists.GetModuleQueue[2]);
    for (const [source, target] of Object.entries(queueAliases)) {
        if (!Object.hasOwn(row, source)) continue;
        const value = row[source];
        valid(value === null || ['number', 'string', 'boolean'].includes(typeof value));
        if (Object.hasOwn(row, target)) matches(row[target], value);
        if (value !== null) safe[target] = value;
    }
    valid(/^[1-9]\d*$/.test(String(safe.id)));
    return safe;
}

function list(data: Params, [outer, inner, , scope]: List, p: Params): Params[] {
    // Some WHMCS versions return bracketed JSON keys, even with responsetype=json.
    const raw = data[outer];
    let rows = inner && object(raw) ? raw[inner] : raw;
    if (raw && Object.keys(data).some((k) => k.startsWith(outer + '[')))
        throw new UserError('Ambiguous WHMCS collection.');
    if (!Array.isArray(rows) && !raw) {
        const prefix = outer + (inner ? `[${inner}]` : '');
        const collected = new Map<number, Params>();
        for (const key of Object.keys(data)) {
            if (!key.startsWith(prefix + '[')) continue;
            const m = /^\[(\d{1,6})\]\[([a-zA-Z][a-zA-Z0-9_]*)\]$/.exec(key.slice(prefix.length));
            if (!m) continue;
            const index = Number(m[1]);
            if (!collected.has(index)) collected.set(index, Object.create(null));
            collected.get(index)![m[2]] = data[key];
        }
        if (collected.size) {
            const entries = [...collected].sort(([a], [b]) => a - b);
            valid(entries.every(([index], i) => index === i));
            rows = entries.map(([, row]) => row);
        }
    }
    if (!rows && String(data.numreturned ?? data.totalresults ?? data.count) === '0') rows = [];
    valid(Array.isArray(rows) && rows.every(object));
    if (data.numreturned != null) valid(Number(data.numreturned) === rows.length);
    if (p.limitnum != null) valid(rows.length <= p.limitnum);
    if (p.limitstart != null && data.startnumber != null) valid(Number(data.startnumber) === p.limitstart);
    if (data.totalresults != null)
        valid(Number.isSafeInteger(Number(data.totalresults)) && Number(data.totalresults) >= rows.length);
    for (const row of rows)
        for (const [key, field] of Object.entries(scope ?? {})) {
            const candidate = field.split('|').find((k) => row[k] != null);
            const value = candidate ? row[candidate] : undefined;
            if (key === 'domain' && typeof p.domain === 'string' && typeof value === 'string')
                matches(value.toLowerCase(), p.domain.toLowerCase());
            else matches(value, p[key]);
        }
    return rows;
}
export function validateResponse(action: string, data: unknown, p: Params, write: boolean): Params {
    if (action === 'GetRegistrars' && !write && Array.isArray(data))
        return { result: 'success', registrars: data };
    valid(object(data));
    // GetRegistrars on WHMCS 9.1 can signal success via status instead of result.
    // This exception is read-only; reject conflicting flags and malformed rows.
    if (action === 'GetRegistrars' && !write && 'status' in data) {
        valid(data.status === 'success' && (!('result' in data) || data.result === 'success'));
        valid(!('message' in data) && !('error' in data) && !('errors' in data));
        valid(
            Array.isArray(data.registrars) &&
                data.registrars.every(
                    (r: unknown) =>
                        object(r) && typeof r.module === 'string' && /^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(r.module)
                )
        );
        for (const key of ['count', 'totalresults']) if (key in data) matches(data[key], data.registrars.length);
        return { result: 'success', registrars: data.registrars };
    }
    if (action === 'GetAdminUsers' && !write && !('result' in data)) valid(Array.isArray(data.admin_users));
    else valid(data.result === 'success');
    if (write) {
        const id = writeIds[action];
        if (id) {
            valid(/^[1-9]\d*$/.test(String(data[id])));
            matches(data[id], p[id]);
        }
        if (action === 'AddCredit') valid(data.newbalance != null && Number.isFinite(Number(data.newbalance)));
        return data;
    }
    const spec = lists[action];
    if (spec) {
        const [outer, inner] = spec;
        let rows = list(data, spec, p);
        if (action === 'GetCredits') matches(data.clientid, p.clientid);
        if (action === 'GetModuleQueue') {
            if ('count' in data) matches(data.count, rows.length);
            rows = rows.map(normalizeQueueRow);
            for (const row of rows) {
                matches(row.serviceId, p.relatedId);
                matches(row.serviceType, p.serviceType);
                matches(row.moduleName, p.moduleName);
                matches(row.moduleAction, p.moduleAction);
            }
        }
        if (action === 'GetProducts' && p.pid != null) {
            const ids = String(p.pid).split(',');
            valid(rows.every((row) => ids.includes(String(row.pid))));
        }
        // Normalized collections must not also appear as a second (flattened) data source.
        for (const key of Object.keys(data)) if (key.startsWith(`${outer}[`)) delete data[key];
        data[outer] = inner ? { [inner]: rows } : rows;
        return data;
    }
    switch (action) {
        case 'GetClientsDetails': {
            valid(object(data.client) && (data.client.id || data.client.client_id));
            // On this action userid denotes the legacy account ID, not the owner's login ID.
            const clientId = confirmedId(data.client.id ?? data.client.client_id);
            matches(clientId, p.clientid);
            for (const key of ['client_id', 'userid', 'id']) {
                if (Object.hasOwn(data.client, key)) matches(confirmedId(data.client[key]), clientId);
            }
            if (p.email) matches(String(data.client.email).toLowerCase(), p.email.toLowerCase());
            break;
        }
        case 'GetInvoice':
            matches(data.invoiceid, p.invoiceid);
            valid(
                data.userid &&
                    typeof data.status === 'string' &&
                    data.balance != null &&
                    /^-?\d+(\.\d+)?$/.test(String(data.balance))
            );
            break;
        case 'GetTicket':
            valid(data.ticketid && data.status);
            matches(data.ticketid, p.ticketid);
            matches(data.tid, p.ticketnum);
            break;
        case 'GetStats':
            valid(Object.keys(fields(data, stats)).length > 0);
            break;
        case 'GetTLDPricing':
            valid(object(data.pricing) && object(data.currency));
            matches(data.currency.id, p.currencyid);
            break;
        case 'DomainGetNameservers':
            valid(data.ns1 && data.ns2);
            break;
        case 'DomainGetLockingStatus':
            valid(['boolean', 'string', 'number'].includes(typeof data.lockstatus));
            break;
        case 'GetRegistrars':
            valid(Array.isArray(data.registrars) || object(data.registrars));
            break;
        case 'DomainGetWhoisInfo':
            for (const role of ['Registrant', 'Admin', 'Tech', 'Billing']) {
                if (typeof data[role] === 'string') data[role] = JSON.parse(data[role]);
                if (object(data[role]))
                    data[role] = Object.fromEntries(
                        Object.entries(data[role]).map(([k, v]) => [k.replaceAll('_', ' '), v])
                    );
            }
            valid(object(data.Registrant));
            break;
        case 'DomainWhois':
            valid(typeof data.status === 'string' && data.status.length > 0);
            break;
        case 'GetUserPermissions': {
            // Never label a permission list with IDs that the response did not confirm.
            matches(confirmedId(data.user_id), p.user_id);
            matches(confirmedId(data.client_id), p.client_id);
            const flags = ['is_owner', 'isOwner'].filter((key) => Object.hasOwn(data, key));
            const normalized = flags.map((key) => {
                const v = data[key];
                valid([true, false, 1, 0, '1', '0'].includes(v));
                return v === true || v === 1 || v === '1';
            });
            valid(new Set(normalized).size <= 1);
            if (normalized.length) data.is_owner = normalized[0];
            break;
        }
        default:
            throw new UserError('No validated contract for this read action.');
    }
    return data;
}

function mapPrices(value: unknown, key: RegExp, names: string) {
    if (!object(value)) return {};
    return Object.fromEntries(
        Object.entries(value)
            .filter(([k, v]) => key.test(k) && object(v))
            .map(([k, v]) => [k, fields(v, names)])
    );
}
function children(value: unknown, names: string) {
    return Array.isArray(value) ? value.filter(object).map((v) => fields(v, names)) : [];
}
export function project(action: string, data: Params, write: boolean): Params {
    const result: Params = { result: 'success' };
    if (write)
        return {
            ...result,
            ...fields(data, writeFields),
        };
    const spec = lists[action];
    if (spec) {
        const [outer, inner, keys] = spec;
        const items: Params[] = inner ? data[outer][inner] : data[outer];
        const rows = items.map((item) => {
            const row = fields(item, keys);
            if (action === 'GetProducts')
                row.pricing = mapPrices(
                    item.pricing,
                    /^[A-Z]{3}$/,
                    'monthly quarterly semiannually annually biennially triennially msetupfee qsetupfee ssetupfee asetupfee bsetupfee tsetupfee'
                );
            if (action === 'GetServers' && object(item.status))
                row.status = fields(item.status, 'http load uptime');
            if (action === 'GetUsers') row.clients = children(item.clients, 'id isOwner');
            if (action === 'GetOrders')
                row.lineitems = {
                    lineitem: children(
                        item.lineitems?.lineitem,
                        'type relid producttype product domain billingcycle amount status'
                    ),
                };
            return row;
        });
        return {
            ...result,
            ...fields(data, 'count totalresults startnumber numreturned'),
            [outer]: inner ? { [inner]: rows } : rows,
        };
    }
    switch (action) {
        case 'GetClientsDetails':
            return {
                ...result,
                client: fields(
                    data.client,
                    'id client_id owner_user_id firstname lastname companyname status credit currency_id groupid language datecreated'
                ),
                ...(object(data.stats)
                    ? {
                          stats: fields(
                              data.stats,
                              'numdueinvoices dueinvoicesbalance numoverdueinvoices overdueinvoicesbalance numproductsactive numproducts numdomains numdomainsactive numtickets numactivetickets'
                          ),
                      }
                    : {}),
            };
        case 'GetInvoice':
            return {
                ...result,
                ...fields(data, invoice),
                items: { item: children(data.items?.item, 'id type relid description amount taxed') },
            };
        case 'GetTicket':
            return {
                ...result,
                ...fields(data, ticket),
                replies: { reply: children(data.replies?.reply, 'replyid requestor_type date message') },
                untrustedContent: true,
            };
        case 'GetStats': {
            const timeline_data: Params = {};
            for (const metric of ['new_orders', 'accepted_orders', 'income', 'expenditure', 'new_tickets']) {
                const series = data.timeline_data?.[metric];
                if (object(series))
                    timeline_data[metric] = Object.fromEntries(
                        Object.entries(series)
                            .filter(
                                ([k, v]) =>
                                    /^\d{4}-\d{2}-\d{2}$/.test(k) &&
                                    ['number', 'string'].includes(typeof v) &&
                                    /^-?\d+(\.\d+)?$/.test(String(v))
                            )
                            .slice(0, 90)
                    );
            }
            return { ...result, ...fields(data, stats), timeline_data };
        }
        case 'GetTLDPricing': {
            const pricing = Object.fromEntries(
                Object.entries(data.pricing)
                    .filter(([k, v]) => /^[a-z0-9.-]{1,64}$/i.test(k) && object(v))
                    .map(([k, v]) => [k, mapPrices(v, /^(register|transfer|renew)$/, '1 2 3 4 5 6 7 8 9 10')])
            );
            return { ...result, currency: fields(data.currency, 'id code'), pricing };
        }
        case 'DomainGetNameservers':
            return { ...result, ...fields(data, 'ns1 ns2 ns3 ns4 ns5') };
        case 'DomainGetLockingStatus':
            return { ...result, ...fields(data, 'lockstatus') };
        case 'DomainGetWhoisInfo':
            for (const role of ['Registrant', 'Admin', 'Tech', 'Billing'])
                if (object(data[role])) {
                    result[role] = Object.fromEntries(
                        [
                            'First Name',
                            'Last Name',
                            'Organization Name',
                            'Country',
                            'Country Code',
                            'City',
                            'State',
                            'Organisation Name',
                        ]
                            .filter((k) => typeof data[role][k] === 'string')
                            .map((k) => [k, data[role][k]])
                    );
                }
            return result;
        case 'DomainWhois':
            return { ...result, status: data.status };
        case 'GetUserPermissions': {
            const permissions = Array.isArray(data.permissions)
                ? data.permissions
                : typeof data.permissions === 'string'
                  ? data.permissions.split(',')
                  : [];
            return {
                ...result,
                permissions: permissions.filter(
                    (p: unknown) => typeof p === 'string' && /^[a-z0-9_-]{1,64}$/i.test(p)
                ),
            };
        }
        default:
            throw new UserError('No output policy for this operation.');
    }
}
