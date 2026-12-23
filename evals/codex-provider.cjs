const { execFile } = require('node:child_process');
const { cp, mkdir, mkdtemp, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { promisify } = require('node:util');
const { readSkills } = require('./rules.cjs');
const { createContentIndex, readTrace } = require('./read-trace.cjs');

const run = promisify(execFile);

module.exports = class CodexProvider {
  constructor() {
    this.skills = readSkills();
    this.contentIndex = createContentIndex(this.skills);
  }

  id() {
    return 'codex-cli:routing';
  }

  async callApi(prompt) {
    const workspace = await mkdtemp(path.join(tmpdir(), 'bitrix-routing-'));
    try {
      const localSkills = path.join(workspace, '.agents', 'skills');
      await mkdir(localSkills, { recursive: true });
      await Promise.all(this.skills.map(({ name, directory }) => (
        cp(directory, path.join(localSkills, name), { recursive: true })
      )));
      const args = [
        'exec', '--ephemeral', '--ignore-user-config', '--ignore-rules',
        '--disable', 'plugins', '--disable', 'hooks',
        '-c', 'approval_policy="never"',
        '--sandbox', 'read-only', '--skip-git-repo-check', '--json', '--', prompt,
      ];
      const execution = run('codex', args, {
        cwd: workspace,
        encoding: 'utf8',
        timeout: 180_000,
        maxBuffer: 8 * 1024 * 1024,
      });
      execution.child.stdin.end();
      const { stdout } = await execution;
      return { output: { readFiles: readTrace(stdout, this.contentIndex) } };
    } catch (error) {
      // execFile embeds the command and full prompt in its default error.
      const detail = error.stderr?.trim().slice(-1200);
      return { error: detail || String(error.code ?? error.signal ?? error.message) };
    } finally {
      await rm(workspace, { recursive: true, force: true });
    }
  }
};
