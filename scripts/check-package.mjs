import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { constants } from 'node:fs';
import { access, copyFile, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs, promisify } from 'node:util';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const manifest = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
const run = promisify(execFile);
const windows = process.platform === 'win32';
const npmCli =
    process.env.npm_execpath ??
    (windows ? join(dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js') : undefined);
const smokeEnv = {
    WHMCS_API_URL: 'https://example.invalid/',
    WHMCS_API_IDENTIFIER: 'package-check-id',
    WHMCS_API_SECRET: 'package-check-secret',
};
const rootFiles = new Set([
    'package.json',
    'README.md',
    'LICENSE',
    'CHANGELOG.md',
    'CONTRIBUTING.md',
    '.env.example',
]);
const compiledFile = /^dist\/(?:[\w-]+\/)*[\w-]+(?:\.js|\.d\.ts)(?:\.map)?$/;
const docsFile = /^docs\/[\w-]+\.md$/;

async function npm(args, cwd) {
    const [command, ...argv] = npmCli ? [process.execPath, npmCli, ...args] : ['npm', ...args];
    const { stdout } = await run(command, argv, { cwd, timeout: 180_000 });
    return stdout;
}

async function makeScratch() {
    const checkout = await realpath(root);
    const systemTemp = new Set([tmpdir(), ...(!windows ? ['/tmp', '/var/tmp'] : [])]);
    for (const candidate of systemTemp) {
        const path = await realpath(candidate).catch(() => undefined);
        if (!path) continue;
        const fromCheckout = relative(checkout, path);
        // Do not let Node resolve an omitted dependency from the checkout.
        if (isAbsolute(fromCheckout) || fromCheckout === '..' || fromCheckout.startsWith(`..${sep}`)) {
            return mkdtemp(join(path, 'whmcs-package-check-'));
        }
    }
    throw new Error('Set your temporary directory outside the checkout to run the smoke check.');
}

async function smoke(command, args, cwd) {
    const client = new Client({ name: 'whmcs-package-check', version: '1.0.0' });
    const transport = new StdioClientTransport({ command, args, cwd, env: smokeEnv });
    const options = { timeout: 15_000, signal: AbortSignal.timeout(20_000) };
    let protocolError;
    client.onerror = (error) => {
        protocolError ??= error;
    };

    try {
        await client.connect(transport, options);
        const server = client.getServerVersion();
        assert.equal(server?.name, manifest.name, 'stdio server name does not match package.json');
        assert.equal(server?.version, manifest.version, 'stdio server version does not match package.json');
        let cursor;
        let foundReadTool = false;
        const seen = new Set();
        do {
            assert.ok(!seen.has(cursor), 'tools/list repeated a pagination cursor');
            seen.add(cursor);
            const { tools, nextCursor } = await client.listTools(
                cursor === undefined ? undefined : { cursor },
                options
            );
            for (const { name, annotations } of tools) {
                assert.ok(
                    name !== 'whmcs_add_client' && annotations?.readOnlyHint === true,
                    `write tool exposed by default: ${name}`
                );
                foundReadTool ||= name === 'whmcs_get_clients';
            }
            cursor = nextCursor;
        } while (cursor !== undefined);
        assert.ok(foundReadTool, 'read tool missing');
    } finally {
        await client.close();
    }
    if (protocolError) throw protocolError;
}

async function checkCli(command, args, cwd) {
    const env = { PATH: process.env.PATH, ...smokeEnv, WHMCS_ALLOWED_ACTIONS: 'GetCurrencies' };
    const doctor = await run(command, [...args, '--doctor'], { cwd, env, timeout: 15000 });
    assert.equal(doctor.stdout, '');
    assert.match(doctor.stderr, /1 read, 0 writes/);
    assert.doesNotMatch(doctor.stderr, /package-check-id|package-check-secret|example.invalid/);
    const transport = new StdioClientTransport({
        command,
        args: [...args, '--discover', 'support'],
        cwd,
        env: {},
    });
    const client = new Client({ name: 'package-preview', version: '1' });
    try {
        await client.connect(transport);
        const { tools } = await client.listTools();
        assert.deepEqual(tools.map((t) => t.name).sort(), [
            'whmcs_get_client_details',
            'whmcs_get_client_products',
            'whmcs_get_ticket',
            'whmcs_get_tickets',
        ]);
        assert.ok(tools.every((t) => t.title && t.outputSchema?.type === 'object' && t.annotations.readOnlyHint));
        assert.match(client.getInstructions(), /Offline discovery only/);
        const denied = await client.callTool({ name: 'whmcs_get_tickets', arguments: { clientid: 71 } });
        assert.ok(denied.isError);
        assert.match(denied.content[0].text, /Offline discovery only/);
    } finally {
        await client.close();
    }
}

async function checkPackage(scratch, outputDir) {
    const [packed] = JSON.parse(
        await npm(
            [
                'pack',
                '--offline',
                '--json',
                '--no-ignore-scripts',
                '--no-foreground-scripts',
                '--pack-destination',
                scratch,
            ],
            root
        )
    );
    assert.equal(packed.name, manifest.name);
    assert.equal(packed.version, manifest.version);
    assert.equal(basename(packed.filename), packed.filename, 'unsafe npm pack filename');
    const archive = join(scratch, packed.filename);
    const paths = new Set(packed.files.map(({ path }) => path));
    for (const path of paths) {
        assert.ok(
            rootFiles.has(path) || compiledFile.test(path) || docsFile.test(path),
            `unexpected packed file: ${path}`
        );
        assert.ok(!/^dist\/(?:.*\/)?(?:test|.*\.test)\./.test(path), `test file shipped: ${path}`);
    }
    for (const path of [
        'package.json',
        'README.md',
        'LICENSE',
        'docs/API_REFERENCE.md',
        'docs/PROFILES.md',
        ...Object.values(manifest.bin),
    ]) {
        assert.ok(paths.has(path.replace(/^\.\//, '')), `missing packed file: ${path}`);
    }

    const consumer = join(scratch, 'consumer');
    await mkdir(consumer);

    // Use the cache warmed by `npm ci` and test the actual local tarball without registry access.
    const lock = JSON.parse(await readFile(join(root, 'package-lock.json'), 'utf8'));
    const tarball = `file:../${packed.filename}`;
    const consumerManifest = {
        name: 'whmcs-package-check',
        private: true,
        dependencies: { [manifest.name]: tarball },
    };
    const consumerLock = {
        name: consumerManifest.name,
        lockfileVersion: lock.lockfileVersion,
        requires: true,
        packages: {
            ...Object.fromEntries(
                Object.entries(lock.packages).filter(([path, metadata]) => path !== '' && !metadata.dev)
            ),
            '': consumerManifest,
            [`node_modules/${manifest.name}`]: {
                version: packed.version,
                resolved: tarball,
                integrity: packed.integrity,
                dependencies: manifest.dependencies,
                bin: manifest.bin,
                engines: manifest.engines,
            },
        },
    };
    await writeFile(join(consumer, 'package.json'), JSON.stringify(consumerManifest));
    await writeFile(join(consumer, 'package-lock.json'), JSON.stringify(consumerLock));
    await npm(['ci', '--offline', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund'], consumer);

    const modules = join(consumer, 'node_modules');
    const bin = join(modules, '.bin', manifest.name);
    for (const name of Object.keys(manifest.bin)) {
        await access(join(modules, '.bin', windows ? `${name}.cmd` : name), constants.X_OK);
    }
    // POSIX runs the npm-installed executable. Windows .cmd shims need a shell, so run the same target directly.
    const command = windows ? process.execPath : bin;
    const args = windows ? [join(modules, manifest.name, manifest.bin[manifest.name])] : [];
    await smoke(command, args, consumer);
    await checkCli(command, args, consumer);

    if (outputDir) {
        await mkdir(outputDir, { recursive: true });
        await copyFile(archive, join(outputDir, packed.filename), constants.COPYFILE_EXCL);
    }
    console.log(
        `Verified ${packed.filename}: installed CLI, doctor, inert preview, stdio handshake and default read-only tools.`
    );
}

const {
    values: { docker, 'output-dir': outputDir },
} = parseArgs({
    options: { docker: { type: 'string' }, 'output-dir': { type: 'string' } },
});
assert.ok(!(docker !== undefined && outputDir !== undefined), 'Use either --docker or --output-dir, not both');
assert.notEqual(docker, '', '--docker requires a local image name');
assert.notEqual(outputDir, '', '--output-dir requires a directory');

const scratch = await makeScratch();
try {
    if (docker !== undefined) {
        await smoke(
            'docker',
            [
                'run',
                '--pull=never',
                '--network',
                'none',
                '--rm',
                '--init',
                '--read-only',
                '-i',
                ...Object.keys(smokeEnv).flatMap((key) => ['--env', key]),
                '--',
                docker,
            ],
            scratch
        );
        console.log(`Verified ${docker}: network-disabled stdio handshake and default read-only tools.`);
    } else {
        await checkPackage(scratch, outputDir === undefined ? undefined : resolve(outputDir));
    }
} catch (error) {
    if (error.stderr) console.error(error.stderr);
    throw error;
} finally {
    await rm(scratch, { recursive: true, force: true });
}
