import { z } from 'zod';
import type { Config } from '../config.js';
import { UserError, type Tool } from '../types.js';

// Public discovery and execution are both narrowed by the verified operator policy.
const account = z.int().positive();
const marker = z
    .string()
    .regex(/^[A-Za-z0-9][A-Za-z0-9_-]{5,47}$/)
    .describe('Distinct test label, 6–48 ASCII characters. No personal data.');
const currency = z.string().regex(/^[A-Z]{3}$/);
const id = z.int().positive();
const drafts = { clientid: account, marker, currency };
const operations: Tool[] = [
    {
        name: 'add_ticket_note',
        action: 'AddTicketNote',
        write: true,
        depends: ['GetClientsDetails', 'GetTickets', 'GetTicket'],
        description:
            'Append one permanent internal test note to a recently listed ticket. No replies, attachments or emails. Review custom hooks before signing.',
        input: z.strictObject({
            clientid: account,
            ticketid: id,
            message: z.string().regex(/^\[MCP-TEST\] [A-Za-z0-9][A-Za-z0-9 .,_:-]{0,149}$/),
        }),
    },
    {
        name: 'update_client',
        action: 'UpdateClient',
        write: true,
        depends: ['GetClientsDetails'],
        description:
            'Append or remove exactly one process-owned test marker in admin notes. No other profile field is accepted. Removal requires its own signature.',
        input: z.strictObject({ clientid: account, operation: z.enum(['append', 'remove']), marker }),
    },
    {
        name: 'create_invoice',
        action: 'CreateInvoice',
        write: true,
        depends: ['GetClientsDetails', 'GetInvoices', 'GetInvoice'],
        description:
            'Create one zero-value draft invoice with one untaxed test line. No publication, credit or email; no automatic invoice deletion.',
        input: z.strictObject(drafts),
    },
    {
        name: 'update_invoice',
        action: 'UpdateInvoice',
        write: true,
        depends: ['GetClientsDetails', 'GetInvoices', 'GetInvoice'],
        description:
            'Rename only the test line on a zero-value draft created and verified by this process. No status or financial changes.',
        input: z
            .strictObject({ ...drafts, invoiceid: id, new_marker: marker })
            .refine((p) => p.marker !== p.new_marker),
    },
    {
        name: 'create_quote',
        action: 'CreateQuote',
        write: true,
        depends: ['GetClientsDetails', 'GetQuotes'],
        description:
            'Create a zero-value Draft quote for the verified test client with a single untaxed test line. No prospect, acceptance or sending.',
        input: z.strictObject({ ...drafts, validuntil: z.iso.date() }),
    },
    {
        name: 'delete_quote',
        action: 'DeleteQuote',
        write: true,
        depends: ['GetClientsDetails', 'GetQuotes'],
        description:
            'Permanently delete only the unchanged zero-value draft quote created and verified by this process. Requires separate approval.',
        input: z.strictObject({ ...drafts, quoteid: id }),
    },
];
const byAction = new Map(operations.map((t) => [t.action, t]));
export function testOperation(action: string) {
    return byAction.get(action);
}
// A deployment narrowed to one test account must not advertise the other ID.
// The engine also enforces this independently of any MCP schema.
export function testInput(tool: Tool, ids: ReadonlySet<number>) {
    if (!(tool.input instanceof z.ZodObject)) throw new UserError('Expected a test-write object schema.');
    const [first, second] = ids;
    if (!first || ids.size > 2) throw new UserError('Invalid test client scope.');
    return tool.input.safeExtend({
        clientid: second === undefined ? z.literal(first) : z.union([z.literal(first), z.literal(second)]),
    });
}

export function validateTestProfile(config: Config) {
    if (config.testReuseCredential && (!config.testAccountWrites || !config.write || config.write !== config.read))
        throw new UserError('Test credential reuse requires the dedicated test-account policy.');
    if (!config.testAccountWrites) return;
    const clients = config.clientIds;
    if (
        !clients?.size ||
        !config.testScope?.size ||
        config.testScope.size > 2 ||
        ![...clients].every((id) => config.testScope!.has(id)) ||
        !config.write ||
        !config.approval ||
        !config.writes.size ||
        !config.allowed?.size
    )
        throw new UserError(
            'Test writes require explicit test clients, action grants, valid API credentials and independent signed approvals.'
        );
    if (config.servicePasswordFile)
        throw new UserError('Service password changes are not available in test mode.');
    for (const action of config.writes) {
        const tool = byAction.get(action);
        if (!tool || !config.allowed.has(action) || tool.depends?.some((read) => !config.allowed!.has(read)))
            throw new UserError('Unsupported test write or missing explicit action or preflight grant.');
    }
}
