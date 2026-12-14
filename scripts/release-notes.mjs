import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
const read = (file) => readFileSync(new URL('../' + file, import.meta.url), 'utf8');
const { version, repository } = JSON.parse(read('package.json'));
const repo = repository.url.replace(/^git\+/, '').replace(/\.git$/, '');
const tag = 'v' + version;
if (process.env.GITHUB_REF_TYPE === 'tag') assert.equal(process.env.GITHUB_REF_NAME, tag);
const changelog = read('CHANGELOG.md');
const sections = changelog.split(/^## /m).filter((section) => section.startsWith(`[${version}] - `));
assert.equal(sections.length, 1, 'Expected exactly one dated changelog section matching package.json');
const body = sections[0]
    .split('\n')
    .slice(1)
    .join('\n')
    .trim()
    .replace(/\]\((docs\/[^)]+)\)/g, `](${repo}/blob/${tag}/$1)`);
const compare = changelog
    .split('\n')
    .find((line) => line.startsWith(`[${version}]: `))
    ?.split(' ')[1];
assert.ok(compare && body.length > 100, 'Missing changelog content or comparison URL');
console.log(`**[Installation](${repo}/blob/${tag}/README.md) · [Migration](${repo}/blob/${tag}/docs/MIGRATION.md) · [Validation](${repo}/blob/${tag}/docs/VALIDATION.md)**

Download the two assets below into the same directory, then run:

\`\`\`sh
sha256sum -c SHA256SUMS
npm install --global ./whmcs-mcp-server-${version}.tgz
\`\`\`

Container: \`ghcr.io/scarecr0w12/whmcs-mcp-tool:${version}\` (linux/amd64 and linux/arm64).

${body}

[Full comparison](${compare})`);
