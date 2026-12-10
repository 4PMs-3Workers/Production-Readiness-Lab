// @vitest-environment node
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, expect, it } from 'vitest';

const temporaryParent = realpathSync(tmpdir());
const { reserveEvidenceDirectory } = createRequire(import.meta.url)(
  '../../../docs/evidence/issue-118/capture-output.cjs',
) as { reserveEvidenceDirectory: (root: string, phase: string, requested?: string) => string };
let sandbox: string;

beforeEach(() => {
  sandbox = mkdtempSync(join(temporaryParent, 'readability-capture-'));
});

afterEach(() => {
  const target = realpathSync(sandbox);
  expect(dirname(target)).toBe(temporaryParent);
  expect(basename(target).startsWith('readability-capture-')).toBe(true);
  rmSync(target, { recursive: true, force: true });
});

it('refuses an existing evidence directory before browser or fixture work', () => {
  const output = join(sandbox, 'historical');
  mkdirSync(output);
  const sentinel = Buffer.from('historical evidence bytes\n');
  writeFileSync(join(output, 'after-browser.json'), sentinel);
  const script = fileURLToPath(
    new URL('../../../docs/evidence/issue-118/capture.cjs', import.meta.url),
  );
  const result = spawnSync(process.execPath, [script, 'after'], {
    encoding: 'utf8',
    env: {
      ...process.env,
      READABILITY_EVIDENCE_DIR: output,
      PLAYWRIGHT_BROWSERS_PATH: join(sandbox, 'missing-browsers'),
      FRONTEND_E2E_PYTHON: join(sandbox, 'missing-python'),
      MYSQL_TEST_URL: '',
      TEMP: sandbox,
      TMP: sandbox,
      TMPDIR: sandbox,
    },
  });
  expect(result.error).toBeUndefined();
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('Refusing to reuse evidence directory');
  expect(readFileSync(join(output, 'after-browser.json'))).toEqual(sentinel);
});

it('reserves distinct fresh default outputs outside historical evidence', () => {
  const first = reserveEvidenceDirectory(sandbox, 'after');
  const second = reserveEvidenceDirectory(sandbox, 'after');
  const before = reserveEvidenceDirectory(sandbox, 'before');
  expect(new Set([first, second, before]).size).toBe(3);
  for (const output of [first, second, before]) {
    expect(dirname(output)).toBe(join(sandbox, 'build', 'readability-captures'));
    expect(statSync(output).isDirectory()).toBe(true);
    expect(readdirSync(output)).toEqual([]);
  }
  expect(basename(first)).toMatch(/^after-/);
  expect(basename(before)).toMatch(/^before-/);
  expect(existsSync(join(sandbox, 'docs'))).toBe(false);
});

it('reserves an explicit new output and refuses its reuse even while empty', () => {
  const output = join(sandbox, 'published', 'new-capture');
  expect(reserveEvidenceDirectory(sandbox, 'after', output)).toBe(output);
  expect(() => reserveEvidenceDirectory(sandbox, 'before', output)).toThrow(
    'Refusing to reuse evidence directory',
  );
  expect(readdirSync(output)).toEqual([]);
  expect(existsSync(join(sandbox, 'build'))).toBe(false);
});

for (const kind of ['file', 'directory']) {
  it(`preserves an existing ${kind} when an explicit output is refused`, () => {
    const output = join(sandbox, 'historical');
    if (kind === 'directory') mkdirSync(output);
    const file = kind === 'directory' ? join(output, 'after-staff-detail-320.png') : output;
    const bytes = Buffer.from([0, 255, 17, 0, 44]);
    writeFileSync(file, bytes);
    expect(() => reserveEvidenceDirectory(sandbox, 'after', output)).toThrow(
      'Refusing to reuse evidence directory',
    );
    expect(readFileSync(file)).toEqual(bytes);
  });
}

it('rejects an invalid phase before creating any output', () => {
  expect(() => reserveEvidenceDirectory(sandbox, 'invalid')).toThrow('Expected before or after');
  expect(() =>
    reserveEvidenceDirectory(sandbox, 'invalid', join(sandbox, 'new', 'output')),
  ).toThrow('Expected before or after');
  expect(readdirSync(sandbox)).toEqual([]);
});

it('rejects an empty explicit directory without falling back to the current directory', () => {
  expect(() => reserveEvidenceDirectory(sandbox, 'after', '')).toThrow('nonempty new directory');
  expect(readdirSync(sandbox)).toEqual([]);
});
