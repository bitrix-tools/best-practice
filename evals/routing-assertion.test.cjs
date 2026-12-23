const assert = require('node:assert/strict');
const { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { parse } = require('yaml');

const configPath = path.join(__dirname, 'promptfooconfig.yaml');
const config = parse(readFileSync(configPath, 'utf8'));
const evaluate = new Function('output', 'context', 'process', config.defaultTest.assert[0].value);

const name = 'bitrix-best-practice-core';
const index = `skills/${name}/SKILL.md`;
const loader = `skills/${name}/rules/loader.md`;
const cache = `skills/${name}/rules/cache.md`;
const loaderLine = '- Call the module loader before accessing its classes.';
const cacheLine = '- Invalidate derived data after the catalogue changes.';
const routerLine = '- Read the module loader rule when choosing a dependency.';
const commonLine = '- Take the repository requirements into account.';

function assertRouting(t, metadata, ...items) {
  const cwd = mkdtempSync(path.join(tmpdir(), 'bitrix-routing-assertion-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  mkdirSync(path.join(cwd, '.agents', path.dirname(loader)), { recursive: true });
  for (const [file, body] of [[index, routerLine], [loader, loaderLine], [cache, cacheLine]]) {
    writeFileSync(path.join(cwd, '.agents', file), `# Skill or rule\n${body}\n${commonLine}`);
  }
  return evaluate(loaderLine, {
    providerResponse: { metadata: { codexAppServer: { cwd, items } } },
    test: { metadata },
  }, { getBuiltinModule: process.getBuiltinModule, env: { ROUTING_CONFIG: configPath } });
}

function command(aggregatedOutput, overrides = {}) {
  return {
    type: 'commandExecution',
    status: 'completed',
    exitCode: 0,
    command: 'cat rules/loader.md',
    aggregatedOutput,
    ...overrides,
  };
}

test('counts successful reads of skill and rule contents including fragments and batches', (t) => {
  const result = assertRouting(t, { required: [index, loader, cache], forbidden: [] },
    command(`# Skill\n${routerLine}`, { command: 'cat SKILL.md' }),
    command(`    12\t${loaderLine}\n... output truncated ...`, { command: 'nl -ba rules/loader.md' }),
    command(`rules/cache.md:23:${cacheLine}\n${loaderLine}`, {
      command: 'rg -il something rules | xargs cat',
    }),
  );
  assert.equal(result.pass, true, result.reason);
});

test('ignores path listings, shared text, quoted content, unsuccessful commands and agent messages', (t) => {
  const result = assertRouting(t, { required: [], forbidden: '*' },
    command(`${loader}\n${cache}`, { command: 'ls rules' }),
    command(`# Loader\n${commonLine}`),
    command(loaderLine, { exitCode: 1 }),
    command(loaderLine, { status: 'inProgress' }),
    command(loaderLine, { type: 'agentMessage' }),
    command(loaderLine, { command: `printf '%s' '${loaderLine}'` }),
  );
  assert.equal(result.pass, true, result.reason);
});

test('reports missing and forbidden files', (t) => {
  const result = assertRouting(t, { required: [loader], forbidden: [cache] }, command(cacheLine));
  assert.equal(result.pass, false);
  assert.ok(result.reason.includes(loader));
  assert.ok(result.reason.includes(cache));
});

test('an unrelated scenario rejects even a skill index read', (t) => {
  const result = assertRouting(t, { required: [], forbidden: '*' }, command(routerLine));
  assert.equal(result.pass, false);
  assert.ok(result.reason.includes(index));
});
