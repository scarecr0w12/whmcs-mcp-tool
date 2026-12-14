# Optional WHMCS REST v2 customer reads

This adapter is disabled by default. It is separate from the WHMCS admin API integration: it does not use an admin identifier, secret, session cookie, or `includes/api.php`, and it does not fall back to the admin API. This mode replaces the admin registry, never needs admin credentials, and still honors the action allowlist.

See the [validation record](VALIDATION.md) for the difference between tested admin API behavior and fixture-tested REST sessions. REST mode cannot be combined with the admin test-account policy.

## Enable it for one customer

Use an MCP process that is accessible **only to callers already authorized for the same WHMCS customer**. The process serves one existing customer session, with at most one fixed cart. It does not identify or authorize individual MCP callers and must not be used to serve several customers. Do not enable admin tools in an MCP process exposed to a customer; use a dedicated process with an explicit allowlist of only the approved REST reads.

| Environment variable | Value |
| --- | --- |
| `WHMCS_REST_ENABLED` | Exactly `true`. |
| `WHMCS_REST_URL` | HTTPS installation URL, such as `https://billing.example.com` or `https://example.com/whmcs`. Use the canonical URL before redirects; omit `/api/v2`, userinfo, query strings, and fragments. The adapter appends `/api/v2`. |
| `WHMCS_REST_STATE` | Latest authenticated `X-Api-State` for the intended customer/client. Supply via a secret manager or protected environment, never as a tool argument. |
| `WHMCS_REST_CART_ID` | Optional existing cart ID belonging to this customer, provisioned by the operator. Only `[A-Za-z0-9_-]` IDs up to 128 characters are accepted. Leave unset to omit the cart tool. Treat the ID as private. |

Explicitly enabled REST mode with missing or invalid settings fails at startup, without falling back to admin mode. The adapter does not request health, discovery, version, login, 2FA, or session refresh endpoints. Authenticate the customer and complete any 2FA outside MCP using the [official authentication flow](https://developers.whmcs.com/rest-api/authentication.md). Supply the token WHMCS returns for the intended client after authentication. Do not reuse that rotating session in another adapter process or client; provision a separate session for each. Restart with a fresh state if the session expires, WHMCS rejects it, or the adapter loses the upstream response headers. The adapter never writes rotated state to disk or reports it to MCP.

## Supported operations

| MCP tool | Verified endpoint under `/api/v2` | Returned data |
| --- | --- | --- |
| `whmcs_rest_get_invoices` | [`GET /user/invoices`](https://developers.whmcs.com/rest-api/reference/whmcs-rest-api/paths/~1user~1invoices/get.md) | One page of the authenticated client's invoice IDs, statuses, and, when present, dates and amounts. `page` defaults to `1` (max `10000`); `page_size` defaults to `25` (max `50` in this adapter; WHMCS documents `500`). No automatic pagination. |
| `whmcs_rest_get_invoice` | [`GET /user/invoices/{invoice_id}`](https://developers.whmcs.com/rest-api/reference/whmcs-rest-api/paths/~1user~1invoices~1%7Binvoice_id%7D/get.md) | The same summary for one positive integer invoice ID. WHMCS restricts access to the authenticated client; the adapter also checks the returned invoice ID. |
| `whmcs_rest_get_cart_count` | [`GET /cart/{cart_id}/counter`](https://developers.whmcs.com/rest-api/reference/whmcs-rest-api/paths/~1cart~1%7Bcart_id%7D~1counter/get.md) | Total items in the operator-pinned cart, including items such as addons where WHMCS counts them separately. No cart contents or ID are returned. |

The [WHMCS introduction](https://developers.whmcs.com/rest-api/introduction.md) lists WHMCS 9.0.0 as the general REST API minimum. The invoice and cart contracts used here were verified against the [official REST API 2.1.0 specification](https://developers.whmcs.com/_bundle/rest-api/reference/@9.1/whmcs-rest-api.yaml) for WHMCS 9.1; do not assume invoice endpoints exist on 9.0, and verify the installation supports the documented endpoints before enabling. [API and product versions are independent](https://developers.whmcs.com/rest-api/versioning.md). These contracts were verified against documentation, not a live installation.

## Security and limits

- Customer invoice and fixed-cart reads share the same session queue, so requests cannot race the rolling `X-Api-State` within a process. There are at most eight accepted requests at a time, including the one in flight. No retries or automatic polling. The [WHMCS example client](https://developers.whmcs.com/rest-api/headless-stripe-payments.md) illustrates retaining the current state when a response lacks a refresh header.
- Only HTTPS is allowed in production. Redirects are disabled, no cookies or admin credentials are sent, and only hard-coded read routes can be reached. Injected test fetches may use HTTP loopback URLs without making real requests.
- Each fetch and its response body have a five-second deadline and a 512 KiB body limit. Malformed responses and failures produce a generic error, without exposing the request URL, response headers/body, credentials, or token. Set any reverse proxy or request tracing to redact `X-Api-State` and avoid logging private cart paths.
- Invoice numbers, account details, line items, payment methods, payment URLs, cart contents, and tokens are not returned. No checkout, order placement, payment sessions, payment links, or charges are supported. `Payment Pending` is not `Paid`.
