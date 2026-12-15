import { z } from 'zod';
import type { Tool } from '../types.js';
import { scopedInput } from '../security/accounts.js';
import { testInput } from '../security/test-profile.js';
import { billingCatalog } from './billing.js';
import { clientsCatalog } from './clients.js';
import { domainsCatalog } from './domains.js';
import { restCatalog } from './rest.js';
import { servicesCatalog } from './services.js';
import { supportCatalog } from './support.js';
import { systemCatalog } from './system.js';
import { selectors } from './selectors.js';
import { writeReceipt } from './receipts.js';
import type { Entry } from './types.js';

export const catalog: Readonly<Record<string, Entry>> = {
    ...clientsCatalog,
    ...billingCatalog,
    ...domainsCatalog,
    ...supportCatalog,
    ...servicesCatalog,
    ...systemCatalog,
    ...restCatalog,
};
const testFields: Record<string, string> = {
    clientid: 'Client account ID authorized by the operator’s signed-test policy.',
    ticketid: 'Internal ID from this account’s recent ticket list.',
    message: 'Permanent private test note starting with [MCP-TEST] and a space. No personal information.',
    operation: 'Append a test marker or remove the exact marker added by this process.',
    marker: 'Distinct test label, 6–48 ASCII letters, digits, underscore or hyphen; begin with a letter or digit.',
    new_marker: 'Replacement test label, different from the original marker.',
    currency: 'Three-letter uppercase currency code of the approved client account.',
    invoiceid: 'Internal ID of this process’s verified zero-value draft invoice.',
    quoteid: 'Internal ID of this process’s verified zero-value draft quote.',
    validuntil: 'Expiry of the draft quote as YYYY-MM-DD.',
};
// Annotate a detached JSON representation, never shared Zod fields. Attaching
// metadata to the root preserves refinements, defaults and strict validation.
function describe(schema: z.core.JSONSchema.JSONSchema, fields: Record<string, string>, path = '') {
    for (const [key, field] of Object.entries(schema.properties ?? {})) {
        if (typeof field !== 'object') continue;
        const qualified = path ? `${path}.${key}` : key;
        const note = fields[qualified] ?? fields[key] ?? field.description;
        if (!note) throw new Error(`Missing input documentation: ${qualified}`);
        field.description = note;
        describe(field, fields, qualified);
    }
    if (schema.items && typeof schema.items === 'object' && !Array.isArray(schema.items))
        describe(schema.items, fields, path);
    for (const nested of [...(schema.anyOf ?? []), ...(schema.oneOf ?? []), ...(schema.allOf ?? [])]) {
        if (typeof nested === 'object') describe(nested, fields, path);
    }
}
export function presentation(tool: Tool, clientIds?: ReadonlySet<number>, testAccountWrites = false) {
    const entry = catalog[tool.name];
    if (!entry) throw Error(`Missing catalog entry: ${tool.name}`);
    const test = !!(testAccountWrites && tool.write);
    const restricted = !!clientIds && !tool.write;
    const input = test ? testInput(tool, clientIds!) : restricted ? scopedInput(tool) : tool.input;
    const schema = z.toJSONSchema(input, { target: 'draft-7', io: 'input' });
    const fields = test
        ? testFields
        : restricted
          ? {
                ...entry.fields,
                ...Object.fromEntries(
                    ['clientid', 'client_id', 'userid'].map((k) => [
                        k,
                        'Required approved client account ID, not the user login ID.',
                    ])
                ),
                ...(tool.name === 'get_ticket'
                    ? { ticketid: 'Internal ID returned by this client’s ticket list within five minutes.' }
                    : {}),
            }
          : entry.fields;
    describe(schema, fields);
    const metadata = { properties: schema.properties, ...(!test && !restricted ? selectors[tool.name] : {}) };
    const outputSchema = tool.write ? writeReceipt(tool.action, test) : entry.output;
    if (!(outputSchema instanceof z.ZodObject)) throw Error(`Missing result contract: ${tool.name}`);
    const description = test
        ? tool.description
        : restricted && tool.action !== 'GetCurrencies'
          ? entry.scoped
          : entry.description;
    if (!description) throw Error(`Missing description: ${tool.name}`);
    return {
        title: test ? `Test only: ${entry.title}` : entry.title,
        description: description + (tool.write ? ' Requires independent one-use operator approval.' : ''),
        inputSchema: input.meta(metadata),
        outputSchema,
        annotations: {
            readOnlyHint: !tool.write,
            destructiveHint: !!tool.write,
            idempotentHint: !tool.write,
            openWorldHint: true,
        },
    };
}
