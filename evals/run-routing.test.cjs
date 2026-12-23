const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { parse } = require('yaml');

const fakePromptfoo = `#!/usr/bin/env node
const assert = require('node:assert/strict');
const { existsSync, readFileSync, readlinkSync, realpathSync } = require('node:fs');
const path = require('node:path');

const {
  ROUTING_CONFIG, ROUTING_HOME, ROUTING_CODEX_HOME, ROUTING_WORKSPACE, ROUTING_TEST_PROFILE,
  ROUTING_TEST_CWD,
} = process.env;
assert.equal(process.cwd(), realpathSync(ROUTING_WORKSPACE));
assert.ok(!existsSync('.codex/config.toml'));
assert.equal(process.env.OPENAI_API_KEY, undefined);
assert.equal(process.env.CODEX_API_KEY, undefined);
assert.ok(!existsSync(path.join(ROUTING_HOME, '.agents', 'skills')));
assert.ok(!existsSync(path.join(ROUTING_CODEX_HOME, 'skills')));
for (const file of ['auth.json', 'auth.lock']) {
  assert.equal(readlinkSync(path.join(ROUTING_CODEX_HOME, file)), path.join(ROUTING_TEST_PROFILE, file));
}
const local = '.agents/skills/bitrix-best-practice-core/SKILL.md';
assert.equal(
  readFileSync(path.join(ROUTING_WORKSPACE, local), 'utf8'),
  readFileSync(path.resolve(path.dirname(ROUTING_CONFIG), '../skills/bitrix-best-practice-core/SKILL.md'), 'utf8'),
);
const outputDir = realpathSync(ROUTING_TEST_CWD);
assert.deepEqual(process.argv.slice(2), [
  'eval', '-c', ROUTING_CONFIG, '--no-cache',
  '--output', path.join(outputDir, 'first.json'), path.join(outputDir, 'second.yaml'),
  '--output', path.join(outputDir, '-report.json'), path.join(outputDir, 'another.json'),
  '-o', path.join(outputDir, '-short.json'),
  '--output=' + path.join(outputDir, 'long-equals.json'),
  '--output=' + path.join(outputDir, 'short-equals.json'),
  '--filter-pattern', '^core-loader$',
]);
console.log(ROUTING_WORKSPACE);
`;

test('isolates checkout skills, links file auth and cleans up the workspace', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'bitrix-routing-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const home = path.join(root, 'home');
  const profile = path.join(root, 'profile');
  const bin = path.join(root, 'bin');
  const cwd = path.join(root, 'checkout');
  mkdirSync(path.join(cwd, '.codex'), { recursive: true });
  writeFileSync(path.join(cwd, '.codex', 'config.toml'), 'fixture = true\n');
  const skillName = 'bitrix-best-practice-core';
  for (const directory of [path.join(home, '.agents', 'skills'), path.join(profile, 'skills')]) {
    const duplicate = path.join(directory, skillName);
    mkdirSync(duplicate, { recursive: true });
    writeFileSync(path.join(duplicate, 'SKILL.md'), 'Duplicate skill from outside the checkout.');
  }
  mkdirSync(bin);
  writeFileSync(path.join(bin, 'promptfoo'), fakePromptfoo, { mode: 0o700 });
  const auth = path.join(profile, 'auth.json');
  writeFileSync(auth, '{}', { mode: 0o600 });

  const env = {
    ...process.env,
    HOME: home,
    CODEX_HOME: profile,
    PATH: [bin, process.env.PATH].join(path.delimiter),
    OPENAI_API_KEY: 'test-fixture',
    CODEX_API_KEY: 'test-fixture',
    ROUTING_TEST_PROFILE: profile,
    ROUTING_TEST_CWD: cwd,
  };
  const run = () => spawnSync(process.execPath, [
    path.join(__dirname, 'run-routing.cjs'),
    '--output', 'first.json', 'second.yaml',
    '--output', '-report.json', 'another.json', '-o', '-short.json',
    '--output=long-equals.json', '-o=short-equals.json', '--filter-pattern', '^core-loader$',
  ], { cwd, env, encoding: 'utf8' });
  const result = run();
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /bitrix-routing-/);
  assert.ok(!existsSync(result.stdout.trim()));

  rmSync(auth);
  const missing = run();
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /codex login/);
});

test('native provider masks both ambient API keys and configures independent read-only sessions', () => {
  const { providers: [provider] } = parse(readFileSync(path.join(__dirname, 'promptfooconfig.yaml'), 'utf8'));
  assert.equal(provider.id, 'openai:codex-app-server');
  assert.deepEqual(provider.env, { OPENAI_API_KEY: '', CODEX_API_KEY: '' });
  assert.equal(provider.config.cli_config.forced_login_method, 'chatgpt');
  assert.equal(provider.config.cli_config.cli_auth_credentials_store, 'file');
  assert.equal(provider.config.sandbox_mode, 'read-only');
  assert.equal(provider.config.ephemeral, true);
  assert.equal(provider.config.persist_threads, false);
});
