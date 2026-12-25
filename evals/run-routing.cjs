const { spawnSync } = require('node:child_process');
const { cpSync, mkdirSync, mkdtempSync, rmSync, statSync, symlinkSync, writeFileSync } = require('node:fs');
const { homedir, tmpdir } = require('node:os');
const path = require('node:path');
const { readSkills } = require('./rules.cjs');

const profile = path.resolve(process.env.CODEX_HOME || path.join(homedir(), '.codex'));
const auth = path.join(profile, 'auth.json');
if (!statSync(auth, { throwIfNoEntry: false })?.isFile()) {
  console.error('Включи файловое хранилище авторизации Codex CLI и выполни codex login.');
  process.exitCode = 1;
} else {
  const root = mkdtempSync(path.resolve(tmpdir(), 'bitrix-routing-'));
  try {
    const home = path.join(root, 'home');
    const codexHome = path.join(home, '.codex');
    const workspace = path.join(root, 'workspace');
    const skills = path.join(workspace, '.agents', 'skills');
    mkdirSync(codexHome, { recursive: true });
    mkdirSync(skills, { recursive: true });
    // Share Codex's credential and its file lock with the original profile.
    for (const file of ['auth.json', 'auth.lock']) {
      symlinkSync(path.join(profile, file), path.join(codexHome, file));
    }
    for (const { name, directory } of readSkills()) {
      cpSync(directory, path.join(skills, name), { recursive: true });
    }
    const codexLauncher = path.join(root, 'launch-codex');
    writeFileSync(codexLauncher, `#!/bin/sh
case "$ROUTING_WORKSPACE" in
  /*) cd "$ROUTING_WORKSPACE" || exit 1 ;;
  *) exit 1 ;;
esac
exec codex "$@"
`, { mode: 0o700 });
    const config = path.join(__dirname, 'promptfooconfig.yaml');
    const env = {
      ...process.env,
      ROUTING_CONFIG: config,
      ROUTING_HOME: home,
      ROUTING_CODEX_HOME: codexHome,
      ROUTING_CODEX_LAUNCHER: codexLauncher,
      ROUTING_WORKSPACE: workspace,
    };
    delete env.OPENAI_API_KEY;
    delete env.CODEX_API_KEY;
    const result = spawnSync('promptfoo', [
      'eval', '-c', config, '--no-cache', ...process.argv.slice(2),
    ], { stdio: 'inherit', env });
    if (result.error) {
      throw result.error;
    }
    process.exitCode = result.status ?? 1;
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
