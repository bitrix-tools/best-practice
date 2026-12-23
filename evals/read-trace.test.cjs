const assert = require('node:assert/strict');
const test = require('node:test');
const assertRouting = require('./assert-routing.cjs');
const { createContentIndex, readTrace } = require('./read-trace.cjs');

const name = 'bitrix-best-practice-core';
const index = `skills/${name}/SKILL.md`;
const loader = `skills/${name}/rules/loader.md`;
const cache = `skills/${name}/rules/cache.md`;
const loaderLine = '- Call the module loader before accessing its classes.';
const cacheLine = '- Invalidate derived data after the catalogue changes.';
const routerLine = '- Read the module loader rule when choosing a dependency.';
const commonLine = '- Take the repository requirements into account.';
const contentIndex = createContentIndex([{
  name,
  index: `# Skill\n${routerLine}\n${commonLine}`,
  rules: [
    { file: loader, content: `# Loader\n${loaderLine}\n${commonLine}` },
    { file: cache, content: `# Cache\n${cacheLine}\n${commonLine}` },
  ],
}]);

function command(output, overrides = {}) {
  return {
    type: 'item.completed',
    item: {
      type: 'command_execution',
      status: 'completed',
      exit_code: 0,
      command: 'cat rules/loader.md',
      aggregated_output: output,
      ...overrides,
    },
  };
}

function trace(...events) {
  return [...events, { type: 'turn.completed' }].map(JSON.stringify).join('\n');
}

test('counts successful reads of skill and rule contents including fragments and batches', () => {
  const jsonl = trace(
    command(`# Skill\n${routerLine}`, { command: 'cat SKILL.md' }),
    command(`    12\t${loaderLine}\n... output truncated ...`, { command: 'nl -ba rules/loader.md' }),
    command(`rules/cache.md:23:${cacheLine}\n${loaderLine}`, {
      command: 'rg -il something rules | xargs cat',
    }),
  );
  assert.deepEqual(readTrace(jsonl, contentIndex), [index, cache, loader]);
});

test('ignores path listings, shared text, quoted content, and unsuccessful commands', () => {
  const jsonl = trace(
    command(`${loader}\n${cache}`, { command: 'rg -l something rules' }),
    command(`# Loader\n${commonLine}`),
    command(loaderLine, { exit_code: 1 }),
    command(loaderLine, { status: 'failed' }),
    command(loaderLine, { type: 'agent_message' }),
    { ...command(loaderLine), type: 'item.started' },
    command(loaderLine, { command: `printf '%s' '${loaderLine}'` }),
  );
  assert.deepEqual(readTrace(jsonl, contentIndex), []);
});

test('rejects a broken or incomplete JSONL stream', () => {
  assert.throws(() => readTrace('not JSON', contentIndex), SyntaxError);
  assert.throws(() => readTrace(JSON.stringify(command(loaderLine)), contentIndex), /turn.completed/);
});

test('assertion reports missing and forbidden files', () => {
  const result = assertRouting({ readFiles: [cache] }, {
    test: { metadata: { required: [loader], forbidden: [cache] } },
  });
  assert.equal(result.pass, false);
  assert.ok(result.reason.includes(loader));
  assert.ok(result.reason.includes(cache));
});

test('an unrelated scenario rejects even a skill index read', () => {
  const metadata = { required: [], forbidden: '*' };
  assert.equal(assertRouting({ readFiles: [] }, { test: { metadata } }).pass, true);
  assert.equal(assertRouting({ readFiles: [index] }, { test: { metadata } }).pass, false);
});
