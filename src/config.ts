import { readFileSync } from 'node:fs';
import { createPublicKey, type KeyObject } from 'node:crypto';
import { isAbsolute } from 'node:path';
import { z } from 'zod';
import { UserError, type Context } from './types.js';
import { adminEndpoint, loadTestScope } from './security/test-scope.js';
import { validateTestProfile } from './security/test-profile.js';
import { parseClientIds } from './security/accounts.js';

export type Credentials = { identifier: string; secret: string; accesskey?: string };
export interface Config extends Pick<Context, 'compliance' | 'dateFormat' | 'timezone'> {
    profile: string;
    endpoint: string;
    read: Credentials;
    write?: Credentials;
    allowed?: Set<string>;
    clientIds?: ReadonlySet<number>;
    testAccountWrites?: boolean;
    testScope?: ReadonlySet<number>;
    testReuseCredential?: boolean;
    sensitive: Set<string>;
    writes: Set<string>;
    approval?: { directory: string; publicKey: KeyObject };
    timeout: number;
    responseBytes: number;
    audit: boolean;
    servicePasswordFile?: string;
}

export function profileEnvironment(source: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
    const profile = source.WHMCS_PROFILE;
    if (profile === undefined) return source;
    if (!/^[A-Z][A-Z0-9]{0,29}$/.test(profile)) throw new UserError('Invalid WHMCS_PROFILE.');
    const prefix = `WHMCS_${profile}_`;
    // No fallback to the default account or to another installation's access policy.
    return {
        ...Object.fromEntries(
            Object.entries(source)
                .filter(([k]) => k.startsWith(prefix))
                .map(([k, v]) => ['WHMCS_' + k.slice(prefix.length), v])
        ),
        WHMCS_PROFILE: profile,
    };
}

function set(s?: string) {
    const values =
        s
            ?.split(',')
            .map((x) => x.trim())
            .filter(Boolean) ?? [];
    if (values.some((x) => !/^[A-Z][A-Za-z0-9]+$/.test(x)))
        throw new UserError('Use exact, comma-separated action names; wildcards are not supported.');
    return new Set(values);
}
function setting<T>(key: string, parse: () => T): T {
    try {
        return parse();
    } catch {
        throw new UserError(
            `Missing or invalid ${key}. Check the active profile and the working directory of the MCP client.`
        );
    }
}
function required(env: NodeJS.ProcessEnv, key: string) {
    return setting(key, () => z.string().trim().min(1).parse(env[key]));
}
const bool = z.enum(['true', 'false']);
export function configuration(env: NodeJS.ProcessEnv): Config {
    const clientIds = parseClientIds(env.WHMCS_ALLOWED_CLIENT_IDS);
    const testAccountWrites =
        setting('WHMCS_TEST_ACCOUNT_WRITES', () => bool.parse(env.WHMCS_TEST_ACCOUNT_WRITES ?? 'false')) ===
        'true';
    const testReuseCredential =
        setting('WHMCS_TEST_REUSE_API_CREDENTIAL', () =>
            bool.parse(env.WHMCS_TEST_REUSE_API_CREDENTIAL ?? 'false')
        ) === 'true';
    if (
        testReuseCredential &&
        (!testAccountWrites || env.WHMCS_WRITE_IDENTIFIER !== undefined || env.WHMCS_WRITE_SECRET !== undefined)
    ) {
        throw new UserError(
            'Existing API credentials can only be reused by the signed test-account profile without an additional writer pair.'
        );
    }
    if (
        testAccountWrites &&
        (env.WHMCS_READ_ONLY !== 'false' ||
            env.WHMCS_REST_ENABLED === 'true' ||
            !clientIds?.size ||
            clientIds.size > 2)
    ) {
        throw new UserError(
            'Test writes require explicit admin write mode and one or two operator-approved test client IDs.'
        );
    }
    if (
        clientIds &&
        !testAccountWrites &&
        (env.WHMCS_READ_ONLY === 'false' || env.WHMCS_REST_ENABLED === 'true')
    ) {
        throw new UserError('Client-restricted mode is read-only and cannot share a customer REST session.');
    }
    const endpoint = setting('WHMCS_API_URL', () => adminEndpoint(required(env, 'WHMCS_API_URL')));
    const read = {
        identifier: required(env, 'WHMCS_API_IDENTIFIER'),
        secret: required(env, 'WHMCS_API_SECRET'),
        accesskey: env.WHMCS_ACCESS_KEY || undefined,
    };
    const config: Config = {
        profile: env.WHMCS_PROFILE ?? 'default',
        endpoint,
        clientIds,
        testAccountWrites,
        testReuseCredential,
        read,
        allowed: env.WHMCS_ALLOWED_ACTIONS === undefined ? undefined : set(env.WHMCS_ALLOWED_ACTIONS),
        sensitive: set(env.WHMCS_SENSITIVE_ACTIONS),
        writes: set(env.WHMCS_WRITE_ACTIONS),
        timeout: setting('WHMCS_TIMEOUT_MS', () =>
            z.coerce
                .number()
                .int()
                .min(500)
                .max(60000)
                .parse(env.WHMCS_TIMEOUT_MS ?? 15000)
        ),
        responseBytes: setting('WHMCS_MAX_RESPONSE_BYTES', () =>
            z.coerce
                .number()
                .int()
                .min(4096)
                .max(16777216)
                .parse(env.WHMCS_MAX_RESPONSE_BYTES ?? 2097152)
        ),
        dateFormat: setting('WHMCS_DATE_FORMAT', () =>
            z.enum(['DD/MM/YYYY', 'MM/DD/YYYY', 'YYYY-MM-DD']).parse(env.WHMCS_DATE_FORMAT ?? 'DD/MM/YYYY')
        ),
        compliance: setting('WHMCS_COMPLIANCE', () =>
            z.enum(['full', 'editable', 'editable-no-notes']).parse(env.WHMCS_COMPLIANCE ?? 'full')
        ),
        timezone: env.WHMCS_TIMEZONE ?? 'UTC',
        audit: setting('WHMCS_AUDIT', () => bool.parse(env.WHMCS_AUDIT ?? 'true')) === 'true',
    };
    setting('WHMCS_TIMEZONE', () => new Intl.DateTimeFormat('en-US', { timeZone: config.timezone }));
    if (setting('WHMCS_READ_ONLY', () => bool.parse(env.WHMCS_READ_ONLY ?? 'true')) === 'false') {
        if (!config.writes.size) throw new UserError('An explicit WHMCS_WRITE_ACTIONS list is required.');
        const write = testReuseCredential
            ? read
            : {
                  identifier: required(env, 'WHMCS_WRITE_IDENTIFIER'),
                  secret: required(env, 'WHMCS_WRITE_SECRET'),
                  accesskey: read.accesskey,
              };
        if (!testReuseCredential && (write.identifier === read.identifier || write.secret === read.secret))
            throw new UserError('Use separate credentials for writes.');
        const directory = required(env, 'WHMCS_APPROVAL_DIR');
        const keyFile = required(env, 'WHMCS_APPROVAL_PUBLIC_KEY_FILE');
        if (!isAbsolute(directory) || !isAbsolute(keyFile)) throw new UserError('Use absolute approval paths.');
        const pem = setting('WHMCS_APPROVAL_PUBLIC_KEY_FILE', () => readFileSync(keyFile, 'utf8').trim());
        if (!/^-----BEGIN PUBLIC KEY-----[A-Za-z0-9+/=\s]+-----END PUBLIC KEY-----$/.test(pem)) {
            throw new UserError('The server requires the public verification key only, never a signing key.');
        }
        const publicKey = setting('WHMCS_APPROVAL_PUBLIC_KEY_FILE', () => createPublicKey(pem));
        if (publicKey.asymmetricKeyType !== 'ed25519') throw new UserError('An Ed25519 approval key is required.');
        if (testAccountWrites) config.testScope = loadTestScope(keyFile, publicKey, endpoint);
        config.approval = { directory, publicKey };
        config.write = write;
        config.servicePasswordFile = env.WHMCS_SERVICE_PASSWORD_FILE;
    }
    validateTestProfile(config);
    return config;
}
