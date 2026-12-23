function normalize(line) {
  return line
    // Support numbered lines from nl/cat and matches prefixed by rg/grep.
    .replace(/^(?:[^:]*\.md[:-])?(?:\d+[:-])/, '')
    .replace(/^(?:\S+\.md:)/, '')
    .trim()
    .replace(/^\d+\t/, '')
    .trim();
}

function createContentIndex(skills) {
  const lines = new Map();
  for (const { name, index, rules } of skills) {
    const skill = { file: `skills/${name}/SKILL.md`, content: index };
    for (const { file, content } of [skill, ...rules]) {
      for (const line of content.split('\n').map(normalize)) {
        // Headings, markdown fences, and generic short snippets do not establish a read.
        if (line.length >= 24 && !line.startsWith('#') && !line.startsWith('`')) {
          if (!lines.has(line)) {
            lines.set(line, file);
          } else if (lines.get(line) !== file) {
            lines.set(line, null);
          }
        }
      }
    }
  }
  return lines;
}

function readTrace(jsonl, contentIndex) {
  const readFiles = new Set();
  let turnCompleted = false;
  for (const line of jsonl.split('\n').filter((line) => line.trim())) {
    const event = JSON.parse(line);
    if (event.type === 'turn.completed') {
      turnCompleted = true;
    }
    const item = event.item;
    if (
      event.type !== 'item.completed'
      || item?.type !== 'command_execution'
      || item.status !== 'completed'
      || item.exit_code !== 0
      || typeof item.aggregated_output !== 'string'
    ) {
      continue;
    }
    for (const outputLine of item.aggregated_output.split('\n')) {
      const content = normalize(outputLine);
      const file = contentIndex.get(content);
      if (file && !item.command?.includes(content)) {
        readFiles.add(file);
      }
    }
  }
  if (!turnCompleted) {
    throw new Error('В JSONL Codex CLI отсутствует событие turn.completed.');
  }
  return [...readFiles].sort();
}

module.exports = { createContentIndex, readTrace };
