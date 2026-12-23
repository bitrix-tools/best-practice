const { readdirSync, readFileSync } = require('node:fs');
const path = require('node:path');

const checkout = path.join(__dirname, '..');

function readSkills() {
  const skills = path.join(checkout, 'skills');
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

module.exports = { readSkills };
