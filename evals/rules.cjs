const { readdirSync, readFileSync } = require('node:fs');
const path = require('node:path');

const checkout = path.join(__dirname, '..');

function readSkills(skills = path.join(checkout, 'skills')) {
  return readdirSync(skills, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map(({ name }) => {
      const directory = path.join(skills, name);
      const index = readFileSync(path.join(directory, 'SKILL.md'), 'utf8');
      const rules = readdirSync(path.join(directory, 'rules'), { withFileTypes: true })
        .filter((entry) => entry.isFile() && entry.name.endsWith('.md'))
        .map((entry) => ({
          file: `skills/${name}/rules/${entry.name}`,
          content: readFileSync(path.join(directory, 'rules', entry.name), 'utf8'),
        }));
      return { name, directory, index, rules };
    });
}

function normalize(line) {
  return line
    // Allow numbered lines and matches prefixed by rg/grep.
    .replace(/^(?:[^:]*\.md[:-])?(?:\d+[:-])/, '')
    .replace(/^(?:\S+\.md:)/, '')
    .trim()
    .replace(/^\d+\t/, '')
    .trim();
}

function readObservedFiles(cwd, items) {
  const lines = new Map();
  for (const { name, index, rules } of readSkills(path.join(cwd, '.agents', 'skills'))) {
    const skill = { file: `skills/${name}/SKILL.md`, content: index };
    for (const { file, content } of [skill, ...rules]) {
      for (const line of content.split('\n').map(normalize)) {
        // A line shared by multiple files cannot identify which one was read.
        if (line.length >= 24 && !line.startsWith('#') && !line.startsWith('`')) {
          lines.set(line, !lines.has(line) || lines.get(line) === file ? file : null);
        }
      }
    }
  }

  const read = new Set();
  for (const item of items) {
    // A later command can fail after cat or head has already printed the rule.
    if (
      item.type !== 'commandExecution'
      || !['completed', 'failed'].includes(item.status)
      || typeof item.aggregatedOutput !== 'string'
    ) {
      continue;
    }
    for (const line of item.aggregatedOutput.split('\n').map(normalize)) {
      const file = lines.get(line);
      if (file && !item.command?.includes(line)) {
        read.add(file);
      }
    }
  }
  return read;
}

module.exports = { readObservedFiles, readSkills };
