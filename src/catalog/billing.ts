import type { Entry } from './types.js';
import { z } from 'zod';

const success = { result: z.literal('success') };
const count = z.int().nonnegative();
const id = z.int().positive();
const rawId = z.union([id, z.string().regex(/^[1-9]\d*$/)]);
const rawCount = z.union([count, z.string().regex(/^(?:0|[1-9]\d*)$/)]);
const code = z.string().regex(/^[A-Z]{3}$/);
const fixedMoney = z.string().regex(/^-?\d+\.\d{2}$/);
const decimalText = z.string().regex(/^-?\d+(?:\.\d+)?$/);
const ledgerGateway = z
    .string()
    .regex(/^[a-zA-Z0-9_][a-zA-Z0-9_-]{0,74}$/)
    .nullable();
// These legacy fields are allowlisted, not coerced. WHMCS can omit them or send scalar variants.
const optionalScalar = z.union([z.string(), z.number(), z.boolean()]).optional();
const paging = { totalresults: count, startnumber: count, numreturned: count };
const invoiceScalars = {
    invoicenum: optionalScalar,
    date: optionalScalar,
    duedate: optionalScalar,
    datepaid: optionalScalar,
    subtotal: optionalScalar,
    tax: optionalScalar,
    tax2: optionalScalar,
    credit: optionalScalar,
    total: optionalScalar,
    status: optionalScalar,
    paymentmethod: optionalScalar,
};

const pageFields = {
    limitstart: 'Zero-based row offset, 0 to 1,000,000; defaults to 0.',
    limitnum: 'Page size, 1 to 100; the tool checks for a maximum of 25 rows if omitted.',
};
const clientId = 'Positive WHMCS client account ID, not the owner’s login ID.';
const scopeFields = {
    userid: 'Positive client account ID; alias of clientid, not a login ID. Both must match if supplied.',
    clientid: 'Positive client account ID; alias of userid. Both must match if supplied.',
    all_clients: 'Set true only to explicitly request all clients. Omit both account ID fields when set.',
};
const invoiceId = 'Positive internal WHMCS invoice ID, not the displayed invoice number.';
const quoteId = 'Positive internal WHMCS quote ID.';
const currency = 'Three-letter uppercase currency code, such as USD.';
const gateway = 'Active WHMCS gateway module name, such as mailin; not its display name.';
const invoiceDate = 'Invoice issue date, YYYY-MM-DD.';
const dueDate = 'Invoice due date, YYYY-MM-DD; cannot precede the issue date.';
const validUntil = 'Quote expiration date, YYYY-MM-DD.';
const invoiceNotes = 'Invoice notes, at most 8,000 characters; an empty string clears the notes on update.';
const transid =
    'Exact transaction reference, 1 to 191 characters; no leading or trailing whitespace or control characters.';
const money = 'Decimal string or number, with at most 12 integer digits and 2 decimal places';
const rate = 'Percentage from 0 to 100, with up to 3 decimal places, as a number or decimal string.';
const invoiceLines = {
    lineitems: 'One to 50 invoice lines, each with a description, amount, and taxed flag.',
    'lineitems.description': 'Nonblank invoice line text, up to 2,000 characters.',
    'lineitems.amount': `${money}. Must be nonnegative.`,
    'lineitems.taxed': 'Boolean; true if WHMCS should calculate tax on this line.',
    expected_total: `Reviewed invoice total including both taxes. ${money}; nonnegative.`,
    expected_tax: `Reviewed first tax amount, not a percentage. ${money}; nonnegative.`,
    expected_tax2: `Reviewed second tax amount, not a percentage. ${money}; nonnegative.`,
};
const quoteTerms = {
    subject: 'Nonblank quote subject, up to 255 characters.',
    validuntil: validUntil,
    lineitems: 'One to 50 quote lines, before taxes and discounts are calculated by WHMCS.',
    'lineitems.description': 'Nonblank quote line text, up to 2,000 characters.',
    'lineitems.quantity': 'Whole number of units, from 1 to 10,000.',
    'lineitems.unitprice': `Nonnegative price per unit before discount and tax. ${money}.`,
    'lineitems.discount': `Line discount as a percentage. ${rate}`,
    'lineitems.taxable': 'Boolean; true if the line is taxable.',
    expected_total: `Reviewed quote total after discounts and taxes. ${money}; nonnegative.`,
    proposal: 'Customer-facing proposal text, at most 8,000 characters.',
    customernotes: 'Customer-facing notes, at most 8,000 characters.',
};
const writeScope = {
    invoiceid: invoiceId,
    clientid: 'Positive client account ID that owns the invoice, not a login ID.',
    currency: `${currency} Must match the invoice account.`,
    expected_balance: `Reviewed positive invoice balance still due, not the original total. ${money}.`,
};
const noemail = 'Defaults to true to suppress payment email; set false to allow WHMCS to send it.';

function under(prefix: string, fields: Record<string, string>): Record<string, string> {
    return Object.fromEntries(Object.entries(fields).map(([key, value]) => [`${prefix}.${key}`, value]));
}

const sampleInvoice = {
    userid: '71',
    invoicenum: 'INV-0081',
    date: '2026-11-15',
    duedate: '2026-11-30',
    subtotal: '48.00',
    tax: '0.00',
    tax2: '0.00',
    credit: '0.00',
    total: '48.00',
    balance: '40.00',
    status: 'Unpaid',
    paymentmethod: 'mailin',
    currencycode: 'USD',
};
const sampleQuoteTerms = {
    subject: 'Sample site hosting renewal',
    validuntil: '2027-11-30',
    lineitems: [
        { description: 'Site hosting, one month', quantity: 2, unitprice: '24.00', discount: 0, taxable: false },
    ],
    expected_total: '48.00',
};

export const billingCatalog: Record<string, Entry> = {
    get_invoices: {
        title: 'List Invoices',
        description:
            'Fetch one bounded page of invoice summaries for one client, or explicitly for all clients. Use the internal invoice ID for detail and the balance, not the total, for what is still due. Compare the returned count and offset with the total before treating a page as complete.',
        scoped: 'Fetch one page for an approved client account using clientid, not a login ID. Compare returned count and offset with the total before treating it as complete. Invoice IDs on this page can be used with Get Invoice or an invoice-filtered List Transactions call for the same client in this server process for five minutes.',
        fields: {
            ...scopeFields,
            ...pageFields,
            status: 'Filter by Draft, Unpaid, Paid, Cancelled, Refunded, Collections, Payment Pending, or Overdue.',
            orderby: 'Sort by id, invoicenumber, date, duedate, total, or status.',
            order: 'Sort direction: asc (ascending) or desc (descending).',
        },
        example: { clientid: 71, status: 'Unpaid', limitstart: 0, limitnum: 10 },
        response: {
            result: 'success',
            totalresults: 1,
            startnumber: 0,
            numreturned: 1,
            invoices: { invoice: [{ id: '81', ...sampleInvoice }] },
        },
        output: z.strictObject({
            ...success,
            ...paging,
            invoices: z.strictObject({
                invoice: z.array(
                    z.strictObject({
                        ...invoiceScalars,
                        id: rawId,
                        userid: rawId,
                        balance: optionalScalar,
                        currencycode: optionalScalar,
                    })
                ),
            }),
        }),
    },
    get_invoice: {
        title: 'Get Invoice',
        description:
            'Fetch one invoice by internal ID, with an optional owner check. Returns line items, currency and current balance, not private notes or transaction details. Use the balance rather than the total to determine what is still due.',
        scoped: 'Fetch one invoice for an approved client using clientid and the internal invoiceid. First use List Invoices for the same client in this server process; that list proof expires after five minutes. The detail read rechecks ownership and looks up the account currency if the invoice omits it. Use balance, not total, for the amount due; notes and transaction details are omitted.',
        fields: { invoiceid: invoiceId, clientid: `${clientId} When supplied, must own the invoice.` },
        example: { invoiceid: 81, clientid: 71 },
        response: {
            result: 'success',
            invoiceid: '81',
            ...sampleInvoice,
            items: {
                item: [
                    {
                        id: '101',
                        type: 'Hosting',
                        relid: '111',
                        description: 'Site hosting',
                        amount: '48.00',
                        taxed: 0,
                    },
                ],
            },
            untrustedContent: true,
        },
        output: z.strictObject({
            ...success,
            ...invoiceScalars,
            invoiceid: rawId,
            userid: rawId,
            status: z.enum(['Draft', 'Unpaid', 'Paid', 'Cancelled', 'Refunded', 'Collections', 'Payment Pending']),
            balance: z.union([decimalText, z.number()]),
            taxrate: optionalScalar,
            taxrate2: optionalScalar,
            currencycode: code,
            items: z.strictObject({
                item: z.array(
                    z.strictObject({
                        id: optionalScalar,
                        type: optionalScalar,
                        relid: optionalScalar,
                        description: optionalScalar,
                        amount: optionalScalar,
                        taxed: optionalScalar,
                    })
                ),
            }),
            untrustedContent: z.literal(true),
        }),
    },
    create_invoice: {
        title: 'Create Draft Invoice',
        description:
            'Create a draft invoice for an existing client. WHMCS calculates the amounts; the tool verifies the saved lines, currency, tax and total against the reviewed inputs. It does not publish, email, or apply account credit.',
        fields: {
            userid: clientId,
            currency: `${currency} Must match the client account.`,
            ...invoiceLines,
            draft: 'Optional confirmation of draft mode; only true is accepted.',
            status: 'Optional status assertion; only Draft is accepted.',
            sendinvoice: 'Only false is accepted. Draft creation never emails the client.',
            autoapplycredit: 'Only false is accepted. Draft creation never uses account credit.',
            paymentmethod: gateway,
            taxrate: `First tax rate override. ${rate}`,
            taxrate2: `Second tax rate override. ${rate}`,
            date: invoiceDate,
            duedate: dueDate,
            notes: invoiceNotes,
        },
        example: {
            userid: 71,
            currency: 'USD',
            lineitems: [{ description: 'Site hosting renewal', amount: '48.00', taxed: false }],
            expected_tax: '0.00',
            expected_tax2: '0.00',
            expected_total: '48.00',
            paymentmethod: 'mailin',
        },
        response: { result: 'success', invoiceid: '82', status: 'Draft' },
    },
    update_invoice: {
        title: 'Update or Publish Invoice',
        description:
            'Choose one change: edit metadata on a Draft or Unpaid invoice, edit reviewed draft lines, change a permitted status, or publish a verified draft as Unpaid. Only publishandsendemail requests email. This tool cannot mark an invoice paid, refund it, or cancel it.',
        fields: {
            invoiceid: invoiceId,
            clientid: writeScope.clientid,
            currency: writeScope.currency,
            status: 'Standalone transition to Collections or Payment Pending from Unpaid; returning from Collections to Unpaid requires a policy that permits it.',
            paymentmethod: gateway,
            date: `${invoiceDate} The full compliance policy forbids changing it on published invoices.`,
            duedate: dueDate,
            notes: `${invoiceNotes} The full compliance policy forbids changing notes on published invoices.`,
            publish:
                'Set true to publish a verified draft without sending email; requires expected and excludes publishandsendemail.',
            publishandsendemail:
                'Set true to publish a verified draft and ask WHMCS to email it; requires expected and excludes publish.',
            expected:
                'Reviewed lines, taxes and total to check before publication; not for metadata, status, or line edits.',
            ...under('expected', invoiceLines),
            draft_edit:
                'Draft-only line edit; provide before, after and delete_ids. Do not combine with other changes.',
            'draft_edit.before':
                'Complete current set of reviewed draft lines and totals, with an ID on every line.',
            ...under('draft_edit.before', invoiceLines),
            'draft_edit.before.lineitems.id': 'Positive internal invoice line ID from the current draft.',
            'draft_edit.after': 'Complete intended draft lines and totals after the edit.',
            ...under('draft_edit.after', invoiceLines),
            'draft_edit.after.lineitems.id':
                'Existing invoice line ID for an edit or retention; omit only for new lines.',
            'draft_edit.delete_ids':
                'IDs of existing lines to delete, up to 50. Every existing ID must appear exactly once in after or delete_ids.',
        },
        example: { invoiceid: 81, clientid: 71, currency: 'USD', duedate: '2026-12-31' },
        response: { result: 'success', invoiceid: '81' },
    },
    get_transactions: {
        title: 'List Transactions',
        description:
            'Find ledger rows by client, invoice or exact transaction reference. Returns at most 100 rows from the first upstream result; check coverage before reconciling. No server date filter or pagination. A null gateway means no module was recorded; transaction references are returned only for an exact-reference lookup.',
        scoped: 'List ledger rows for one approved client using clientid. To filter by invoiceid, first obtain that ID from List Invoices for the same client in this server process within five minutes. Returns at most 100 rows from the first upstream result, with no date or paging filters. Check coverage.completeForFilter before treating the list as complete; null means no gateway module was recorded.',
        fields: { invoiceid: invoiceId, clientid: clientId, transid },
        example: { clientid: 71 },
        response: {
            result: 'success',
            totalresults: 1,
            startnumber: 0,
            numreturned: 1,
            transactions: {
                transaction: [
                    {
                        id: 131,
                        userid: 71,
                        invoiceid: 81,
                        currency: 0,
                        gateway: 'mailin',
                        date: '2026-11-20 10:15:00',
                        refundid: 0,
                        amountin: '8.00',
                        amountout: '0.00',
                        fees: '0.54',
                    },
                ],
            },
            coverage: {
                returned: 1,
                upstreamReturned: 1,
                upstreamTotal: 1,
                completeForFilter: true,
                dateRangeSupported: false,
            },
        },
        output: z.strictObject({
            ...success,
            ...paging,
            startnumber: z.literal(0),
            transactions: z.strictObject({
                transaction: z
                    .array(
                        z.strictObject({
                            id,
                            userid: count,
                            invoiceid: count,
                            currency: count,
                            gateway: ledgerGateway,
                            date: z.string().regex(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/),
                            refundid: count,
                            amountin: fixedMoney,
                            amountout: fixedMoney,
                            fees: fixedMoney,
                            transid: z.string().optional(),
                        })
                    )
                    .max(100),
            }),
            coverage: z.strictObject({
                returned: count,
                upstreamReturned: count,
                upstreamTotal: count,
                completeForFilter: z.boolean(),
                dateRangeSupported: z.literal(false),
            }),
        }),
    },
    add_payment: {
        title: 'Record Received Payment',
        description:
            'Record money already received against an Unpaid invoice. Does not charge a card. Checks for a duplicate reference and verifies the ledger and new balance. If the outcome is uncertain, reconcile the exact reference before attempting another payment.',
        fields: {
            ...writeScope,
            transid,
            gateway,
            date: 'Actual payment timestamp in the WHMCS installation timezone, YYYY-MM-DD HH:mm:ss.',
            amount: `Positive payment amount no greater than expected_balance. ${money}. Use amount or full_payment, not both.`,
            full_payment: 'Set true to record the full reviewed balance. Omit amount when using this option.',
            fees: `Nonnegative transaction fees, no greater than the payment amount. ${money}. Defaults to zero.`,
            noemail,
        },
        example: {
            invoiceid: 81,
            clientid: 71,
            currency: 'USD',
            expected_balance: '40.00',
            transid: 'SAMPLE-RECEIPT-0132',
            gateway: 'mailin',
            date: '2026-12-14 10:15:00',
            amount: '20.00',
            fees: '0.00',
            noemail: true,
        },
        response: { result: 'success' },
    },
    apply_credit: {
        title: 'Apply Account Credit to Invoice',
        description:
            'Use existing account credit to reduce one reviewed Unpaid invoice balance. Checks the two starting balances and verifies both after the change. This is not a cash payment and may generate a credit note.',
        fields: {
            ...writeScope,
            expected_credit: `Reviewed positive available account credit. ${money}.`,
            amount: `Positive credit to apply, at most the reviewed credit and invoice balance. ${money}.`,
            noemail,
        },
        example: {
            invoiceid: 81,
            clientid: 71,
            currency: 'USD',
            expected_balance: '40.00',
            expected_credit: '15.00',
            amount: '10.00',
            noemail: true,
        },
        response: { result: 'success', invoiceid: '81', amount: '10.00', invoicepaid: false },
    },
    get_credits: {
        title: 'Get Account Credit History',
        description:
            'Read the current credit balance and newest entries for one client. The tool omits staff justifications and reports whether the returned history is complete. Use this for account credit, not invoice credit or debit notes.',
        scoped: 'Use clientid for the approved account. The tool reads its current credit and currency, then returns the newest history entries; no prior list lookup is needed. Check coverage.complete for whether the row cap cut off any history. Staff justifications and invoice credit or debit notes are not included.',
        fields: {
            clientid: clientId,
            limitnum: 'Maximum local history rows to return, 1 to 100; defaults to 25. Newest date and ID first.',
        },
        example: { clientid: 71, limitnum: 10 },
        response: {
            result: 'success',
            clientid: 71,
            currency: 'USD',
            credit: '15.00',
            totalresults: 1,
            numreturned: 1,
            credits: { credit: [{ id: 141, date: '2026-11-22', amount: '15.00', relid: 0 }] },
            coverage: { returned: 1, upstreamTotal: 1, complete: true },
        },
        output: z.strictObject({
            ...success,
            clientid: id,
            currency: code,
            credit: fixedMoney,
            totalresults: count,
            numreturned: count,
            credits: z.strictObject({
                credit: z
                    .array(z.strictObject({ id, date: z.iso.date(), amount: fixedMoney, relid: count }))
                    .max(100),
            }),
            coverage: z.strictObject({ returned: count, upstreamTotal: count, complete: z.boolean() }),
        }),
    },
    add_credit: {
        title: 'Adjust Account Credit Balance',
        description:
            'Add or remove credit on one client account after checking its reviewed balance and the unique adjustment reference. Records a staff-only reason. Does not charge a card, settle an invoice, or issue a credit note.',
        fields: {
            clientid: clientId,
            currency: `${currency} Must match the account currency.`,
            type: 'Choose add or remove; provide a positive amount for either.',
            amount: `Positive adjustment amount. A removal cannot exceed expected_credit. ${money}.`,
            expected_credit: `Reviewed current credit balance. ${money}; nonnegative.`,
            reference:
                'Unique adjustment reference for this account, 6 to 64 characters. Start with a letter or digit; the rest may also contain hyphens or underscores.',
            description:
                'Nonblank staff-only justification, up to 500 characters. Do not include credentials or payment details.',
            date: 'Optional adjustment date, YYYY-MM-DD; otherwise WHMCS supplies the date.',
        },
        example: {
            clientid: 71,
            currency: 'USD',
            type: 'add',
            amount: '5.00',
            expected_credit: '15.00',
            reference: 'SAMPLE-ADJ-0142',
            description: 'Correct a duplicate account service fee',
            date: '2026-12-14',
        },
        response: { result: 'success', newbalance: '20.00' },
    },
    get_quotes: {
        title: 'List Quotes',
        description:
            'Read one page of quotes, optionally filtered by account, quote ID, stage or date. Includes quote terms and line items when present, not staff notes or prospect contact details. Compare the returned count and offset with the total for coverage.',
        scoped: 'Read one page of quotes for an approved client account using userid, not a login ID. A quoteid filter needs no prior list proof; returned rows must still belong to that account. Compare returned count and offset with the total. The result includes available quote terms and line items, not staff notes.',
        fields: {
            ...pageFields,
            quoteid: quoteId,
            userid: 'Positive WHMCS client account ID to filter by, not an owner login ID.',
            subject: 'Quote subject filter; nonblank, up to 255 characters.',
            stage: 'Filter by Draft, Delivered, On Hold, Accepted, Lost, or Dead.',
            datecreated: 'Creation date filter, YYYY-MM-DD.',
            lastmodified: 'Last modified date filter, YYYY-MM-DD.',
            validuntil: `${validUntil} Filters for this date.`,
        },
        example: { userid: 71, quoteid: 91, limitnum: 10 },
        response: {
            result: 'success',
            totalresults: 1,
            startnumber: 0,
            numreturned: 1,
            quotes: {
                quote: [
                    {
                        id: '91',
                        userid: '71',
                        subject: sampleQuoteTerms.subject,
                        stage: 'Delivered',
                        validuntil: sampleQuoteTerms.validuntil,
                        total: '48.00',
                        currency: '1',
                        items: { item: [{ id: '121', ...sampleQuoteTerms.lineitems[0] }] },
                    },
                ],
            },
            untrustedContent: true,
        },
        output: z.strictObject({
            ...success,
            ...paging,
            quotes: z.strictObject({
                quote: z.array(
                    z.strictObject({
                        id: rawId,
                        userid: rawCount,
                        subject: optionalScalar,
                        stage: optionalScalar,
                        validuntil: optionalScalar,
                        datecreated: optionalScalar,
                        lastmodified: optionalScalar,
                        datesent: optionalScalar,
                        dateaccepted: optionalScalar,
                        subtotal: optionalScalar,
                        tax1: optionalScalar,
                        tax2: optionalScalar,
                        total: optionalScalar,
                        currency: optionalScalar,
                        proposal: optionalScalar,
                        customernotes: optionalScalar,
                        items: z.strictObject({
                            item: z.array(
                                z.strictObject({
                                    id: optionalScalar,
                                    description: optionalScalar,
                                    quantity: optionalScalar,
                                    unitprice: optionalScalar,
                                    discount: optionalScalar,
                                    taxable: optionalScalar,
                                })
                            ),
                        }),
                    })
                ),
            }),
            untrustedContent: z.literal(true),
        }),
    },
    create_quote: {
        title: 'Create Draft Quote',
        description:
            'Save an unsent draft quote for an existing client or a prospect. Provide the reviewed lines, currency and total; the tool requires a nonexpired validity date and verifies the saved draft. This does not convert the quote to an invoice.',
        fields: {
            ...quoteTerms,
            validuntil: `${validUntil} Cannot precede the creation date or already be expired in the WHMCS timezone.`,
            stage: 'Optional stage assertion; only Draft is accepted.',
            datecreated: 'Creation date, YYYY-MM-DD; omit to use the WHMCS default.',
            userid: `${clientId} Provide either userid or prospect, not both.`,
            prospect:
                'Prospect contact and configured currency details. Provide only when there is no existing client ID.',
            'prospect.firstname': 'Prospect given name, nonblank, up to 100 characters.',
            'prospect.lastname': 'Prospect family name, nonblank, up to 100 characters.',
            'prospect.companyname': 'Prospect company name, up to 150 characters.',
            'prospect.email': 'Prospect email address, up to 254 characters.',
            'prospect.address1': 'Prospect primary street address, up to 200 characters.',
            'prospect.address2': 'Prospect secondary address, up to 200 characters.',
            'prospect.city': 'Prospect city, up to 100 characters.',
            'prospect.state': 'Prospect state or region, up to 100 characters.',
            'prospect.postcode': 'Prospect postal code, up to 25 characters.',
            'prospect.country': 'Two uppercase country letters, such as US.',
            'prospect.phonenumber': 'Prospect phone number, up to 50 characters.',
            'prospect.tax_id': 'Prospect tax identifier, up to 100 characters, only if required for the quote.',
            'prospect.currency': 'Positive WHMCS currency record ID for the prospect; must match currency_code.',
            currency_code: `${currency} Must match the client or selected prospect currency.`,
            adminnotes: 'Staff-only notes, at most 8,000 characters; not returned by List Quotes.',
        },
        example: { ...sampleQuoteTerms, userid: 71, currency_code: 'USD' },
        response: { result: 'success', quoteid: '92' },
    },
    accept_quote: {
        title: 'Accept Quote and Create Invoice',
        description:
            'Accept a delivered, unexpired quote for an existing client and create an invoice. The reviewed terms must still match; the tool verifies acceptance and the resulting invoice. If verification fails, reconcile both records before another attempt.',
        fields: {
            quoteid: quoteId,
            clientid: `${clientId} Must own the delivered quote.`,
            currency: `${currency} Must match the quote and client.`,
            expected:
                'Exact reviewed quote terms, including any proposal and customer notes already on the quote.',
            ...under('expected', quoteTerms),
        },
        example: { quoteid: 91, clientid: 71, currency: 'USD', expected: sampleQuoteTerms },
        response: { result: 'success', invoiceid: '83' },
    },
    delete_quote: {
        title: 'Delete Draft Quote',
        description:
            'Permanently delete only the reviewed draft quote. The owner, subject, expiration date and total must still match. The tool checks that the quote no longer exists; it cannot delete a delivered or accepted quote.',
        fields: {
            quoteid: quoteId,
            clientid: 'Client account ID on the reviewed quote, or 0 for a prospect with no client account.',
            subject: 'Exact reviewed quote subject, up to 255 characters.',
            validuntil: `${validUntil} Must match the reviewed draft.`,
            expected_total: `Reviewed draft quote total. ${money}; nonnegative.`,
        },
        example: {
            quoteid: 93,
            clientid: 71,
            subject: 'Sample superseded proposal',
            validuntil: '2027-11-30',
            expected_total: '24.00',
        },
        response: { result: 'success' },
    },
    overdue_report: {
        title: 'Report Overdue Invoice Balances',
        description:
            'Summarize verified positive Unpaid balances that meet the overdue threshold, by client and currency. Scans at most five bounded candidate pages and sends no email. Check coverage.complete before using totals; the report is not a snapshot.',
        scoped: 'Report overdue Unpaid balances for one approved client using clientid. No preliminary call is needed: the report lists candidates, rechecks each invoice using its own five-minute list proof, and looks up account currency as needed. It scans at most five pages, sends no email, and is not a snapshot. Check coverage.complete before using totals.',
        fields: {
            ...scopeFields,
            days_overdue:
                'Minimum whole days past the due date in the WHMCS installation timezone, 1 to 36,500; defaults to 1.',
            page_size: 'Maximum overdue candidates per page, 1 to 25; defaults to 25.',
            max_pages:
                'Maximum candidate pages to scan, 1 to 5; defaults to 3. Smaller bounds can leave coverage incomplete.',
        },
        example: { clientid: 71, days_overdue: 7, page_size: 10, max_pages: 2 },
        response: {
            result: 'success',
            asOf: '2026-12-14',
            timezone: 'America/Phoenix',
            daysOverdue: 7,
            coveredClient: 71,
            groups: [
                {
                    clientid: 71,
                    currency: 'USD',
                    balance: '40.00',
                    invoices: [{ invoiceid: 81, dueDate: '2026-11-30', daysOverdue: 14, balance: '40.00' }],
                },
            ],
            totalsByCurrency: [{ currency: 'USD', balance: '40.00' }],
            coverage: {
                complete: true,
                pages: 1,
                rowsScanned: 1,
                upstreamTotal: 1,
                uniqueCandidates: 1,
                duplicates: 0,
                excluded: 0,
                snapshot: false,
            },
        },
        output: z.strictObject({
            ...success,
            asOf: z.iso.date(),
            timezone: z.string(),
            daysOverdue: id,
            coveredClient: id.nullable(),
            groups: z.array(
                z.strictObject({
                    clientid: id,
                    currency: code,
                    balance: fixedMoney,
                    invoices: z.array(
                        z.strictObject({
                            invoiceid: id,
                            dueDate: z.iso.date(),
                            daysOverdue: id,
                            balance: fixedMoney,
                        })
                    ),
                })
            ),
            totalsByCurrency: z.array(z.strictObject({ currency: code, balance: fixedMoney })),
            coverage: z.strictObject({
                complete: z.boolean(),
                pages: count,
                rowsScanned: count,
                upstreamTotal: count,
                uniqueCandidates: count,
                duplicates: count,
                excluded: count,
                snapshot: z.literal(false),
            }),
        }),
    },
    payment_report: {
        title: 'Report Recorded Payment Flows',
        description:
            'Summarize one client’s ledger inflows, outflows, fees, and net by currency and gateway over inclusive dates. Null means the gateway was not recorded. Dates are filtered locally; check coverage.completeForClient. These are cash flows, not recognized revenue.',
        scoped: 'Report recorded cash flows for one approved client using clientid; no prior list proof is needed. The report checks account and configured currencies, then filters ledger rows locally by date. It groups by currency and gateway, using null for unspecified gateways. Check coverage.completeForClient before using totals. Cash flow is not recognized revenue.',
        fields: {
            clientid: clientId,
            from: 'Start date, inclusive, YYYY-MM-DD in the WHMCS installation timezone.',
            to: 'End date, inclusive, YYYY-MM-DD in the WHMCS installation timezone; on or after from.',
            currency: `${currency} Optional filter to a configured currency; currencies are not converted.`,
        },
        example: { clientid: 71, from: '2026-11-01', to: '2026-11-30', currency: 'USD' },
        response: {
            result: 'success',
            clientid: 71,
            from: '2026-11-01',
            to: '2026-11-30',
            timezone: 'America/Phoenix',
            groups: [
                {
                    currency: 'USD',
                    gateway: 'mailin',
                    entries: 1,
                    received: '8',
                    paidOut: '0',
                    fees: '0.54',
                    net: '7.46',
                },
            ],
            coverage: { upstreamTotal: 1, rowsScanned: 1, completeForClient: true, serverDateFilter: false },
        },
        output: z.strictObject({
            ...success,
            clientid: id,
            from: z.iso.date(),
            to: z.iso.date(),
            timezone: z.string(),
            groups: z.array(
                z.strictObject({
                    currency: code,
                    gateway: ledgerGateway,
                    entries: id,
                    received: decimalText,
                    paidOut: decimalText,
                    fees: decimalText,
                    net: decimalText,
                })
            ),
            coverage: z.strictObject({
                upstreamTotal: count,
                rowsScanned: count,
                completeForClient: z.boolean(),
                serverDateFilter: z.literal(false),
            }),
        }),
    },
};
