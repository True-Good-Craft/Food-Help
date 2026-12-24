// SPDX-License-Identifier: MPL-2.0
// Holds automated pull requests to the permitted files and rules. GitHub runs this from the base branch and
// reads the proposed change only as data, so a change cannot rewrite the check that judges it.
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { generateContracts } from '../../scripts/lib/contracts.ts';
import { generateOperationsContracts } from './generate.ts';
import type { Policy } from './contract.ts';

const { values } = parseArgs({ options: { base: { type: 'string' }, head: { type: 'string' }, branch: { type: 'string', default: '' }, 'author-type': { type: 'string', default: 'User' } } });
const git = (...args: string[]) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64_000_000, stdio: ['ignore', 'pipe', 'ignore'] });
for (const revision of [values.base, values.head]) if (!revision || !/^[0-9a-f]{40}$/.test(revision)) throw new Error('Use: node operations/v2/check-scope.ts --base <commit> --head <commit> [--branch <name>] [--author-type <type>]');
const base = git('merge-base', values.base!, values.head!).trim(), head = values.head!;
const fields = git('diff', '--raw', '--no-renames', '--no-abbrev', '-z', base, head).split('\0'), files: { status: string; path: string; mode: string }[] = [];
for (let index = 0; index + 1 < fields.length; index += 2) { const [, mode, , , status] = fields[index]!.split(' '); files.push({ mode: mode!, status: status!, path: fields[index + 1]! }); }
const read = (revision: string) => (path: string) => { try { return git('show', `${revision}:${path}`); } catch { return undefined; } };
await generateContracts(); await generateOperationsContracts();
const { isAutomated, scopeProblems } = await import('./scope.ts');
if (!isAutomated({ authorType: values['author-type'], branch: values.branch, files })) console.log(`Supervised change of ${files.length} files. A person reviews and merges it; the automated limits do not apply.`);
else {
  const policy = JSON.parse(await readFile('operations/policies/verify-hours.v2.json', 'utf8')) as Policy, today = new Date().toISOString().slice(0, 10);
  const errors = scopeProblems({ files, base: read(base), head: read(head), policy, today });
  if (errors.length) { for (const error of errors) console.error(`REFUSED ${error}`); process.exitCode = 1; } else console.log('PASS: the automated change is fully explained by its change record.');
}
