import { z } from 'zod';
import { writeFields, writeIds } from '../client/responses.js';

// WHMCS versions differ in which optional acknowledgement fields they return.
// Match the same closed projection used at dispatch, not the raw upstream body.
const scalar = z.union([z.string(), z.number(), z.boolean()]);
const receiptFields = Object.fromEntries(writeFields.split(' ').map((key) => [key, scalar.optional()]));
const keyId = z.union([z.number().int().positive(), z.string().regex(/^[1-9]\d*$/)]);
const success = z.literal('success');
const testBase = { result: success, clientid: z.int().positive() };
const draft = z.strictObject({ ...testBase, invoiceid: z.int().positive(), status: z.literal('Draft') });
const tests: Record<string, z.ZodType> = {
    AddTicketNote: z.strictObject({
        ...testBase,
        ticketid: z.int().positive(),
        acknowledged: z.literal(true),
        contentVerified: z.literal(false),
    }),
    UpdateClient: z.strictObject({ ...testBase, markerOperation: z.enum(['append', 'remove']) }),
    CreateInvoice: draft,
    UpdateInvoice: draft,
    CreateQuote: z.strictObject({ ...testBase, quoteid: z.int().positive(), stage: z.literal('Draft') }),
    DeleteQuote: z.strictObject({ ...testBase, quoteid: z.int().positive(), deleted: z.literal(true) }),
};
export function writeReceipt(action: string, test: boolean) {
    if (test) {
        if (!tests[action]) throw Error('Missing test receipt schema');
        return tests[action];
    }
    const key = writeIds[action];
    return z.strictObject({ ...receiptFields, result: success, ...(key ? { [key]: keyId } : {}) });
}
