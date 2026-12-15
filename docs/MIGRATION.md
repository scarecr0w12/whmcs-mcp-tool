# Upgrading WHMCS MCP Server

## From 2.0 to 2.1

Existing tool names, permissions, credential flows and argument conventions are retained. Restart the **MCP process** after upgrading and refresh cached schemas. Inputs now publish selector combinations; in restricted mode the ticket list no longer advertises the unusable guest email field. Every result has an explicit contract. Unexpected projected data is withheld, and an uncertain mutation must be reconciled, not retried. Examples in the [reference](API_REFERENCE.md) are not operator approvals.

If using Docker, review [policy forwarding](DOCKER.md#configure-credentials) before changing images. Replace credential-only `--env` flags with a protected complete profile. Check `--doctor`, compare `tools/list` with the expected tools and verify restricted accounts cannot discover global directories. No preset is applied automatically; the new `--discover` flag is only for a non-operational preview. Use a new process and fresh approvals for writes.

## Moving from 1.x to 2.0

The switch is intentionally breaking. Keep the working 1.x configuration and release artifact available for rollback. Do not copy a broad admin role into the new deployment. Use a disposable WHMCS instance with synthetic records and outbound delivery disabled first.

- Node 24 LTS is the primary target. Node 22.14+ is supported. Replace detached or TTY-based launches with client-managed stdio. Startup now rejects incomplete credentials and non-HTTPS URLs; API paths must be relative to the installation root.
- Review the [policy settings](CONFIGURATION.md). Discovery is filtered. Ordinary reads and explicitly opted-in sensitive reads are distinct; ordinary write tools need separate credentials, action lists and signed approvals. The optional test-only credential reuse setting does not remove the signature requirement. REST mode replaces, rather than augments, the admin tool list.
- Unknown input fields now fail instead of disappearing. Use actual positive integer IDs and explicit scope. On the invoice list `clientid` is normalized to `userid`; cross-client queries require `all_clients:true`. On orders, pass `id`, `userid`, `requestor_id` or `all:true`. Names containing `clientid` and `userid` are not interchangeable across actions. Do not parse raw WHMCS output: tools return scoped, allowlisted summaries in text and structured form.
- Invoice creation is draft-first with structured `lineitems`, explicit expected taxes, total and currency. Publish separately. Payments need a full WHMCS timestamp and an explicit amount or `full_payment:true`. Account credit and invoice credit are distinct. [Billing guide](BILLING.md).
- Passwords are no longer MCP inputs. Link a known user or follow the new account workflow. Credit changes use a separate audited action. Use `serviceid` in preference to the deprecated `accountid`. Service and order commands preflight current state; order writes require `expectedStatus`.
- For WHOIS contacts use a domain record ID, not a domain string. Availability is separate. Confirm registrar, term and stored charges for commercial domain actions. Public ticket numbers are strings; internal IDs are integers. [Account and support guide](ACCOUNTS.md).
- `whmcs_get_product_groups` reports distinct IDs from the visible catalog, not complete group records. `whmcs_get_todo_items` uses `Completed`, not `Complete`. The activity log uses `clientid`. Prompt parameters are strings, including `includeForecasting`.
- For email, specify `type`, related record `id` and expected owner `clientid`. Named templates must match the selected type. Custom messages require both subject and HTML body. Invoice reminders additionally need `expectedBalance` and `currency`. Review the actual recipient and routing in WHMCS; preferences, contacts and hooks may change delivery.

### Restricting tests to designated accounts

Set `WHMCS_ALLOWED_CLIENT_IDS` on a dedicated read-only process. The separate [signed test-account policy](TEST_ACCOUNT_WRITES.md) is off by default and uses different write schemas. Configure explicit allowed client IDs, not user IDs. Calls without a supported account filter are unavailable; list an account’s tickets/invoices before retrieving individual details. For owner permission queries, first retrieve the account profile. For signed test writes, create the `.pub.policy.json` sidecar on the signing machine and install it beside the public key on both machines. No test account IDs are compiled in. Existing sessions must be restarted to pick up changed deployment policy. [Configuration and examples](CONFIGURATION.md#optional-account-restricted-testing-profile).

## Install and roll back

Install the exact GitHub release archive following the [installation guide](../README.md#install-v210); the unscoped npm name is unrelated. Do not reuse approvals from an earlier build. Pin the tag or a container digest and keep a pre-upgrade copy of your client configuration. Review the [tested scope](VALIDATION.md) before staging.

## Staging sign-off

Use separate 9.0 and 9.1 staging credentials. Compare returned owner IDs, multi-page results, denied actions and redacted logs. Test 9.1 compliance policy against the existing installation setting. Verify using disposable draft, partial payment, credit, payment-pending, already-paid, cancelled, currency and duplicate-transaction scenarios. Simulate timeouts and reconcile. Confirm email/registrar/provisioning actions only with sinks and sandbox modules, not real resources. Reissue rather than editing protected fields. Restore read-only defaults after testing. Roll back by stopping the process and restoring the prior binary/configuration; rolling back code does **not** undo WHMCS transactions.
