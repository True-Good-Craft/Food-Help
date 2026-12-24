// SPDX-License-Identifier: MPL-2.0
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import test from 'node:test';
import { checkResult, jobs, listingHash, receiveAssignment, selectListings, sha256 } from '../../operations/lib.ts';
import type { Context, JobResult, ListingResult, Policy, Receipt, Source } from '../../operations/lib.ts';
import type { Dataset, Site } from '../../src/types.ts';

const read = (file: string) => readFile(file, 'utf8');
const valid = await read('operations/fixtures/assignment.valid.json'), assignment = JSON.parse(valid);
const job = jobs().find(item => item.job_id === 'food-help.verify-hours')!;
const policy = JSON.parse(await read(job.policy)) as Policy;
const now = new Date('2026-12-18T17:00:00Z'), checked = '2026-12-18', revision = 'a'.repeat(40);

// A small fictional directory, so these tests do not depend on real listings changing.
const example = JSON.parse(await read('examples/exampleville/resources.json')) as Dataset;
const base = structuredClone(example.resources.find(item => item.publication_status === 'published' && item.schedule.kind === 'weekly')!);
const place = (id: string, reviewed: string, edit: (item: typeof base) => void = () => {}) => {
  const item = structuredClone(base); item.id = id; item.time_zone = 'America/Toronto';
  item.schedule.weekly = [1, 2, 3, 4, 5, 6, 7].map(day => ({ day, state: 'closed' as const, intervals: [] })) as typeof item.schedule.weekly;
  item.schedule.weekly[2] = { day: 3, state: 'published', intervals: [{ opens: '10:00', closes: '12:00' }] };
  item.schedule.exceptions = []; item.schedule.confirmed = true; delete item.schedule.valid_from; delete item.schedule.valid_to; delete item.notices;
  item.verification = { ...item.verification, state: 'confirmed', reviewed_on: reviewed }; item.updated_on = reviewed;
  for (const entry of item.evidence) { entry.checked_on = reviewed; entry.supports = entry.supports.filter(field => field !== 'notices') as typeof entry.supports; }
  edit(item); return item;
};
const friday = (item: typeof base) => { item.schedule.weekly[4] = { day: 5, state: 'published', intervals: [{ opens: '10:00', closes: '12:00' }] }; };
const dataset = { ...example, resources: [place('fresh', '2026-12-10'), place('late', '2026-10-01'), place('christmas', '2026-12-10', friday)] };
const site = { ...JSON.parse(await read('examples/exampleville/site.json')), time_zone: 'America/Toronto', jurisdiction: { name: 'Example', coverage_through: '2027-02-14', warning_dates: [{ date: '2026-12-25', name: 'Christmas Day' }] } } as unknown as Site;
const datasetText = JSON.stringify(dataset);
const context: Context = { job, policy, site, datasetText, sourceRevision: revision, now };
const source = (patch: Partial<Source> = {}): Source => ({ id: 'page', url: 'https://provider.example/hours', source_kind: 'provider', checked_on: checked, access: 'read', scope: 'recurring', excerpt: 'Open Wednesdays 10 to noon.', ...patch });
const holiday = source({ id: 'holiday', scope: 'dated', excerpt: 'Closed December 25.', applies_from: '2026-12-25', applies_to: '2026-12-25' });
const listing = (id: string, patch: Partial<ListingResult> = {}): ListingResult => ({ resource_id: id, listing_sha256: listingHash(dataset, dataset.resources.find(item => item.id === id)!), conclusion: 'confirmed_unchanged', sources: [source()], corrections: [], open_questions: [], ...patch });
const result = (listings: ListingResult[], patch: Partial<JobResult> = {}): JobResult => ({ version: 1, job_id: job.job_id, assignment, base: { source_revision: revision, dataset_sha256: sha256(datasetText) }, started_at: '2026-12-18T15:00:00Z', finished_at: '2026-12-18T16:00:00Z', outcome: 'no_changes_required', listings, deferred: [], problems: [], external_actions: [], ...patch });
const refused = (value: unknown, pattern: RegExp, where = context) => { const { errors, dataset: changed } = checkResult(value, where); assert.match(errors.join('\n'), pattern); assert.equal(changed, undefined); };

const christmas = dataset.resources[2]!;
const closure = { date: '2026-12-25', confirmed: true, intervals: [], note: 'Closed.', evidence_ids: ['holiday-page'] };
const evidence = [...christmas.evidence, { id: 'holiday-page', source_kind: 'provider', url: holiday.url, checked_on: checked, note: 'Closed December 25.', supports: ['schedule'] }];
const fix = (patch: Partial<ListingResult> = {}) => listing('christmas', {
  conclusion: 'correction_proposed', sources: [source(), holiday],
  corrections: [
    { path: 'schedule.exceptions', change_kind: 'dated', current: [], proposed: [closure], source_ids: ['holiday'], reason: 'Provider states a closure.' },
    { path: 'evidence', change_kind: 'bookkeeping', current: christmas.evidence, proposed: evidence, source_ids: ['holiday'], reason: 'Record the source.' },
    { path: 'verification', change_kind: 'bookkeeping', current: christmas.verification, proposed: { ...christmas.verification, reviewed_on: checked }, source_ids: ['page', 'holiday'], reason: 'Reviewed today.' },
    { path: 'updated_on', change_kind: 'bookkeeping', current: christmas.updated_on, proposed: checked, source_ids: ['holiday'], reason: 'Changed today.' }
  ], ...patch });

test('a valid dry-run assignment is received', () => {
  const intake = receiveAssignment(valid);
  assert.ok(intake.state === 'received'); assert.equal(intake.job.job_id, 'food-help.verify-hours');
});
test('assignments outside the contract are rejected with a specific code', async () => {
  const code = (raw: string, receipts?: Receipt[]) => { const intake = receiveAssignment(raw, receipts); return intake.state === 'rejected' ? intake.code : intake.state; };
  const edit = (patch: object) => JSON.stringify({ ...assignment, ...patch });
  assert.equal(code('verify the hours please'), 'not_json');
  assert.equal(code('[]'), 'invalid_shape');
  assert.equal(code(`{"mode":"live",${valid.trim().slice(1)}`), 'duplicate_key');
  assert.equal(code(edit({ version: 2 })), 'unsupported_version');
  assert.equal(code(edit({ mode: 'live' })), 'live_mode_not_supported');
  assert.equal(code(edit({ project_key: 'other' })), 'wrong_project');
  assert.equal(code(edit({ order_id: 'SO-999' })), 'unknown_order');
  assert.equal(code(edit({ operation: 'publish_listings' })), 'operation_mismatch');
  assert.equal(code(edit({ occurrence_id: 'RUN-1' })), 'invalid_shape');
  assert.equal(code(edit({ task_key: '' })), 'invalid_shape');
  assert.equal(code(edit({ task_key: undefined })), 'invalid_shape');
  assert.equal(code(edit({ max_listings: 500 })), 'invalid_shape');
  assert.equal(code(' '.repeat(5000)), 'too_large');
  assert.equal(code(await read('operations/fixtures/assignment.injected.json')), 'invalid_shape');
});
test('a repeated occurrence never starts work twice', () => {
  const state = (receipt: Receipt['state'], raw = valid) => { const intake = receiveAssignment(raw, [{ assignment, state: receipt }]); return intake.state === 'rejected' ? intake.code : intake.state; };
  assert.equal(state('completed'), 'already_completed');
  assert.equal(state('in_progress'), 'already_in_progress');
  assert.equal(state('failed'), 'retry_not_allowed');
  assert.equal(state('completed', JSON.stringify({ ...assignment, task_key: 'SIM-OTHER' })), 'occurrence_conflict');
});
test('holidays and ending schedules come before late reviews, within the limit', () => {
  const { selected, deferred } = selectListings(dataset, site, policy, 5, now);
  assert.deepEqual(selected.map(item => [item.resource_id, item.priority]), [['christmas', 1], ['late', 2]]);
  assert.deepEqual(deferred, []);
  assert.deepEqual(selectListings(dataset, site, policy, 1, now).deferred.map(item => item.resource_id), ['late']);
});
test('unpublished and closed listings are never selected', () => {
  const hidden = { ...dataset, resources: [place('draft', '2026-01-01', item => { item.publication_status = 'draft'; }), place('closed', '2026-01-01', item => { item.service_condition = 'closed'; })] };
  assert.deepEqual(selectListings(hidden, site, policy, 5, now), { selected: [], deferred: [] });
});
test('a sourced holiday closure is accepted and leaves regular hours alone', () => {
  const { errors, dataset: changed } = checkResult(result([fix(), listing('late')], { outcome: 'proposed_changes_prepared' }), context);
  assert.deepEqual(errors, []);
  const after = changed!.resources.find(item => item.id === 'christmas')!;
  assert.deepEqual(after.schedule.weekly, christmas.schedule.weekly); assert.equal(after.schedule.exceptions.length, 1);
  assert.deepEqual(changed!.resources.filter(item => item.id !== 'christmas'), dataset.resources.filter(item => item.id !== 'christmas'));
});
test('holiday hours cannot replace regular hours', () => {
  const weekly = { path: 'schedule.weekly', change_kind: 'recurring' as const, current: christmas.schedule.weekly, proposed: christmas.schedule.weekly.map(day => ({ day: day.day, state: 'closed', intervals: [] })), source_ids: ['holiday'], reason: 'Closed.' };
  refused(result([fix({ corrections: [weekly] }), listing('late')], { outcome: 'proposed_changes_prepared' }), /Holiday or temporary hours cannot replace them/);
  refused(result([fix({ corrections: [{ ...weekly, change_kind: 'dated' }] }), listing('late')], { outcome: 'proposed_changes_prepared' }), /cannot be changed as a dated correction/);
});
test('silence or an unreadable page confirms nothing', () => {
  const silent = source({ scope: 'silent', excerpt: undefined }), down = source({ access: 'unavailable', scope: 'silent', excerpt: undefined });
  const rest = listing('christmas', { sources: [source(), holiday] });
  refused(result([rest, listing('late', { sources: [silent] })]), /Silence confirms nothing/);
  refused(result([rest, listing('late', { sources: [down] })]), /Silence confirms nothing/);
  refused(result([rest, listing('late', { conclusion: 'nothing_published', sources: [silent] })], { outcome: 'review_required' }), /needs a question for a person/);
  assert.deepEqual(checkResult(result([rest, listing('late', { conclusion: 'source_unavailable', sources: [down], open_questions: ['Ask the provider.'] })], { outcome: 'review_required' }), context).errors, []);
});
test('a holiday listing cannot be cleared on regular hours alone', () => {
  refused(result([listing('christmas'), listing('late')]), /official dated hours, a schedule correction or an open question/);
});
test('a season that has ended needs new dates or a question, even when the old dates are confirmed', () => {
  const ended = place('ended', '2026-12-10', item => { Object.assign(item.schedule, { kind: 'dated', weekly: [], valid_from: '2026-09-01', valid_to: '2026-12-03' }); });
  const data = { ...dataset, resources: [ended] }, text = JSON.stringify(data), where = { ...context, datasetText: text };
  const old = source({ scope: 'dated', excerpt: 'Thursdays: Nov 19, Dec 3.', applies_from: '2026-11-19', applies_to: '2026-12-03' });
  const make = (questions: string[]) => result([{ ...listing('late'), resource_id: 'ended', listing_sha256: listingHash(data, ended), sources: [old], open_questions: questions }], { base: { source_revision: revision, dataset_sha256: sha256(text) }, outcome: questions.length ? 'review_required' : 'no_changes_required' });
  refused(make([]), /schedule correction or an open question/, where);
  assert.deepEqual(checkResult(make(['Are there new dates?']), where).errors, []);
});
test('unsupported, stale or out-of-scope results are refused', () => {
  const good = (patch: Partial<JobResult> = {}) => result([fix(), listing('late')], { outcome: 'proposed_changes_prepared', ...patch });
  refused(good(), /different source revision/, { ...context, sourceRevision: 'b'.repeat(40) });
  refused(good(), /changed since/, { ...context, datasetText: `${datasetText}\n` });
  refused(good({ outcome: 'no_changes_required' }), /outcome should be proposed_changes_prepared/);
  refused(result([fix()], { outcome: 'proposed_changes_prepared' }), /not the ones due/);
  refused({ ...good(), external_actions: ['opened a pull request'] }, /external_actions/);
  refused({ ...good(), outcome: 'publication_verified' }, /outcome/);
  refused(good({ outcome: 'failed' }), /must say what went wrong/);
  const [exceptions, ...rest] = fix().corrections;
  const withCorrection = (patch: object) => good({ listings: [fix({ corrections: [{ ...exceptions!, ...patch }, ...rest] }), listing('late')] });
  refused(withCorrection({ current: [closure] }), /stated current value/);
  refused(withCorrection({ path: 'phone', current: christmas.phone ?? null, proposed: '+16135550100' }), /cannot be changed/);
  refused(withCorrection({ proposed: [{ ...closure, date: '2026-12-30' }] }), /outside every cited period/);
  refused(withCorrection({ proposed: [{ ...closure, evidence_ids: ['missing'] }] }), /not valid: Missing evidence/);
  refused(good({ listings: [fix({ corrections: fix().corrections.map(item => item.path === 'evidence' ? { ...item, proposed: evidence.slice(-1) } : item) }), listing('late')] }), /existing evidence was removed/);
});
test('the job stays a dry run on proposed thresholds, and the application does not depend on it', async () => {
  assert.equal(job.status, 'dry_run_only'); assert.equal(job.max_listings, 5); assert.equal(job.automatic_retries, 0); assert.equal(policy.status, 'proposed');
  // Building, serving and releasing a site never need the job tools. Only the check command compiles them, so they are type-checked.
  for (const folder of ['src', 'scripts']) for (const file of await readdir(folder, { recursive: true })) if (/\.(ts|mjs)$/.test(file) && file !== 'check.ts') assert.doesNotMatch(await read(`${folder}/${file}`), /operations\//, file);
});
