# WHMCS MCP Server 2.1.0 — validation and limits

This describes evidence for this release, not a guarantee about another installation, gateway, registrar or hook. No live API credentials, customer records, signing keys or approval requests are test fixtures or distribution assets.

## 2.1.0 scope

The 2.1.0 changes are verified **offline**. `npm run catalog:check` compares the MCP SDK’s actual `tools/list` definitions with synthetic argument/result pairs for 81 admin and 3 customer REST tools, tests strict fields and empty-input agreement, and verifies snapshots for ten read-only recipes plus approved-admin and signed-test configurations. It makes no calls to a remote server and does not grade the project on Glama. An actual external score depends on the indexed build and profile. `--doctor` does not validate upstream permissions and `--discover` cannot run a tool.

## Prior live WHMCS 9.1.x checks (2.0.0 only)

- The admin API responded to scoped requests for currencies, payment methods, ticket statuses, departments, catalog and pricing, registrars, server summaries, module queue entries, order statuses, template metadata and account groups. Product group IDs are inferred from returned products; empty groups cannot be inferred.
- Designated test accounts were used to check ownership, client statistics and linked users, services, domain expiry windows, ticket pagination and replies. An unknown expiry date stays unknown. Global customer searches and intentionally wrong-owner cases were tested offline.
- Billing checks compared sampled invoice details with their list entries and line totals, checked status filters, and reconciled overdue and cash-flow reports using the rows returned. Some lists were empty. These checks were not a full financial audit and did not independently reconcile a credit/debit note ledger.
- **One signed write** was exercised: an internal note on a designated closed test ticket. A fresh, scoped read found exactly one matching internal note, no matching public reply, and the ticket remained closed. The ordinary ticket projection excluded the note. The approval was consumed. This was a separate check after the API acknowledgment; it is not a promise of automatic note-content verification or proof of mail delivery behavior on other systems.

## Offline verification

`npm test` uses fabricated fixtures for the complete write-denial matrix, scoped requests, mixed owners, malformed responses, cancellation, deadlines, duplicate detection, signed approvals and simulated writes. New accounts, changes to account notes, draft invoices, quotes, payments, account credit, emails, domain or service operations and the customer REST session adapter have **not** been validated as live mutations. The release's portable policy-file checks are tested offline. No test requires live secrets.

Use `npm run format:check`, `npm run lint`, `npm test`, `npm run catalog:check`, `npm run docs:check` and `npm run test:package` from a clean checkout after `npm ci`. The package check installs the built tarball in a temporary consumer and confirms stdio discovery is read-only. The [Docker smoke check](DOCKER.md#troubleshoot-without-contacting-whmcs) runs without network access.

## Before enabling writes

Use [the migration checklist](MIGRATION.md), verify your installed version and its settings, and test locally with non-delivering integrations. Isolate customer REST sessions from the admin process. Keep the operator signing key separate from the integration host. Never retry an ambiguous billing or provisioning result until it has been reconciled in WHMCS. See [configuration](CONFIGURATION.md) and the [restricted test-account guide](TEST_ACCOUNT_WRITES.md).
