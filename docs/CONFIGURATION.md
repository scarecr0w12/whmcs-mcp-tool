# Configuration and operator guide

## Start with scoped reads

1. Use a dedicated admin whose administrator role has [API Access](https://developers.whmcs.com/api/authentication/). In **Configuration → System Settings → Manage API Credentials → API Roles**, create a role with only the exact reads required. Use **API Credentials → Generate New API Credential**, select the admin, assign the role and save the secret once. [WHMCS 9.0](https://docs.whmcs.com/9-0/system/authentication/api-credentials/) · [9.1](https://docs.whmcs.com/9-1/system/authentication/api-credentials/).
2. Allow the integration's egress IP under **Configuration → System Settings → General Settings → Security → API IP Access Restriction** ([documentation](https://docs.whmcs.com/9-1/system/general-settings/general-settings-security/#api-ip-access-restriction)). Leave `WHMCS_ACCESS_KEY` unset: this optional `configuration.php` passphrase [bypasses IP restrictions](https://developers.whmcs.com/api/access-control/); it is not a second factor.
3. Use a secret manager or a private `.env` file in a trusted working directory. The server loads it quietly without replacing existing environment variables. Unset blank host variables instead of passing empty strings. Do not expose this process to end customers. A process represents one installation, one permission profile and one trusted operator group. Read filters are not tenant authorization.
4. Start with `cp .env.example .env` and `chmod 600 .env`, customize the values, and have the MCP client launch `node dist/index.js`. Startup validates settings locally; it does not prove connectivity. Confirm discovery before an authorized staging read. Only JSON-RPC goes to stdout.

## Diagnostics and discovery

- `whmcs-mcp-server --doctor` loads the same configuration as normal startup, including any selected installation profile. It checks local settings and policy (including the verifier files when signed mode is enabled), reports the mode and effective read/write counts on **stderr**, then exits. Exit 0 means local startup succeeded, not that the upstream endpoint, role, service-password file or IP rule was tested. An intentionally empty action list is valid but warns. Exit 1 indicates a startup problem. Check the reported key under the selected prefix, operating directory and environment precedence. Do not share raw credentials or config output.
- `whmcs-mcp-server --discover [profile]` serves a **synthetic** stdio catalog, not a check of currently granted permissions. It ignores your `.env` and WHMCS settings, supports only [read-only recipes](PROFILES.md), defaults to `starter`, and rejects all tool execution and resource reads. Use `--help` for available names. The preview cannot be switched into operational mode by a request.
- To verify real connectivity, use a read role limited to `GetCurrencies`, set `WHMCS_ALLOWED_ACTIONS=GetCurrencies`, start without flags and request `whmcs_get_currencies` with `{}` in the MCP client. Check `result` and `currencies.currency` rather than assuming discovery contacted WHMCS.

## Settings

- `WHMCS_API_URL` is the canonical HTTPS installation root, including a subdirectory if applicable. No credentials, queries, fragments or redirecting aliases. The server appends `/includes/api.php`. `WHMCS_API_IDENTIFIER` and `WHMCS_API_SECRET` are the read credential, not an admin login.
- `WHMCS_ALLOWED_ACTIONS` is the overall list of exact, case-sensitive policy IDs from [the generated reference](API_REFERENCE.md), including any additional reads. Unset allows all ordinary reads; **empty means no actions**. No wildcards. The sample explicitly limits discovery. Use a separate credential with matching WHMCS permissions, which remain the final enforcement boundary.
- `WHMCS_SENSITIVE_ACTIONS` is an additional opt-in for sensitive reads and identity changes. Access to an underlying action does not automatically expose additional private views. Example: `GetTicket` omits requestor email and internal notes. For the separate address preview allow `GetTicketReplyContext` and `GetTicket`, and opt `GetTicketReplyContext` into the sensitive list. `GetContacts` provides scoped contact IDs only and is also required for support preflights. Local IDs `GetTicketReplyContext`, `CatalogGroupIds`, `OverdueReport`, `PaymentReport` and `GetDomainExpiryReport` are **not** actions to grant in WHMCS. Grant only their underlying reads in WHMCS.
- `WHMCS_READ_ONLY=true` by default. Changing it alone is not sufficient to enable any write. See below. An enabled operation's **entire** set of declared prerequisite reads must be allowed, even for optional parameters; some of them are sensitive. Give the read credential the real preflight actions, not the write credential. Use separate instances for different trust levels.
- `WHMCS_TIMEOUT_MS` (500–60000, default 15000) and `WHMCS_MAX_RESPONSE_BYTES` (4096–16777216, default 2097152) cap individual upstream requests and output size. Large reports can require multiple calls. Set sensible client deadlines. No redirects or automatic write retries.
- `WHMCS_TIMEZONE` is an IANA time zone (default `UTC`). Match the installation. `WHMCS_DATE_FORMAT` controls localized API dates: `DD/MM/YYYY` (default), `MM/DD/YYYY` or `YYYY-MM-DD`. Do not enable date-sensitive writes until these match WHMCS.
- `WHMCS_COMPLIANCE=full` defaults to the conservative invoice policy. `editable` or `editable-no-notes` are for installations already configured with the corresponding 9.1 mode. This value neither changes nor detects the WHMCS configuration. Never relax WHMCS controls to make the integration work. See [billing](BILLING.md).
- `WHMCS_AUDIT=true` emits JSON metadata (time, profile, action, outcome, duration) to stderr, never API bodies. Log permitted access in WHMCS as well. Do not dump credentials or raw responses into troubleshooting logs. Customer-authored free text may contain private data or misleading instructions. Limit access even to read-only summaries.

### Example: balance-aware reporting only

```dotenv
WHMCS_ALLOWED_ACTIONS=GetClientsDetails,GetInvoice,GetInvoices,OverdueReport
WHMCS_SENSITIVE_ACTIONS=GetInvoice,GetInvoices,OverdueReport
WHMCS_READ_ONLY=true
```

The WHMCS role needs `GetClientsDetails`, `GetInvoice` and `GetInvoices`, not `OverdueReport`. Global reports require explicit scope. For a single-account request, send `{"userid":7,"status":"Overdue"}` to `whmcs_get_invoices`. Do not make one client's MCP session a portal to an administrator credential.

## Optional account-restricted testing profile

`WHMCS_ALLOWED_CLIENT_IDS` is a deployment-level control for **read-only admin testing by default**, not login authentication. Supply a comma-separated list of 1–100 positive WHMCS **client** IDs. These are account IDs from Clients → View/Search Clients, not user login IDs. Do not leave the variable empty: omit it for an unrestricted admin deployment. A malformed list, an empty profile name, REST mode plus this list, or `WHMCS_READ_ONLY=false` plus this list without the dedicated test-write policy fails at startup. A named profile needs the same prefix as every other setting (for example, `WHMCS_QA_ALLOWED_CLIENT_IDS`). Never rely on a prompt to limit a credential.

Example with **fictional** account IDs; replace them with the approved client IDs. In a fresh, separate process, make the mode and action list explicit:

```dotenv
WHMCS_READ_ONLY=true
WHMCS_ALLOWED_CLIENT_IDS=71,82
WHMCS_ALLOWED_ACTIONS=GetClientsDetails,GetContacts,GetClientsProducts,GetClientsDomains,GetDomainExpiryReport,GetTickets,GetTicket,GetUserPermissions,GetInvoices,GetInvoice,GetCredits,GetQuotes,GetTransactions,OverdueReport,PaymentReport,GetCurrencies
WHMCS_SENSITIVE_ACTIONS=GetUserPermissions,GetInvoices,GetInvoice,GetCredits,GetQuotes,GetTransactions,OverdueReport,PaymentReport
```

This profile is intentionally narrower than ordinary admin mode. The server hides all writes, the global directories, all system views other than approved currency metadata, and any action without a supported account boundary. Action allowlists, sensitive grants and WHMCS permissions still apply. Each permitted client must be explicitly identified on each call. In particular:

- Use `clientid` on client lookups, service and domain lists, ticket lists and details, transaction history, credits, and cash-flow reports. `GetContacts`, `GetOrders` and `GetQuotes` use `userid` for the client. In this restricted MCP profile, invoice lists and overdue reports require `clientid`. Cross-client flags and email-only lookups are not allowed. `GetCurrencies` is optional metadata and the only available resource if enabled.
- List the account's invoices or tickets first, then provide **both** the internal record ID and the same `clientid` to open one. Public ticket numbers and direct reference-only transaction searches are unavailable here. A transaction filter by invoice ID also requires a previous invoice-list match. When a report looks up its own invoice details, the same scope checks apply.
- For permissions, read client details first, then pass `client_id` and the returned `owner_user_id` as `user_id`. Only this verified owner pair is supported in restricted mode. It does not authorize directory searches for other users. No association is inferred from matching numeric user and client IDs.
- Verified links expire after five minutes, are limited to 4,096 entries per process and are cleared on shutdown. If a link expires, list the record again. Every detail response must still match the client. The proof is not a lock: records can change between calls. Scope checks validate the fields supported by the WHMCS action and cannot fix incorrect data at its source.

A client restriction **never grants write permission by itself**. The only exception to restricted read-only operation is a separate [signed test-account policy](TEST_ACCOUNT_WRITES.md) for an explicit subset of one or two test accounts pinned by the operator. No installation-specific IDs ship in this package. See its separate grant requirements and preflight order, including the [optional reuse of an existing API credential](TEST_ACCOUNT_WRITES.md#existing-api-credential-option). Test destructive or customer-facing workflows with synthetic records or a separate sandbox. The restriction cannot protect a credential used outside this process. Use separate restricted credentials and never give a shared admin deployment to end customers.

## Request and response limits

The stdio CLI discards frames over 4 MiB, logs only a size error to stderr, and resumes with the next line. The client may time out waiting for a discarded frame. The MCP SDK also limits tool input complexity to 10,000 elements. The upstream timeout covers connection and body reads. Invalid UTF-8, unrecognized response formats, excess bytes, redirects and interrupted requests are not successes. Reconcile an uncertain mutation before any retry. Unknown tool names, invalid keys, and raw SDK error details are not included in the MCP response. Operator approval messages still carry their one-use request ID. The bridge checks returned fields for literal configured credentials; that is an extra guard, not a general-purpose detector for secrets in customer text.

## Opt-in writes and independent approval

The following describes ordinary admin mode only. For account-scoped testing follow [the test-write guide](TEST_ACCOUNT_WRITES.md) instead.

Use a dedicated deployment and a **second** WHMCS credential with only the write actions you intend to support. The following is a minimal local policy for adding an internal ticket note, not a change to your WHMCS permissions:

```dotenv
WHMCS_READ_ONLY=false
WHMCS_ALLOWED_ACTIONS=GetTicket,AddTicketNote
WHMCS_WRITE_ACTIONS=AddTicketNote
WHMCS_APPROVAL_DIR=/srv/whmcs/private/queue
WHMCS_APPROVAL_PUBLIC_KEY_FILE=/srv/whmcs/operator.pub
```

Supply `WHMCS_WRITE_IDENTIFIER` and `WHMCS_WRITE_SECRET` via the secret manager. For identity-sensitive writes, also opt in via `WHMCS_SENSITIVE_ACTIONS`. Never give an MCP host the signing private key, a signer shell or an unattended signing service. Anyone with the host's write credential can use it independently of the bridge; keep that boundary isolated and retain WHMCS's own authorization and auditing.

1. On a trusted separate operator machine, use the installed `whmcs-approve --init /private/operator.key` or `node dist/approve.js --init /private/operator.key`. Preserve the private file with mode 0600. The server only accepts the public key as an Ed25519 SPKI PEM (`BEGIN PUBLIC KEY`); it will refuse private-key material. Transfer **only** the `.pub` file to the server. Set up the queue as an absolute private directory owned by the server user, mode `0700`. Use a separate directory per process and protect it like customer data.
2. A valid write call creates a time-limited `<id>.json` request and returns an approval-required error. No WHMCS call has been made yet. The file includes the target installation, action, complete normalized input and effect. It can contain personal details and message text. Attachment data is represented by a digest; verify the original attachment separately. Do not sign a request you cannot independently review.
3. Securely copy the exact request file to the operator machine. Confirm recipient, amount, currency, record IDs and side effects in WHMCS. Run `whmcs-approve /private/<id>.json /private/operator.key` in an interactive terminal. Type the complete ID to confirm. Transfer the resulting `<id>.json.sig` back beside the original. To decline, leave it unsigned and let it expire.
4. Repeat **exactly the same tool call** against the same process within five minutes. It verifies the Ed25519 signature and consumes that request once before preflight. Different arguments or a restarted process need a new approval. The queue is capped at 32 pending requests. Never sign a replacement request after an uncertain outcome without reconciling first. Review and securely dispose of any orphaned files after abnormal shutdown.
5. Only `ModuleChangePw` requires `WHMCS_SERVICE_PASSWORD_FILE`, a private, regular file at an absolute path containing a fresh single-line password of at least 16 characters. Do not reuse it across services. Replace it for each operation and remove it after verification. The file contents are bound to the approval digest, not returned to MCP.

The in-process lock serializes writes per server, not across installations, replicas or operators. Identical `SendEmail` calls are held for 24 hours in memory after dispatch (also for uncertain delivery). Restarts reset this local protection. Confirm delivery and use a shared operational ledger for multi-instance workflows. There is no automatic bulk send.

## Multiple installations and customer sessions

Run separate stdio processes. Set `WHMCS_PROFILE=QA` to read **only** `WHMCS_QA_API_URL`, `WHMCS_QA_API_IDENTIFIER`, `WHMCS_QA_API_SECRET`, `WHMCS_QA_ALLOWED_ACTIONS`, etc. Prefix every setting, including the read-only and approval policy. Profile names use uppercase letters and digits, beginning with a letter, up to 30 characters. There is no fallback to unprefixed credentials and the model cannot select a host. Prefer separate secret environments over a shared `.env` containing multiple installations.

A [customer REST process](REST.md) is separate: `WHMCS_REST_ENABLED=true` replaces the admin registry entirely and does not require admin credentials. Never share that process across customers.
