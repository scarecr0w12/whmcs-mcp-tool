# Changelog

All notable changes to the WHMCS MCP Server will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [2.1.0] - 2026-12-14

### Added

- Meaningful titles, purpose-specific instructions, input field descriptions, typed success schemas and synthetic request/response examples for all 84 definitions. [API reference](docs/API_REFERENCE.md).
- [Ten read-only recipes](docs/PROFILES.md) for admin and isolated customer modes. `--discover [profile]` previews metadata without loading credentials or allowing calls. `--doctor` checks the deployed configuration locally without reporting secrets.
- SDK discovery snapshots, argument and result contract checks, quality gates and network-disabled Docker policy comparisons in CI.

### Fixed

- Removed the credential-only Docker shortcut that could discard account and action limits. Use the complete [environment policy](docs/DOCKER.md).
- Publish conditional selector requirements, omit the unusable guest filter from account-scoped ticket lists, and give safe hints without echoing submitted input. Preserve read-only defaults and independent operator approvals.
- Verify projected success results before returning them. Reconcile uncertain write results before any new attempt. [Upgrade and validation](docs/MIGRATION.md).

## [2.0.0] - 2026-12-13

### Breaking changes

- **Read-only by default.** The server discovers only allowed tools and resources. Sensitive reads need an extra grant. Writes require explicit actions and single-use Ed25519 operator approval. Use separate API credentials for ordinary admin writes.
- **Require Node.js 22.14 or newer**, a canonical HTTPS installation URL and complete credentials. Use Node 24 LTS for deployment. Run stdio through a client-managed process without a TTY.
- **Validate inputs and account boundaries.** Unknown fields, malformed IDs and ambiguous scope are rejected. Client accounts and login users are distinct. Read tools return selected fields rather than raw upstream records. Review [migration steps](docs/MIGRATION.md) before updating clients or prompts.
- **Install the verified GitHub tarball or container.** Releases replace loose JavaScript files with an installable package and a SHA-256 checksum. This repository does not publish the unscoped package on npm.

### Added

- 81 administrative tool definitions, including 43 reads and 38 controlled mutations, plus three isolated REST v2 customer reads. Preserve the original 62 tool names. Availability of the 11 resources and eight guided prompts follows policy.
- Scoped account profiles, short-lived record ownership checks, user and permission tools, private ticket notes, ticket recipient previews, attachment validation, domain expiry and availability checks, and service upgrades and module queue summaries.
- Draft-first invoice creation and line editing, payment reconciliation, account credit history, localized draft quotes, and bounded overdue and cash-flow reports grouped by currency. Invoice preflight respects the configured WHMCS 9.x compliance mode.
- `whmcs-approve` for independent signing. The optional test profile supports six narrowly defined actions. The operator pins the installation, verification key and up to two test clients in a separate local policy. No test account is enabled by default.

### Fixed

- Corrected invoice filter aliases, numbered line items, payment timestamps, WHOIS and module actions. Kept `Overdue` and added `Payment Pending` handling.
- Accepted WHMCS 9.1 registrar success envelopes, normalized module queue fields and historical blank gateway records, retained owner flags, and separated zero expiry placeholders from real dates.
- Removed obsolete client password and credit edits, checked user/client permission pairs and ticket ownership, and fixed string arguments in reporting prompts.
- Aligned MCP discovery with the package version, propagated account restrictions through Compose, and replaced the credential-dependent smoke script with offline tests.

### Security and verification

- Restrict secret-bearing and administrative fields, redact diagnostics and protocol errors, and enforce timeouts, cancellation and response size limits. Never automatically replay a write with an unknown outcome.
- Tested scoped reads on WHMCS 9.1.x and independently verified one signed internal note on a designated test account. Other writes were simulated. See [validation and limitations](docs/VALIDATION.md) and the [API reference](docs/API_REFERENCE.md).

## [1.2.1] - 2026-03-11

### Added

#### Support Tickets
- `whmcs_add_ticket_note` - Add an admin-only internal note to a ticket (not visible to client, no email notification)

### Security
- Upgrade `@modelcontextprotocol/sdk` to fix ReDoS and cross-client data leak vulnerabilities
- Upgrade `hono` to fix JWT algorithm confusion, XSS, cache deception, IP spoofing, prototype pollution, and other issues
- Upgrade `@hono/node-server` to fix authorization bypass via encoded slashes
- Upgrade `ajv` to fix ReDoS with `$data` option
- Upgrade `qs` to fix arrayLimit bypass denial-of-service

## [1.2.0] - 2026-01-01

### Added

#### Docker Support
- Multi-stage Dockerfile for optimized production images
- Docker Compose configuration for easy deployment
- GitHub Actions workflow for automated Docker builds
- Multi-platform support (linux/amd64, linux/arm64)
- Container published to GitHub Container Registry (ghcr.io)
- Docker deployment documentation

## [1.1.0] - 2026-01-01

### Added

#### Prompts
- `client-onboarding` - Guided workflow for onboarding new clients
- `ticket-response` - Generate professional support ticket responses
- `revenue-report` - Comprehensive revenue analysis report generation
- `client-health-check` - Full account health assessment
- `bulk-invoice-reminder` - Bulk payment reminder workflow
- `domain-expiry-audit` - Proactive domain expiration management
- `new-product-setup` - Product configuration guidance
- `fraud-investigation` - Security and fraud analysis workflow

#### Resources
- `whmcs://stats` - Real-time WHMCS system statistics
- `whmcs://products` - Products catalog
- `whmcs://support/departments` - Support departments list
- `whmcs://payment-methods` - Available payment methods
- `whmcs://currencies` - Currency configuration
- `whmcs://servers` - Configured servers for provisioning
- `whmcs://admin-users` - Administrator users
- `whmcs://tld-pricing` - Domain TLD pricing
- `whmcs://promotions` - Active promotional codes
- `whmcs://support/statuses` - Ticket status configuration
- `whmcs://admin/todo` - Admin to-do items

## [1.0.0] - 2026-01-01

### Added

#### Client Management
- `whmcs_get_clients` - List clients with filtering and pagination
- `whmcs_get_client_details` - Get detailed client information
- `whmcs_add_client` - Create new clients
- `whmcs_update_client` - Update existing clients
- `whmcs_delete_client` - Delete clients
- `whmcs_get_client_products` - List client's products/services
- `whmcs_get_client_domains` - List client's domains

#### Product Management
- `whmcs_get_products` - List available products with pricing
- `whmcs_get_product_groups` - List product groups

#### Billing & Invoices
- `whmcs_get_invoices` - List invoices with filtering
- `whmcs_get_invoice` - Get detailed invoice information
- `whmcs_create_invoice` - Create new invoices
- `whmcs_update_invoice` - Update existing invoices
- `whmcs_add_payment` - Record payments on invoices
- `whmcs_apply_credit` - Apply credit to invoices
- `whmcs_get_transactions` - List payment transactions

#### Support Tickets
- `whmcs_get_tickets` - List support tickets with filtering
- `whmcs_get_ticket` - Get ticket details with replies
- `whmcs_open_ticket` - Create new support tickets
- `whmcs_add_ticket_reply` - Reply to tickets
- `whmcs_add_ticket_note` - Add admin-only internal notes to tickets
- `whmcs_update_ticket` - Update ticket properties
- `whmcs_delete_ticket` - Delete tickets
- `whmcs_get_support_departments` - List support departments
- `whmcs_get_support_statuses` - Get ticket status counts

#### Domain Management
- `whmcs_register_domain` - Send domain registration command
- `whmcs_transfer_domain` - Initiate domain transfer
- `whmcs_renew_domain` - Renew domains
- `whmcs_get_domain_whois` - Get WHOIS information
- `whmcs_get_domain_nameservers` - Get domain nameservers
- `whmcs_update_domain_nameservers` - Update nameservers
- `whmcs_get_domain_lock_status` - Check domain lock status
- `whmcs_update_domain_lock_status` - Lock/unlock domains
- `whmcs_get_tld_pricing` - Get TLD pricing information

#### Order Management
- `whmcs_get_orders` - List orders with filtering
- `whmcs_accept_order` - Accept and process orders
- `whmcs_cancel_order` - Cancel orders
- `whmcs_delete_order` - Delete orders
- `whmcs_fraud_order` - Mark orders as fraudulent
- `whmcs_pending_order` - Set orders to pending status

#### Server & Module Management
- `whmcs_get_servers` - List configured servers
- `whmcs_module_create` - Provision service accounts
- `whmcs_module_suspend` - Suspend service accounts
- `whmcs_module_unsuspend` - Unsuspend service accounts
- `whmcs_module_terminate` - Terminate service accounts
- `whmcs_module_change_password` - Change service passwords

#### System Tools
- `whmcs_get_stats` - Get system statistics
- `whmcs_get_admin_users` - List admin users
- `whmcs_get_payment_methods` - List payment methods
- `whmcs_get_currencies` - List configured currencies
- `whmcs_get_activity_log` - View activity log
- `whmcs_log_activity` - Add activity log entries
- `whmcs_get_email_templates` - List email templates
- `whmcs_send_email` - Send emails to clients
- `whmcs_get_todo_items` - List admin to-do items

#### Affiliate Management
- `whmcs_get_affiliates` - List affiliates
- `whmcs_activate_affiliate` - Activate client as affiliate

#### Promotion Management
- `whmcs_get_promotions` - List promotions/coupons

#### Quote Management
- `whmcs_get_quotes` - List quotes
- `whmcs_create_quote` - Create new quotes
- `whmcs_accept_quote` - Accept quotes (convert to invoice)
- `whmcs_delete_quote` - Delete quotes

### Technical
- TypeScript implementation with full type safety
- Zod schema validation for all tool inputs
- WHMCS API client with comprehensive error handling
- Support for API credentials and optional access key authentication
- Environment variable configuration via dotenv
- VS Code MCP integration configuration

[Unreleased]: https://github.com/scarecr0w12/whmcs-mcp-tool/compare/v2.1.0...HEAD
[2.1.0]: https://github.com/scarecr0w12/whmcs-mcp-tool/compare/v2.0.0...v2.1.0
[2.0.0]: https://github.com/scarecr0w12/whmcs-mcp-tool/compare/v1.2.1...v2.0.0
[1.2.1]: https://github.com/scarecr0w12/whmcs-mcp-tool/compare/v1.2.0...v1.2.1
[1.2.0]: https://github.com/scarecr0w12/whmcs-mcp-tool/compare/v1.1.0...v1.2.0
[1.1.0]: https://github.com/scarecr0w12/whmcs-mcp-tool/compare/v1.0.0...v1.1.0
[1.0.0]: https://github.com/scarecr0w12/whmcs-mcp-tool/releases/tag/v1.0.0
