import { billing } from './tools/billing.js';
import { clients } from './tools/clients.js';
import { domains } from './tools/domains.js';
import { support } from './tools/support.js';
import { orders, services } from './tools/services.js';
import { reports } from './tools/reports.js';
import { system } from './tools/system.js';
import type { Tool } from './types.js';

export const tools: Tool[] = [
    ...clients,
    ...billing,
    ...support,
    ...domains,
    ...services,
    ...orders,
    ...system,
    ...reports,
];
export const resources: Record<string, string> = {
    stats: 'get_stats',
    products: 'get_products',
    'support/departments': 'get_support_departments',
    'payment-methods': 'get_payment_methods',
    currencies: 'get_currencies',
    servers: 'get_servers',
    'admin-users': 'get_admin_users',
    'tld-pricing': 'get_tld_pricing',
    promotions: 'get_promotions',
    'support/statuses': 'get_support_statuses',
    'admin/todo': 'get_todo_items',
};
