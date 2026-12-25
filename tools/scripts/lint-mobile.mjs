import { ESLint } from 'eslint';
import { fileURLToPath } from 'node:url';

const repositoryRoot = fileURLToPath(new URL('../../', import.meta.url));
const eslint = new ESLint({ cwd: repositoryRoot });
const results = await eslint.lintFiles(['src/mobile', 'tests/mobile']);
const formatter = await eslint.loadFormatter('stylish');
const output = formatter.format(results);
if (output) process.stdout.write(output);
if (results.some((result) => result.errorCount > 0 || result.fatalErrorCount > 0)) {
  process.exitCode = 1;
}
