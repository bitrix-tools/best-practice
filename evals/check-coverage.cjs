const { globSync, readFileSync } = require('node:fs');
const path = require('node:path');
const { parse } = require('yaml');
const { readSkills } = require('./rules.cjs');

const skills = readSkills();
const knownRules = new Set(skills.flatMap(({ rules }) => rules.map(({ file }) => file)));
const knownFiles = new Set([
  ...knownRules,
  ...skills.map(({ name }) => `skills/${name}/SKILL.md`),
]);

function readYaml(file) {
  return parse(readFileSync(path.join(__dirname, file), 'utf8'));
}

const covered = new Set();
const descriptions = new Set();
for (const pattern of readYaml('promptfooconfig.yaml').tests) {
  const files = globSync(pattern.replace(/^file:\/\//, ''), { cwd: __dirname });
  if (files.length === 0) {
    throw new Error(`По шаблону ${pattern} нет сценариев.`);
  }
  for (const file of files) {
    for (const { description, vars, metadata } of readYaml(file)) {
      if (!description?.trim() || !vars?.task?.trim() || descriptions.has(description)) {
        throw new Error(`${file}: нужен уникальный description и непустой vars.task.`);
      }
      descriptions.add(description);
      const { required, forbidden = [] } = metadata ?? {};
      if (!Array.isArray(required) || (!Array.isArray(forbidden) && forbidden !== '*')) {
        throw new Error(`${description}: проверь списки required и forbidden.`);
      }
      const excluded = forbidden === '*' ? [...knownFiles] : forbidden;
      for (const entry of [...required, ...excluded]) {
        if (!knownFiles.has(entry)) {
          throw new Error(`${description}: неизвестный файл ${entry}.`);
        }
      }
      for (const entry of required) {
        if (excluded.includes(entry)) {
          throw new Error(`${description}: ${entry} одновременно обязателен и запрещён.`);
        }
        if (knownRules.has(entry)) {
          covered.add(entry);
        }
      }
    }
  }
}

const missing = [...knownRules].filter((file) => !covered.has(file));
if (missing.length) {
  throw new Error(`Добавь обязательные правила в сценарии:\n${missing.join('\n')}`);
}
console.log(`Проверено сценариев: ${descriptions.size}. Покрыто правил: ${covered.size}.`);
