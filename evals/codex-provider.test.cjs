const assert = require('node:assert/strict');
const { mkdir, mkdtemp, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const path = require('node:path');
const test = require('node:test');
const CodexProvider = require('./codex-provider.cjs');

const fakeCodex = `#!/usr/bin/env node
const assert = require('node:assert/strict');
const { existsSync, readFileSync, readlinkSync } = require('node:fs');
const path = require('node:path');

const cwd = process.cwd();
const { HOME, CODEX_HOME, ROUTING_TEST_PROFILE, OPENAI_API_KEY } = process.env;
assert.ok(path.relative(cwd, HOME).startsWith('..'));
assert.ok(path.relative(cwd, CODEX_HOME).startsWith('..'));
assert.ok(!existsSync(path.join(HOME, '.agents', 'skills')));
assert.ok(!existsSync(path.join(CODEX_HOME, 'skills')));
if (OPENAI_API_KEY) {
  assert.ok(!existsSync(path.join(CODEX_HOME, 'auth.json')));
} else {
  for (const file of ['auth.json', 'auth.lock']) {
    assert.equal(readlinkSync(path.join(CODEX_HOME, file)), path.join(ROUTING_TEST_PROFILE, file));
  }
}
const file = '.agents/skills/bitrix-best-practice-core/rules/loader.md';
const item = {
  type: 'command_execution',
  command: 'cat ' + file,
  status: 'completed',
  exit_code: 0,
  aggregated_output: readFileSync(file, 'utf8'),
};
console.log(JSON.stringify({ type: 'item.completed', item }));
console.log(JSON.stringify({ type: 'turn.completed' }));
`;

test('Codex sees only the checkout skills and can use existing file auth or an API key', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'bitrix-routing-test-'));
  const originalEnv = process.env;
  try {
    const home = path.join(root, 'home');
    const profile = path.join(root, 'profile');
    const bin = path.join(root, 'bin');
    const skillName = 'bitrix-best-practice-core';
    const globalSkills = [
      path.join(home, '.agents', 'skills', skillName),
      path.join(profile, 'skills', skillName),
    ];
    await Promise.all([bin, ...globalSkills].map((folder) => mkdir(folder, { recursive: true })));
    await Promise.all(globalSkills.map((folder) => (
      writeFile(path.join(folder, 'SKILL.md'), 'Duplicate skill from outside the checkout.')
    )));
    await writeFile(path.join(bin, 'codex'), fakeCodex, { mode: 0o700 });
    const auth = path.join(profile, 'auth.json');
    await writeFile(auth, '{}', { mode: 0o600 });
    process.env = {
      ...originalEnv,
      HOME: home,
      CODEX_HOME: profile,
      PATH: [bin, originalEnv.PATH].join(path.delimiter),
      ROUTING_TEST_PROFILE: profile,
    };
    delete process.env.OPENAI_API_KEY;

    const provider = new CodexProvider();
    const expected = { output: { readFiles: ['skills/bitrix-best-practice-core/rules/loader.md'] } };
    assert.deepEqual(await provider.callApi('file auth'), expected);
    await rm(auth);
    assert.match((await provider.callApi('missing auth')).error, /codex login/);
    process.env.OPENAI_API_KEY = 'test-fixture';
    assert.deepEqual(await provider.callApi('API key'), expected);
  } finally {
    process.env = originalEnv;
    await rm(root, { recursive: true, force: true });
  }
});
