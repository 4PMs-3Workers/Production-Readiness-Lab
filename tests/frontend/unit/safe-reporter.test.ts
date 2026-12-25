// @vitest-environment node
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import type {
  FullConfig,
  FullResult,
  Suite,
  TestCase,
  TestResult,
} from '@playwright/test/reporter';
import SafeReporter from '../safe-reporter';

it('allowlists CI evidence even when a failed test embeds secrets in every diagnostic surface', () => {
  const directory = mkdtempSync(join(tmpdir(), 'safe-e2e-'));
  const outputFile = join(directory, 'summary.json');
  const stdout = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
  const secret = 'arbitrary-sensitive-input-🔐';
  try {
    const reporter = new SafeReporter({ outputFile });
    reporter.onStdOut(secret);
    reporter.onStdErr(Buffer.from(secret));
    reporter.onError({ message: secret, stack: secret });
    reporter.onTestEnd(
      {
        id: secret,
        title: secret,
        parent: { project: () => ({ name: secret }) },
        location: { file: secret, line: 0, column: 0 },
      } as unknown as TestCase,
      {
        status: 'failed',
        retry: 0,
        error: { message: secret },
        errors: [{ message: secret }],
        stdout: [secret],
        stderr: [secret],
        steps: [{ title: `Fill ${secret}` }],
        attachments: [{ name: secret, path: secret, body: Buffer.from(secret) }],
      } as unknown as TestResult,
    );
    reporter.onEnd({ status: 'failed' } as FullResult);
    expect(JSON.parse(readFileSync(outputFile, 'utf8'))).toEqual({
      status: 'failed',
      globalErrors: 1,
      attempts: [
        {
          index: 1,
          caseId: expect.stringMatching(/^unknown:0:0:[a-f0-9]{64}$/),
          project: 'unknown',
          status: 'failed',
          retry: 0,
        },
      ],
    });
    expect(readdirSync(directory)).toEqual(['summary.json']);
    expect(readFileSync(outputFile, 'utf8')).not.toContain(secret);
    expect(stdout.mock.calls.flat().join('')).not.toContain(secret);
  } finally {
    stdout.mockRestore();
    rmSync(directory, { recursive: true, force: true });
  }
});

it.each(['passed', 'skipped', 'missing', 'retry', 'global-error'] as const)(
  'enforces same-invocation discovery coverage for %s',
  async (condition) => {
    const directory = mkdtempSync(join(tmpdir(), 'safe-required-'));
    const outputFile = join(directory, 'summary.json');
    const stdout = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
    const testCase = {
      id: 'stable-id',
      location: { file: '/repo/catalog.spec.ts', line: 1, column: 1 },
      parent: { project: () => ({ name: 'api-desktop' }) },
      title: 'private-title',
    } as unknown as TestCase;
    try {
      const reporter = new SafeReporter({ outputFile, requireComplete: true });
      reporter.onBegin({} as FullConfig, { allTests: () => [testCase] } as unknown as Suite);
      if (condition !== 'missing')
        reporter.onTestEnd(testCase, {
          status: condition === 'skipped' ? 'skipped' : 'passed',
          retry: condition === 'retry' ? 1 : 0,
        } as TestResult);
      if (condition === 'global-error') reporter.onError({ message: 'private-error' });
      const result = await reporter.onEnd({ status: 'passed' } as FullResult);
      const summary = JSON.parse(readFileSync(outputFile, 'utf8'));
      expect(summary.complete).toBe(condition === 'passed');
      expect(summary.status).toBe(condition === 'passed' ? 'passed' : 'failed');
      expect(result).toEqual(condition === 'passed' ? undefined : { status: 'failed' });
      expect(summary.expected).toHaveLength(1);
      expect(readFileSync(outputFile, 'utf8')).not.toMatch(/private-title|private-error/);
    } finally {
      stdout.mockRestore();
      rmSync(directory, { recursive: true, force: true });
    }
  },
);

it('identifies cases/projects independently of completion order and retries', () => {
  const directory = mkdtempSync(join(tmpdir(), 'safe-case-'));
  const stdout = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
  const testCase = (id: string, project: string) =>
    ({
      id,
      title: 'never serialized',
      location: { file: '/repo/tests/frontend/api-e2e/admin-portal.spec.ts', line: 83, column: 5 },
      parent: { project: () => ({ name: project }) },
    }) as unknown as TestCase;
  const a = testCase('case-a', 'api-desktop'),
    b = testCase('case-b', 'api-mobile');
  const result = (retry: number) => ({ status: 'failed', retry }) as TestResult;
  try {
    const run = (name: string, cases: TestCase[]) => {
      const outputFile = join(directory, name);
      const reporter = new SafeReporter({ outputFile });
      cases.forEach((test, retry) => reporter.onTestEnd(test, result(retry)));
      reporter.onEnd({ status: 'failed' } as FullResult);
      return JSON.parse(readFileSync(outputFile, 'utf8')).attempts;
    };
    const first = run('first.json', [a, b, a]),
      second = run('second.json', [b, a]);
    expect(first[0].caseId).toBe(first[2].caseId);
    expect(first[0].caseId).toBe(second[1].caseId);
    expect(first[1].caseId).toBe(second[0].caseId);
    expect(first[0].caseId).not.toBe(first[1].caseId);
    expect(first[0].caseId).toMatch(/^admin-portal\.spec\.ts:83:5:[a-f0-9]{64}$/);
    expect(first.map((x: { project: string }) => x.project)).toEqual([
      'api-desktop',
      'api-mobile',
      'api-desktop',
    ]);
    expect(stdout.mock.calls.flat().join('')).toContain(first[0].caseId);
    expect(readFileSync(join(directory, 'first.json'), 'utf8')).not.toContain('never serialized');
  } finally {
    stdout.mockRestore();
    rmSync(directory, { recursive: true, force: true });
  }
});

it('retains only assertion line numbers in the discovered source file', () => {
  const directory = mkdtempSync(join(tmpdir(), 'safe-lines-'));
  const outputFile = join(directory, 'summary.json');
  const stdout = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
  try {
    const reporter = new SafeReporter({ outputFile });
    reporter.onTestEnd(
      {
        id: 'case',
        location: { file: '/repo/staff-profile.spec.ts', line: 25, column: 5 },
        parent: { project: () => ({ name: 'api-desktop' }) },
      } as unknown as TestCase,
      {
        status: 'failed',
        retry: 0,
        errors: [
          {
            message: 'secret',
            snippet: 'secret',
            stack: 'secret',
            location: { file: '/repo/staff-profile.spec.ts', line: 78, column: 1 },
          },
          { location: { file: '/private/secret.spec.ts', line: 90, column: 1 } },
          { location: { file: '/repo/staff-profile.spec.ts', line: -1, column: 1 } },
        ],
      } as TestResult,
    );
    reporter.onEnd({ status: 'failed' } as FullResult);
    const json = readFileSync(outputFile, 'utf8');
    expect(JSON.parse(json).attempts[0].failureLines).toEqual([78]);
    expect(json).not.toContain('secret');
    expect(stdout.mock.calls.flat().join('')).toContain('failureLines=78');
    expect(stdout.mock.calls.flat().join('')).not.toContain('secret');
  } finally {
    stdout.mockRestore();
    rmSync(directory, { recursive: true, force: true });
  }
});
