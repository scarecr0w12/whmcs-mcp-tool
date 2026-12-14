# Billing in WHMCS 9.x

Use an action allowlist and the least-privileged WHMCS API role. Billing reads are sensitive. Writes require the server's separate approval flow. Approval binds the submitted input; the tool reads current WHMCS state again before making a write. WHMCS and the gateway remain the records of authority. No API action here charges a payment method, processes a refund, sends bulk reminders, or changes the installation's compliance setting.

The [validation record](VALIDATION.md) separates live read coverage from synthetic payment and draft tests. The [signed test profile](TEST_ACCOUNT_WRITES.md) uses narrower zero-value contracts than the general tools below.

## 1. Read with an explicit scope

- `whmcs_get_invoices` requires `userid` (or `clientid` as an alias). It rejects conflicting IDs and unknown fields. For an installation-wide list, explicitly set `all_clients: true`. Use documented pagination and `status: "Overdue"` or `status: "Payment Pending"` as appropriate. `whmcs_get_invoice` can also assert `clientid` and shows the current balance without transaction details or internal notes.
- `whmcs_get_transactions` requires at least one of `transid`, `invoiceid`, or `clientid`. The WHMCS action does not document a date range or pagination fields. The tool returns at most 100 records with coverage information and includes the transaction reference only on an exact-ID lookup. A scoped result does not establish complete period totals. For historical rows where WHMCS returns `gateway: ""`, the read tools return `gateway: null` (unspecified). Do not infer a payment method from the invoice or skip these entries. Duplicate ledger row IDs cause the read to fail instead of showing a misleading complete result. New payments still require a valid configured gateway.
- `whmcs_overdue_report` requires a client or `all_clients: true`. Optional `days_overdue` defaults to 1, `page_size` defaults to 25, and `max_pages` defaults to 3 and is capped at 5. The report pages `Overdue` candidates, deduplicates by invoice ID, reads current invoice status, due date, currency and balance, and counts only overdue `Unpaid` invoices with positive balances. It groups by client and currency and never combines currencies. `coverage.complete: false` means that scanning stopped early or results shifted; `snapshot: false` means even a fully covered scan is not atomic. It does not send email or return addresses.

## 2. Draft first, publish separately

`whmcs_create_invoice` accepts complete line items, client and currency, and reviewed tax amounts and total. It sends numbered keys starting at 1 with `draft: true`, `autoapplycredit: false`, and no email option. A representative request:

```json
{
  "userid": 7,
  "currency": "USD",
  "lineitems": [{ "description": "Hosting renewal", "amount": "20.00", "taxed": false }],
  "expected_tax": "0.00",
  "expected_tax2": "0.00",
  "expected_total": "20.00"
}
```

The tool reads back the draft and checks client, currency, state, line items, taxes and total. To publish with `whmcs_update_invoice`, provide `invoiceid`, `clientid`, `currency`, and `expected` containing the reviewed `lineitems`, `expected_tax`, `expected_tax2` and `expected_total`. Use exactly one of `publish: true` and `publishandsendemail: true`. The latter can email the invoice. Verification confirms the invoice state and terms, not email delivery.

For line edits use `whmcs_update_invoice` with the same `invoiceid`, `clientid`, `currency` and only a `draft_edit` object. Include `before` and `after`, each containing `lineitems`, `expected_tax`, `expected_tax2` and `expected_total`. In `before`, supply every current invoice line with its numeric `id`, description, amount and taxed flag. In `after`, retain the ID on edited or unchanged lines and omit it for new ones. Include a `delete_ids` array, empty if no removals. Every original ID must be kept or explicitly deleted, never both. The bridge checks each ID and its old values against WHMCS, sends updates keyed by line ID, and verifies the complete draft afterward. It does not publish or send email. Draft creation and editing accept up to 50 nonnegative line items. See [UpdateInvoice](https://developers.whmcs.com/api-reference/updateinvoice/).

For ordinary updates, the tool supports date, due date, gateway and invoice notes on drafts. On `Unpaid` invoices in full compliance mode it permits due date and gateway changes only. For a standalone status change, an `Unpaid` invoice can move to `Payment Pending` or `Collections` in line with the [9.1 billing rules](https://docs.whmcs.com/9-1/billing-and-invoicing/credit-and-debit-notes/). Confirm availability in staging before relying on a particular 9.0 build. The two explicitly editable 9.1 modes also allow date and notes on `Unpaid` invoices and returning `Collections` to `Unpaid`. The bridge does not infer the WHMCS compliance configuration. In WHMCS 9.0 use full policy; in 9.1 configure the bridge to match the installation's actual setting. Never disable protections to satisfy a tool request. For protected fields, review reissue or credit/debit-note workflows in the Admin Area. Generic updates cannot mark paid, cancel, refund, edit published lines, or clear `Payment Pending`.

## 3. Reconcile payments and credit

- To record funds already received, call `whmcs_add_payment` with `invoiceid`, `clientid`, `currency`, `expected_balance`, the exact gateway transaction ID (`transid`), the configured gateway module name, and a calendar-valid `date` in `YYYY-MM-DD HH:mm:ss` using the installation timezone. Give an explicit `amount` or `full_payment: true`, not both. Fees cannot exceed the payment. Email is suppressed unless `noemail: false` is explicitly approved. Duplicate IDs, pending payments, and overpayments are not accepted. A successful tool result requires both the expected ledger row and invoice balance after the write.
- To spend existing client credit, call `whmcs_apply_credit` with the same target and reviewed balance fields, plus positive `expected_credit` and `amount`. It can generate a credit note, depending on the installation policy, and verifies both invoice and account balances after writing. It suppresses email unless `noemail: false` is approved.
- For an account adjustment rather than an invoice payment, use `whmcs_add_credit` with `clientid`, `currency`, `type` (`add` or `remove`), positive `amount`, nonnegative `expected_credit`, a stable `reference`, and a staff `description`. Use a unique reference that can also be searched in the Admin Area credit log. The tool verifies the adjustment and the new balance. `whmcs_get_credits` returns account balance and a bounded recent credit history without staff justifications; it is not the invoice credit/debit-note ledger.

Money values may be supplied as decimal strings or ordinary JSON numbers with at most two fractional digits. Prefer strings such as `"0.10"`. If a write times out, returns an ambiguous upstream response, or fails read-back, **do not replay it**. Look up the transaction ID in `whmcs_get_transactions`, inspect current invoice state, and compare the gateway record. For an account adjustment, match its reference in the Admin Area credit log. A missing reconciliation row does not prove that a write did not happen.

## 4. Create or accept quotes

`whmcs_create_quote` is draft-only. Supply `subject`, ISO `validuntil`, `currency_code`, `expected_total`, and nonempty `lineitems` with `description`, `quantity`, `unitprice`, `discount` (percentage), and `taxable`. Give an existing `userid` or a `prospect` with contact details and a configured currency ID. The server translates ISO dates to the configured WHMCS date format and serializes the lines as one base64-encoded PHP array. `whmcs_get_quotes` list filters always use ISO dates.

Review a delivered quote in WHMCS. To convert it, `whmcs_accept_quote` requires its `quoteid`, reviewed `clientid`, `currency` and `expected` terms: `subject`, `validuntil`, `lineitems`, `expected_total`, and any `proposal` or `customernotes`. The tool verifies that the quote was accepted and checks the returned invoice ID, owner, currency and total. A missing invoice ID is an unknown outcome, never a reason to repeat acceptance. `whmcs_delete_quote` can permanently delete only a specifically reviewed draft; it requires the owner (`clientid: 0` for a prospect), subject, valid-until date and total, and verifies the quote is absent.

## Official references

- [WHMCS 9.0 Invoice Management](https://docs.whmcs.com/9-0/billing-and-invoicing/invoice-management/), [WHMCS 9.1 compliance modes](https://docs.whmcs.com/9-1/billing-and-invoicing/invoicing-tutorials/configure-invoice-immutability/) and [WHMCS 9.1 Credit and Debit Notes](https://docs.whmcs.com/9-1/billing-and-invoicing/credit-and-debit-notes/)
- [GetInvoices](https://developers.whmcs.com/api-reference/getinvoices/), [GetInvoice](https://developers.whmcs.com/api-reference/getinvoice/), [CreateInvoice](https://developers.whmcs.com/api-reference/createinvoice/), [UpdateInvoice](https://developers.whmcs.com/api-reference/updateinvoice/)
- [AddInvoicePayment](https://developers.whmcs.com/api-reference/addinvoicepayment/), [GetTransactions](https://developers.whmcs.com/api-reference/gettransactions/), [ApplyCredit](https://developers.whmcs.com/api-reference/applycredit/), [AddCredit](https://developers.whmcs.com/api-reference/addcredit/), [GetCredits](https://developers.whmcs.com/api-reference/getcredits/)
- [CreateQuote](https://developers.whmcs.com/api-reference/createquote/), [GetQuotes](https://developers.whmcs.com/api-reference/getquotes/), [AcceptQuote](https://developers.whmcs.com/api-reference/acceptquote/)

## 5. Client cash-flow reports

`whmcs_payment_report` requires a `clientid`, inclusive `from` and `to` dates in `YYYY-MM-DD`, and optionally a three-letter `currency`. Enable sensitive `PaymentReport` and `GetTransactions`, with allowed `GetClientsDetails` and `GetCurrencies` for currency verification. It sums the returned transactions by currency and gateway, keeping unspecified gateways in a separate `null` group per currency, with decimal arithmetic; net = received − paid out − fees. Currency ID `0` is interpreted as the linked account's configured currency. Confirm that convention on your installation. Dates use the server's installation time zone, not the caller's local clock. The API has no documented date-range paging here. When `coverage.completeForClient` is false, only a subset of transactions was available. This is not a tax, recognized revenue or complete accounting report.
