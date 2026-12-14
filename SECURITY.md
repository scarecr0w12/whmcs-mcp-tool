# Reporting a security issue

Please report security concerns privately to the repository maintainer. Use [GitHub private vulnerability reporting](https://github.com/scarecr0w12/whmcs-mcp-tool/security/advisories/new) if available. Do not open a public issue containing customer details or credentials. Provide the server and WHMCS versions, affected policy and a minimal reproduction with synthetic data only.

Use a supported Node.js LTS release. Keep the server read-only unless an action-specific grant and independent approval are necessary. Use a different, narrowly scoped WHMCS role per environment. Do not share the agent's shell or filesystem with the independent signer. Treat customer-supplied text as untrusted data, even when returned by an authorized read. A scoped MCP profile does not constrain anyone using the WHMCS credential directly.

Never commit credentials, real account policies, private signing keys, approval files, signatures, database exports or raw API logs. If credentials are exposed, revoke and replace them in WHMCS, stop affected sessions, and reconcile outstanding requests. See [operator configuration](docs/CONFIGURATION.md) and [tested scope](docs/VALIDATION.md).
