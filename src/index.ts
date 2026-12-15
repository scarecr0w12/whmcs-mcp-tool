#!/usr/bin/env node
import { config as dotenv } from 'dotenv';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { BoundedFrames } from './security/protocol.js';
import { createServer, createDiscoveryServer } from './server.js';
import { profiles } from './catalog/profiles.js';
import { UserError } from './types.js';

const help = `whmcs-mcp-server [--doctor | --discover [profile] | --help]
  no arguments     Start MCP over stdio using the configured policy.
  --doctor         Validate local settings and report counts on stderr; no API calls.
  --discover       Preview read-only MCP metadata; ignores credentials and disables all calls.
  profiles         ${Object.keys(profiles).join(', ')} (default: starter)`;
async function main() {
    const [flag, profile, ...rest] = process.argv.slice(2);
    if (rest.length || (profile !== undefined && flag !== '--discover')) throw new UserError(help);
    if (flag === '--help') {
        console.error(help);
        return;
    }
    if (flag !== undefined && flag !== '--doctor' && flag !== '--discover') throw new UserError(help);
    let server;
    if (flag === '--discover') {
        server = createDiscoveryServer(profile);
    } else {
        dotenv({ quiet: true });
        const runtime = createServer(process.env);
        if (flag === '--doctor') {
            try {
                const list = runtime.engine.list();
                const writes = list.filter((t) => t.write).length;
                const reads = list.length - writes;
                console.error(
                    `Configuration valid locally: ${runtime.mode}; ${reads} read${reads === 1 ? '' : 's'}, ${writes} write${writes === 1 ? '' : 's'}. No remote connectivity or permissions tested.`
                );
                if (runtime.mode === 'admin')
                    console.error(
                        'No client allowlist. Use WHMCS_ALLOWED_CLIENT_IDS for an account-restricted process.'
                    );
                if (!list.length)
                    console.error(
                        'No actions enabled. Check WHMCS_ALLOWED_ACTIONS, dependent reads and sensitive grants.'
                    );
            } finally {
                runtime.engine.close();
            }
            return;
        }
        server = runtime.server;
        process.once('exit', () => runtime.engine.close());
    }
    const input = new BoundedFrames();
    input.on('oversized', () => console.error('MCP request exceeded the 4 MiB frame limit.'));
    await server.connect(new StdioServerTransport(input));
    process.stdin.pipe(input);
}
main().catch((error) => {
    console.error(
        error instanceof UserError
            ? error.message
            : 'Invalid WHMCS configuration. Check the HTTPS URL, credentials and policy settings.'
    );
    process.exitCode = 1;
});
