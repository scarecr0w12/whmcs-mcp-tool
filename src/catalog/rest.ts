import type { Entry } from './types.js';
import { z } from 'zod';

const success = z.literal('success');
const page = z.int().min(1).max(10_000);
const pageSize = z.int().min(1).max(50);
const invoice = z.strictObject({
    id: z.int().positive(),
    status: z.enum(['Draft', 'Unpaid', 'Payment Pending', 'Paid', 'Collections', 'Cancelled', 'Refunded']),
    date_created: z.iso.date().nullish(),
    date_due: z.iso.date().nullish(),
    subtotal: z.number().optional(),
    total: z.number().optional(),
    balance: z.number().optional(),
});
const unpaidInvoice = {
    id: 84,
    status: 'Unpaid',
    date_created: '2026-07-16',
    date_due: '2026-07-30',
    subtotal: 20,
    total: 24,
    balance: 24,
};

export const restCatalog: Record<string, Entry> = {
    rest_get_invoices: {
        title: 'List Customer Invoices via REST',
        description:
            'Find invoice IDs, statuses, dates, and amounts for the configured customer session. Returns one page of up to 50 invoices; it does not search other customers or include line items.',
        fields: {
            page: 'One-based page number (1–10,000; defaults to 1).',
            page_size: 'Maximum number of invoices in the page (1–50; defaults to 25).',
        },
        example: { page: 1, page_size: 10 },
        response: { result: 'success', page: 1, page_size: 10, invoices: [unpaidInvoice] },
        output: z
            .strictObject({ result: success, page, page_size: pageSize, invoices: z.array(invoice).max(50) })
            .refine((result) => result.invoices.length <= result.page_size),
    },
    rest_get_invoice: {
        title: 'Get a Customer Invoice via REST',
        description:
            'Check the status, dates, and amounts of one invoice in the configured customer session. Use the invoice ID from the customer invoice list; line items are not returned.',
        fields: { invoice_id: 'Positive invoice ID (returned as id in the invoice list), not a customer ID.' },
        example: { invoice_id: 84 },
        response: { result: 'success', invoice: unpaidInvoice },
        output: z.strictObject({ result: success, invoice }),
    },
    rest_get_cart_count: {
        title: 'Count Customer Cart Items via REST',
        description:
            'Check how many items are in the cart configured for this customer session. The tool returns only the count, not cart contents, and does not modify the cart.',
        fields: {},
        example: {},
        response: { result: 'success', item_count: 2 },
        output: z.strictObject({ result: success, item_count: z.int().nonnegative() }),
    },
};
