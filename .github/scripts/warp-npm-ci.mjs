import { spawnSync } from 'node:child_process';
import { readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const privateDir = path.join(process.env.RUNNER_TEMP, 'opengame-ci-npm');
const lock = JSON.parse(await readFile('package-lock.json', 'utf8'));
for (const name of ['pilot-sdk', 'shelf-sdk']) {
  lock.packages[`node_modules/@powerformer-internal/${name}`].resolved =
    pathToFileURL(path.join(privateDir, `${name}.tgz`)).href;
}

// npm gives shrinkwrap precedence. Keep the tracked lockfile intact for source and diff checks.
await writeFile('npm-shrinkwrap.json', JSON.stringify(lock), { flag: 'wx', mode: 0o600 });
try {
  const result = spawnSync('npm', ['ci', '--no-audit', '--no-fund', '--cache', path.join(privateDir, 'cache')], {
    stdio: 'inherit',
  });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
} finally {
  await rm('npm-shrinkwrap.json');
  await rm(privateDir, { recursive: true });
}
