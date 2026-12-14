#!/usr/bin/env node
import { config as dotenv } from 'dotenv';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { BoundedFrames } from './security/protocol.js';
import { createServer } from './server.js';
import { UserError } from './types.js';

async function main() {
    dotenv({ quiet: true });
    const { server, engine } = createServer(process.env);
    process.once('exit', () => engine.close());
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
