import { readFileSync, writeFileSync } from 'node:fs';
import { z } from 'zod';
import { tools, resources } from '../dist/registry.js';
import { restTools } from '../dist/rest.js';

// Synthetic configuration is used only for schema discovery. No API requests are made.
const rest = restTools({
    WHMCS_REST_ENABLED: 'true',
    WHMCS_REST_URL: 'https://example.invalid/',
    WHMCS_REST_STATE: 'example',
    WHMCS_REST_CART_ID: 'example',
});
const all = [...tools, ...rest];
const rows = [
    '# WHMCS MCP tool reference',
    '',
    'Generated from the registry with `npm run docs`. Do not edit by hand.',
    '',
    `${tools.length} admin-mode tools and ${rest.length} isolated customer REST tools. Not all are visible at once. The names in the Action column are the exact policy identifiers, including local reports. See [configuration](CONFIGURATION.md) for permissions and [migration](MIGRATION.md) for incompatible inputs.`,
    '',
    'The tables below describe ordinary admin and REST contracts. The separate [signed test-account profile](TEST_ACCOUNT_WRITES.md) exposes only narrow variants of six write tools.',
    '',
    'All tools reject undeclared fields. JSON Schema describes field types; cross-field rules and preflight checks are also enforced. Never supply a password, API token or private signing key to a tool.',
    '',
    '| Tool | Action | Access | Required additional reads |',
    '|---|---|---|---|',
];
const escape = (s) => s.replaceAll('|', '\\|');
for (const t of all) {
    const flags = [
        rest.includes(t) ? 'REST' : t.write ? 'Write + approval' : 'Read',
        t.sensitive ? 'sensitive' : '',
    ].filter(Boolean);
    rows.push(
        `| [whmcs_${t.name}](#whmcs_${t.name}) | \`${t.action}\` | ${flags.join(', ')} | ${(t.depends ?? []).join(', ') || '—'} |`
    );
}
rows.push(
    '',
    '## Resources',
    '',
    'A resource is available only if its backing read is enabled. No resource grants additional access.',
    ''
);
for (const [path, name] of Object.entries(resources)) rows.push(`- \`whmcs://${path}\` → \`whmcs_${name}\``);
rows.push('', '## Tool inputs');
function format(s) {
    if (s.anyOf) return s.anyOf.map(format).join(' or ');
    if (s.enum) return s.enum.map(String).join(', ');
    if (s.const !== undefined) return JSON.stringify(s.const);
    if (s.type === 'array') return `array of ${format(s.items)}`;
    if (s.properties)
        return `{ ${Object.entries(s.properties)
            .map(([k, v]) => k + ((s.required ?? []).includes(k) ? '' : '?') + ': ' + format(v))
            .join('; ')} }`;
    const constraints = [
        s.format,
        s.minimum !== undefined && s.minimum > 0 ? `min ${s.minimum}` : '',
        s.maximum && s.maximum < 1e9 ? `max ${s.maximum}` : '',
        s.maxLength ? `max length ${s.maxLength}` : '',
    ].filter(Boolean);
    return [s.type, ...constraints].join(' ');
}
for (const tool of all) {
    const schema = z.toJSONSchema(tool.input, { target: 'draft-7', io: 'input' });
    if (schema.type !== 'object' || schema.additionalProperties !== false)
        throw Error(`Expected strict input: ${tool.name}`);
    rows.push('', `### whmcs_${tool.name}`, '', tool.description, '');
    if (!Object.keys(schema.properties ?? {}).length) rows.push('No input fields.');
    else {
        rows.push('| Field | Required | Type or values | Notes |', '|---|---|---|---|');
        for (const [key, s] of Object.entries(schema.properties))
            rows.push(
                `| \`${key}\` | ${(schema.required ?? []).includes(key) ? 'Yes' : 'No'} | ${escape(format(s))} | ${escape(s.description ?? '')} |`
            );
    }
}
const file = new URL('../docs/API_REFERENCE.md', import.meta.url);
const content = rows.join('\n') + '\n';
if (process.argv.includes('--check')) {
    if (content !== readFileSync(file, 'utf8')) throw Error('Stale API docs. Run npm run docs.');
} else writeFileSync(file, content);
console.log('Verified', all.length, 'schemas,', Object.keys(resources).length, 'resources.');
