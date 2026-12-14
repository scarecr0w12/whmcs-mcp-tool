# Contributing

Use Node.js 24 LTS, `npm ci`, and a feature branch. Do not use live customer records, payment gateways, registrars or delivery services in regression tests. Put offline tests in `tests/*.test.mjs` and import built modules from `dist`. Test code is not distributed.

## Layout

- `src/index.ts` starts stdio; `src/server.ts` exposes policy-filtered tools, prompts and resources; `src/registry.ts` assembles admin tools.
- `src/tools/` contains domain definitions; `src/types.ts` defines the tool/context contract. `src/rest.ts` is a dedicated customer-mode registry with no access to administrative credentials.
- `src/security/engine.ts` enforces action policy, per-request validation, approved writes and restricted internal reads. `src/security/approval.ts` manages pending signed requests. `src/approve.ts` is the separate interactive operator CLI.
- `src/whmcs-client.ts` implements the admin transport; `src/client/responses.ts` validates and projects response envelopes. Never pass through raw WHMCS data to MCP. A custom `execute` callback must return a curated, minimal read result. Ordinary writes use `prepare`, controlled dispatch and optional `verify`. Restricted test writes instead use the fixed forms and mandatory checks under `src/security/test-writes.ts`. Do not ship per-installation policy or key files.

## Adding a tool

Verify the contract against the [API index](https://developers.whmcs.com/api/api-index/) and, if relevant, versioned release notes. Define a unique action policy ID, strict Zod input, explicit scope and bounded pagination. Declare all prerequisite reads. Mark `write` and `sensitive` correctly; a tool description or annotation is not an access control. For a virtual report, do not invent an upstream API action. Add action-specific response checks, output projections and tests for wrong owners, malformed responses, denied calls, unknown inputs and unexpected nested data. Cover first-call denial and replay for writes. Never read credentials or choose hosts from model arguments.

Run `npm run docs` when changing tool definitions. Run `npm run format` before review. Check `npm run lint`, `npm test`, `npm run docs:check`, `npm run test:package`, and `npm audit` before submitting. CI additionally validates the Node 24 image with network disabled. No live credentials are needed. Use `npm run dev` for local watch mode and `node dist/index.js` for MCP clients; keep stdout strictly JSON-RPC.

## Releases

Update `package.json` and the lockfile together, add migration instructions and changelog notes, and verify the staging checklist in `docs/MIGRATION.md`. The package version supplies MCP discovery. `npm pack` runs a clean build and includes the docs, runtime and operator binaries. Publishing requires maintainer authorization. A matching `v<version>` Git tag triggers the release workflow. It verifies the tag, offline tests, package and Docker build, then publishes the container and a GitHub release with a `.tgz` and `SHA256SUMS`. Keep the matching section of `CHANGELOG.md` ready before tagging. The package is private to prevent accidental npm registry publication; install the GitHub artifact. Do not tag a trial build or include credentials in any artifact.
