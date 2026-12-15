import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import type { JSONRPCMessage, RequestId } from '@modelcontextprotocol/sdk/types.js';
import { Transform, type TransformCallback } from 'node:stream';

// The SDK may include caller-provided tool names or invalid keys in validation
// exceptions. Only return tool error strings deliberately issued by this application.
export class SafeServer extends McpServer {
    private readonly hints = new Map<string, string>();
    validationHint(name: string, hint: string) {
        this.hints.set(name, hint);
    }
    private readonly notices = new Map<RequestId, string>();
    private readonly clearOnClose = new Set<() => void>();
    cleanup(fn: () => void) {
        this.clearOnClose.add(fn);
    }
    notice(id: RequestId, message: string) {
        this.notices.set(id, message);
    }
    private protect(message: JSONRPCMessage): JSONRPCMessage {
        if (!('id' in message) || 'method' in message) return message;
        const notice = message.id !== undefined ? this.notices.get(message.id) : undefined;
        if (message.id !== undefined) this.notices.delete(message.id);
        if ('error' in message) {
            const code = message.error.code;
            return {
                jsonrpc: '2.0',
                id: message.id,
                error: {
                    code,
                    message: code === -32602 ? 'Invalid request parameters.' : 'Request unavailable or failed.',
                },
            };
        }
        if ('result' in message && message.result.isError === true) {
            return {
                jsonrpc: '2.0',
                id: message.id,
                result: {
                    isError: true,
                    content: [
                        {
                            type: 'text',
                            text: notice ?? 'Invalid request or unavailable tool. Check the enabled schemas.',
                        },
                    ],
                },
            };
        }
        return message;
    }
    override async connect(transport: Transport) {
        const wrapper: Transport = {
            start: async () => {
                transport.onmessage = (message, extra) => {
                    // The SDK rejects invalid arguments before invoking our handler. Use
                    // only curated hints for enabled names; never echo raw SDK errors.
                    if (
                        'id' in message &&
                        'method' in message &&
                        message.method === 'tools/call' &&
                        typeof message.params?.name === 'string'
                    ) {
                        const hint = this.hints.get(message.params.name);
                        if (hint) this.notice(message.id, hint);
                    }
                    wrapper.onmessage?.(message, extra);
                };
                transport.onerror = () => wrapper.onerror?.(new Error('MCP transport error.'));
                transport.onclose = () => {
                    this.notices.clear();
                    for (const fn of this.clearOnClose) fn();
                    wrapper.onclose?.();
                };
                await transport.start();
            },
            send: (message, options) => transport.send(this.protect(message), options),
            close: () => transport.close(),
            get sessionId() {
                return transport.sessionId;
            },
        };
        await super.connect(wrapper);
    }
}

// Bound each newline-delimited JSON-RPC frame before it reaches the SDK. Buffer
// at most one allowed frame and discard oversized frames until the next newline.
export class BoundedFrames extends Transform {
    private parts: Buffer[] = [];
    private length = 0;
    private skipping = false;
    constructor(private readonly maxBytes = 4 * 1024 * 1024) {
        super();
    }
    override _transform(chunk: Buffer, _encoding: BufferEncoding, done: TransformCallback) {
        let from = 0;
        while (from < chunk.length) {
            const end = chunk.indexOf(10, from);
            const part = chunk.subarray(from, end === -1 ? chunk.length : end);
            if (!this.skipping) {
                this.length += part.length;
                if (this.length > this.maxBytes) {
                    this.skipping = true;
                    this.parts = [];
                    this.length = 0;
                } else if (part.length) this.parts.push(Buffer.from(part));
            }
            if (end === -1) break;
            if (!this.skipping && this.length) {
                this.parts.push(Buffer.from('\n'));
                this.push(Buffer.concat(this.parts));
            }
            if (this.skipping) this.emit('oversized');
            this.parts = [];
            this.length = 0;
            this.skipping = false;
            from = end + 1;
        }
        done();
    }
}
