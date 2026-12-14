# WHMCS MCP tool reference

Generated from the registry with `npm run docs`. Do not edit by hand.

81 admin-mode tools and 3 isolated customer REST tools. Not all are visible at once. The names in the Action column are the exact policy identifiers, including local reports. See [configuration](CONFIGURATION.md) for permissions and [migration](MIGRATION.md) for incompatible inputs.

The tables below describe ordinary admin and REST contracts. The separate [signed test-account profile](TEST_ACCOUNT_WRITES.md) exposes only narrow variants of six write tools.

All tools reject undeclared fields. JSON Schema describes field types; cross-field rules and preflight checks are also enforced. Never supply a password, API token or private signing key to a tool.

| Tool | Action | Access | Required additional reads |
|---|---|---|---|
| [whmcs_get_clients](#whmcs_get_clients) | `GetClients` | Read | — |
| [whmcs_get_client_details](#whmcs_get_client_details) | `GetClientsDetails` | Read | — |
| [whmcs_get_client_groups](#whmcs_get_client_groups) | `GetClientGroups` | Read | — |
| [whmcs_add_client](#whmcs_add_client) | `AddClient` | Write + approval | — |
| [whmcs_update_client](#whmcs_update_client) | `UpdateClient` | Write + approval | — |
| [whmcs_delete_client](#whmcs_delete_client) | `DeleteClient` | Write + approval | — |
| [whmcs_get_client_products](#whmcs_get_client_products) | `GetClientsProducts` | Read | — |
| [whmcs_get_users](#whmcs_get_users) | `GetUsers` | Read, sensitive | — |
| [whmcs_get_client_contacts](#whmcs_get_client_contacts) | `GetContacts` | Read | — |
| [whmcs_update_user](#whmcs_update_user) | `UpdateUser` | Write + approval, sensitive | — |
| [whmcs_get_user_permissions](#whmcs_get_user_permissions) | `GetUserPermissions` | Read, sensitive | — |
| [whmcs_update_user_permissions](#whmcs_update_user_permissions) | `UpdateUserPermissions` | Write + approval, sensitive | GetUserPermissions |
| [whmcs_get_invoices](#whmcs_get_invoices) | `GetInvoices` | Read, sensitive | — |
| [whmcs_get_invoice](#whmcs_get_invoice) | `GetInvoice` | Read, sensitive | GetClientsDetails |
| [whmcs_create_invoice](#whmcs_create_invoice) | `CreateInvoice` | Write + approval | GetClientsDetails, GetInvoice, GetPaymentMethods |
| [whmcs_update_invoice](#whmcs_update_invoice) | `UpdateInvoice` | Write + approval | GetInvoice, GetClientsDetails, GetPaymentMethods |
| [whmcs_get_transactions](#whmcs_get_transactions) | `GetTransactions` | Read, sensitive | — |
| [whmcs_add_payment](#whmcs_add_payment) | `AddInvoicePayment` | Write + approval | GetInvoice, GetClientsDetails, GetPaymentMethods, GetTransactions |
| [whmcs_apply_credit](#whmcs_apply_credit) | `ApplyCredit` | Write + approval | GetInvoice, GetClientsDetails |
| [whmcs_get_credits](#whmcs_get_credits) | `GetCredits` | Read, sensitive | GetClientsDetails |
| [whmcs_add_credit](#whmcs_add_credit) | `AddCredit` | Write + approval | GetClientsDetails, GetCredits |
| [whmcs_get_quotes](#whmcs_get_quotes) | `GetQuotes` | Read, sensitive | — |
| [whmcs_create_quote](#whmcs_create_quote) | `CreateQuote` | Write + approval | GetQuotes, GetClientsDetails, GetCurrencies |
| [whmcs_accept_quote](#whmcs_accept_quote) | `AcceptQuote` | Write + approval | GetQuotes, GetInvoice, GetClientsDetails |
| [whmcs_delete_quote](#whmcs_delete_quote) | `DeleteQuote` | Write + approval | GetQuotes |
| [whmcs_overdue_report](#whmcs_overdue_report) | `OverdueReport` | Read, sensitive | GetInvoices, GetInvoice, GetClientsDetails |
| [whmcs_get_tickets](#whmcs_get_tickets) | `GetTickets` | Read | — |
| [whmcs_get_ticket](#whmcs_get_ticket) | `GetTicket` | Read | — |
| [whmcs_get_ticket_reply_context](#whmcs_get_ticket_reply_context) | `GetTicketReplyContext` | Read, sensitive | GetTicket |
| [whmcs_get_ticket_notes](#whmcs_get_ticket_notes) | `GetTicketNotes` | Read, sensitive | — |
| [whmcs_open_ticket](#whmcs_open_ticket) | `OpenTicket` | Write + approval | GetSupportDepartments, GetClientsDetails, GetContacts, GetClientsProducts, GetClientsDomains |
| [whmcs_add_ticket_reply](#whmcs_add_ticket_reply) | `AddTicketReply` | Write + approval | GetTicket, GetSupportStatuses, GetContacts, GetAdminUsers |
| [whmcs_add_ticket_note](#whmcs_add_ticket_note) | `AddTicketNote` | Write + approval | — |
| [whmcs_update_ticket](#whmcs_update_ticket) | `UpdateTicket` | Write + approval | GetSupportStatuses, GetSupportDepartments |
| [whmcs_delete_ticket](#whmcs_delete_ticket) | `DeleteTicket` | Write + approval | — |
| [whmcs_get_support_departments](#whmcs_get_support_departments) | `GetSupportDepartments` | Read | — |
| [whmcs_get_support_statuses](#whmcs_get_support_statuses) | `GetSupportStatuses` | Read | — |
| [whmcs_get_client_domains](#whmcs_get_client_domains) | `GetClientsDomains` | Read | — |
| [whmcs_get_domain_expiry_report](#whmcs_get_domain_expiry_report) | `GetDomainExpiryReport` | Read | GetClientsDomains |
| [whmcs_get_registrars](#whmcs_get_registrars) | `GetRegistrars` | Read | — |
| [whmcs_register_domain](#whmcs_register_domain) | `DomainRegister` | Write + approval | GetClientsDomains, GetClientsDetails, GetRegistrars |
| [whmcs_transfer_domain](#whmcs_transfer_domain) | `DomainTransfer` | Write + approval | GetClientsDomains, GetClientsDetails, GetRegistrars |
| [whmcs_renew_domain](#whmcs_renew_domain) | `DomainRenew` | Write + approval | GetClientsDomains, GetClientsDetails, GetRegistrars |
| [whmcs_get_domain_whois](#whmcs_get_domain_whois) | `DomainGetWhoisInfo` | Read, sensitive | — |
| [whmcs_check_domain_availability](#whmcs_check_domain_availability) | `DomainWhois` | Read | — |
| [whmcs_get_domain_nameservers](#whmcs_get_domain_nameservers) | `DomainGetNameservers` | Read | — |
| [whmcs_update_domain_nameservers](#whmcs_update_domain_nameservers) | `DomainUpdateNameservers` | Write + approval | GetClientsDomains, GetRegistrars, DomainGetNameservers |
| [whmcs_get_domain_lock_status](#whmcs_get_domain_lock_status) | `DomainGetLockingStatus` | Read | — |
| [whmcs_update_domain_lock_status](#whmcs_update_domain_lock_status) | `DomainUpdateLockingStatus` | Write + approval | GetClientsDomains, GetRegistrars, DomainGetLockingStatus |
| [whmcs_get_tld_pricing](#whmcs_get_tld_pricing) | `GetTLDPricing` | Read | — |
| [whmcs_get_products](#whmcs_get_products) | `GetProducts` | Read | — |
| [whmcs_get_product_groups](#whmcs_get_product_groups) | `CatalogGroupIds` | Read | GetProducts |
| [whmcs_get_servers](#whmcs_get_servers) | `GetServers` | Read, sensitive | — |
| [whmcs_get_module_queue](#whmcs_get_module_queue) | `GetModuleQueue` | Read, sensitive | — |
| [whmcs_module_create](#whmcs_module_create) | `ModuleCreate` | Write + approval | GetClientsProducts |
| [whmcs_module_suspend](#whmcs_module_suspend) | `ModuleSuspend` | Write + approval | GetClientsProducts |
| [whmcs_module_unsuspend](#whmcs_module_unsuspend) | `ModuleUnsuspend` | Write + approval | GetClientsProducts |
| [whmcs_module_terminate](#whmcs_module_terminate) | `ModuleTerminate` | Write + approval | GetClientsProducts |
| [whmcs_module_change_password](#whmcs_module_change_password) | `ModuleChangePw` | Write + approval | GetClientsProducts |
| [whmcs_update_client_product](#whmcs_update_client_product) | `UpdateClientProduct` | Write + approval | GetClientsProducts |
| [whmcs_upgrade_product](#whmcs_upgrade_product) | `UpgradeProduct` | Write + approval | GetClientsProducts |
| [whmcs_get_orders](#whmcs_get_orders) | `GetOrders` | Read | — |
| [whmcs_get_order_statuses](#whmcs_get_order_statuses) | `GetOrderStatuses` | Read | — |
| [whmcs_accept_order](#whmcs_accept_order) | `AcceptOrder` | Write + approval | GetOrders |
| [whmcs_cancel_order](#whmcs_cancel_order) | `CancelOrder` | Write + approval | GetOrders |
| [whmcs_delete_order](#whmcs_delete_order) | `DeleteOrder` | Write + approval | GetOrders |
| [whmcs_fraud_order](#whmcs_fraud_order) | `FraudOrder` | Write + approval | GetOrders |
| [whmcs_pending_order](#whmcs_pending_order) | `PendingOrder` | Write + approval | GetOrders |
| [whmcs_get_stats](#whmcs_get_stats) | `GetStats` | Read | — |
| [whmcs_get_admin_users](#whmcs_get_admin_users) | `GetAdminUsers` | Read, sensitive | — |
| [whmcs_get_payment_methods](#whmcs_get_payment_methods) | `GetPaymentMethods` | Read | — |
| [whmcs_get_currencies](#whmcs_get_currencies) | `GetCurrencies` | Read | — |
| [whmcs_get_activity_log](#whmcs_get_activity_log) | `GetActivityLog` | Read, sensitive | — |
| [whmcs_log_activity](#whmcs_log_activity) | `LogActivity` | Write + approval | — |
| [whmcs_get_email_templates](#whmcs_get_email_templates) | `GetEmailTemplates` | Read | — |
| [whmcs_send_email](#whmcs_send_email) | `SendEmail` | Write + approval | GetClientsDetails, GetInvoice, GetClientsProducts, GetClientsDomains, GetTicket, GetAffiliates, GetEmailTemplates |
| [whmcs_get_todo_items](#whmcs_get_todo_items) | `GetToDoItems` | Read, sensitive | — |
| [whmcs_get_affiliates](#whmcs_get_affiliates) | `GetAffiliates` | Read | — |
| [whmcs_activate_affiliate](#whmcs_activate_affiliate) | `AffiliateActivate` | Write + approval | GetAffiliates |
| [whmcs_get_promotions](#whmcs_get_promotions) | `GetPromotions` | Read, sensitive | — |
| [whmcs_payment_report](#whmcs_payment_report) | `PaymentReport` | Read, sensitive | GetTransactions, GetClientsDetails, GetCurrencies |
| [whmcs_rest_get_invoices](#whmcs_rest_get_invoices) | `RestGetInvoices` | REST | — |
| [whmcs_rest_get_invoice](#whmcs_rest_get_invoice) | `RestGetInvoice` | REST | — |
| [whmcs_rest_get_cart_count](#whmcs_rest_get_cart_count) | `RestGetCartCount` | REST | — |

## Resources

A resource is available only if its backing read is enabled. No resource grants additional access.

- `whmcs://stats` → `whmcs_get_stats`
- `whmcs://products` → `whmcs_get_products`
- `whmcs://support/departments` → `whmcs_get_support_departments`
- `whmcs://payment-methods` → `whmcs_get_payment_methods`
- `whmcs://currencies` → `whmcs_get_currencies`
- `whmcs://servers` → `whmcs_get_servers`
- `whmcs://admin-users` → `whmcs_get_admin_users`
- `whmcs://tld-pricing` → `whmcs_get_tld_pricing`
- `whmcs://promotions` → `whmcs_get_promotions`
- `whmcs://support/statuses` → `whmcs_get_support_statuses`
- `whmcs://admin/todo` → `whmcs_get_todo_items`

## Tool inputs

### whmcs_get_clients

List client accounts with bounded pagination. Search matches the start of an email, name, or company; output is a minimal summary.

| Field | Required | Type or values | Notes |
|---|---|---|---|
| `limitstart` | No | integer |  |
| `limitnum` | No | integer min 1 max 100 |  |
| `sorting` | No | ASC, DESC |  |
| `status` | No | Active, Inactive, Closed |  |
| `search` | No | string max length 255 |  |
| `orderby` | No | id, firstname, lastname, companyname, email, groupid, datecreated, status |  |

### whmcs_get_client_details

Look up exactly one client account by client ID or email. Returns account summary and optional statistics, not contact, tax, custom fields or admin notes.

| Field | Required | Type or values | Notes |
|---|---|---|---|
| `clientid` | No | integer |  |
| `email` | No | string email max length 254 |  |
| `stats` | No | boolean |  |

### whmcs_get_client_groups

List available client groups and their account-level settings.

No input fields.

### whmcs_add_client

Create a client account. Set owner_user_id to link an existing login, or supply the configured security question ID to create a new owner with a generated credential. Use WHMCS password reset for new owner access. New-owner welcome email is suppressed unless noemail is explicitly false.

| Field | Required | Type or values | Notes |
|---|---|---|---|
| `firstname` | Yes | string max length 255 |  |
| `lastname` | Yes | string max length 255 |  |
| `email` | Yes | string email max length 254 |  |
| `address1` | Yes | string max length 255 |  |
| `city` | Yes | string max length 255 |  |
| `state` | Yes | string max length 255 |  |
| `postcode` | Yes | string max length 255 |  |
| `country` | Yes | string |  |
| `phonenumber` | Yes | string max length 50 |  |
| `companyname` | No | string max length 255 |  |
| `address2` | No | string max length 255 |  |
| `currency` | No | integer |  |
| `groupid` | No | integer | Client group ID; 0 means no group |
| `language` | No | string max length 255 |  |
| `tax_id` | No | string max length 255 |  |
| `marketingoptin` | No | boolean |  |
| `notes` | No | string max length 8000 |  |
| `owner_user_id` | No | integer |  |
| `securityqid` | No | integer |  |
| `noemail` | No | boolean |  |

### whmcs_update_client

Edit a client account profile, group or tax settings. Does not change a user login, password, or credit balance.

| Field | Required | Type or values | Notes |
|---|---|---|---|
| `clientid` | Yes | integer |  |
| `firstname` | No | string max length 255 |  |
| `lastname` | No | string max length 255 |  |
| `email` | No | string email max length 254 |  |
| `address1` | No | string max length 255 |  |
| `city` | No | string max length 255 |  |
| `state` | No | string max length 255 |  |
| `postcode` | No | string max length 255 |  |
| `country` | No | string |  |
| `phonenumber` | No | string max length 50 |  |
| `companyname` | No | string max length 255 |  |
| `address2` | No | string max length 255 |  |
| `currency` | No | integer |  |
| `groupid` | No | integer | Client group ID; 0 means no group |
| `language` | No | string max length 255 |  |
| `tax_id` | No | string max length 255 |  |
| `marketingoptin` | No | boolean |  |
| `notes` | No | string max length 8000 |  |
| `status` | No | Active, Inactive, Closed |  |
| `taxexempt` | No | boolean |  |

### whmcs_delete_client

Permanently delete a client record and associated data. This tool does not request deletion of user logins or transactions.

| Field | Required | Type or values | Notes |
|---|---|---|---|
| `clientid` | Yes | integer |  |

### whmcs_get_client_products

List purchased services scoped to a client ID, service ID or exact domain. A product ID is an additional filter, not an ownership scope.

| Field | Required | Type or values | Notes |
|---|---|---|---|
| `limitstart` | No | integer |  |
| `limitnum` | No | integer min 1 max 100 |  |
| `clientid` | No | integer |  |
| `serviceid` | No | integer |  |
| `domain` | No | string max length 255 |  |
| `pid` | No | integer |  |

### whmcs_get_users

List user logins and their linked client IDs. Optional search matches the start of the name or email. User IDs are not client account IDs.

| Field | Required | Type or values | Notes |
|---|---|---|---|
| `limitstart` | No | integer |  |
| `limitnum` | No | integer min 1 max 100 |  |
| `sorting` | No | ASC, DESC |  |
| `search` | No | string max length 255 |  |

### whmcs_get_client_contacts

List contact identifiers for one client account. The legacy userid parameter is the client account ID. No contact names or addresses are returned.

| Field | Required | Type or values | Notes |
|---|---|---|---|
| `limitstart` | No | integer |  |
| `limitnum` | No | integer min 1 max 100 |  |
| `userid` | Yes | integer |  |

### whmcs_update_user

Edit a user login identity by user_id. Email changes can affect sign-in across every linked client account; passwords are not accepted.

| Field | Required | Type or values | Notes |
|---|---|---|---|
| `user_id` | Yes | integer |  |
| `firstname` | No | string max length 255 |  |
| `lastname` | No | string max length 255 |  |
| `email` | No | string email max length 254 |  |
| `language` | No | string max length 255 |  |

### whmcs_get_user_permissions

Read permissions for one verified user and client pair. Returns is_owner when supplied by WHMCS. Missing permissions are not treated as an empty set.

| Field | Required | Type or values | Notes |
|---|---|---|---|
| `user_id` | Yes | integer |  |
| `client_id` | Yes | integer |  |

### whmcs_update_user_permissions

Replace (not merge) the complete nonempty permission set for a non-owner user on one client account, then read it back.

| Field | Required | Type or values | Notes |
|---|---|---|---|
| `user_id` | Yes | integer |  |
| `client_id` | Yes | integer |  |
| `permissions` | Yes | array of profile, contacts, products, manageproducts, productsso, domains, managedomains, invoices, quotes, tickets, affiliates, emails, orders |  |

### whmcs_get_invoices

List one bounded page of invoices for an explicit client (userid or clientid) or for an explicitly requested global listing.

| Field | Required | Type or values | Notes |
|---|---|---|---|
| `limitstart` | No | integer max 1000000 |  |
| `limitnum` | No | integer min 1 max 100 |  |
| `userid` | No | integer |  |
| `clientid` | No | integer |  |
| `all_clients` | No | true |  |
| `status` | No | Draft, Unpaid, Paid, Cancelled, Refunded, Collections, Payment Pending, Overdue |  |
| `orderby` | No | id, invoicenumber, date, duedate, total, status |  |
| `order` | No | asc, desc |  |

### whmcs_get_invoice

Read an invoice by ID; optionally assert its client ID. Use balance, not total, to assess amounts still due.

| Field | Required | Type or values | Notes |
|---|---|---|---|
| `invoiceid` | Yes | integer |  |
| `clientid` | No | integer |  |

### whmcs_create_invoice

Create and verify a draft invoice only. Confirm line items, currency, tax amounts and total; this tool never publishes, emails, or applies account credit.

| Field | Required | Type or values | Notes |
|---|---|---|---|
| `userid` | Yes | integer |  |
| `currency` | Yes | string |  |
| `lineitems` | Yes | array of { description: string max length 2000; amount: number,string; taxed: boolean } |  |
| `expected_total` | Yes | number,string |  |
| `expected_tax` | Yes | number,string |  |
| `expected_tax2` | Yes | number,string |  |
| `draft` | No | true |  |
| `status` | No | "Draft" |  |
| `sendinvoice` | No | false |  |
| `autoapplycredit` | No | false |  |
| `paymentmethod` | No | string max length 75 |  |
| `taxrate` | No | number,string |  |
| `taxrate2` | No | number,string |  |
| `date` | No | string |  |
| `duedate` | No | string |  |
| `notes` | No | string max length 8000 |  |

### whmcs_update_invoice

Update metadata, edit reviewed draft lines, change an eligible status or publish a verified draft. Line edits never publish. No marking paid, refunding or cancelling.

| Field | Required | Type or values | Notes |
|---|---|---|---|
| `invoiceid` | Yes | integer |  |
| `clientid` | Yes | integer |  |
| `currency` | Yes | string |  |
| `status` | No | Unpaid, Collections, Payment Pending |  |
| `paymentmethod` | No | string max length 75 |  |
| `date` | No | string |  |
| `duedate` | No | string |  |
| `notes` | No | string max length 8000 |  |
| `publish` | No | true |  |
| `publishandsendemail` | No | true |  |
| `expected` | No | { lineitems: array of { description: string max length 2000; amount: number,string; taxed: boolean }; expected_total: number,string; expected_tax: number,string; expected_tax2: number,string } |  |
| `draft_edit` | No | { before: { lineitems: array of { description: string max length 2000; amount: number,string; taxed: boolean; id: integer }; expected_total: number,string; expected_tax: number,string; expected_tax2: number,string }; after: { lineitems: array of { description: string max length 2000; amount: number,string; taxed: boolean; id?: integer }; expected_total: number,string; expected_tax: number,string; expected_tax2: number,string }; delete_ids: array of integer } |  |

### whmcs_get_transactions

Reconcile transactions by exact transaction ID, invoice, or client. A null gateway means no module was recorded. Check coverage; no upstream date or paging filters.

| Field | Required | Type or values | Notes |
|---|---|---|---|
| `invoiceid` | No | integer |  |
| `clientid` | No | integer |  |
| `transid` | No | string max length 191 |  |

### whmcs_add_payment

Record an already-received payment without charging a card. Check exact transaction ID, configured gateway, client, currency, current balance and timestamp; verify the ledger and balance after recording.

| Field | Required | Type or values | Notes |
|---|---|---|---|
| `invoiceid` | Yes | integer |  |
| `clientid` | Yes | integer |  |
| `currency` | Yes | string |  |
| `expected_balance` | Yes | number,string |  |
| `transid` | Yes | string max length 191 |  |
| `gateway` | Yes | string max length 75 |  |
| `date` | Yes | string |  |
| `amount` | No | number,string |  |
| `full_payment` | No | true |  |
| `fees` | No | number,string |  |
| `noemail` | No | boolean |  |

### whmcs_apply_credit

Apply an explicit amount from a reviewed account credit balance to an Unpaid invoice. May generate a credit note; this is not a cash payment.

| Field | Required | Type or values | Notes |
|---|---|---|---|
| `invoiceid` | Yes | integer |  |
| `clientid` | Yes | integer |  |
| `currency` | Yes | string |  |
| `expected_balance` | Yes | number,string |  |
| `expected_credit` | Yes | number,string |  |
| `amount` | Yes | number,string |  |
| `noemail` | No | boolean |  |

### whmcs_get_credits

Get current account credit and a bounded newest-first account credit history, without staff justification text. Not an invoice credit/debit note ledger.

| Field | Required | Type or values | Notes |
|---|---|---|---|
| `clientid` | Yes | integer |  |
| `limitnum` | No | integer min 1 max 100 |  |

### whmcs_add_credit

Add or remove account credit with a staff-only justification and unique adjustment reference. This does not charge a card, apply credit to an invoice, or issue a credit note.

| Field | Required | Type or values | Notes |
|---|---|---|---|
| `clientid` | Yes | integer |  |
| `currency` | Yes | string |  |
| `type` | Yes | add, remove |  |
| `amount` | Yes | number,string |  |
| `expected_credit` | Yes | number,string |  |
| `reference` | Yes | string |  |
| `description` | Yes | string max length 500 |  |
| `date` | No | string |  |

### whmcs_get_quotes

Read one bounded page of quotes. Date filters use YYYY-MM-DD; CreateQuote localizes dates before sending.

| Field | Required | Type or values | Notes |
|---|---|---|---|
| `limitstart` | No | integer max 1000000 |  |
| `limitnum` | No | integer min 1 max 100 |  |
| `quoteid` | No | integer |  |
| `userid` | No | integer |  |
| `subject` | No | string max length 255 |  |
| `stage` | No | Draft, Delivered, On Hold, Accepted, Lost, Dead |  |
| `datecreated` | No | string |  |
| `lastmodified` | No | string |  |
| `validuntil` | No | string |  |

### whmcs_create_quote

Create a draft quote with reviewed terms and total. Give an existing client or prospective customer details; input dates are canonical ISO and converted to the WHMCS date format.

| Field | Required | Type or values | Notes |
|---|---|---|---|
| `subject` | Yes | string max length 255 |  |
| `validuntil` | Yes | string |  |
| `lineitems` | Yes | array of { description: string max length 2000; quantity: integer min 1 max 10000; unitprice: number,string; discount: number,string; taxable: boolean } |  |
| `expected_total` | Yes | number,string |  |
| `proposal` | No | string max length 8000 |  |
| `customernotes` | No | string max length 8000 |  |
| `stage` | No | "Draft" |  |
| `datecreated` | No | string |  |
| `userid` | No | integer |  |
| `prospect` | No | { firstname: string max length 100; lastname: string max length 100; companyname?: string max length 150; email: string email max length 254; address1?: string max length 200; address2?: string max length 200; city?: string max length 100; state?: string max length 100; postcode?: string max length 25; country: string; phonenumber?: string max length 50; tax_id?: string max length 100; currency: integer } |  |
| `currency_code` | Yes | string |  |
| `adminnotes` | No | string max length 8000 |  |

### whmcs_accept_quote

Convert a delivered, unexpired quote for an existing client to an invoice. Confirm the exact reviewed terms and verify acceptance plus the resulting invoice.

| Field | Required | Type or values | Notes |
|---|---|---|---|
| `quoteid` | Yes | integer |  |
| `clientid` | Yes | integer |  |
| `currency` | Yes | string |  |
| `expected` | Yes | { subject: string max length 255; validuntil: string; lineitems: array of { description: string max length 2000; quantity: integer min 1 max 10000; unitprice: number,string; discount: number,string; taxable: boolean }; expected_total: number,string; proposal?: string max length 8000; customernotes?: string max length 8000 } |  |

### whmcs_delete_quote

Permanently delete a specifically reviewed draft quote only, then verify absence. Use clientid:0 for a prospect quote.

| Field | Required | Type or values | Notes |
|---|---|---|---|
| `quoteid` | Yes | integer |  |
| `clientid` | Yes | integer |  |
| `subject` | Yes | string max length 255 |  |
| `validuntil` | Yes | string |  |
| `expected_total` | Yes | number,string |  |

### whmcs_overdue_report

Report verified overdue balances by client and currency. Reads at most five bounded pages, sends no email, and discloses incomplete coverage.

| Field | Required | Type or values | Notes |
|---|---|---|---|
| `userid` | No | integer |  |
| `clientid` | No | integer |  |
| `all_clients` | No | true |  |
| `days_overdue` | No | integer min 1 max 36500 |  |
| `page_size` | No | integer min 1 max 25 |  |
| `max_pages` | No | integer min 1 max 5 |  |

### whmcs_get_tickets

List tickets with bounded pagination and minimal summaries. Email filters anonymous guest tickets only.

| Field | Required | Type or values | Notes |
|---|---|---|---|
| `limitstart` | No | integer |  |
| `limitnum` | No | integer min 1 max 100 |  |
| `deptid` | No | integer |  |
| `clientid` | No | integer |  |
| `email` | No | string email max length 254 |  |
| `status` | No | string max length 255 |  |
| `subject` | No | string max length 255 |  |

### whmcs_get_ticket

Read a ticket by ticketid or public ticketnum. Supply clientid to verify ownership before returning replies. Omits access codes, addresses, attachments and private notes.

| Field | Required | Type or values | Notes |
|---|---|---|---|
| `ticketid` | No | integer | Internal WHMCS ticket database ID (not the public ticket number) |
| `ticketnum` | No | string | Public ticket number as a string; preserve leading zeros |
| `clientid` | No | integer | Expected client account ID; checked locally against the response |
| `repliessort` | No | ASC, DESC |  |

### whmcs_get_ticket_reply_context

Preview the ticket requestor and CC recorded on a ticket for operator approval. WHMCS mail routing and preferences can affect actual delivery.

| Field | Required | Type or values | Notes |
|---|---|---|---|
| `ticketid` | No | integer | Internal WHMCS ticket database ID (not the public ticket number) |
| `ticketnum` | No | string | Public ticket number as a string; preserve leading zeros |

### whmcs_get_ticket_notes

Read private administrator notes for an internal ticket ID. Never include these notes in customer-facing replies.

| Field | Required | Type or values | Notes |
|---|---|---|---|
| `ticketid` | Yes | integer | Internal WHMCS ticket database ID (not the public ticket number) |

### whmcs_open_ticket

Open a client or guest ticket. For a client, optional userid is a user login and contactid is a client contact; supply at most one. Admin opening is unavailable via the remote API. WHMCS can send email unless noemail is true.

| Field | Required | Type or values | Notes |
|---|---|---|---|
| `deptid` | Yes | integer |  |
| `subject` | Yes | string max length 255 |  |
| `message` | Yes | string max length 32000 |  |
| `clientid` | No | integer |  |
| `contactid` | No | integer |  |
| `userid` | No | integer |  |
| `name` | No | string max length 255 |  |
| `email` | No | string email max length 254 |  |
| `priority` | No | Low, Medium, High |  |
| `serviceid` | No | integer |  |
| `domainid` | No | integer |  |
| `admin` | No | false |  |
| `markdown` | No | boolean |  |
| `noemail` | No | boolean |  |
| `preventClientClosure` | No | boolean |  |
| `attachments` | No | array of { name: string max length 120; data: string max length 1398104 } |  |

### whmcs_add_ticket_reply

Reply on a ticket by its internal ID. Choose one author: assigned admin, ticket client (optionally their contact), or the ticket guest. Admin replies that can send email require confirmed requestor and CC; set noemail to suppress mail.

| Field | Required | Type or values | Notes |
|---|---|---|---|
| `ticketid` | Yes | integer | Internal WHMCS ticket database ID (not the public ticket number) |
| `message` | Yes | string max length 32000 |  |
| `clientid` | No | integer |  |
| `contactid` | No | integer |  |
| `name` | No | string max length 255 |  |
| `email` | No | string email max length 254 |  |
| `adminusername` | No | string |  |
| `status` | No | string max length 255 |  |
| `markdown` | No | boolean |  |
| `noemail` | No | boolean |  |
| `attachments` | No | array of { name: string max length 120; data: string max length 1398104 } |  |
| `expected_requestor_email` | No | string email max length 254 |  |
| `expected_cc` | No | array of string email max length 254 |  |

### whmcs_add_ticket_note

Add a private administrator note by internal ticket ID or public ticket number. Notes are not customer replies and do not send a reply email.

| Field | Required | Type or values | Notes |
|---|---|---|---|
| `ticketid` | No | integer | Internal WHMCS ticket database ID (not the public ticket number) |
| `ticketnum` | No | string | Public ticket number as a string; preserve leading zeros |
| `message` | Yes | string max length 32000 |  |
| `markdown` | No | boolean |  |
| `attachments` | No | array of { name: string max length 120; data: string max length 1398104 } |  |

### whmcs_update_ticket

Update ticket properties by internal ID. Use a configured status. Here userid means client account ID, not a user login.

| Field | Required | Type or values | Notes |
|---|---|---|---|
| `ticketid` | Yes | integer | Internal WHMCS ticket database ID (not the public ticket number) |
| `deptid` | No | integer |  |
| `subject` | No | string max length 255 |  |
| `userid` | No | integer |  |
| `name` | No | string max length 255 |  |
| `email` | No | string email max length 254 |  |
| `priority` | No | Low, Medium, High |  |
| `status` | No | string max length 255 |  |
| `flag` | No | integer |  |
| `removeFlag` | No | true |  |
| `preventClientClosure` | No | boolean |  |

### whmcs_delete_ticket

Permanently delete a ticket and its replies by internal ticket ID. A public number cannot be used as the ID.

| Field | Required | Type or values | Notes |
|---|---|---|---|
| `ticketid` | Yes | integer | Internal WHMCS ticket database ID (not the public ticket number) |

### whmcs_get_support_departments

List support departments and counts visible within the WHMCS API account assignments. Bypassing department assignments is not available.

| Field | Required | Type or values | Notes |
|---|---|---|---|
| `ignore_dept_assignments` | No | false |  |

### whmcs_get_support_statuses

List configured ticket statuses and counts, optionally scoped to a department.

| Field | Required | Type or values | Notes |
|---|---|---|---|
| `deptid` | No | integer |  |

### whmcs_get_client_domains

List domain records with bounded pagination. Expiry date is distinct from the billing next due date. No domain notes are included.

| Field | Required | Type or values | Notes |
|---|---|---|---|
| `limitstart` | No | integer |  |
| `limitnum` | No | integer min 1 max 100 |  |
| `clientid` | No | integer |  |
| `domainid` | No | integer | WHMCS domain record ID |
| `domain` | No | string max length 253 |  |

### whmcs_get_domain_expiry_report

Scan paginated WHMCS domain records and report those expiring within a calendar window. Results include scan coverage and unknown expiration counts. No emails or registrar commands.

| Field | Required | Type or values | Notes |
|---|---|---|---|
| `clientid` | No | integer |  |
| `days` | Yes | integer max 366 |  |
| `start_date` | No | string date | Optional YYYY-MM-DD start; otherwise today in WHMCS timezone |
| `limitstart` | No | integer |  |
| `max_pages` | No | integer min 1 max 20 |  |

### whmcs_get_registrars

List active registrar module identifiers, without registrar configuration or credentials.

No input fields.

### whmcs_register_domain

Send a paid registrar registration command for a pending domain record. Confirm registrar, stored term and first payment amount; stored WHMCS pricing does not quote registrar fees.

| Field | Required | Type or values | Notes |
|---|---|---|---|
| `domainid` | No | integer | WHMCS domain record ID |
| `domain` | No | string max length 253 |  |
| `registrar` | Yes | string | Exact configured WHMCS registrar module identifier |
| `regperiod` | Yes | integer min 1 max 10 | Approved registration or renewal term in years; must match the current stored term |
| `expected_amount` | Yes | string | Approved amount matching the WHMCS record in account currency (not a registrar charge quote) |
| `currency_code` | Yes | string | Approved account currency code |

### whmcs_transfer_domain

Start a transfer for a pending domain transfer record using the authorization code already stored in WHMCS. Confirm registrar, stored term and first payment amount; do not supply EPP codes here.

| Field | Required | Type or values | Notes |
|---|---|---|---|
| `domainid` | Yes | integer | WHMCS domain record ID |
| `registrar` | Yes | string | Exact configured WHMCS registrar module identifier |
| `regperiod` | Yes | integer min 1 max 10 | Approved registration or renewal term in years; must match the current stored term |
| `expected_amount` | Yes | string | Approved amount matching the WHMCS record in account currency (not a registrar charge quote) |
| `currency_code` | Yes | string | Approved account currency code |

### whmcs_renew_domain

Send a paid registrar renewal for an active domain. Confirm current expiry, exact stored term, registrar, and amount. Checks for a later WHMCS expiry after dispatch; does not quote registrar fees.

| Field | Required | Type or values | Notes |
|---|---|---|---|
| `domainid` | Yes | integer | WHMCS domain record ID |
| `registrar` | Yes | string | Exact configured WHMCS registrar module identifier |
| `regperiod` | Yes | integer min 1 max 10 | Approved registration or renewal term in years; must match the current stored term |
| `expected_amount` | Yes | string | Approved amount matching the WHMCS record in account currency (not a registrar charge quote) |
| `currency_code` | Yes | string | Approved account currency code |
| `expected_expirydate` | Yes | string date |  |

### whmcs_get_domain_whois

Retrieve private registrar WHOIS contact records for a WHMCS domain ID. For name availability use check_domain_availability instead.

| Field | Required | Type or values | Notes |
|---|---|---|---|
| `domainid` | Yes | integer | WHMCS domain record ID |

### whmcs_check_domain_availability

Check a domain name with WHMCS WHOIS lookup. Returns available/unavailable/unknown, not the raw WHOIS response or a guarantee of registration.

| Field | Required | Type or values | Notes |
|---|---|---|---|
| `domain` | Yes | string max length 253 |  |

### whmcs_get_domain_nameservers

Read nameservers currently returned by the registrar for a WHMCS domain ID.

| Field | Required | Type or values | Notes |
|---|---|---|---|
| `domainid` | Yes | integer | WHMCS domain record ID |

### whmcs_update_domain_nameservers

Replace the full registrar nameserver set. Supply ns1 and ns2 and any additional nameservers to retain; absent optional slots are cleared. Reads back after the update.

| Field | Required | Type or values | Notes |
|---|---|---|---|
| `domainid` | Yes | integer | WHMCS domain record ID |
| `ns1` | Yes | string max length 253 |  |
| `ns2` | Yes | string max length 253 |  |
| `ns3` | No | string max length 253 |  |
| `ns4` | No | string max length 253 |  |
| `ns5` | No | string max length 253 |  |

### whmcs_get_domain_lock_status

Read a registrar domain lock status; unrecognized values are reported as unknown.

| Field | Required | Type or values | Notes |
|---|---|---|---|
| `domainid` | Yes | integer | WHMCS domain record ID |

### whmcs_update_domain_lock_status

Lock or unlock a domain at the registrar, then read back the lock. Explicit true locks; false unlocks.

| Field | Required | Type or values | Notes |
|---|---|---|---|
| `domainid` | Yes | integer | WHMCS domain record ID |
| `lockstatus` | Yes | boolean |  |

### whmcs_get_tld_pricing

Get configured public TLD pricing in the default or requested currency. Does not use a client context or quote domain-specific renewal or registrar fees.

| Field | Required | Type or values | Notes |
|---|---|---|---|
| `currencyid` | No | integer |  |

### whmcs_get_products

Catalog product pricing by product, group or module.

| Field | Required | Type or values | Notes |
|---|---|---|---|
| `pid` | No | integer or array of integer |  |
| `gid` | No | integer |  |
| `module` | No | string max length 200 |  |

### whmcs_get_product_groups

Distinct group IDs represented by returned products. Excludes empty groups and cannot supply group names.

No input fields.

### whmcs_get_servers

Minimal provisioning server inventory, without host addresses or credentials.

| Field | Required | Type or values | Notes |
|---|---|---|---|
| `fetchStatus` | No | boolean |  |
| `serviceId` | No | integer |  |
| `addonId` | No | integer |  |

### whmcs_get_module_queue

Pending module actions without raw upstream errors.

| Field | Required | Type or values | Notes |
|---|---|---|---|
| `relatedId` | No | integer |  |
| `serviceType` | No | domain, service, addon |  |
| `moduleName` | No | string max length 200 |  |
| `moduleAction` | No | string max length 200 |  |
| `since` | No | string date |  |

### whmcs_module_create

Provision a pending service. May create external accounts.

| Field | Required | Type or values | Notes |
|---|---|---|---|
| `serviceid` | No | integer |  |
| `accountid` | No | integer | Deprecated alias for serviceid |

### whmcs_module_suspend

Suspend an active service with an explicit reason.

| Field | Required | Type or values | Notes |
|---|---|---|---|
| `serviceid` | No | integer |  |
| `accountid` | No | integer | Deprecated alias for serviceid |
| `suspendreason` | Yes | string max length 200 |  |

### whmcs_module_unsuspend

Reactivate a suspended service.

| Field | Required | Type or values | Notes |
|---|---|---|---|
| `serviceid` | No | integer |  |
| `accountid` | No | integer | Deprecated alias for serviceid |

### whmcs_module_terminate

Permanently terminate this service. External data may be destroyed.

| Field | Required | Type or values | Notes |
|---|---|---|---|
| `serviceid` | No | integer |  |
| `accountid` | No | integer | Deprecated alias for serviceid |

### whmcs_module_change_password

Rotate a service password from an operator-provided secret file, never chat.

| Field | Required | Type or values | Notes |
|---|---|---|---|
| `serviceid` | No | integer |  |
| `accountid` | No | integer | Deprecated alias for serviceid |

### whmcs_update_client_product

Change local service details. A billing cycle change requires explicit price recalculation intent.

| Field | Required | Type or values | Notes |
|---|---|---|---|
| `serviceid` | Yes | integer |  |
| `domain` | No | string hostname |  |
| `nextduedate` | No | string date |  |
| `paymentmethod` | No | string max length 200 |  |
| `billingcycle` | No | Monthly, Quarterly, Semi-Annually, Annually, Biennially, Triennially |  |
| `autorecalc` | No | boolean |  |

### whmcs_upgrade_product

Calculate or place a product upgrade. Set calconly=true for a quote. Both modes require approval because the upstream action can place orders.

| Field | Required | Type or values | Notes |
|---|---|---|---|
| `serviceid` | Yes | integer |  |
| `newproductid` | Yes | integer |  |
| `newproductbillingcycle` | Yes | Monthly, Quarterly, Semi-Annually, Annually, Biennially, Triennially |  |
| `paymentmethod` | Yes | string max length 200 |  |
| `calconly` | Yes | boolean |  |
| `promocode` | No | string max length 200 |  |

### whmcs_get_orders

Scoped order summaries. Set all=true for an intentional unscoped list.

| Field | Required | Type or values | Notes |
|---|---|---|---|
| `limitstart` | No | integer max 10000000 |  |
| `limitnum` | No | integer min 1 max 100 |  |
| `id` | No | integer |  |
| `userid` | No | integer |  |
| `requestor_id` | No | integer |  |
| `status` | No | string max length 200 |  |
| `all` | No | true |  |

### whmcs_get_order_statuses

Configured order statuses and counts.

No input fields.

### whmcs_accept_order

Accept a pending order. Choose registrar submission, provisioning and notification separately.

| Field | Required | Type or values | Notes |
|---|---|---|---|
| `orderid` | Yes | integer |  |
| `expectedStatus` | Yes | "Pending" |  |
| `serverid` | No | integer |  |
| `serviceusername` | No | string max length 200 |  |
| `registrar` | No | string max length 200 |  |
| `sendregistrar` | Yes | boolean |  |
| `autosetup` | Yes | boolean |  |
| `sendemail` | Yes | boolean |  |

### whmcs_cancel_order

Cancel the selected order. Explicitly choose whether to cancel subscriptions and suppress email.

| Field | Required | Type or values | Notes |
|---|---|---|---|
| `orderid` | Yes | integer |  |
| `expectedStatus` | Yes | "Pending" |  |
| `cancelsub` | Yes | boolean |  |
| `noemail` | Yes | boolean |  |

### whmcs_delete_order

Delete the order record, not simply cancel it.

| Field | Required | Type or values | Notes |
|---|---|---|---|
| `orderid` | Yes | integer |  |
| `expectedStatus` | Yes | Cancelled, Fraud |  |

### whmcs_fraud_order

Mark a reviewed order as fraud; specify subscription handling.

| Field | Required | Type or values | Notes |
|---|---|---|---|
| `orderid` | Yes | integer |  |
| `expectedStatus` | Yes | string max length 200 |  |
| `cancelsub` | Yes | boolean |  |

### whmcs_pending_order

Return the reviewed order to Pending.

| Field | Required | Type or values | Notes |
|---|---|---|---|
| `orderid` | Yes | integer |  |
| `expectedStatus` | Yes | string max length 200 |  |

### whmcs_get_stats

WHMCS business metrics and optional daily history (up to 90 days).

| Field | Required | Type or values | Notes |
|---|---|---|---|
| `timeline_days` | No | integer min 1 max 90 |  |

### whmcs_get_admin_users

Administrator identifiers, display names, roles and disabled flags only.

| Field | Required | Type or values | Notes |
|---|---|---|---|
| `roleid` | No | integer |  |
| `include_disabled` | No | boolean |  |

### whmcs_get_payment_methods

Installed payment method system names and display labels.

No input fields.

### whmcs_get_currencies

WHMCS currency codes and configured rates.

No input fields.

### whmcs_get_activity_log

Activity event metadata, excluding log text, email and IP values.

| Field | Required | Type or values | Notes |
|---|---|---|---|
| `limitstart` | No | integer max 10000000 |  |
| `limitnum` | No | integer min 1 max 100 |  |
| `clientid` | No | integer |  |
| `date` | No | string date |  |
| `description` | No | string max length 200 |  |
| `user` | No | string max length 200 |  |
| `ipaddress` | No | string ipv4 or string ipv6 |  |

### whmcs_log_activity

Write a short, non-sensitive activity entry for an optional client.

| Field | Required | Type or values | Notes |
|---|---|---|---|
| `clientid` | No | integer |  |
| `description` | Yes | string max length 200 |  |

### whmcs_get_email_templates

Names of available client email templates by type and language.

| Field | Required | Type or values | Notes |
|---|---|---|---|
| `type` | No | general, invoice, product, domain, support, affiliate |  |
| `language` | No | string max length 200 |  |

### whmcs_send_email

Send one named or custom email after checking client ownership. Supply the related record id, not always the client ID. Invoice mail requires the exact current balance and currency.

| Field | Required | Type or values | Notes |
|---|---|---|---|
| `id` | Yes | integer |  |
| `clientid` | Yes | integer |  |
| `type` | Yes | general, invoice, product, domain, support, affiliate |  |
| `messagename` | No | string max length 200 |  |
| `customsubject` | No | string max length 200 |  |
| `custommessage` | No | string max length 24000 |  |
| `expectedBalance` | No | string |  |
| `currency` | No | string |  |

### whmcs_get_todo_items

Administrative task summaries.

| Field | Required | Type or values | Notes |
|---|---|---|---|
| `limitstart` | No | integer max 10000000 |  |
| `limitnum` | No | integer min 1 max 100 |  |
| `status` | No | Incomplete, New, Pending, In Progress, Completed |  |

### whmcs_get_affiliates

Affiliate balance summaries; userid denotes a client.

| Field | Required | Type or values | Notes |
|---|---|---|---|
| `limitstart` | No | integer max 10000000 |  |
| `limitnum` | No | integer min 1 max 100 |  |
| `userid` | No | integer |  |

### whmcs_activate_affiliate

Activate a client as an affiliate if not already active.

| Field | Required | Type or values | Notes |
|---|---|---|---|
| `userid` | Yes | integer |  |

### whmcs_get_promotions

Promotion details and validity by coupon code.

| Field | Required | Type or values | Notes |
|---|---|---|---|
| `code` | No | string max length 200 |  |

### whmcs_payment_report

Summarize one client’s recorded cash flows by currency and gateway over inclusive dates. Unspecified gateways form a separate null group. Check coverage; this is not recognized revenue.

| Field | Required | Type or values | Notes |
|---|---|---|---|
| `clientid` | Yes | integer |  |
| `from` | Yes | string date |  |
| `to` | Yes | string date |  |
| `currency` | No | string |  |

### whmcs_rest_get_invoices

List invoice status and amounts for the configured WHMCS customer. Returns one bounded page.

| Field | Required | Type or values | Notes |
|---|---|---|---|
| `page` | No | integer min 1 max 10000 |  |
| `page_size` | No | integer min 1 max 50 |  |

### whmcs_rest_get_invoice

Read status and amounts of one invoice belonging to the configured WHMCS customer.

| Field | Required | Type or values | Notes |
|---|---|---|---|
| `invoice_id` | Yes | integer |  |

### whmcs_rest_get_cart_count

Read only the number of items in the configured WHMCS customer cart.

No input fields.
