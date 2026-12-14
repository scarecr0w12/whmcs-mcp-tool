import { Decimal } from 'decimal.js';
import { z } from 'zod';
import { UserError, type Tool } from '../types.js';
import { id, date, rows, ledgerGateway } from './common.js';

const amount = (value: unknown): Decimal => {
    if (!['number', 'string'].includes(typeof value) || !/^-?\d{1,12}(?:\.\d{1,4})?$/.test(String(value))) {
        throw new UserError('Cannot verify a transaction amount. No totals returned.');
    }
    return new Decimal(String(value));
};
const count = (value: unknown) =>
    /^\d+$/.test(String(value)) && Number.isSafeInteger(Number(value)) ? Number(value) : -1;
export const reports: Tool[] = [
    {
        name: 'payment_report',
        action: 'PaymentReport',
        sensitive: true,
        depends: ['GetTransactions', 'GetClientsDetails', 'GetCurrencies'],
        description:
            'Summarize one client’s recorded cash flows by currency and gateway over inclusive dates. Unspecified gateways form a separate null group. Check coverage; this is not recognized revenue.',
        input: z
            .strictObject({
                clientid: id,
                from: date,
                to: date,
                currency: z
                    .string()
                    .regex(/^[A-Z]{3}$/)
                    .optional(),
            })
            .refine((p) => p.from <= p.to),
        async execute(p, ctx) {
            const account = (await ctx.read('GetClientsDetails', { clientid: p.clientid })).client;
            const currencyList = rows((await ctx.read('GetCurrencies')).currencies.currency);
            const currencies = new Map<number, string>();
            for (const row of currencyList) {
                const currencyId = count(row.id);
                if (
                    currencyId <= 0 ||
                    currencies.has(currencyId) ||
                    typeof row.code !== 'string' ||
                    !/^[A-Z]{3}$/.test(row.code)
                )
                    throw new UserError('Invalid currency configuration.');
                currencies.set(currencyId, row.code);
            }
            if (
                !currencies.has(count(account.currency)) ||
                currencies.get(count(account.currency)) !== account.currency_code ||
                (p.currency && ![...currencies.values()].includes(p.currency))
            ) {
                throw new UserError('Cannot confirm the account or requested currency.');
            }
            const data = await ctx.read('GetTransactions', { clientid: p.clientid });
            const transactions = rows(data.transactions.transaction);
            const total = count(data.totalresults);
            if (
                total < transactions.length ||
                count(data.numreturned) !== transactions.length ||
                count(data.startnumber) !== 0
            )
                throw new UserError('Inconsistent transaction page.');
            const seen = new Set<number>();
            const groups = new Map<
                string,
                {
                    currency: string;
                    gateway: string | null;
                    entries: number;
                    received: Decimal;
                    paidOut: Decimal;
                    fees: Decimal;
                }
            >();
            for (const row of transactions) {
                const rowId = count(row.id);
                if (
                    rowId <= 0 ||
                    seen.has(rowId) ||
                    Number(row.userid) !== p.clientid ||
                    typeof row.date !== 'string' ||
                    !/^\d{4}-\d\d-\d\d(?: (?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d)?$/.test(row.date) ||
                    !date.safeParse(row.date.slice(0, 10)).success
                )
                    throw new UserError('Unverifiable transaction scope, date or duplicate. No totals returned.');
                seen.add(rowId);
                const recorded = row.date.slice(0, 10);
                if (recorded < p.from || recorded > p.to) continue;
                // WHMCS uses currency 0 for the linked client's account currency.
                const currencyId = count(row.currency);
                const currency = currencies.get(currencyId === 0 ? count(account.currency) : currencyId);
                const gateway = ledgerGateway(row.gateway);
                if (!currency) throw new UserError('Unverifiable transaction currency.');
                if (p.currency && p.currency !== currency) continue;
                // Keep null distinct from every valid system name, including the literal "null".
                const key = JSON.stringify([currency, gateway]);
                const group = groups.get(key) ?? {
                    currency,
                    gateway,
                    entries: 0,
                    received: new Decimal(0),
                    paidOut: new Decimal(0),
                    fees: new Decimal(0),
                };
                group.entries++;
                group.received = group.received.plus(amount(row.amountin));
                group.paidOut = group.paidOut.plus(amount(row.amountout));
                group.fees = group.fees.plus(amount(row.fees));
                groups.set(key, group);
            }
            return {
                result: 'success',
                clientid: p.clientid,
                from: p.from,
                to: p.to,
                timezone: ctx.timezone,
                groups: [...groups.values()].map(({ currency, gateway, entries, received, paidOut, fees }) => ({
                    currency,
                    gateway,
                    entries,
                    received: received.toFixed(),
                    paidOut: paidOut.toFixed(),
                    fees: fees.toFixed(),
                    net: received.minus(paidOut).minus(fees).toFixed(),
                })),
                coverage: {
                    upstreamTotal: total,
                    rowsScanned: transactions.length,
                    completeForClient: transactions.length === total,
                    serverDateFilter: false,
                },
            };
        },
    },
];
