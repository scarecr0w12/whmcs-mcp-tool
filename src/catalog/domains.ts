import type { Entry } from './types.js';
import { z } from 'zod';

const success = z.literal('success');
const id = z.int().positive();
const count = z.int().nonnegative();
const scalar = z.union([z.string(), z.number(), z.boolean()]);
const optionalScalar = scalar.optional();
const domainId = 'Positive WHMCS domain record ID, not an order ID.';
const clientId = 'Positive WHMCS client account ID, not a user login ID.';
const fqdn =
    'Fully qualified ASCII hostname, up to 253 characters. Use Punycode for IDNs; omit the scheme and trailing dot.';
const registrarId = z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,63}$(?![\s\S])/);
const commercial = {
    registrar: 'Exact active registrar module identifier assigned to the WHMCS record, not its display name.',
    regperiod: 'Whole years (1–10); must match the term already stored on the domain record.',
    currency_code: 'Three uppercase letters, such as USD; must match the client account currency.',
};
const firstPayment =
    'Stored first payment in account currency, as a nonnegative decimal string with up to four fractional digits, e.g. 16.00. Not a registrar charge quote.';

const domainRecord = z.strictObject({
    id,
    userid: id,
    orderid: optionalScalar,
    regtype: optionalScalar,
    domainname: z.string(),
    registrar: optionalScalar,
    regperiod: optionalScalar,
    firstpaymentamount: optionalScalar,
    recurringamount: optionalScalar,
    regdate: optionalScalar,
    expirydate: optionalScalar,
    nextduedate: optionalScalar,
    status: optionalScalar,
    donotrenew: optionalScalar,
});

const whoisContact = z.strictObject({
    'First Name': z.string().optional(),
    'Last Name': z.string().optional(),
    'Organization Name': z.string().optional(),
    Country: z.string().optional(),
    'Country Code': z.string().optional(),
    City: z.string().optional(),
    State: z.string().optional(),
    'Organisation Name': z.string().optional(),
});

const termPrices = z.strictObject({
    '1': optionalScalar,
    '2': optionalScalar,
    '3': optionalScalar,
    '4': optionalScalar,
    '5': optionalScalar,
    '6': optionalScalar,
    '7': optionalScalar,
    '8': optionalScalar,
    '9': optionalScalar,
    '10': optionalScalar,
});

export const domainsCatalog: Record<string, Entry> = {
    get_client_domains: {
        title: 'List Client Domains',
        description:
            'Find WHMCS domain records by account, record ID or exact name. Returns one page of status, dates, registrar and pricing fields when present, without notes. Expiry is not the billing due date.',
        scoped: 'List WHMCS domain records for the approved account specified by clientid (not a login ID). No prior lookup is required. Narrow by domain record ID or exact name; the page includes available status, dates, registrar and pricing fields, but not notes.',
        fields: {
            clientid: clientId,
            domainid: domainId,
            domain: `Exact domain name to match, case-insensitive. ${fqdn}`,
            limitstart: 'Zero-based offset of the first result; defaults to 0.',
            limitnum: 'Page size from 1 to 100; defaults to 25.',
        },
        example: { clientid: 71, domain: 'example.invalid', limitstart: 0, limitnum: 25 },
        response: {
            result: 'success',
            totalresults: 1,
            startnumber: 0,
            numreturned: 1,
            domains: {
                domain: [
                    {
                        id: 73,
                        userid: 71,
                        orderid: '75',
                        domainname: 'example.invalid',
                        registrar: 'sample_registrar',
                        regtype: 'Register',
                        regperiod: 1,
                        expirydate: '2027-01-20',
                        nextduedate: '2027-01-13',
                        donotrenew: '0',
                        status: 'Active',
                        recurringamount: '18.00',
                    },
                ],
            },
        },
        output: z.strictObject({
            result: success,
            totalresults: count,
            startnumber: count,
            numreturned: count,
            domains: z.strictObject({ domain: z.array(domainRecord) }),
        }),
    },
    get_domain_expiry_report: {
        title: 'Report Upcoming Domain Expiries',
        description:
            'Find WHMCS domain records expiring in an inclusive calendar window. Reports scan coverage and unusable expiry dates; it does not contact registrars or send notifications. Resume at next_offset with the same window and scope.',
        scoped: 'Find expiring domains for the approved account specified by clientid (not a login ID); no prior lookup is required. Returns matching domain names and IDs, expiry and billing dates, status, renewal preference and scan coverage. Resume with the same clientid and window.',
        fields: {
            clientid: clientId,
            days: 'Days to add to start_date (0–366); both endpoints are included, so 0 means the start date only.',
            start_date:
                'First day of the window in YYYY-MM-DD; defaults to today in the configured WHMCS timezone.',
            limitstart:
                'Zero-based domain record offset, initially 0. Use coverage.next_offset to continue the same scan.',
            max_pages: 'Maximum pages to scan (1–20), with up to 100 records per page; defaults to 5.',
        },
        example: { clientid: 71, start_date: '2027-01-01', days: 30 },
        response: {
            result: 'success',
            start_date: '2027-01-01',
            end_date: '2027-01-31',
            domains: [
                {
                    domainid: 73,
                    clientid: 71,
                    domain: 'example.invalid',
                    expirydate: '2027-01-20',
                    nextduedate: '2027-01-13',
                    status: 'Active',
                    do_not_renew: false,
                },
            ],
            coverage: {
                totalresults: 1,
                start_offset: 0,
                scanned: 1,
                pages: 1,
                unknown_expiry_count: 0,
                next_offset: null,
                complete: true,
            },
        },
        output: z.strictObject({
            result: success,
            start_date: z.iso.date(),
            end_date: z.iso.date(),
            domains: z.array(
                z.strictObject({
                    domainid: id,
                    clientid: id,
                    domain: z.string(),
                    expirydate: z.iso.date(),
                    nextduedate: z.iso.date().nullable(),
                    status: scalar.nullable(),
                    do_not_renew: z.boolean().nullable(),
                })
            ),
            coverage: z.strictObject({
                totalresults: count,
                start_offset: count,
                scanned: count,
                pages: id,
                unknown_expiry_count: count,
                next_offset: count.nullable(),
                complete: z.boolean(),
            }),
        }),
    },
    get_registrars: {
        title: 'List Active Registrar Modules',
        description:
            'Find the exact registrar module identifiers for domain operations. Returns active identifiers only, without registrar configuration or credentials.',
        fields: {},
        example: {},
        response: { result: 'success', registrars: ['sample_registrar'] },
        output: z.strictObject({ result: success, registrars: z.array(registrarId) }),
    },
    register_domain: {
        title: 'Register a Pending Domain',
        description:
            'Submit a paid registrar command for a pending registration record. Match the assigned active registrar and stored term, first payment and currency. The WHMCS amount does not quote the registrar fee.',
        fields: {
            domainid: `${domainId} Supply exactly one of domainid and domain.`,
            domain: `Exact existing domain record name instead of domainid. ${fqdn}`,
            ...commercial,
            expected_amount: firstPayment,
        },
        example: {
            domain: 'new.example.invalid',
            registrar: 'sample_registrar',
            regperiod: 1,
            expected_amount: '16.00',
            currency_code: 'USD',
        },
        response: { result: 'success' },
    },
    transfer_domain: {
        title: 'Submit a Pending Domain Transfer',
        description:
            'Start a registrar transfer for a pending transfer record. Match the stored registrar, term and first payment in account currency. WHMCS uses the authorization code already on file; do not supply a code.',
        fields: { domainid: domainId, ...commercial, expected_amount: firstPayment },
        example: {
            domainid: 77,
            registrar: 'sample_registrar',
            regperiod: 1,
            expected_amount: '16.00',
            currency_code: 'USD',
        },
        response: { result: 'success' },
    },
    renew_domain: {
        title: 'Renew an Active Domain',
        description:
            'Submit a paid renewal for an active domain with do-not-renew off. Match the stored expiry, registrar, term and recurring amount, then check for a later WHMCS expiry. The stored amount does not quote registrar fees.',
        fields: {
            domainid: domainId,
            ...commercial,
            expected_amount:
                'Stored recurring amount in account currency, as a nonnegative decimal string with up to four fractional digits, e.g. 18.00. Not a registrar charge quote.',
            expected_expirydate:
                'Current stored expiry in YYYY-MM-DD for the preflight check, not the desired expiry.',
        },
        example: {
            domainid: 73,
            registrar: 'sample_registrar',
            regperiod: 1,
            expected_amount: '18.00',
            currency_code: 'USD',
            expected_expirydate: '2027-01-20',
        },
        response: { result: 'success' },
    },
    get_domain_whois: {
        title: 'Read Registrar WHOIS Contact Summaries',
        description:
            'Inspect registrar contact roles for an existing WHMCS domain. Returns only available name, organization and region fields, without email, phone or street address. For availability, use the separate lookup.',
        fields: { domainid: domainId },
        example: { domainid: 73 },
        response: {
            result: 'success',
            Registrant: { 'Organization Name': 'Example Hosting', Country: 'United States', 'Country Code': 'US' },
        },
        output: z.strictObject({
            result: success,
            Registrant: whoisContact,
            Admin: whoisContact.optional(),
            Tech: whoisContact.optional(),
            Billing: whoisContact.optional(),
        }),
    },
    check_domain_availability: {
        title: 'Check Domain Name Availability',
        description:
            'Check a fully qualified name before attempting registration. Returns available, unavailable or unknown from WHMCS WHOIS, without raw records. Availability does not reserve the name or guarantee registration.',
        fields: { domain: fqdn },
        example: { domain: 'example.invalid' },
        response: { result: 'success', domain: 'example.invalid', status: 'unknown' },
        output: z.strictObject({
            result: success,
            domain: z.string(),
            status: z.enum(['available', 'unavailable', 'unknown']),
        }),
    },
    get_domain_nameservers: {
        title: 'Read Registrar Nameservers',
        description:
            'Check a domain’s registrar delegation before planning or verifying a nameserver change. Returns the reported nameserver slots, not DNS records or propagation status.',
        fields: { domainid: domainId },
        example: { domainid: 73 },
        response: { result: 'success', ns1: 'ns1.example.invalid', ns2: 'ns2.example.invalid' },
        output: z.strictObject({
            result: success,
            ns1: optionalScalar,
            ns2: optionalScalar,
            ns3: optionalScalar,
            ns4: optionalScalar,
            ns5: optionalScalar,
        }),
    },
    update_domain_nameservers: {
        title: 'Replace Registrar Nameservers',
        description:
            'Replace the entire delegation at the assigned active registrar. Supply at least two unique nameservers in consecutive slots; omitted optional slots are cleared. Checks registrar read-back, not public DNS propagation.',
        fields: {
            domainid: domainId,
            ns1: `First nameserver; required. ${fqdn}`,
            ns2: `Second nameserver; required and distinct from ns1. ${fqdn}`,
            ns3: `Optional third nameserver. Omit to clear this slot. ${fqdn}`,
            ns4: `Optional fourth nameserver; requires ns3. Omit to clear this slot. ${fqdn}`,
            ns5: `Optional fifth nameserver; requires ns3 and ns4. Omit to clear this slot. ${fqdn}`,
        },
        example: { domainid: 73, ns1: 'ns1.example.invalid', ns2: 'ns2.example.invalid' },
        response: { result: 'success' },
    },
    get_domain_lock_status: {
        title: 'Read Registrar Transfer Lock',
        description:
            'Check whether the registrar reports a domain as locked before transfer or after a lock change. Returns locked, unlocked or unknown; unknown is not evidence that transfers are allowed.',
        fields: { domainid: domainId },
        example: { domainid: 73 },
        response: { result: 'success', domainid: 73, lockstatus: 'locked' },
        output: z.strictObject({
            result: success,
            domainid: id,
            lockstatus: z.enum(['locked', 'unlocked', 'unknown']),
        }),
    },
    update_domain_lock_status: {
        title: 'Change Registrar Transfer Lock',
        description:
            'Set or clear the transfer lock at the assigned active registrar and check the reported lock afterward. Unlocking permits transfers where other registrar rules allow it; it does not start a transfer.',
        fields: { domainid: domainId, lockstatus: 'Boolean: true locks the domain; false unlocks it.' },
        example: { domainid: 73, lockstatus: true },
        response: { result: 'success' },
    },
    get_tld_pricing: {
        title: 'Read Public Domain Extension Pricing',
        description:
            'Compare configured public registration, transfer and renewal prices by extension and term. Uses the requested or default currency, not client-specific rates or registrar fees. Missing prices are not zero.',
        fields: {
            currencyid: 'Positive WHMCS currency record ID, not a currency code. Omit for the default currency.',
        },
        example: { currencyid: 79 },
        response: {
            result: 'success',
            currency: { id: 79, code: 'USD' },
            pricing: { net: { register: { '1': '16.00' }, transfer: { '1': '16.00' }, renew: { '1': '18.00' } } },
        },
        output: z.strictObject({
            result: success,
            currency: z.strictObject({ id: optionalScalar, code: optionalScalar }),
            pricing: z.record(
                z.string().regex(/^[a-z0-9.-]{1,64}$/i),
                z.strictObject({
                    register: termPrices.optional(),
                    transfer: termPrices.optional(),
                    renew: termPrices.optional(),
                })
            ),
        }),
    },
};
