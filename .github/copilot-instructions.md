# WHMCS MCP Server

Read `CONTRIBUTING.md`, `docs/CONFIGURATION.md` and the generated API reference before changing a tool. Use strict Zod 4 objects and the policy-aware registry. New operations need explicit classification and offline tests; never send real API requests during testing or print secrets. No generic API passthrough. Keep approval signing outside the server and all customer REST sessions separate from admin credentials. Run `npm run docs`, `npm run lint`, `npm test` and `npm run docs:check` after schema changes.
