import { readFileSync, writeFileSync } from 'node:fs';
import { z } from 'zod';
import { tools, resources } from '../dist/registry.js';
import { restTools } from '../dist/rest.js';
import { catalog, presentation } from '../dist/catalog/index.js';
import { profiles, previewEnvironment } from '../dist/catalog/profiles.js';
import { createServer } from '../dist/server.js';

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
    'Examples show synthetic arguments and the projected success object (`structuredContent`), not live WHMCS data. Write examples illustrate the contract only; they are not authorization, a dry run or a request to execute. Verify actual state before requesting approval and reconcile uncertain outcomes. See [read-only profiles](PROFILES.md).',
    '',
    'All tools reject undeclared fields. JSON Schema describes field types and selector rules. Required flags apply inside their containing object; selectors can require one of several otherwise optional fields. Cross-field rules and preflight checks are also enforced. Never supply a password, API token or private signing key to a tool.',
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
function fieldRows(schema, prefix = '') {
    for (const [key, s] of Object.entries(schema.properties ?? {})) {
        const path = prefix + key;
        rows.push(
            `| \`${path}\` | ${(schema.required ?? []).includes(key) ? 'Yes' : 'No'} | ${escape(format(s))} | ${escape(s.description ?? '')} |`
        );
        if (s.items) fieldRows(s.items, path + '[].');
        if (s.properties) fieldRows(s, path + '.');
    }
}
for (const tool of all) {
    const definition = presentation(tool);
    const entry = catalog[tool.name];
    const schema = z.toJSONSchema(definition.inputSchema, { target: 'draft-7', io: 'input' });
    if (schema.type !== 'object' || schema.additionalProperties !== false)
        throw Error(`Expected strict input: ${tool.name}`);
    rows.push('', `### whmcs_${tool.name}`, '', `**${definition.title}.** ${definition.description}`, '');
    if (entry.scoped) rows.push('**Account-restricted:** ' + entry.scoped, '');
    if (!Object.keys(schema.properties ?? {}).length) rows.push('No input fields.');
    else {
        rows.push('| Field | Required | Type or values | Notes |', '|---|---|---|---|');
        fieldRows(schema);
    }
    rows.push(
        '',
        '<details><summary>Synthetic arguments and successful result</summary>',
        '',
        'Arguments:',
        '',
        '```json',
        JSON.stringify(entry.example, null, 2),
        '```',
        '',
        'Result:',
        '',
        '```json',
        JSON.stringify(entry.response, null, 2),
        '```',
        '',
        '</details>'
    );
}
function emit(file, content) {
    const path = new URL('../docs/' + file, import.meta.url);
    const text = content.join('\n').trimEnd() + '\n';
    if (process.argv.includes('--check')) {
        if (text !== readFileSync(path, 'utf8')) throw Error(`Stale ${file}. Run npm run docs.`);
    } else writeFileSync(path, text);
}
emit('API_REFERENCE.md', rows);
const guide = [
    '# Read-only deployment profiles',
    '',
    'Generated by `npm run docs`. These are alternatives, not cumulative grants. For a **local metadata preview only**, have an MCP client run `whmcs-mcp-server --discover support` (substitute a name below). Previews use synthetic settings, ignore credentials and deny tool execution and resource reads. The default preview is `starter`.',
    '',
    'For a real installation, start with a clean process and a private environment file. Copy exactly one policy block. Add the [required admin settings](CONFIGURATION.md) or the separate [customer session settings](REST.md), never both. Replace every `<approved-client-ids>` placeholder with explicitly authorized numeric account IDs before starting. Do not remove this setting from a scoped policy. Use `--doctor` to check the resulting configuration and counts. Start without flags for operational stdio. `WHMCS_PROFILE` selects a named installation, not one of these recipes.',
    '',
    'Match the upstream least-privilege role to the underlying reads. `GetTicketReplyContext`, `CatalogGroupIds`, `OverdueReport`, `PaymentReport` and `GetDomainExpiryReport` are local actions, not WHMCS grants. Inspect [dependencies and examples](API_REFERENCE.md). The six-tool starter includes account search and business metrics. Prefer `connectivity` for a first read. Never use unscoped admin profiles for customer access.',
    '',
];
for (const [name, policy] of Object.entries(profiles)) {
    const { engine } = createServer(previewEnvironment(name));
    try {
        const visible = engine.list();
        const scope = policy.WHMCS_ALLOWED_CLIENT_IDS
            ? 'Restricted admin (account IDs required)'
            : policy.WHMCS_REST_ENABLED
              ? 'Isolated customer REST session' + (name === 'rest-cart' ? ' with an operator-pinned cart' : '')
              : 'Admin without an account filter';
        guide.push(
            `## ${name}`,
            '',
            `${scope}. ${visible.length} read${visible.length === 1 ? '' : 's'}.`,
            '',
            '```dotenv',
            ...Object.entries(policy).map(([key, value]) => `${key}=${value}`),
            '```',
            '',
            ...visible.map((t) => `- [whmcs_${t.name}](API_REFERENCE.md#whmcs_${t.name})`),
            ''
        );
    } finally {
        engine.close();
    }
}
emit('PROFILES.md', guide);
console.log(
    'Verified',
    all.length,
    'tool references and examples,',
    Object.keys(resources).length,
    'resources and',
    Object.keys(profiles).length,
    'profile recipes.'
);
