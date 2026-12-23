const { execFile } = require('node:child_process');
const { cp, mkdir, mkdtemp, rm, stat, symlink } = require('node:fs/promises');
const { homedir, tmpdir } = require('node:os');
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
    const root = await mkdtemp(path.join(tmpdir(), 'bitrix-routing-'));
    try {
      const workspace = path.join(root, 'workspace');
      const home = path.join(root, 'home');
      const codexHome = path.join(home, '.codex');
      const userCodexHome = path.resolve(process.env.CODEX_HOME || path.join(homedir(), '.codex'));
      const authFile = path.join(userCodexHome, 'auth.json');
      const localSkills = path.join(workspace, '.agents', 'skills');
      await Promise.all([
        mkdir(localSkills, { recursive: true }),
        mkdir(codexHome, { recursive: true }),
      ]);
      const auth = await stat(authFile).catch((error) => {
        if (error.code !== 'ENOENT') {
          throw error;
        }
      });
      if (auth?.isFile()) {
        // Keep a single credential and share Codex's file-store lock with the original profile.
        await Promise.all([
          symlink(authFile, path.join(codexHome, 'auth.json')),
          symlink(path.join(userCodexHome, 'auth.lock'), path.join(codexHome, 'auth.lock')),
        ]);
      } else if (!process.env.OPENAI_API_KEY) {
        throw new Error('Включи файловое хранилище авторизации Codex CLI и выполни codex login.');
      }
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
        env: { ...process.env, HOME: home, CODEX_HOME: codexHome },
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
      await rm(root, { recursive: true, force: true });
    }
  }
};
