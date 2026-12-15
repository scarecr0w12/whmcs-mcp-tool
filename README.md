# WHMCS MCP Server

A TypeScript [Model Context Protocol](https://modelcontextprotocol.io/) server for WHMCS 9.x over stdio. Run it in a trusted admin environment for scoped client, support, billing and service operations, or in an **isolated customer session** for a small set of REST v2 reads. No web listener, database access or PHP installation is required on the MCP host.

**Moving from 1.x is a breaking upgrade.** Start with a dedicated WHMCS read role. Writes are hidden by default. Existing 1.x prompts and clients may need changes. [Migration and staging checklist](docs/MIGRATION.md) · [Changelog](CHANGELOG.md).

## Choose the smallest useful tool set

**v2.1.0** adds a [read-only profile guide](docs/PROFILES.md), offline discovery, local diagnostics and typed results. Start with [connectivity](docs/PROFILES.md#connectivity) (1 read), [domains](docs/PROFILES.md#domains) (3), [support](docs/PROFILES.md#support) (4) or [billing](docs/PROFILES.md#billing) (8). The account-restricted recipes require explicit approved client IDs. The [API reference](docs/API_REFERENCE.md) has a synthetic request and result for each of the 81 admin and 3 separate REST definitions. The catalog is **not** a grant: the unfiltered ordinary admin default is 25 reads; the sample environment narrows that to 6.

## Install v2.1.0

Use Node.js 24 LTS (minimum 22.14). Download the `.tgz` and `SHA256SUMS` from the [GitHub release](https://github.com/scarecr0w12/whmcs-mcp-tool/releases/tag/v2.1.0). The unscoped npm registry name points to a different project. **Install the local archive, not a bare package name.**

```sh
gh release download v2.1.0 --repo scarecr0w12/whmcs-mcp-tool --pattern '*.tgz' --pattern SHA256SUMS
sha256sum -c SHA256SUMS   # macOS: shasum -a 256 -c SHA256SUMS
npm install --global ./whmcs-mcp-server-2.1.0.tgz
```

Configure your MCP client to run `whmcs-mcp-server` with its environment set as described below. `whmcs-approve` is the separate operator CLI. The package includes documentation and `.env.example`; start with [a scoped read role](docs/CONFIGURATION.md). For an alternative without npm, see [Docker](docs/DOCKER.md).

## Preview and verify

1. **No credentials:** point an MCP client at `whmcs-mcp-server` with `args: ["--discover", "support"]` to preview four read tools. Without a profile name, `--discover` previews the six-tool starter. It ignores your installation, `.env` and credentials. It cannot perform a tool call or read resource contents. Use [other profiles](docs/PROFILES.md) the same way.
2. **Local configuration:** provision the HTTPS installation root and a dedicated read credential in a protected environment. For the smallest first check, set `WHMCS_READ_ONLY=true` and `WHMCS_ALLOWED_ACTIONS=GetCurrencies`. Run `whmcs-mcp-server --doctor` from the same working directory and with the same environment as the client. It checks setup locally, not API access. Expect one read and zero writes.
3. **Live connectivity:** launch through your MCP client **without flags**. Confirm that the one-tool profile lists `whmcs_get_currencies` and `whmcs://currencies`. On an authorized test installation, call `whmcs_get_currencies` with `{}`. Look for `result: "success"` and the configured currencies. No client records or writes are necessary. Only then switch to the selected operational profile and recheck discovery.

With a source build, substitute `node /absolute/path/to/dist/index.js` for `whmcs-mcp-server`. A terminal waiting during stdio discovery is normal; use an MCP client to send `initialize` and `tools/list`.

## Quick start from source

From a source checkout of the desired tag:

```sh
npm ci
npm run build
cp .env.example .env
chmod 600 .env
```

In **Configuration → System Settings → Manage API Credentials**, create an API role with only the necessary actions. Generate an identifier/secret pair with that role and an administrator with API Access. Allow the integration IP under **Configuration → System Settings → General Settings → Security → API IP Access Restriction**. See the [setup guide](docs/CONFIGURATION.md) before enabling sensitive reads or writes.

Set `WHMCS_API_URL` to the HTTPS installation root, `WHMCS_API_IDENTIFIER` and `WHMCS_API_SECRET` in `.env`. Adjust the sample's restricted action list. Have the MCP client run `node /absolute/path/to/dist/index.js` with this directory as its working directory. For example:

```json
{
  "mcpServers": {
    "whmcs": {
      "command": "node",
      "args": ["/absolute/path/to/dist/index.js"],
      "cwd": "/absolute/path/to"
    }
  }
}
```

For clients without `cwd` support, provide credentials through a protected process environment. Never paste secrets into the chat or commit them to a client config. VS Code users working from source can use the included `.vscode/mcp.json` after building. An installed npm tarball provides the `whmcs-mcp-server` executable and the offline `whmcs-approve` CLI.

### Docker

```sh
docker run --init -i --rm --read-only --env-file .env ghcr.io/scarecr0w12/whmcs-mcp-tool:2.1.0
```

Launch the above command **from the MCP client**. Do not allocate a TTY or start a detached Compose service. See [Docker instructions](docs/DOCKER.md).

## Capabilities

- **Accounts:** search clients, distinguish accounts and user logins, check linked users, groups, services, domains and permissions. Link an existing owner without putting a password in a prompt.
- **Billing:** query overdue or payment-pending invoices, calculate current balances and client cash flow by currency, verify draft line items and tax, reconcile transaction IDs, apply account credit, and review quotes. No payment capture or card storage. [Billing operations](docs/BILLING.md).
- **Support and domains:** distinguish public ticket numbers from internal IDs; separate private notes and recipient review; handle bounded attachments; audit expirations; distinguish domain availability from registrar contacts. [Accounts and support](docs/ACCOUNTS.md).
- **Services and orders:** check current state before provisioning or cancelling; review module queues; update service details; calculate or submit package upgrades. Product group IDs are derived from catalog products, not a complete group directory.
- **System:** inspect metrics, gateway names, currencies, support statuses and administrative metadata. Sensitive views are opt-in.
- **Optional REST v2:** a separate process for one customer session, supporting invoice summaries and a pinned-cart count. [REST configuration](docs/REST.md).

The [generated API reference](docs/API_REFERENCE.md) lists **every** tool, policy ID, input field, prerequisite read and resource. Visibility is filtered at startup. A capability that is not enabled cannot be invoked directly. The eight guided prompts include onboarding, draft ticket responses, revenue analysis, client health, reminder preparation, domain expiry, product planning and fraud review; only relevant prompts are advertised.

## Safety model and limits

Run one trusted process per installation and access profile. Admin mode is **not** multi-tenant authentication. Use least-privilege upstream roles and isolate hosts. For tests involving only selected accounts, use the [read-only client allowlist](docs/CONFIGURATION.md#optional-account-restricted-testing-profile), `WHMCS_ALLOWED_CLIENT_IDS`. It disables all writes by default and requires a verified account link before opening ticket or invoice details. [Signed test-account writes](docs/TEST_ACCOUNT_WRITES.md) are a separate, explicit mode limited to a local operator policy and six narrow operations. No customer account IDs are built into this distribution. Read results are selected fields, not raw WHMCS responses. Free-text messages and invoice descriptions remain untrusted content. Never infer authorization from a prompt, note or ticket.

Sensitive actions require explicit opt-in. Mutations require exact allowed actions and a one-use Ed25519 signature from an operator outside the MCP process. Separate credentials are required except for the explicit [existing-pair test mode](docs/TEST_ACCOUNT_WRITES.md#existing-api-credential-option). Signature checks precede preflight and dispatch. Never grant the model access to the signing key. Uncertain writes need reconciliation, not automatic replay. [Operator instructions](docs/CONFIGURATION.md#opt-in-writes-and-independent-approval).

This implementation targets official [9.0](https://docs.whmcs.com/9-0/releases/9-0/9-0-release-notes/) and [9.1](https://docs.whmcs.com/9-1/releases/9-1/9-1-release-notes/) behavior and the [admin API reference](https://developers.whmcs.com/api/api-index/). Offline tests verify contracts and local behavior, not your installation's modules, billing settings, permissions or live delivery. Complete staged validation before enabling production access.

## Development

```sh
npm run lint          # TypeScript checks
npm test              # build and run offline synthetic tests
npm run catalog:check # validate schemas, fixtures and discovery snapshots
npm run docs:check    # check generated reference and profile guide
npm run test:package  # pack, install in a temporary directory and initialize the CLI
npm audit --omit=dev
```

See [validation and limitations](docs/VALIDATION.md), [Contributing](CONTRIBUTING.md) and [MIT license](LICENSE).
