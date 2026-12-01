import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isMain } from '../shared/entry.ts';
import { ENV, ENV_KEYS, RuntimeEnv } from '../shared/runtime-env.ts';

const root = fileURLToPath(new URL('../', import.meta.url));

/** The one module allowed to name registered variables directly. */
const OWNER = 'shared/runtime-env.ts';

/**
 * Code outside the application processes. These files run on their own, so they cannot import
 * the class; they keep reading earlier names, which the application still writes.
 */
const EXEMPT_PREFIXES: Record<string, string> = {
  'library/skills/': 'Skill scripts are distributed to Agent hosts and run outside the application.',
  'skills/': 'Skill scripts are distributed to Agent hosts and run outside the application.',
  'desktop/scripts/': 'Desktop build and release scripts are configured by CI, not at run time.',
};

/** Files that still access a registered variable directly, with the reason. Only shrink this list. */
const PENDING: Record<string, string> = {};

const SKIP_DIRECTORIES = new Set(['node_modules', 'dist', 'build', 'out', 'coverage', '.git', 'tests', 'test', 'fixtures', 'docs']);
const SOURCE_FILE = /\.(?:ts|tsx|mts|cts|mjs|cjs|js)$/;
const TEST_FILE = /\.(?:test|spec)\.[cm]?[jt]sx?$/;

const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * `envOnly` matches reads and writes through an `env` object. The full pattern also matches object
 * keys and quoted names, which is how child process environments and name lists are written.
 */
function accessPattern(names: readonly string[], envOnly: boolean): RegExp {
  const alternatives = names.map(escape).join('|');
  const patterns = [
    `\\benv(?:\\?\\.|\\.)(${alternatives})\\b`,
    `\\benv\\[\\s*['"\`](${alternatives})['"\`]\\s*\\]`,
  ];
  // Member access on any object (`envVars.NAME`, `options.environment?.NAME`) outside the cloud stack.
  if (!envOnly) patterns.push(`(?:\\?\\.|\\.)(${alternatives})\\b`);
  if (!envOnly) patterns.push(`(?:^|[^\\w.$])(${alternatives})\\s*:(?!:)`, `['"\`](${alternatives})['"\`]`);
  return new RegExp(patterns.join('|'), 'g');
}

/**
 * The cloud stack reads its settings once through `src/infra/config.ts`; elsewhere under `src/`
 * these names are fields of that configuration object, not environment variables.
 */
const CONFIG_OBJECT_PREFIX = 'src/';

/** Drops comments so documentation can name a variable. */
function codeOf(line: string): string {
  const trimmed = line.trimStart();
  if (trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*')) return '';
  return line.replace(/\s\/\/\s.*$/, '');
}

async function* sourceFiles(directory: string): AsyncGenerator<string> {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (entry.name.startsWith('.') && entry.name !== '.') continue;
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      if (!SKIP_DIRECTORIES.has(entry.name)) yield* sourceFiles(full);
    } else if (entry.isFile() && SOURCE_FILE.test(entry.name) && !TEST_FILE.test(entry.name) && !entry.name.endsWith('.d.ts')) {
      yield full;
    }
  }
}

export type RuntimeEnvViolation = { file: string; line: number; name: string };

/** Direct accesses to registered variables outside the class, excluding exempt and pending files. */
export async function findRuntimeEnvViolations(directory = root): Promise<RuntimeEnvViolation[]> {
  const names = ENV_KEYS.flatMap(key => RuntimeEnv.names(key));
  const fullPattern = accessPattern(names, false);
  const envPattern = accessPattern(names, true);
  const violations: RuntimeEnvViolation[] = [];
  for await (const full of sourceFiles(directory)) {
    const file = path.relative(directory, full).split(path.sep).join('/');
    if (file === OWNER || file in PENDING) continue;
    if (Object.keys(EXEMPT_PREFIXES).some(prefix => file.startsWith(prefix))) continue;
    const pattern = file.startsWith(CONFIG_OBJECT_PREFIX) ? envPattern : fullPattern;
    const lines = (await readFile(full, 'utf8')).split('\n');
    lines.forEach((line, index) => {
      for (const match of codeOf(line).matchAll(pattern)) {
        const name = match.slice(1).find(Boolean);
        if (name) violations.push({ file, line: index + 1, name });
      }
    });
  }
  return violations;
}

export async function checkRuntimeEnv(): Promise<void> {
  const current = new Set<string>();
  for (const key of ENV_KEYS) {
    for (const name of RuntimeEnv.names(key)) {
      assert.ok(!current.has(name), `${name} is registered twice in ${OWNER}.`);
      current.add(name);
    }
    assert.match(ENV[key].name, /^(?:APP_[A-Z0-9_]+|PORT|HOST)$/, `${key} must use the APP_ prefix or a standard name.`);
  }
  const violations = await findRuntimeEnvViolations();
  assert.equal(
    violations.length,
    0,
    `Read and write these environment variables through shared/runtime-env.ts:\n${violations
      .map(item => `  ${item.file}:${item.line} ${item.name}`)
      .join('\n')}`,
  );
}

if (isMain(import.meta.url)) {
  await checkRuntimeEnv();
  console.log('Runtime environment variables are only accessed through shared/runtime-env.ts.');
}
