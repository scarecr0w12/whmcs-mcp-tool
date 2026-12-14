import { z } from 'zod';
import { UserError, type Context, type Params, type Tool } from '../types.js';
import { id, date, label, page, rows, toggle } from './common.js';

const cycles = z.enum(['Monthly', 'Quarterly', 'Semi-Annually', 'Annually', 'Biennially', 'Triennially']);
const service = { serviceid: id.optional(), accountid: id.optional().describe('Deprecated alias for serviceid') };
const oneService = (p: Params) => (p.serviceid === undefined) !== (p.accountid === undefined);
async function checkedService(p: Params, ctx: Context, states?: string[]) {
    const { accountid, ...input } = p;
    const serviceid = input.serviceid ?? accountid;
    const data = await ctx.read('GetClientsProducts', { serviceid });
    const matches = rows(data.products.product);
    if (
        matches.length !== 1 ||
        Number(matches[0].id) !== serviceid ||
        (states && !states.includes(matches[0].status))
    ) {
        throw new UserError('Service not found or not in a permitted lifecycle state.');
    }
    return { ...input, serviceid };
}
function moduleTool(name: string, action: string, description: string, states: string[]): Tool {
    return {
        name,
        action,
        description,
        write: true,
        depends: ['GetClientsProducts'],
        input: z
            .strictObject({ ...service, ...(action === 'ModuleSuspend' ? { suspendreason: label } : {}) })
            .refine(oneService),
        prepare: (p, ctx) => checkedService(p, ctx, states),
    };
}
export const services: Tool[] = [
    {
        name: 'get_products',
        action: 'GetProducts',
        description: 'Catalog product pricing by product, group or module.',
        input: z.strictObject({
            pid: z.union([id, z.array(id).min(1).max(50)]).optional(),
            gid: id.optional(),
            module: label.optional(),
        }),
        prepare: (p) => ({ ...p, pid: Array.isArray(p.pid) ? p.pid.join(',') : p.pid }),
    },
    {
        name: 'get_product_groups',
        action: 'CatalogGroupIds',
        depends: ['GetProducts'],
        description:
            'Distinct group IDs represented by returned products. Excludes empty groups and cannot supply group names.',
        input: z.strictObject({}),
        execute: async (_, ctx) => {
            const data = await ctx.read('GetProducts');
            const ids = new Set(
                rows(data.products.product)
                    .map((x) => Number(x.gid))
                    .filter((n) => Number.isSafeInteger(n) && n > 0)
            );
            return {
                result: 'success',
                partial: true,
                productgroups: { productgroup: [...ids].map((id) => ({ id })) },
            };
        },
    },
    {
        name: 'get_servers',
        action: 'GetServers',
        sensitive: true,
        description: 'Minimal provisioning server inventory, without host addresses or credentials.',
        input: z
            .strictObject({ fetchStatus: toggle, serviceId: id.optional(), addonId: id.optional() })
            .refine((p) => !(p.serviceId && p.addonId)),
    },
    {
        name: 'get_module_queue',
        action: 'GetModuleQueue',
        sensitive: true,
        description: 'Pending module actions without raw upstream errors.',
        input: z
            .strictObject({
                relatedId: id.optional(),
                serviceType: z.enum(['domain', 'service', 'addon']).optional(),
                moduleName: label.optional(),
                moduleAction: label.optional(),
                since: date.optional(),
            })
            .refine((p) => !p.relatedId || !!p.serviceType),
    },
    moduleTool('module_create', 'ModuleCreate', 'Provision a pending service. May create external accounts.', [
        'Pending',
    ]),
    moduleTool('module_suspend', 'ModuleSuspend', 'Suspend an active service with an explicit reason.', [
        'Active',
    ]),
    moduleTool('module_unsuspend', 'ModuleUnsuspend', 'Reactivate a suspended service.', ['Suspended']),
    moduleTool(
        'module_terminate',
        'ModuleTerminate',
        'Permanently terminate this service. External data may be destroyed.',
        ['Active', 'Suspended']
    ),
    moduleTool(
        'module_change_password',
        'ModuleChangePw',
        'Rotate a service password from an operator-provided secret file, never chat.',
        ['Active']
    ),
    {
        name: 'update_client_product',
        action: 'UpdateClientProduct',
        write: true,
        depends: ['GetClientsProducts'],
        description:
            'Change local service details. A billing cycle change requires explicit price recalculation intent.',
        input: z
            .strictObject({
                serviceid: id,
                domain: z.hostname().optional(),
                nextduedate: date.optional(),
                paymentmethod: label.optional(),
                billingcycle: cycles.optional(),
                autorecalc: toggle,
            })
            .refine(
                (p) =>
                    !!(p.domain || p.nextduedate || p.paymentmethod || p.billingcycle) &&
                    (!p.billingcycle || p.autorecalc !== undefined)
            ),
        prepare: (p, ctx) => checkedService(p, ctx, ['Active', 'Pending', 'Suspended']),
    },
    {
        name: 'upgrade_product',
        action: 'UpgradeProduct',
        write: true,
        depends: ['GetClientsProducts'],
        description:
            'Calculate or place a product upgrade. Set calconly=true for a quote. Both modes require approval because the upstream action can place orders.',
        input: z.strictObject({
            serviceid: id,
            newproductid: id,
            newproductbillingcycle: cycles,
            paymentmethod: label,
            calconly: z.boolean(),
            promocode: label.optional(),
        }),
        prepare: async (p, ctx) => ({
            ...(await checkedService(p, ctx, ['Active'])),
            type: 'product',
            newproductbillingcycle: p.newproductbillingcycle.toLowerCase().replaceAll('-', ''),
        }),
    },
];

async function order(p: Params, ctx: Context) {
    const found = await ctx.read('GetOrders', { id: p.orderid });
    const matches = rows(found.orders.order);
    if (matches.length !== 1 || Number(matches[0].id) !== p.orderid || matches[0].status !== p.expectedStatus) {
        throw new UserError('Order not found or its status changed. Review it again.');
    }
    const { expectedStatus, ...request } = p;
    return request;
}
const current = { orderid: id, expectedStatus: label };
export const orders: Tool[] = [
    {
        name: 'get_orders',
        action: 'GetOrders',
        description: 'Scoped order summaries. Set all=true for an intentional unscoped list.',
        input: z
            .strictObject({
                ...page,
                id: id.optional(),
                userid: id.optional(),
                requestor_id: id.optional(),
                status: label.optional(),
                all: z.literal(true).optional(),
            })
            .refine((p) => !!(p.id || p.userid || p.requestor_id) !== !!p.all),
        prepare: ({ all, ...p }) => p,
    },
    {
        name: 'get_order_statuses',
        action: 'GetOrderStatuses',
        description: 'Configured order statuses and counts.',
        input: z.strictObject({}),
    },
    {
        name: 'accept_order',
        action: 'AcceptOrder',
        write: true,
        depends: ['GetOrders'],
        description:
            'Accept a pending order. Choose registrar submission, provisioning and notification separately.',
        input: z.strictObject({
            ...current,
            expectedStatus: z.literal('Pending'),
            serverid: id.optional(),
            serviceusername: label.optional(),
            registrar: label.optional(),
            sendregistrar: z.boolean(),
            autosetup: z.boolean(),
            sendemail: z.boolean(),
        }),
        prepare: order,
    },
    {
        name: 'cancel_order',
        action: 'CancelOrder',
        write: true,
        depends: ['GetOrders'],
        description:
            'Cancel the selected order. Explicitly choose whether to cancel subscriptions and suppress email.',
        input: z.strictObject({
            ...current,
            expectedStatus: z.literal('Pending'),
            cancelsub: z.boolean(),
            noemail: z.boolean(),
        }),
        prepare: order,
    },
    {
        name: 'delete_order',
        action: 'DeleteOrder',
        write: true,
        depends: ['GetOrders'],
        description: 'Delete the order record, not simply cancel it.',
        input: z.strictObject({ ...current, expectedStatus: z.enum(['Cancelled', 'Fraud']) }),
        prepare: order,
    },
    {
        name: 'fraud_order',
        action: 'FraudOrder',
        write: true,
        depends: ['GetOrders'],
        description: 'Mark a reviewed order as fraud; specify subscription handling.',
        input: z.strictObject({ ...current, cancelsub: z.boolean() }),
        prepare: order,
    },
    {
        name: 'pending_order',
        action: 'PendingOrder',
        write: true,
        depends: ['GetOrders'],
        description: 'Return the reviewed order to Pending.',
        input: z.strictObject(current),
        prepare: order,
    },
];
