import type { Entry } from './types.js';
import { z } from 'zod';

const success = z.literal('success');
const scalar = z.union([z.string(), z.number(), z.boolean()]);
const optionalScalar = scalar.optional();
const listSummary = {
    count: optionalScalar,
    totalresults: optionalScalar,
    startnumber: optionalScalar,
    numreturned: optionalScalar,
};
const serviceId = 'Positive WHMCS service record ID, not a client account ID or catalog product ID.';
const serviceTarget = {
    serviceid: `${serviceId} Supply either serviceid or accountid, not both.`,
    accountid: 'Deprecated alias for serviceid, not a client account ID. Supply only if serviceid is omitted.',
};
const orderId = 'Positive internal WHMCS order ID from the order list, not the displayed order number.';
const pendingOrder = { orderid: orderId, expectedStatus: 'Use Pending; the stored status must still match.' };
const reviewedOrder = {
    orderid: orderId,
    expectedStatus: 'Exact, case-sensitive current status from the reviewed order. A mismatch stops the action.',
};
const cancelSubscription =
    'Boolean: true requests cancellation of an associated subscription; false leaves it alone.';
const billingCycles = 'Monthly, Quarterly, Semi-Annually, Annually, Biennially or Triennially.';
const gateway = 'Configured payment gateway module identifier, not its display name.';

const productPrices = z.strictObject({
    monthly: optionalScalar,
    quarterly: optionalScalar,
    semiannually: optionalScalar,
    annually: optionalScalar,
    biennially: optionalScalar,
    triennially: optionalScalar,
    msetupfee: optionalScalar,
    qsetupfee: optionalScalar,
    ssetupfee: optionalScalar,
    asetupfee: optionalScalar,
    bsetupfee: optionalScalar,
    tsetupfee: optionalScalar,
});

const product = z.strictObject({
    pid: optionalScalar,
    gid: optionalScalar,
    type: optionalScalar,
    name: optionalScalar,
    module: optionalScalar,
    paytype: optionalScalar,
    slug: optionalScalar,
    product_url: optionalScalar,
    allowqty: optionalScalar,
    quantity_available: optionalScalar,
    pricing: z.record(z.string().regex(/^[A-Z]{3}$/), productPrices),
});

const server = z.strictObject({
    id: optionalScalar,
    name: optionalScalar,
    type: optionalScalar,
    module: optionalScalar,
    active: optionalScalar,
    disabled: optionalScalar,
    maxaccounts: optionalScalar,
    activeServices: optionalScalar,
    maxAllowedServices: optionalScalar,
    percentUsed: optionalScalar,
    status: z.strictObject({ http: optionalScalar, load: optionalScalar, uptime: optionalScalar }).optional(),
});

const positiveDigits = /^[1-9]\d*$/;
const queueItem = z.strictObject({
    id: z.union([
        z.string().regex(positiveDigits),
        z.number().refine((value) => positiveDigits.test(String(value))),
    ]),
    serviceType: optionalScalar,
    serviceId: optionalScalar,
    moduleName: optionalScalar,
    moduleAction: optionalScalar,
    lastAttempt: optionalScalar,
    numRetries: optionalScalar,
    completed: optionalScalar,
    createdAt: optionalScalar,
    updatedAt: optionalScalar,
});

const orderItem = z.strictObject({
    type: optionalScalar,
    relid: optionalScalar,
    producttype: optionalScalar,
    product: optionalScalar,
    domain: optionalScalar,
    billingcycle: optionalScalar,
    amount: optionalScalar,
    status: optionalScalar,
});

const order = z.strictObject({
    id: optionalScalar,
    ordernum: optionalScalar,
    userid: optionalScalar,
    date: optionalScalar,
    amount: optionalScalar,
    invoiceid: optionalScalar,
    status: optionalScalar,
    paymentmethod: optionalScalar,
    paymentstatus: optionalScalar,
    lineitems: z.strictObject({ lineitem: z.array(orderItem) }),
});

export const servicesCatalog: Record<string, Entry> = {
    get_products: {
        title: 'List Products and Catalog Pricing',
        description:
            'Compare WHMCS catalog entries by product, group or module. Returns product summaries, configured recurring rates and setup fees by currency, not client-specific prices or order totals.',
        fields: {
            pid: 'One positive product ID or an array of 1–50 positive product IDs. Do not send comma-separated text.',
            gid: 'Positive product group ID to filter by, not a client group ID.',
            module: 'Configured provisioning module identifier to filter by, not a server ID.',
        },
        example: { pid: [72, 74], gid: 81 },
        response: {
            result: 'success',
            totalresults: 2,
            products: {
                product: [
                    {
                        pid: 72,
                        gid: 81,
                        type: 'hostingaccount',
                        name: 'Starter Hosting',
                        module: 'sample_hosting',
                        paytype: 'recurring',
                        slug: 'starter-hosting',
                        product_url: 'https://store.example.invalid/starter-hosting',
                        pricing: { USD: { monthly: '8.00', annually: '80.00', msetupfee: '0.00' } },
                    },
                    {
                        pid: 74,
                        gid: 81,
                        type: 'hostingaccount',
                        name: 'Plus Hosting',
                        module: 'sample_hosting',
                        paytype: 'recurring',
                        slug: 'plus-hosting',
                        product_url: 'https://store.example.invalid/plus-hosting',
                        pricing: { USD: { monthly: '14.00', annually: '140.00', msetupfee: '0.00' } },
                    },
                ],
            },
        },
        output: z.strictObject({
            result: success,
            ...listSummary,
            products: z.strictObject({ product: z.array(product) }),
        }),
    },
    get_product_groups: {
        title: 'Find Populated Product Group IDs',
        description:
            'Find group IDs to use as product filters. Derives distinct IDs from returned products, so groups with no visible products and group names are not included.',
        fields: {},
        example: {},
        response: { result: 'success', partial: true, productgroups: { productgroup: [{ id: 81 }] } },
        output: z.strictObject({
            result: success,
            partial: z.literal(true),
            productgroups: z.strictObject({ productgroup: z.array(z.strictObject({ id: z.int().positive() })) }),
        }),
    },
    get_servers: {
        title: 'List Provisioning Server Capacity',
        description:
            'Inspect provisioning inventory, service capacity and available health fields, optionally for one service or add-on. Does not include server addresses or credentials.',
        fields: {
            fetchStatus: 'Set true to request upstream health status (HTTP, load and uptime when available).',
            serviceId:
                'Positive service ID for the server lookup. Do not combine with addonId; note the capital I.',
            addonId: 'Positive service add-on record ID for the server lookup. Do not combine with serviceId.',
        },
        example: { serviceId: 76, fetchStatus: false },
        response: {
            result: 'success',
            servers: [
                {
                    id: 83,
                    name: 'Example Hosting Pool',
                    module: 'sample_hosting',
                    active: true,
                    activeServices: 24,
                    maxAllowedServices: 120,
                    percentUsed: 20,
                },
            ],
        },
        output: z.strictObject({ result: success, ...listSummary, servers: z.array(server) }),
    },
    get_module_queue: {
        title: 'Inspect Provisioning Module Queue',
        description:
            'Troubleshoot queued module work by record type, related ID, module, action or date. Returns attempt times, retry counts and completion flags when available, without raw module errors or private payloads.',
        fields: {
            relatedId: 'Positive ID of the related domain, service or add-on; requires serviceType.',
            serviceType: 'Related record type: domain, service or addon. May be supplied without relatedId.',
            moduleName: 'Exact provisioning module identifier to match, such as sample_hosting.',
            moduleAction: 'Exact queued module operation to match, such as CreateAccount.',
            since: 'Date filter for queue activity, in YYYY-MM-DD.',
        },
        example: {
            relatedId: 76,
            serviceType: 'service',
            moduleName: 'sample_hosting',
            moduleAction: 'CreateAccount',
        },
        response: {
            result: 'success',
            count: 1,
            queue: [
                {
                    id: 84,
                    serviceType: 'service',
                    serviceId: 76,
                    moduleName: 'sample_hosting',
                    moduleAction: 'CreateAccount',
                    lastAttempt: '2026-12-12 10:15:00',
                    numRetries: 1,
                    completed: false,
                },
            ],
        },
        output: z.strictObject({ result: success, ...listSummary, queue: z.array(queueItem) }),
    },
    module_create: {
        title: 'Provision a Pending Service',
        description:
            'Run the assigned module’s create command for a service still in Pending. This can create an external account; it does not create the WHMCS service record itself.',
        fields: serviceTarget,
        example: { serviceid: 76 },
        response: { result: 'success' },
    },
    module_suspend: {
        title: 'Suspend an Active Service',
        description:
            'Restrict access to an Active service through its assigned module. Include a reason. This is suspension, not account deletion or order cancellation.',
        fields: {
            ...serviceTarget,
            suspendreason: 'Nonblank reason for suspension, at most 200 characters. Do not include secrets.',
        },
        example: { serviceid: 78, suspendreason: 'Temporary suspension requested by the account owner.' },
        response: { result: 'success' },
    },
    module_unsuspend: {
        title: 'Restore a Suspended Service',
        description:
            'Run the assigned module’s unsuspend command to restore access. Use only for a service still marked Suspended; this is not initial provisioning.',
        fields: serviceTarget,
        example: { serviceid: 87 },
        response: { result: 'success' },
    },
    module_terminate: {
        title: 'Permanently Terminate a Service',
        description:
            'Run the assigned module’s terminate command for an Active or Suspended service. Use only for permanent removal: it may destroy the external account and its data.',
        fields: serviceTarget,
        example: { serviceid: 87 },
        response: { result: 'success' },
    },
    module_change_password: {
        title: 'Rotate an Active Service Password',
        description:
            'Change the service password through its assigned module for an Active service. The operator-configured secret file supplies the new password; never send a password in tool arguments or chat.',
        fields: serviceTarget,
        example: { serviceid: 78 },
        response: { result: 'success' },
    },
    update_client_product: {
        title: 'Update a Client Service Record',
        description:
            'Edit local WHMCS service details for an Active, Pending or Suspended service. Change at least one detail; changing the billing cycle requires an explicit price recalculation choice. This is not a provisioning command.',
        fields: {
            serviceid: serviceId,
            domain: 'New hostname stored on the service record, without a URL scheme, port or path.',
            nextduedate: 'New billing due date in YYYY-MM-DD, not a registration expiry date.',
            paymentmethod: gateway,
            billingcycle: `New billing cycle: ${billingCycles}`,
            autorecalc:
                'Explicit boolean required with billingcycle: true recalculates the recurring price; false does not.',
        },
        example: { serviceid: 78, billingcycle: 'Annually', autorecalc: true },
        response: { result: 'success', serviceid: 78 },
    },
    upgrade_product: {
        title: 'Quote or Place a Service Upgrade',
        description:
            'Price a product change for an Active service or place the upgrade order. Set calconly=true for a quote; false may create an order and invoice.',
        fields: {
            serviceid: serviceId,
            newproductid: 'Positive catalog product ID for the destination plan, not another service ID.',
            newproductbillingcycle: `Billing cycle for the destination plan: ${billingCycles}`,
            paymentmethod: gateway,
            calconly: 'Boolean: true calculates a quote only; false requests the upgrade order.',
            promocode: 'Optional promotion code already configured for the destination product and cycle.',
        },
        example: {
            serviceid: 78,
            newproductid: 74,
            newproductbillingcycle: 'Annually',
            paymentmethod: 'banktransfer',
            calconly: true,
        },
        response: { result: 'success', price: '60.00' },
    },
    get_orders: {
        title: 'List WHMCS Order Summaries',
        description:
            'Find orders and line-item summaries by order ID, client account or ordering user. Use all=true only for an intentional unscoped list; status alone is not a scope. Paginate to review more than one page.',
        scoped: 'List orders for the approved client account specified by userid (not a login ID). No prior lookup is required. Returns order status, amounts, payment and invoice references, and available line-item summaries; narrow by internal order ID, ordering user or status.',
        fields: {
            limitstart: 'Zero-based result offset, from 0 to 10,000,000.',
            limitnum: 'Maximum records to return on this page (1–100).',
            id: orderId,
            userid: 'Positive WHMCS client account ID that owns the order, not a user login ID.',
            requestor_id: 'Positive user login ID of the person who placed the order, not the client account ID.',
            status: 'WHMCS order status to filter by, such as Pending. This filter does not identify an account or order.',
            all: 'Set to true only when intentionally listing without id, userid or requestor_id.',
        },
        example: { userid: 71, status: 'Pending', limitstart: 0, limitnum: 25 },
        response: {
            result: 'success',
            totalresults: 1,
            startnumber: 0,
            numreturned: 1,
            orders: {
                order: [
                    {
                        id: 75,
                        ordernum: '390075',
                        userid: 71,
                        date: '2026-12-12 09:30:00',
                        amount: '8.00',
                        invoiceid: 85,
                        status: 'Pending',
                        paymentmethod: 'banktransfer',
                        paymentstatus: 'Unpaid',
                        lineitems: {
                            lineitem: [
                                {
                                    type: 'product',
                                    relid: 76,
                                    product: 'Starter Hosting',
                                    domain: 'example.invalid',
                                    billingcycle: 'Monthly',
                                    amount: '8.00',
                                    status: 'Pending',
                                },
                            ],
                        },
                    },
                ],
            },
        },
        output: z.strictObject({
            result: success,
            ...listSummary,
            orders: z.strictObject({ order: z.array(order) }),
        }),
    },
    get_order_statuses: {
        title: 'List Order Statuses and Counts',
        description:
            'Look up configured order status labels and their counts before filtering orders. Does not return individual orders or accept account filters.',
        fields: {},
        example: {},
        response: {
            result: 'success',
            statuses: {
                status: [
                    { title: 'Pending', count: 3 },
                    { title: 'Active', count: '20' },
                ],
            },
        },
        output: z.strictObject({
            result: success,
            ...listSummary,
            statuses: z.strictObject({
                status: z.array(z.strictObject({ title: optionalScalar, count: optionalScalar })),
            }),
        }),
    },
    accept_order: {
        title: 'Accept a Pending Order',
        description:
            'Accept an order only while it is still Pending. Decide separately whether to submit to the registrar, provision services, or notify the client; accepting with those options off still changes the order.',
        fields: {
            ...pendingOrder,
            serverid: 'Optional positive WHMCS provisioning server ID to assign.',
            serviceusername: 'Optional username to assign during setup, not a password.',
            registrar: 'Optional configured registrar module identifier to assign to the domain.',
            sendregistrar: 'Boolean: true submits applicable domain work to the registrar; false does not.',
            autosetup: 'Boolean: true requests automatic service provisioning; false skips it.',
            sendemail: 'Boolean: true requests the associated email notification; false skips it.',
        },
        example: {
            orderid: 75,
            expectedStatus: 'Pending',
            sendregistrar: false,
            autosetup: false,
            sendemail: false,
        },
        response: { result: 'success' },
    },
    cancel_order: {
        title: 'Cancel a Pending Order',
        description:
            'Cancel an order that is still Pending without deleting the order record. Explicitly choose whether to cancel the associated subscription and whether to suppress the cancellation email.',
        fields: {
            ...pendingOrder,
            cancelsub: cancelSubscription,
            noemail: 'Boolean: true suppresses the cancellation email; false does not suppress it.',
        },
        example: { orderid: 75, expectedStatus: 'Pending', cancelsub: false, noemail: true },
        response: { result: 'success' },
    },
    delete_order: {
        title: 'Delete a Cancelled or Fraud Order',
        description:
            'Permanently remove a reviewed order record only if it is still Cancelled or Fraud. Use cancellation instead when the order record should be retained.',
        fields: {
            orderid: orderId,
            expectedStatus: 'Exact current stored status: Cancelled or Fraud. A mismatch stops the deletion.',
        },
        example: { orderid: 86, expectedStatus: 'Cancelled' },
        response: { result: 'success' },
    },
    fraud_order: {
        title: 'Mark a Reviewed Order as Fraud',
        description:
            'Set a reviewed order’s status to Fraud after verifying its current status. Choose whether to cancel the associated subscription; this is a status change, not record deletion.',
        fields: { ...reviewedOrder, cancelsub: cancelSubscription },
        example: { orderid: 75, expectedStatus: 'Pending', cancelsub: false },
        response: { result: 'success' },
    },
    pending_order: {
        title: 'Return a Reviewed Order to Pending',
        description:
            'Return a reviewed order to Pending if its current status still matches. Use for status correction; it is not the Accept Order action and does not request provisioning.',
        fields: reviewedOrder,
        example: { orderid: 86, expectedStatus: 'Cancelled' },
        response: { result: 'success' },
    },
};
