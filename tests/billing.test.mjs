import assert from 'node:assert/strict';
import { test } from 'node:test';
import { unserialize } from 'php-serialize';
import { billing } from '../dist/tools/billing.js';

const find = (name) => {
    const tool = billing.find((t) => t.name === name);
    assert.ok(tool, name);
    return tool;
};
const accept = (name, input) => find(name).input.parse(input);
const rejectsInput = (name, ...inputs) => {
    for (const input of inputs)
        assert.equal(find(name).input.safeParse(input).success, false, `${name} ${JSON.stringify(input)}`);
};
function context(handler, options = {}) {
    return {
        dateFormat: 'DD/MM/YYYY',
        timezone: 'UTC',
        compliance: 'full',
        read: async (action, params = {}) => ({ result: 'success', ...(await handler(action, params)) }),
        ...options,
    };
}
const envelope = (outer, inner, entries, options = {}) => ({
    totalresults: entries.length,
    startnumber: 0,
    numreturned: entries.length,
    [outer]: { [inner]: entries },
    ...options,
});
const account = (clientid = 7, credit = '20.00', code = 'USD', currency = 1) => ({
    client: {
        client_id: clientid,
        userid: clientid,
        currency_code: code,
        currency,
        credit,
        password: 'never-emit',
    },
});
const activeGateway = { totalresults: 1, paymentmethods: { paymentmethod: [{ module: 'mailin' }] } };
const invoiceRow = (overrides = {}) => ({
    invoiceid: 19,
    userid: 7,
    status: 'Unpaid',
    date: '2024-01-02',
    duedate: '2024-01-03',
    paymentmethod: 'mailin',
    subtotal: '22.00',
    tax: '2.00',
    tax2: '0.00',
    taxrate: '10.000',
    taxrate2: '0.000',
    total: '24.00',
    credit: '0.00',
    balance: '24.00',
    items: {
        item: [
            { id: '41', description: 'Service', amount: '20.00', taxed: 1 },
            { id: '44', description: 'Postage', amount: '2.00', taxed: 0 },
        ],
    },
    notes: 'never-emit',
    transactions: { transaction: [{ transid: 'never-emit' }] },
    ...overrides,
});
const terms = {
    lineitems: [
        { description: 'Service', amount: '20.00', taxed: true },
        { description: 'Postage', amount: 2, taxed: false },
    ],
    expected_tax: '2.00',
    expected_tax2: 0,
    expected_total: '24.00',
};
const scope = { invoiceid: 19, clientid: 7, currency: 'USD' };

function routed(routes) {
    return context((action, params) => {
        assert.ok(Object.hasOwn(routes, action), `Unexpected API action: ${action}`);
        return typeof routes[action] === 'function' ? routes[action](params) : routes[action];
    });
}

test('invoice alias is forwarded, unknown keys and conflicting scopes are rejected, and off-scope rows fail closed', async () => {
    const tool = find('get_invoices');
    rejectsInput(
        tool.name,
        {},
        { customerid: 7 },
        { customerid: 7, status: 'Unpaid' },
        { clientid: 7, userid: 9 },
        { clientid: 7, all_clients: true },
        { clientid: 7, limitnum: 101 },
        { clientid: 2.5 }
    );
    accept(tool.name, { all_clients: true, status: 'Overdue' });
    const input = accept(tool.name, { clientid: 7, status: 'Payment Pending' });
    const good = await tool.execute(
        input,
        routed({
            GetInvoices: (p) => {
                assert.deepEqual(p, { userid: 7, status: 'Payment Pending' });
                return envelope('invoices', 'invoice', [
                    { id: 19, userid: '7', status: 'Payment Pending', email: 'never-emit' },
                ]);
            },
        })
    );
    assert.deepEqual(good.invoices.invoice, [{ id: 19, userid: '7', status: 'Payment Pending' }]);
    await assert.rejects(
        tool.execute(input, routed({ GetInvoices: envelope('invoices', 'invoice', [{ id: 19, userid: 9 }]) })),
        /client scope/
    );
});

test('invoice detail redacts notes, transaction detail and secret fields', async () => {
    const result = await find('get_invoice').execute(
        accept('get_invoice', { invoiceid: 19, clientid: 7 }),
        routed({ GetInvoice: invoiceRow(), GetClientsDetails: account() })
    );
    assert.equal(result.balance, '24.00');
    assert.equal(result.currencycode, 'USD');
    assert.equal(result.items.item[0].description, 'Service');
    assert.doesNotMatch(JSON.stringify(result), /never-emit/);
});

test('invoice create sends one-based scalar items, only as a no-credit draft, and verifies terms', async () => {
    const tool = find('create_invoice');
    const base = { userid: 7, currency: 'USD', ...terms, paymentmethod: 'mailin', taxrate: '10' };
    rejectsInput(
        tool.name,
        { ...base, sendinvoice: true },
        { ...base, status: 'Unpaid' },
        { ...base, itemamount: [1] },
        { ...base, lineitems: [{ description: 'Missing tax', amount: '1.00' }] },
        { ...base, autoapplycredit: true },
        { ...base, date: '2025-02-29' },
        { ...base, taxrate: '100.001' }
    );
    const p = accept(tool.name, base);
    const ctx = routed({
        GetClientsDetails: account(),
        GetPaymentMethods: activeGateway,
        GetInvoice: invoiceRow({ status: 'Draft' }),
    });
    assert.deepEqual(await tool.prepare(p, ctx), {
        userid: 7,
        draft: true,
        autoapplycredit: false,
        paymentmethod: 'mailin',
        taxrate: '10.000',
        itemdescription1: 'Service',
        itemamount1: '20.00',
        itemtaxed1: 1,
        itemdescription2: 'Postage',
        itemamount2: '2.00',
        itemtaxed2: 0,
    });
    await tool.verify({ invoiceid: '19', status: 'Draft' }, p, ctx);
    for (const changed of [
        { userid: 9 },
        { credit: '1.00' },
        { tax: '1.00' },
        { total: '25.00' },
        { items: { item: [] } },
    ]) {
        await assert.rejects(
            tool.verify(
                { invoiceid: '19', status: 'Draft' },
                p,
                routed({ GetClientsDetails: account(), GetInvoice: invoiceRow({ status: 'Draft', ...changed }) })
            ),
            /Do not repeat/
        );
    }
});

test('invoice update separates publishing, protected fields, and editable status changes', async () => {
    const tool = find('update_invoice');
    rejectsInput(
        tool.name,
        scope,
        { ...scope, status: 'Paid' },
        { ...scope, status: 'Cancelled' },
        { ...scope, publish: true },
        { ...scope, publish: true, publishandsendemail: true, expected: terms },
        { ...scope, publish: true, date: '2024-01-02', expected: terms }
    );
    const p = accept(tool.name, { ...scope, publish: true, expected: terms });
    const current = (opts) => routed({ GetClientsDetails: account(), GetInvoice: invoiceRow(opts) });
    assert.deepEqual(await tool.prepare(p, current({ status: 'Draft' })), { invoiceid: 19, publish: true });
    await assert.rejects(tool.prepare(p, current({ status: 'Payment Pending' })), /Only a verified draft/);
    await assert.rejects(tool.prepare(p, current({ status: 'Draft', total: '29.00' })), /no longer matches/);
    await tool.verify({ invoiceid: 19 }, p, current({}));
    await assert.rejects(
        tool.prepare(accept(tool.name, { ...scope, date: '2024-01-01' }), current({})),
        /protected/
    );
    assert.deepEqual(await tool.prepare(accept(tool.name, { ...scope, duedate: '2024-01-10' }), current({})), {
        invoiceid: 19,
        duedate: '2024-01-10',
    });
    for (const compliance of ['editable', 'editable-no-notes']) {
        const ctx = { ...current({}), compliance };
        assert.deepEqual(await tool.prepare(accept(tool.name, { ...scope, date: '2024-01-01' }), ctx), {
            invoiceid: 19,
            date: '2024-01-01',
        });
        assert.deepEqual(await tool.prepare(accept(tool.name, { ...scope, status: 'Collections' }), ctx), {
            invoiceid: 19,
            status: 'Collections',
        });
    }
    for (const status of ['Collections', 'Payment Pending']) {
        assert.deepEqual(await tool.prepare(accept(tool.name, { ...scope, status }), current({})), {
            invoiceid: 19,
            status,
        });
    }
    await assert.rejects(
        tool.prepare(accept(tool.name, { ...scope, status: 'Unpaid' }), current({ status: 'Payment Pending' })),
        /Review this transition/
    );
});

const payment = {
    ...scope,
    expected_balance: '24.00',
    transid: 'gateway-123',
    gateway: 'mailin',
    date: '2024-01-02 13:45:59',
};
const tx = (overrides = {}) => ({
    id: '80',
    userid: '7',
    invoiceid: '19',
    currency: '0',
    refundid: '0',
    gateway: 'mailin',
    date: payment.date,
    amountin: '24.00',
    amountout: '0.00',
    fees: '0.00',
    transid: payment.transid,
    description: 'never-emit',
    ...overrides,
});
const transactions = (...rows) => envelope('transactions', 'transaction', rows);

test('payment requires a valid timestamp plus explicit amount or full-payment intent', async () => {
    const tool = find('add_payment');
    rejectsInput(
        tool.name,
        payment,
        { ...payment, full_payment: true, amount: 24 },
        { ...payment, amount: 0 },
        { ...payment, amount: 'what', fees: 1 },
        { ...payment, amount: '1.009' },
        { ...payment, amount: '1e0' },
        { ...payment, amount: 3, fees: '4.00' },
        { ...payment, amount: 3, date: '2024-02-30 00:00:00' },
        { ...payment, amount: 3, date: '2024-02-29' }
    );
    const p = accept(tool.name, { ...payment, full_payment: true });
    assert.deepEqual(
        await tool.prepare(
            p,
            routed({
                GetTransactions: (params) => {
                    assert.deepEqual(params, { transid: payment.transid });
                    return transactions();
                },
                GetInvoice: invoiceRow(),
                GetClientsDetails: account(),
                GetPaymentMethods: activeGateway,
            })
        ),
        {
            invoiceid: 19,
            transid: payment.transid,
            gateway: 'mailin',
            date: payment.date,
            amount: '24.00',
            fees: '0.00',
            noemail: true,
        }
    );
    await assert.rejects(
        tool.prepare(p, routed({ GetTransactions: transactions(tx({ userid: '9', invoiceid: '44' })) })),
        /already exists/
    );
    await assert.rejects(
        tool.prepare(
            p,
            routed({
                GetTransactions: transactions(),
                GetInvoice: invoiceRow({ status: 'Payment Pending' }),
                GetClientsDetails: account(),
                GetPaymentMethods: activeGateway,
            })
        ),
        /must still be Unpaid/
    );
    await assert.rejects(
        tool.prepare(p, routed({ GetTransactions: transactions(), GetPaymentMethods: { totalresults: 0 } })),
        /gateway/
    );
});

test('payment reconciliation checks an exact ledger row and current invoice balance', async () => {
    const tool = find('add_payment');
    const p = accept(tool.name, { ...payment, full_payment: true });
    const verify = (...rows) =>
        tool.verify(
            { result: 'success' },
            p,
            routed({
                GetTransactions: transactions(...rows),
                GetClientsDetails: account(),
                GetInvoice: invoiceRow({ status: 'Paid', balance: '0.00' }),
            })
        );
    await verify(tx());
    for (const mismatch of [
        { userid: '9' },
        { invoiceid: '20' },
        { transid: 'other' },
        { amountin: '23.99' },
        { date: '2024-01-02 13:45:58' },
        { currency: '9' },
        { refundid: '2' },
        { fees: '0.10' },
        { gateway: 'other' },
    ])
        await assert.rejects(verify(tx(mismatch)), /Do not replay/);
    await assert.rejects(verify(), /Do not replay/);
    const partial = accept(tool.name, { ...payment, amount: '1.05' });
    await tool.verify(
        {},
        partial,
        routed({
            GetTransactions: transactions(tx({ amountin: '1.05' })),
            GetClientsDetails: account(),
            GetInvoice: invoiceRow({ balance: '22.95' }),
        })
    );
    await assert.rejects(
        tool.verify(
            {},
            partial,
            routed({
                GetTransactions: transactions(tx({ amountin: '1.05' })),
                GetClientsDetails: account(),
                GetInvoice: invoiceRow({ balance: '22.96' }),
            })
        ),
        /Do not replay/
    );
});

test('transaction list scopes reads and reports partial coverage without leaking unrelated references', async () => {
    const tool = find('get_transactions');
    rejectsInput(tool.name, {}, { clientid: 7, startdate: '2024-02-01' });
    const t = await tool.execute(
        accept(tool.name, { clientid: 7 }),
        routed({
            GetTransactions: {
                ...transactions(tx()),
                totalresults: 3,
            },
        })
    );
    assert.equal(t.coverage.completeForFilter, false);
    assert.equal(t.coverage.dateRangeSupported, false);
    assert.equal(t.transactions.transaction[0].amountin, '24.00');
    assert.doesNotMatch(JSON.stringify(t), /never-emit|gateway-123/);
    const exact = await tool.execute(
        accept(tool.name, { transid: payment.transid }),
        routed({ GetTransactions: transactions(tx()) })
    );
    assert.equal(exact.transactions.transaction[0].transid, payment.transid);
    await assert.rejects(
        tool.execute(accept(tool.name, { clientid: 8 }), routed({ GetTransactions: transactions(tx()) })),
        /outside the requested scope/
    );
});

test('invoice credit and account adjustments use independent reviewed balances and audit evidence', async () => {
    const apply = find('apply_credit');
    const input = accept(apply.name, {
        ...scope,
        expected_balance: '24.00',
        expected_credit: '20.00',
        amount: '0.10',
    });
    rejectsInput(apply.name, { ...input, amount: 'bogus' }, { ...input, amount: '20.01' });
    assert.deepEqual(
        await apply.prepare(input, routed({ GetInvoice: invoiceRow(), GetClientsDetails: account() })),
        { invoiceid: 19, amount: '0.10', noemail: true }
    );
    await assert.rejects(
        apply.prepare(input, routed({ GetInvoice: invoiceRow(), GetClientsDetails: account(7, '19.99') })),
        /no longer matches/
    );
    await apply.verify(
        { invoiceid: '19', amount: '0.10', invoicepaid: 'false' },
        input,
        routed({ GetInvoice: invoiceRow({ balance: '23.90' }), GetClientsDetails: account(7, '19.90') })
    );
    const add = find('add_credit');
    const p = accept(add.name, {
        clientid: 7,
        currency: 'USD',
        type: 'remove',
        amount: '0.10',
        expected_credit: '0.30',
        reference: 'ADJ_001',
        description: 'Correct duplicate promotional credit',
        date: '2024-01-02',
    });
    rejectsInput(add.name, { ...p, adminid: 1 }, { ...p, amount: '0.31' });
    const adjustment = `[MCP:${p.reference}] ${p.description}`;
    const log = {
        totalresults: '1',
        clientid: '7',
        'credits[credit][0][id]': '13',
        'credits[credit][0][date]': '2024-01-02',
        'credits[credit][0][description]': adjustment,
        'credits[credit][0][amount]': '-0.10',
        'credits[credit][0][relid]': '0',
    };
    assert.equal(
        (
            await add.prepare(
                p,
                routed({ GetCredits: { totalresults: 0, clientid: 7 }, GetClientsDetails: account(7, '0.30') })
            )
        ).description,
        adjustment
    );
    await assert.rejects(add.prepare(p, routed({ GetCredits: log })), /already exists/);
    await add.verify(
        { newbalance: '0.20' },
        p,
        routed({ GetClientsDetails: account(7, '0.20'), GetCredits: log })
    );
    const history = await find('get_credits').execute(
        accept('get_credits', { clientid: 7 }),
        routed({ GetClientsDetails: account(7, '0.20'), GetCredits: log })
    );
    assert.deepEqual(history.credits.credit, [{ id: 13, date: '2024-01-02', amount: '-0.10', relid: 0 }]);
    assert.doesNotMatch(JSON.stringify(history), /ADJ_001|promotional/);
});

const quoteTerms = {
    subject: 'Hosting renewal',
    validuntil: '2099-04-09',
    expected_total: '22.00',
    proposal: 'Terms reviewed',
    lineitems: [{ description: 'Hébergement ☕', quantity: 2, unitprice: '11.00', discount: 0, taxable: false }],
};
const quote = (overrides = {}) => ({
    id: 15,
    userid: 7,
    subject: quoteTerms.subject,
    stage: 'Draft',
    currency: '1',
    total: '22.00',
    validuntil: quoteTerms.validuntil,
    proposal: quoteTerms.proposal,
    adminnotes: 'never-emit',
    email: 'never-emit',
    items: {
        item: [
            {
                id: 50,
                description: quoteTerms.lineitems[0].description,
                quantity: '2',
                unitprice: '11.00',
                discount: '0.00',
                taxable: 0,
            },
        ],
    },
    ...overrides,
});

test('create quote sends localized dates and one PHP-serialized UTF-8 value; get quote uses ISO and redacts private fields', async () => {
    const create = find('create_quote');
    const p = accept(create.name, { ...quoteTerms, userid: 7, currency_code: 'USD', datecreated: '2099-03-06' });
    const ctx = routed({
        GetClientsDetails: account(),
        GetQuotes: envelope('quotes', 'quote', [quote({ datecreated: p.datecreated })]),
    });
    for (const [dateFormat, expectedValidity, expectedCreated] of [
        ['DD/MM/YYYY', '09/04/2099', '06/03/2099'],
        ['MM/DD/YYYY', '04/09/2099', '03/06/2099'],
        ['YYYY-MM-DD', '2099-04-09', '2099-03-06'],
    ]) {
        const out = await create.prepare(p, { ...ctx, dateFormat });
        assert.equal(out.validuntil, expectedValidity);
        assert.equal(out.datecreated, expectedCreated);
        assert.equal(out.stage, 'Draft');
        assert.ok(typeof out.lineitems === 'string');
        const decoded = Buffer.from(out.lineitems, 'base64').toString('utf8');
        assert.match(decoded, /s:16:"Hébergement ☕"/);
        assert.deepEqual(unserialize(decoded), [
            { desc: 'Hébergement ☕', qty: 2, up: '11.00', discount: '0.000', taxable: false },
        ]);
    }
    await create.verify({ quoteid: '15' }, p, ctx);
    await assert.rejects(
        create.verify(
            { quoteid: '15' },
            p,
            routed({
                GetClientsDetails: account(),
                GetQuotes: envelope('quotes', 'quote', [quote({ datecreated: p.datecreated, total: '23.00' })]),
            })
        ),
        /Do not repeat/
    );
    const get = find('get_quotes');
    rejectsInput(get.name, { validuntil: '09/04/2099' }, { quoteid: 15, badscope: 7 });
    const data = await get.execute(
        accept(get.name, { quoteid: 15, validuntil: '2099-04-09' }),
        routed({
            GetQuotes: (params) => {
                assert.equal(params.validuntil, '2099-04-09');
                return envelope('quotes', 'quote', [quote()]);
            },
        })
    );
    assert.match(JSON.stringify(data), /Terms reviewed/);
    assert.doesNotMatch(JSON.stringify(data), /never-emit/);
});

test('quote acceptance verifies reviewed terms, stage and resulting invoice; draft deletion verifies absence', async () => {
    const approve = find('accept_quote');
    const p = accept(approve.name, { quoteid: 15, clientid: 7, currency: 'USD', expected: quoteTerms });
    const ctx = (stage) =>
        routed({
            GetClientsDetails: account(),
            GetInvoice: invoiceRow({ total: '22.00' }),
            GetQuotes: envelope('quotes', 'quote', [quote({ stage })]),
        });
    assert.deepEqual(await approve.prepare(p, ctx('Delivered')), { quoteid: 15 });
    await assert.rejects(approve.prepare(p, ctx('Accepted')), /Only a delivered quote/);
    const changed = accept(approve.name, { ...p, expected: { ...quoteTerms, proposal: 'Different' } });
    await assert.rejects(approve.prepare(changed, ctx('Delivered')), /no longer match/);
    await approve.verify({ invoiceid: 19 }, p, ctx('Accepted'));
    await assert.rejects(approve.verify({ result: 'success' }, p, ctx('Accepted')), /Do not accept again/);
    await assert.rejects(approve.verify({ invoiceid: 19 }, p, ctx('Delivered')), /Do not accept again/);
    const remove = find('delete_quote');
    const del = accept(remove.name, {
        quoteid: 15,
        clientid: 7,
        subject: quoteTerms.subject,
        validuntil: quoteTerms.validuntil,
        expected_total: '22.00',
    });
    assert.deepEqual(await remove.prepare(del, ctx('Draft')), { quoteid: 15 });
    await assert.rejects(remove.prepare(del, ctx('Accepted')), /reviewed draft/);
    await remove.verify({}, del, routed({ GetQuotes: envelope('quotes', 'quote', []) }));
    await assert.rejects(remove.verify({}, del, ctx('Draft')), /Do not repeat/);
});

test('overdue report pages, deduplicates, rechecks status and balance, separates currencies, and never sends email', async () => {
    const tool = find('overdue_report');
    rejectsInput(
        tool.name,
        {},
        { all_clients: true, max_pages: 6 },
        { all_clients: true, page_size: 26 },
        { all_clients: true, email: true }
    );
    const p = accept(tool.name, { all_clients: true, page_size: 2, max_pages: 2, days_overdue: 10 });
    const calls = [];
    const data = await tool.execute(
        p,
        context((action, params) => {
            calls.push([action, params]);
            if (action === 'GetInvoices') {
                assert.equal(params.status, 'Overdue');
                assert.equal(params.orderby, 'id');
                assert.equal(params.order, 'asc');
                const a = { id: 19, userid: 7, currencycode: 'USD', total: '999.00', email: 'never-emit' };
                const b = { id: 20, userid: 8, currencycode: 'EUR' };
                const c = { id: 21, userid: 7, currencycode: 'USD' };
                return envelope('invoices', 'invoice', params.limitstart === 0 ? [a, b] : [a, c], {
                    startnumber: params.limitstart,
                    totalresults: 5,
                });
            }
            if (action === 'GetInvoice') {
                if (params.invoiceid === 19) return invoiceRow({ balance: '2.50' });
                if (params.invoiceid === 20)
                    return invoiceRow({ invoiceid: 20, userid: 8, balance: '4.25', currencycode: 'EUR' });
                if (params.invoiceid === 21) return invoiceRow({ invoiceid: 21, status: 'Payment Pending' });
            }
            if (action === 'GetClientsDetails' && params.clientid === 7) return account();
            assert.fail(`Unexpected API action: ${action}`);
        })
    );
    assert.deepEqual(data.totalsByCurrency, [
        { currency: 'USD', balance: '2.50' },
        { currency: 'EUR', balance: '4.25' },
    ]);
    assert.deepEqual(data.coverage, {
        complete: false,
        pages: 2,
        rowsScanned: 4,
        upstreamTotal: 5,
        uniqueCandidates: 3,
        duplicates: 1,
        excluded: 1,
        snapshot: false,
    });
    assert.deepEqual(
        calls.filter(([action]) => action === 'GetInvoice').map(([, params]) => params.invoiceid),
        [19, 20, 21]
    );
    assert.doesNotMatch(JSON.stringify(data), /never-emit|999.00/);
    await assert.rejects(
        tool.execute(
            accept(tool.name, { clientid: 7 }),
            routed({
                GetInvoices: (p) => {
                    assert.equal(p.userid, 7);
                    return envelope('invoices', 'invoice', [{ id: 19, userid: 9 }]);
                },
            })
        ),
        /client scope/
    );
});

test('prospect quote currency is checked by both configured ID and code', async () => {
    const tool = find('create_quote');
    const p = accept(tool.name, {
        ...quoteTerms,
        currency_code: 'EUR',
        prospect: {
            firstname: 'Example',
            lastname: 'Prospect',
            email: 'owner@example.test',
            country: 'DE',
            currency: 2,
        },
    });
    const flat = { totalresults: '1', 'currencies[currency][0][id]': '2', 'currencies[currency][0][code]': 'EUR' };
    const wire = await tool.prepare(p, routed({ GetCurrencies: flat }));
    assert.equal(wire.currency, 2);
    assert.equal(wire.userid, undefined);
    assert.equal(wire.email, 'owner@example.test');
    await assert.rejects(
        tool.prepare({ ...p, currency_code: 'USD' }, routed({ GetCurrencies: flat })),
        /prospective quote currency/
    );
    await tool.verify(
        { quoteid: '15' },
        p,
        routed({
            GetQuotes: envelope('quotes', 'quote', [
                quote({
                    userid: 0,
                    ...p.prospect,
                    currency: '2',
                }),
            ]),
        })
    );
});

test('empty intermediate overdue pages are not reported as complete', async () => {
    const tool = find('overdue_report');
    const p = accept(tool.name, { clientid: 7, page_size: 1 });
    const data = await tool.execute(
        p,
        routed({
            GetInvoices: (params) => {
                assert.equal(params.userid, 7);
                if (params.limitstart === 0)
                    return envelope('invoices', 'invoice', [{ id: 19, userid: 7 }], { totalresults: 2 });
                return envelope('invoices', 'invoice', [], { totalresults: 2, startnumber: 1 });
            },
            GetInvoice: invoiceRow({ status: 'Paid', balance: '0.00' }),
        })
    );
    assert.equal(data.coveredClient, 7);
    assert.deepEqual(data.groups, []);
    assert.equal(data.coverage.complete, false);
    assert.equal(data.coverage.pages, 2);
});

test('draft editing requires explicit line IDs, correct array contracts and verified draft read-back', async () => {
    const t = find('update_invoice');
    const before = { ...terms, lineitems: terms.lineitems.map((item, i) => ({ ...item, id: [41, 44][i] })) };
    const after = {
        ...terms,
        lineitems: [
            { ...terms.lineitems[0], id: 41, amount: '19.00' },
            { description: 'Handling', amount: '3.00', taxed: false },
        ],
    };
    const draft_edit = { before, after, delete_ids: [44] };
    const input = { ...scope, draft_edit };
    const p = accept(t.name, input);
    rejectsInput(
        t.name,
        { ...input, publish: true },
        { ...input, draft_edit: { ...draft_edit, delete_ids: [] } },
        { ...input, draft_edit: { ...draft_edit, delete_ids: [41] } },
        { ...input, draft_edit: { ...draft_edit, delete_ids: [44, 44] } }
    );
    const current = (detail) => routed({ GetClientsDetails: account(), GetInvoice: invoiceRow(detail) });
    await assert.rejects(t.prepare(p, current({})), /Draft line/);
    const original = invoiceRow().items.item;
    await assert.rejects(
        t.prepare(
            p,
            current({
                status: 'Draft',
                items: {
                    item: [
                        { ...original[0], id: 44 },
                        { ...original[1], id: 41 },
                    ],
                },
            })
        ),
        /Draft line/
    );
    const req = await t.prepare(p, current({ status: 'Draft' }));
    const { encodeForm } = await import('../dist/whmcs-client.js');
    assert.deepEqual(Object.fromEntries(encodeForm(req)), {
        invoiceid: '19',
        'itemamount[41]': '19.00',
        'itemdescription[41]': 'Service',
        'itemtaxed[41]': '1',
        'newitemamount[0]': '3.00',
        'newitemdescription[0]': 'Handling',
        'newitemtaxed[0]': '0',
        'deletelineids[0]': '44',
    });
    const readBack = { status: 'Draft', items: { item: [after.lineitems[0], { ...after.lineitems[1], id: 45 }] } };
    await t.verify({ invoiceid: 19 }, p, current(readBack));
    await assert.rejects(
        t.verify({ invoiceid: 19 }, p, current({ ...readBack, status: 'Unpaid' })),
        /Do not repeat/
    );
});

test('historical transactions preserve unspecified gateways without accepting blank payment inputs', async () => {
    const tool = find('get_transactions');
    const target = { clientid: 7 };
    const result = await tool.execute(
        target,
        routed({ GetTransactions: transactions(tx({ gateway: '' }), tx({ id: 81, gateway: 'mailin' })) })
    );
    assert.deepEqual(
        result.transactions.transaction.map((row) => row.gateway),
        [null, 'mailin']
    );
    assert.equal(result.coverage.completeForFilter, true);
    assert.doesNotMatch(JSON.stringify(result), /never-emit|gateway-123/);
    for (const bad of [null, undefined, ' ', 'unexpected gateway', ['mailin']]) {
        await assert.rejects(
            tool.execute(target, routed({ GetTransactions: transactions(tx({ gateway: bad })) })),
            /gateway|transaction/
        );
    }
    rejectsInput(
        'add_payment',
        { ...payment, amount: '10.00', gateway: '' },
        { ...payment, amount: '10.00', gateway: null }
    );
});

test('transaction history rejects duplicate ledger IDs rather than claiming complete coverage', async () => {
    await assert.rejects(
        find('get_transactions').execute({ clientid: 7 }, routed({ GetTransactions: transactions(tx(), tx()) })),
        /duplicate|transaction/i
    );
});
