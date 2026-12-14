import { z } from 'zod';
import { UserError, type Params } from '../types.js';
export const id = z.int().positive();
export const label = z.string().trim().min(1).max(200);
export const page = {
    limitstart: z.int().min(0).max(10_000_000).optional(),
    limitnum: z.int().min(1).max(100).optional(),
};
export const toggle = z.boolean().optional();
export const date = z.iso.date();
// A historical row can legitimately lack a recorded gateway. Never infer a module
// from the invoice or accept this read-side exception when recording a payment.
export function ledgerGateway(value: unknown): string | null {
    if (value === '') return null;
    if (typeof value !== 'string' || !/^[a-zA-Z0-9_][a-zA-Z0-9_-]{0,74}$/.test(value)) {
        throw new UserError('Unverifiable transaction gateway.');
    }
    return value;
}
export const fields = (row: Params, names: string): Params =>
    Object.fromEntries(
        names
            .split(' ')
            .filter((k) => ['string', 'number', 'boolean'].includes(typeof row[k]))
            .map((k) => [k, row[k]])
    );
export function rows(value: unknown): Params[] {
    if (!Array.isArray(value) || value.some((item) => typeof item !== 'object' || !item || Array.isArray(item))) {
        throw new UserError('Expected a list of WHMCS records.');
    }
    return value;
}
