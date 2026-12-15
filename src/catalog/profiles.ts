import { tools } from '../registry.js';
import { UserError } from '../types.js';

// Use existing engine policies, not a second runtime authorization mechanism.
// All values in this file are synthetic and used ONLY for documentation or offline discovery.
const ordinary = tools.filter((t) => !t.write && !t.sensitive).map((t) => t.action);
const extended = tools.filter((t) => !t.write).map((t) => t.action);
const scoped = [
    'GetClientsDetails',
    'GetContacts',
    'GetClientsProducts',
    'GetClientsDomains',
    'GetDomainExpiryReport',
    'GetTickets',
    'GetTicket',
    'GetUserPermissions',
    'GetInvoices',
    'GetInvoice',
    'GetCredits',
    'GetQuotes',
    'GetTransactions',
    'OverdueReport',
    'PaymentReport',
    'GetCurrencies',
    'GetOrders',
];
function admin(actions: string[], restricted = false) {
    const sensitive = tools.filter((t) => t.sensitive && actions.includes(t.action)).map((t) => t.action);
    return {
        WHMCS_READ_ONLY: 'true',
        WHMCS_ALLOWED_ACTIONS: actions.join(','),
        ...(sensitive.length ? { WHMCS_SENSITIVE_ACTIONS: sensitive.join(',') } : {}),
        ...(restricted ? { WHMCS_ALLOWED_CLIENT_IDS: '<approved-client-ids>' } : {}),
    };
}
export const profiles: Record<string, NodeJS.ProcessEnv> = {
    connectivity: admin(['GetCurrencies']),
    domains: admin(['GetClientsDetails', 'GetClientsDomains', 'GetDomainExpiryReport'], true),
    support: admin(['GetClientsDetails', 'GetClientsProducts', 'GetTickets', 'GetTicket'], true),
    starter: admin([
        'GetStats',
        'GetClients',
        'GetClientsDetails',
        'GetProducts',
        'GetPaymentMethods',
        'GetCurrencies',
    ]),
    billing: admin(
        [
            'GetClientsDetails',
            'GetInvoices',
            'GetInvoice',
            'OverdueReport',
            'GetTransactions',
            'PaymentReport',
            'GetCurrencies',
            'GetCredits',
        ],
        true
    ),
    restricted: admin(scoped, true),
    standard: admin(ordinary),
    extended: admin(extended),
    rest: { WHMCS_REST_ENABLED: 'true', WHMCS_ALLOWED_ACTIONS: 'RestGetInvoices,RestGetInvoice' },
    'rest-cart': {
        WHMCS_REST_ENABLED: 'true',
        WHMCS_ALLOWED_ACTIONS: 'RestGetInvoices,RestGetInvoice,RestGetCartCount',
    },
};
export function previewEnvironment(name: string): NodeJS.ProcessEnv {
    if (!Object.hasOwn(profiles, name))
        throw new UserError('Unknown discovery profile. See --help for supported names.');
    const base = profiles[name];
    return {
        ...base,
        ...(base.WHMCS_ALLOWED_CLIENT_IDS ? { WHMCS_ALLOWED_CLIENT_IDS: '71,82' } : {}),
        WHMCS_AUDIT: 'false',
        ...(base.WHMCS_REST_ENABLED
            ? {
                  WHMCS_REST_URL: 'https://preview.invalid/',
                  WHMCS_REST_STATE: 'preview',
                  ...(name === 'rest-cart' ? { WHMCS_REST_CART_ID: 'preview' } : {}),
              }
            : {
                  WHMCS_API_URL: 'https://preview.invalid/',
                  WHMCS_API_IDENTIFIER: 'offline-id',
                  WHMCS_API_SECRET: 'offline-placeholder',
              }),
    };
}
