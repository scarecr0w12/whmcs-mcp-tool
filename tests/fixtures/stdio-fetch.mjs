// Loaded exclusively by tests/stdio.test.mjs. No request can leave the process.
globalThis.fetch = async (url, init) => {
    const input = Object.fromEntries(init.body);
    if (
        url !== 'https://stdio.example.invalid/sub/includes/api.php' ||
        input.identifier !== 'stdio-fixture' ||
        input.secret !== 'stdio-test-secret' ||
        init.redirect !== 'error'
    )
        throw new Error('fixture mismatch');
    if (input.action === 'GetInvoices' && input.userid === '7' && !input.clientid)
        return Response.json({
            result: 'success',
            totalresults: '1',
            numreturned: '1',
            startnumber: '0',
            invoices: { invoice: [{ id: 5, userid: '7', total: '10.00', notes: 'PRIVATE' }] },
        });
    if (input.action === 'GetClientsProducts' && input.clientid === '7')
        return Response.json({
            result: 'success',
            totalresults: 1,
            numreturned: 1,
            startnumber: 0,
            products: {
                product: [{ id: 9, clientid: 7, password: 'PRIVATE', customfields: { password: 'PRIVATE' } }],
            },
        });
    if (input.action === 'GetOrders' && input.id === '8')
        return Response.json({
            result: 'success',
            totalresults: 1,
            numreturned: 1,
            startnumber: 0,
            orders: {
                order: [
                    { id: 8, userid: 7, transfersecret: 'PRIVATE', orderdata: 'PRIVATE', fraudoutput: 'PRIVATE' },
                ],
            },
        });
    if (input.action === 'GetStats')
        return Response.json({ result: 'success', income_today: '10.00', secret: 'PRIVATE' });
    return Response.json({ result: 'error', message: 'PRIVATE' });
};
