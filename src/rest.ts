import { z } from 'zod';
import type { Tool } from './types.js';
import { UserError } from './types.js';

const STATE_HEADER = 'X-Api-State';
const MAX_BODY_BYTES = 512 * 1024;
const REQUEST_TIMEOUT_MS = 5_000;
const MAX_PENDING = 8;
const MAX_PAGE_SIZE = 50;

const id = z.number().int().positive();
const invoice = z.object({
    id,
    status: z.enum(['Draft', 'Unpaid', 'Payment Pending', 'Paid', 'Collections', 'Cancelled', 'Refunded']),
    date_created: z.iso.date().nullish(),
    date_due: z.iso.date().nullish(),
    subtotal: z.number().optional(),
    total: z.number().optional(),
    balance: z.number().optional(),
});
const invoiceList = z.object({ data: z.array(invoice).max(MAX_PAGE_SIZE) });
const singleInvoice = z.object({ data: invoice });
const cartCount = z.object({ data: z.object({ counter: z.number().int().nonnegative() }) });

const invoiceListInput = z.strictObject({
    page: z.number().int().min(1).max(10_000).default(1),
    page_size: z.number().int().min(1).max(MAX_PAGE_SIZE).default(25),
});
const singleInvoiceInput = z.strictObject({ invoice_id: id });
const cartCountInput = z.strictObject({});

function failure(): UserError {
    return new UserError('WHMCS customer REST request could not be completed.');
}

function checked<T>(schema: z.ZodType<T>, data: unknown): T {
    const parsed = schema.safeParse(data);
    if (!parsed.success) throw failure();
    return parsed.data;
}

function validState(value: string | null | undefined): value is string {
    return !!value && value.length <= 8_192 && !/[^a-zA-Z0-9._~-]/.test(value);
}

function apiBase(value: string | undefined, fakeFetch: boolean): string | undefined {
    if (!value || value.length > 2_048 || !/^https?:\/\/[^/@]+(?:\/|$)/i.test(value) || /[\s\\?#]/.test(value))
        return;
    try {
        const url = new URL(value);
        const loopback =
            fakeFetch && url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
        if ((!loopback && url.protocol !== 'https:') || url.username || url.password) return;
        const path = url.pathname.replace(/\/+$/, '');
        if (/\/api\/v2$/i.test(path)) return;
        url.pathname = `${path}/api/v2/`;
        return url.href;
    } catch {
        return;
    }
}

async function boundedJson(response: Response, signal: AbortSignal): Promise<unknown> {
    const type = response.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase();
    const length = response.headers.get('content-length');
    if (
        type !== 'application/json' ||
        !response.body ||
        (length !== null && (!/^\d+$/.test(length) || Number(length) > MAX_BODY_BYTES))
    )
        throw failure();

    const reader = response.body.getReader();
    const cancel = () => {
        void reader.cancel().catch(() => {});
    };
    signal.addEventListener('abort', cancel, { once: true });
    try {
        const decoder = new TextDecoder('utf-8', { fatal: true });
        let size = 0;
        let text = '';
        while (true) {
            if (signal.aborted) throw failure();
            const { done, value } = await reader.read();
            if (done) break;
            size += value.byteLength;
            if (size > MAX_BODY_BYTES) throw failure();
            text += decoder.decode(value, { stream: true });
        }
        if (signal.aborted) throw failure();
        return JSON.parse(text + decoder.decode());
    } finally {
        signal.removeEventListener('abort', cancel);
        cancel();
        reader.releaseLock();
    }
}

/** Bind one dedicated process to one operator-provisioned WHMCS customer session and optional cart. */
export function restTools(env: NodeJS.ProcessEnv, fetcher: typeof fetch = fetch): Tool[] {
    if (env.WHMCS_REST_ENABLED !== 'true') return [];
    const base = apiBase(env.WHMCS_REST_URL, fetcher !== fetch);
    let state = env.WHMCS_REST_STATE;
    const cartId = env.WHMCS_REST_CART_ID || undefined;
    if (!base || !validState(state) || (cartId && (cartId.length > 128 || /[^A-Za-z0-9_-]/.test(cartId))))
        return [];

    async function get(url: string): Promise<unknown> {
        const currentState = state;
        if (!currentState) throw failure();
        const controller = new AbortController();
        let timer: ReturnType<typeof setTimeout> | undefined;
        let receivedHeaders = false;
        try {
            const deadline = new Promise<never>((_resolve, reject) => {
                timer = setTimeout(() => {
                    controller.abort();
                    reject(failure());
                }, REQUEST_TIMEOUT_MS);
            });
            const request = async () => {
                const response = await fetcher(url, {
                    method: 'GET',
                    headers: { Accept: 'application/json', [STATE_HEADER]: currentState },
                    credentials: 'omit',
                    redirect: 'error',
                    cache: 'no-store',
                    referrerPolicy: 'no-referrer',
                    signal: controller.signal,
                });
                try {
                    if (
                        controller.signal.aborted ||
                        response.redirected ||
                        (response.url && response.url !== url) ||
                        (response.status >= 300 && response.status < 400)
                    )
                        throw failure();
                    if (response.status === 401 || response.status === 403) {
                        state = undefined;
                        throw failure();
                    }
                    // WHMCS's wrapper accepts refresh headers before processing the body, even on errors.
                    const refreshed = response.headers.get(STATE_HEADER);
                    if (refreshed !== null) {
                        state = validState(refreshed) ? refreshed : undefined;
                        if (!state) throw failure();
                    }
                    receivedHeaders = true;
                    if (response.status !== 200) throw failure();
                    return await boundedJson(response, controller.signal);
                } finally {
                    if (response.body && !response.body.locked) void response.body.cancel().catch(() => {});
                }
            };
            return await Promise.race([deadline, request()]);
        } catch {
            // The server may have rotated a state whose response headers never arrived.
            if (!receivedHeaders) state = undefined;
            // No upstream messages, bodies, headers, URLs, or thrown causes reach the caller.
            throw failure();
        } finally {
            clearTimeout(timer);
        }
    }

    // Invoice and pinned-cart reads share this customer's rotating token and must never race each other.
    let tail: Promise<unknown> = Promise.resolve();
    let pending = 0;
    async function serial<T>(op: () => Promise<T>): Promise<T> {
        if (pending >= MAX_PENDING) throw failure();
        pending++;
        const next = tail.then(op);
        tail = next.catch(() => {});
        try {
            return await next;
        } finally {
            pending--;
        }
    }

    const tools: Tool[] = [
        {
            name: 'rest_get_invoices',
            action: 'RestGetInvoices',
            description:
                'List invoice status and amounts for the configured WHMCS customer. Returns one bounded page.',
            input: invoiceListInput,
            async execute(raw) {
                const { page, page_size } = checked(invoiceListInput, raw);
                const query = new URLSearchParams({ page: String(page), page_size: String(page_size) });
                return serial(async () => {
                    const { data: invoices } = checked(invoiceList, await get(`${base}user/invoices?${query}`));
                    if (invoices.length > page_size) throw failure();
                    return { result: 'success', page, page_size, invoices };
                });
            },
        },
        {
            name: 'rest_get_invoice',
            action: 'RestGetInvoice',
            description: 'Read status and amounts of one invoice belonging to the configured WHMCS customer.',
            input: singleInvoiceInput,
            async execute(raw) {
                const { invoice_id } = checked(singleInvoiceInput, raw);
                return serial(async () => {
                    const { data } = checked(singleInvoice, await get(`${base}user/invoices/${invoice_id}`));
                    if (data.id !== invoice_id) throw failure();
                    return { result: 'success', invoice: data };
                });
            },
        },
    ];
    if (cartId) {
        tools.push({
            name: 'rest_get_cart_count',
            action: 'RestGetCartCount',
            description: 'Read only the number of items in the configured WHMCS customer cart.',
            input: cartCountInput,
            async execute(raw) {
                checked(cartCountInput, raw);
                return serial(async () => {
                    const { data } = checked(cartCount, await get(`${base}cart/${cartId}/counter`));
                    return { result: 'success', item_count: data.counter };
                });
            },
        });
    }
    return tools;
}
