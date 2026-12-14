# Restricted, signed test-account writes

**Off by default.** This is a separate mode for **one or two operator-designated test accounts**. No client is trusted by default. These are client account IDs, not login, service or ticket IDs. Choose a subset if only one account is needed. The server refuses every other client. This is a local policy, not a change to WHMCS, and it cannot restrict direct use of a WHMCS credential outside the process.

## Before activation

1. Use a dedicated process, permission profile, private queue and operator verification key. Independently verify the chosen IDs on **this exact installation**. All IDs and URLs below are fictional examples. The test policy requires an active client and a valid owner link on every attempt. Do not copy this configuration to another installation merely because its IDs happen to match.
2. Start with [restricted read-only mode](CONFIGURATION.md#optional-account-restricted-testing-profile). Ensure the associated admin has API access, and prefer two different WHMCS API credential pairs. The first should have only preflight reads, the second only the intended writes. A separate writer limits the impact of a misconfiguration. If reusing an existing API pair, use the explicit option below. WHMCS API permissions apply at action level, not at the field or account level.
3. Independently confirm the server's hooks, automation, notification rules and integrations will not trigger real mail, billing or provisioning. Prefer a sandbox with external services disabled. Draft objects and internal notes can remain in WHMCS. These tests do not imply that a production installation accepts zero-value drafts, or that custom hooks are harmless.
4. On an independent operator machine run `whmcs-approve --init /private/test-operator.key`. Before transferring the public key, create the local scope below. Keep the private key and signing terminal inaccessible to the MCP agent. Create a local queue directory owned by the server user with mode `0700`; do not share it between processes. No signing key is distributed with this project.

## Pin the installation and client IDs

On the independent signing computer, replace the URL and **both** example IDs with verified test accounts. Supply just one ID if only one is needed. Never use real customer IDs merely to get a passing test.

```sh
whmcs-approve --test-policy /private/test-operator.key.pub https://billing.example.invalid/ 71,82
```

This creates `test-operator.key.pub.policy.json` beside the public key without overwriting existing files. The policy binds the exact canonical API endpoint, the Ed25519 public-key fingerprint and the permitted client IDs. Keep it beside `test-operator.key` and `test-operator.key.pub` on the operator computer. Copy **only the public key and policy** to the server, into a private directory separate from the pending queue. For `WHMCS_APPROVAL_PUBLIC_KEY_FILE=/srv/whmcs/test-operator.key.pub`, the server reads `/srv/whmcs/test-operator.key.pub.policy.json`. Do not commit or distribute the policy. Protect it from unauthorized writes; keep a trusted operator copy.

The runtime client list can narrow this ceiling, not expand it. Both the server and signer check the policy. Missing policy, mismatched endpoint or key, writable-by-others files, duplicate policy IDs or more than two IDs prevent use. To change the policy, stop the test process, reconcile pending changes, create a fresh policy in a separate trusted directory and replace both copies deliberately. The ordinary read-only profile does not require this file.

## Minimal environment

This example allows only adding an internal ticket note. Never mix the test process with an unrestricted writer. Supply the HTTPS installation root and separate `WHMCS_API_IDENTIFIER`, `WHMCS_API_SECRET`, `WHMCS_WRITE_IDENTIFIER` and `WHMCS_WRITE_SECRET` through a trusted secret manager. Match the installation timezone and date format. With a named profile, prefix every setting as described in [Configuration](CONFIGURATION.md#multiple-installations-and-customer-sessions).

```dotenv
WHMCS_TEST_ACCOUNT_WRITES=true
WHMCS_READ_ONLY=false
WHMCS_ALLOWED_CLIENT_IDS=71,82
WHMCS_ALLOWED_ACTIONS=GetClientsDetails,GetTickets,GetTicket,AddTicketNote
WHMCS_WRITE_ACTIONS=AddTicketNote
WHMCS_APPROVAL_DIR=/srv/whmcs/test-approvals
WHMCS_APPROVAL_PUBLIC_KEY_FILE=/srv/whmcs/test-operator.key.pub
WHMCS_AUDIT=true
```

Keep `WHMCS_READ_ONLY=true` and leave `WHMCS_TEST_ACCOUNT_WRITES` unset to disable test writes. Setting only one of the two switches cannot activate this mode. Setting the test switch without explicit account IDs, consent settings, credentials or action lists fails closed. A test process cannot enable customer REST mode. Neither the client list nor the write allowlist can be overridden by a tool argument. The ordinary non-test admin profile is different: do not omit the client list and opt into unrestricted admin writes when you mean to use test mode.

## Existing API credential option

For the signed test profile only, set `WHMCS_TEST_REUSE_API_CREDENTIAL=true` in addition to the minimal settings above. Supply `WHMCS_API_IDENTIFIER` and `WHMCS_API_SECRET` once and **omit** both `WHMCS_WRITE_IDENTIFIER` and `WHMCS_WRITE_SECRET` entirely. This switch does not copy or persist the pair. It is disabled by default, cannot be used with a second pair, and cannot be used for ordinary admin writes or a customer REST process. The request signed by the operator explicitly records `credentialMode: existing-api-pair` without either value.

A full-permission API credential is broader than the test profile. Anyone with that credential can use WHMCS independently of these checks. Keep the host and credential private. Use the smallest possible action list and client set (e.g. just `82` for its internal ticket note), and do not give the operator’s signing key to the host. A WHMCS credential authenticates the API request; it **does not replace** the independent operator signature. Obtain fresh approvals after an upgrade. The private signing key stays with the operator; the server gets only the Ed25519 public verification key and the one-use signature.

## Signing and review

1. Use the same long-lived server process for the entire operation. For a ticket note, list that client's tickets first with `whmcs_get_tickets` and use an internal ID from that page. The association expires in five minutes. Never choose an arbitrary ticket ID.
2. Call a test tool. It performs scoped read-only preflight checks, then creates a private `<id>.json` approval request and reports **Approval required**. No write is sent yet. Do not log the file or include it in chat. It includes normalized input, destination, profile, client, operation, time limit and hashes binding the reviewed state and fixed outgoing form. It contains no raw WHMCS snapshots or credential values.
3. Send the unmodified file to the independent operator through a secure channel. Review its endpoint, test client, target record, exact arguments and effect in WHMCS. Refuse any unexpected target or side effect. On that machine run `whmcs-approve /private/<id>.json /private/test-operator.key`. Confirm the **client ID** and then the **full request ID**. Return `<id>.json.sig` to the server queue beside the original. Never send the private key to the server or automate approval.
4. Repeat exactly the same call within five minutes. The server rechecks ownership and relevant record state and consumes a valid matching signature once. Altered records, wrong clients, missing or expired links, invalid signatures or mismatched inputs cannot reuse approval. One process serializes test writes. WHMCS provides no transaction lock across a remote read and write: avoid simultaneous manual edits or other writers.
5. Inspect the receipt and confirm the result in WHMCS. A lost reply, unexpected result, failed read-back or upstream write rejection pauses test writes and clears pending approvals. **Do not retry blindly.** Reconcile first and restart only after a human resolves the outcome. Restart clears draft provenance, pending signatures, duplicate protection and ownership links. There is no automatic rollback. Unchanged repeated submissions are refused within the process; use distinct test labels. A process admits at most 512 distinct write attempts.

## Only these operations can be granted

To enable a tool, list its write action in **both** `WHMCS_WRITE_ACTIONS` and `WHMCS_ALLOWED_ACTIONS`. Add all of its reads to `WHMCS_ALLOWED_ACTIONS`. For invoices also opt in to `WHMCS_SENSITIVE_ACTIONS=GetInvoices,GetInvoice`; for quotes include `GetQuotes` in that same comma-separated list. Add no unrelated actions. A missing prerequisite is a configuration failure. The generic API reference describes the ordinary handler inputs, **not** these restricted variants. Test tool discovery publishes the narrower schemas below.

All six require an explicit numeric `clientid`. Markers are 6–48 ASCII letters, digits, `_` or `-`, starting with a letter or digit. Use a unique non-sensitive marker per case. `currency` is the expected uppercase three-letter client currency; verify it first.

- **`whmcs_add_ticket_note` / `AddTicketNote`** — `clientid`, `ticketid`, `message`. Reads: `GetClientsDetails`, `GetTickets`, `GetTicket`. Message must begin `[MCP-TEST] ` followed by 1–150 plain characters starting with a letter or digit; no attachments or markup. Example: `{"clientid":82,"ticketid":123,"message":"[MCP-TEST] sample note"}`. Substitute an independently verified ticket ID. This is an internal note, not a customer reply. WHMCS acknowledges the write without a note ID. The server rechecks the parent ticket and returns `contentVerified:false`; confirm content in WHMCS separately. An acknowledgment alone does not establish note visibility. See [release verification](VALIDATION.md). There is no cleanup tool for notes.
- **`whmcs_update_client` / `UpdateClient`** — `clientid`, `operation: "append" | "remove"`, `marker`. Reads: `GetClientsDetails`. Only an **empty** admin notes field may receive a marker. Removal is separately signed, only for the exact unchanged marker written in this process. No direct notes input, identity change, contact change or billing fields.
- **`whmcs_create_invoice` / `CreateInvoice`** — `clientid`, `marker`, `currency`. Reads: `GetClientsDetails`, `GetInvoices`, `GetInvoice`. One zero-price, untaxed test line; draft only, no credit application or email. The new ID must appear among the client's latest 25 draft invoices before reading it back. The server never deletes invoices.
- **`whmcs_update_invoice` / `UpdateInvoice`** — same as creation plus `invoiceid` and `new_marker`. Same reads. Only changes the test line description on the unchanged zero-value draft created by **this process**. Re-list the client's drafts if the link expires. No other line, status, amount, date, payment or publication fields.
- **`whmcs_create_quote` / `CreateQuote`** — `clientid`, `marker`, `currency`, `validuntil` (`YYYY-MM-DD`, today or later). Reads: `GetClientsDetails`, `GetQuotes`. Only a zero-value, one-line draft for an existing test account. No prospect, delivery or conversion to invoice.
- **`whmcs_delete_quote` / `DeleteQuote`** — `clientid`, `marker`, `currency`, `quoteid`. Same reads as creation. Separately signed, **permanent** deletion of only the unchanged test draft created and verified by this process. Foreign, pre-existing, changed or already accepted quotes are refused.

The other 32 write tools are never enabled in test mode. This includes payments, credit changes, ticket replies, email, changes to user identities or permissions, orders, provisioning, registrar operations and client deletion. A profile may enable fewer than six. Test mode never provides generic API passthrough.

References: [WHMCS admin API](https://developers.whmcs.com/api/api-index/), [AddTicketNote](https://developers.whmcs.com/api-reference/addticketnote/), [UpdateClient](https://developers.whmcs.com/api-reference/updateclient/), [CreateInvoice](https://developers.whmcs.com/api-reference/createinvoice/), [UpdateInvoice](https://developers.whmcs.com/api-reference/updateinvoice/), [CreateQuote](https://developers.whmcs.com/api-reference/createquote/), [DeleteQuote](https://developers.whmcs.com/api-reference/deletequote/).
