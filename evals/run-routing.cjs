const { spawnSync } = require('node:child_process');
const { cpSync, mkdirSync, mkdtempSync, rmSync, statSync, symlinkSync } = require('node:fs');
const { homedir, tmpdir } = require('node:os');
const path = require('node:path');
const { readSkills } = require('./rules.cjs');

function resolveOutputPaths(args) {
  let readingPaths = false;
  let awaitingFirstPath = false;
  let literal = false;
  return args.map((arg) => {
    if (awaitingFirstPath) {
      awaitingFirstPath = false;
      return path.resolve(arg);
    }
    if (literal || arg === '--') {
      literal = true;
      return arg;
    }
    if (readingPaths && !arg.startsWith('-')) {
      return path.resolve(arg);
    }
    readingPaths = arg === '--output' || arg === '-o';
    awaitingFirstPath = readingPaths;
    const attached = arg.match(/^(?:--output=|-o=?)(.*)$/);
    return attached?.[1] ? `--output=${path.resolve(attached[1])}` : arg;
  });
}

const profile = path.resolve(process.env.CODEX_HOME || path.join(homedir(), '.codex'));
const auth = path.join(profile, 'auth.json');
if (!statSync(auth, { throwIfNoEntry: false })?.isFile()) {
  console.error('Включи файловое хранилище авторизации Codex CLI и выполни codex login.');
  process.exitCode = 1;
} else {
  const root = mkdtempSync(path.join(tmpdir(), 'bitrix-routing-'));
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
    const config = path.join(__dirname, 'promptfooconfig.yaml');
    const env = {
      ...process.env,
      ROUTING_CONFIG: config,
      ROUTING_HOME: home,
      ROUTING_CODEX_HOME: codexHome,
      ROUTING_WORKSPACE: workspace,
    };
    delete env.OPENAI_API_KEY;
    delete env.CODEX_API_KEY;
    const result = spawnSync('promptfoo', [
      'eval', '-c', config, '--no-cache', ...resolveOutputPaths(process.argv.slice(2)),
    ], { cwd: workspace, stdio: 'inherit', env });
    if (result.error) {
      throw result.error;
    }
    process.exitCode = result.status ?? 1;
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
