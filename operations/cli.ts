// SPDX-License-Identifier: MPL-2.0
// Version 2 commands are in v2/cli.ts. Version 1 dry run: npm run job -- receive|select|check --file <json> [--receipts <json>] [--now <ISO time>]
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { generateContracts } from '../scripts/lib/contracts.ts';
import { commands, run, usage } from './v2/cli.ts';

if (commands.includes(process.argv[2] ?? '')) { await run(process.argv[2]!, process.argv.slice(3)); }
else {
const { positionals: [command], values } = parseArgs({ allowPositionals: true, options: { file: { type: 'string' }, receipts: { type: 'string' }, now: { type: 'string' } } });
if (!command || !['receive', 'select', 'check'].includes(command) || !values.file) throw new Error(`Version 1 dry run: npm run job -- receive|select|check --file <json> [--receipts <json>] [--now <ISO time>]\n${usage}`);
await generateContracts();
const { checkResult, jobs, listingHash, receiveAssignment, selectListings, sha256 } = await import('./lib.ts');
const validation: typeof import('../src/validation.ts') = await import('../src/validation.ts');

const now = values.now ? new Date(values.now) : new Date();
if (Number.isNaN(now.getTime())) throw new Error('--now is not a valid time');
const raw = await readFile(values.file, 'utf8');
const git = (...args: string[]) => execFileSync('git', args, { encoding: 'utf8' }).trim();
async function source(job: ReturnType<typeof jobs>[number]) {
  if (git('status', '--porcelain', '--', job.site)) throw new Error(`${job.site} has uncommitted changes. Work from a committed revision.`);
  const site: unknown = JSON.parse(await readFile(`${job.site}/site.json`, 'utf8')), policy = JSON.parse(await readFile(job.policy, 'utf8'));
  const datasetText = await readFile(`${job.site}/resources.json`, 'utf8'), data: unknown = JSON.parse(datasetText);
  validation.assertSite(site); validation.assertDataset(data);
  return { job, site, policy, datasetText, data, sourceRevision: git('rev-parse', 'HEAD'), now };
}

if (command === 'check') {
  const result = JSON.parse(raw), job = jobs().find(item => item.job_id === result?.job_id);
  if (!job) throw new Error('The result names an unknown job.');
  const { errors } = checkResult(result, await source(job));
  console.log(JSON.stringify({ accepted: !errors.length, errors }, null, 2));
  if (errors.length) process.exitCode = 1;
} else {
  const intake = receiveAssignment(raw, values.receipts ? JSON.parse(await readFile(values.receipts, 'utf8')) : []);
  if (intake.state !== 'received') { console.log(JSON.stringify(intake, null, 2)); if (intake.state === 'rejected') process.exitCode = 1; }
  else if (command === 'receive') console.log(JSON.stringify({ state: intake.state, job_id: intake.job.job_id, status: intake.job.status, permitted: intake.job.permitted }, null, 2));
  else {
    const context = await source(intake.job), { selected, deferred } = selectListings(context.data, context.site, context.policy, intake.job.max_listings, now);
    const fingerprint = (id: string) => listingHash(context.data, context.data.resources.find(item => item.id === id)!);
    console.log(JSON.stringify({ job_id: intake.job.job_id, base: { source_revision: context.sourceRevision, dataset_sha256: sha256(context.datasetText) }, policy_status: context.policy.status, selected: selected.map(item => ({ ...item, listing_sha256: fingerprint(item.resource_id) })), deferred: deferred.map(item => item.resource_id) }, null, 2));
  }
}
}
