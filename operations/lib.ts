// SPDX-License-Identifier: MPL-2.0
// Local, offline checks for operational jobs. Nothing here contacts a service, writes to a
// listing, opens a pull request or publishes. The directory application does not use this code.
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import Ajv from 'ajv/dist/2020.js';
import type { Dataset, Resource, Site } from '../src/types.ts';
import { localTime } from '../src/domain.ts';
import { assertDataset, isPublished, validDate } from '../src/validation.ts';

const read = (file: string) => JSON.parse(readFileSync(new URL(file, import.meta.url), 'utf8'));
const ajv = new Ajv({ strict: true, allErrors: true });
const validAssignment = ajv.compile(read('contracts/assignment.v1.schema.json'));
const validResult = ajv.compile(read('contracts/job-result.v1.schema.json'));

export type Assignment = { version: 1; mode: 'dry_run'; project_key: string; order_id: string; operation: string; task_key: string; occurrence_id: string };
export type ChangeKind = 'recurring' | 'dated' | 'bookkeeping';
export type Job = { job_id: string; order_id: string; operation: string; project_key: string; status: string; site: string; policy: string; max_listings: number; automatic_retries: number; permitted: string[]; correctable_paths: Record<ChangeKind, string[]> };
export type Policy = { status: string; holiday_lookahead_days: number; expiry_lookahead_days: number; confirmed_review_days: number; unresolved_review_days: number };
export type Receipt = { assignment: Assignment; state: 'in_progress' | 'completed' | 'failed' };
export type RejectionCode = 'too_large' | 'not_json' | 'duplicate_key' | 'unsupported_version' | 'live_mode_not_supported' | 'wrong_project' | 'invalid_shape' | 'unknown_order' | 'operation_mismatch' | 'occurrence_conflict' | 'already_in_progress' | 'retry_not_allowed';
export type Intake = { state: 'received'; assignment: Assignment; job: Job } | { state: 'already_completed'; receipt: Receipt } | { state: 'rejected'; code: RejectionCode; reason: string };
export type Source = { id: string; url: string; source_kind: string; checked_on: string; access: 'read' | 'unavailable'; scope: 'recurring' | 'dated' | 'silent'; excerpt?: string; applies_from?: string; applies_to?: string };
export type Correction = { path: string; change_kind: ChangeKind; current: unknown; proposed: unknown; source_ids: string[]; reason: string };
export type ListingResult = { resource_id: string; listing_sha256: string; conclusion: 'confirmed_unchanged' | 'correction_proposed' | 'sources_conflict' | 'nothing_published' | 'source_unavailable'; sources: Source[]; corrections: Correction[]; open_questions: string[] };
export type JobResult = { version: 1; job_id: string; assignment: Assignment; base: { source_revision: string; dataset_sha256: string }; started_at: string; finished_at: string; outcome: 'blocked' | 'failed' | 'no_changes_required' | 'proposed_changes_prepared' | 'review_required'; listings: ListingResult[]; deferred: string[]; problems: string[]; external_actions: [] };

export function jobs(): Job[] {
  return readdirSync(new URL('jobs/', import.meta.url)).filter(file => file.endsWith('.json')).sort().map(file => read(`jobs/${file}`) as Job);
}

const maxMessageBytes = 4096;
/** Decide whether a raw message is an assignment this repository accepts. Checks shape, identity and duplicates, not who sent it. */
export function receiveAssignment(raw: string, receipts: Receipt[] = []): Intake {
  const reject = (code: RejectionCode, reason: string): Intake => ({ state: 'rejected', code, reason });
  if (Buffer.byteLength(raw) > maxMessageBytes) return reject('too_large', `Message is over ${maxMessageBytes} bytes.`);
  let value: unknown;
  try { value = JSON.parse(raw); } catch { return reject('not_json', 'Message is not valid JSON.'); }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return reject('invalid_shape', 'Message is not a JSON object.');
  const message = value as Record<string, unknown>;
  // JSON.parse silently keeps the last of two equal keys, so compare against the keys as written.
  const written = [...raw.matchAll(/"(?:[^"\\]|\\.)*"(\s*:)?/g)].filter(match => match[1]).length;
  if (Object.values(message).every(item => item === null || typeof item !== 'object') && written !== Object.keys(message).length) return reject('duplicate_key', 'A key appears more than once.');
  if (message.version !== 1) return reject('unsupported_version', 'Only contract version 1 is supported.');
  if (message.mode === 'live') return reject('live_mode_not_supported', 'Version 1 is for dry runs. Live work needs a separately reviewed contract version.');
  if (message.project_key !== 'food-help') return reject('wrong_project', 'The assignment is not for this project.');
  if (!validAssignment(value)) return reject('invalid_shape', ajv.errorsText(validAssignment.errors, { dataVar: 'assignment' }));
  const assignment = value as Assignment;
  const job = jobs().find(item => item.order_id === assignment.order_id);
  if (!job) return reject('unknown_order', `${assignment.order_id} has no job in this repository.`);
  if (job.operation !== assignment.operation) return reject('operation_mismatch', `${assignment.order_id} only permits ${job.operation}.`);
  const receipt = receipts.find(item => item.assignment.occurrence_id === assignment.occurrence_id);
  if (receipt) {
    if (!isDeepStrictEqual(receipt.assignment, assignment)) return reject('occurrence_conflict', 'This occurrence was already used for a different assignment.');
    if (receipt.state === 'completed') return { state: 'already_completed', receipt };
    if (receipt.state === 'in_progress') return reject('already_in_progress', 'This occurrence is already being worked on.');
    return reject('retry_not_allowed', 'This occurrence failed. Automatic retries are off; a person must issue a new occurrence.');
  }
  return { state: 'received', assignment, job };
}

const addDays = (date: string, days: number) => new Date(Date.parse(`${date}T12:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86400000);
const weekday = (date: string) => new Date(`${date}T12:00:00Z`).getUTCDay() || 7;
export type DueListing = { resource_id: string; priority: 1 | 2; reviewed_on: string; reasons: string[] };
export type Selection = { selected: DueListing[]; deferred: DueListing[] };
/** Order due listings: upcoming holidays and ending schedules first, then late reviews; ties go to the oldest review, then ID. */
export function selectListings(data: Dataset, site: Site, policy: Policy, limit: number, now: Date): Selection {
  const due: DueListing[] = [];
  for (const resource of data.resources.filter(isPublished)) {
    const today = localTime(now, resource.time_zone ?? site.time_zone).date, schedule = resource.schedule;
    const urgent: string[] = [], late: string[] = [];
    if (site.jurisdiction && site.jurisdiction.coverage_through < addDays(today, policy.holiday_lookahead_days)) urgent.push(`Holiday list ends ${site.jurisdiction.coverage_through}.`);
    for (const { date } of site.jurisdiction?.warning_dates ?? []) {
      if (date < today || date > addDays(today, policy.holiday_lookahead_days)) continue;
      if (schedule.exceptions.some(item => item.date === date && item.confirmed)) continue;
      if (schedule.kind === 'dated' || (schedule.kind === 'weekly' && schedule.weekly.find(item => item.day === weekday(date))?.state === 'closed')) continue;
      urgent.push(`No confirmed hours for the ${date} holiday.`);
    }
    if (schedule.valid_to && schedule.valid_to <= addDays(today, policy.expiry_lookahead_days)) urgent.push(`Published schedule ${schedule.valid_to < today ? 'ended' : 'ends'} ${schedule.valid_to}.`);
    const age = daysBetween(resource.verification.reviewed_on, today);
    const target = resource.verification.state === 'confirmed' && schedule.confirmed ? policy.confirmed_review_days : policy.unresolved_review_days;
    if (age > target) late.push(`Last reviewed ${age} days ago; target is ${target}.`);
    if (urgent.length || late.length) due.push({ resource_id: resource.id, priority: urgent.length ? 1 : 2, reviewed_on: resource.verification.reviewed_on, reasons: [...urgent, ...late] });
  }
  due.sort((a, b) => a.priority - b.priority || a.reviewed_on.localeCompare(b.reviewed_on) || a.resource_id.localeCompare(b.resource_id));
  return { selected: due.slice(0, limit), deferred: due.slice(limit) };
}

const sorted = (value: unknown): unknown => Array.isArray(value) ? value.map(sorted) : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : 1).map(([key, item]) => [key, sorted(item)])) : value;
export const sha256 = (value: string | Uint8Array) => createHash('sha256').update(value).digest('hex');
/** Identity of one listing's facts: its record plus its organization, with sorted keys and no spacing. */
export function listingHash(data: Dataset, resource: Resource): string {
  return sha256(JSON.stringify(sorted({ resource, organization: data.organizations.find(item => item.id === resource.organization_id) })));
}

const valueAt = (object: unknown, path: string) => path.split('.').reduce<unknown>((item, key) => item && typeof item === 'object' ? (item as Record<string, unknown>)[key] : undefined, object);
function setAt(object: object, path: string, value: unknown): void {
  const keys = path.split('.'), last = keys.pop()!;
  (valueAt(object, keys.join('.')) as Record<string, unknown> | undefined ?? object as Record<string, unknown>)[last] = value;
}
export type Context = { job: Job; policy: Policy; site: Site; datasetText: string; sourceRevision: string; now: Date };
/** Check a worker's result against the current source. Returns every problem, and the changed dataset only when there are none. */
export function checkResult(value: unknown, context: Context): { errors: string[]; dataset?: Dataset } {
  if (!validResult(value)) return { errors: [ajv.errorsText(validResult.errors, { dataVar: 'result', separator: '\n' })] };
  const result = value as JobResult, { job, now } = context, errors: string[] = [];
  const need = (condition: unknown, message: string) => { if (!condition) errors.push(message); };
  const data = JSON.parse(context.datasetText) as Dataset; assertDataset(data);
  const changed = structuredClone(data), today = localTime(now, context.site.time_zone).date;
  const intake = receiveAssignment(JSON.stringify(result.assignment));
  need(intake.state === 'received' && intake.job.job_id === job.job_id && result.job_id === job.job_id, 'The result does not match an accepted assignment for this job.');
  need(result.base.source_revision === context.sourceRevision, 'The result was made against a different source revision.');
  need(result.base.dataset_sha256 === sha256(context.datasetText), 'The listings changed since this work was done.');
  const started = Date.parse(result.started_at), finished = Date.parse(result.finished_at);
  need(started <= finished && finished <= now.getTime(), 'The start and finish times are invalid or in the future.');
  need(result.listings.length <= job.max_listings, `At most ${job.max_listings} listings are allowed.`);
  const ids = result.listings.map(item => item.resource_id);
  need(new Set(ids).size === ids.length, 'A listing appears more than once.');
  const stopped = result.outcome === 'blocked' || result.outcome === 'failed';
  const due = selectListings(data, context.site, context.policy, job.max_listings, Number.isNaN(started) ? now : new Date(started));
  if (!stopped) {
    const same = (actual: string[], wanted: DueListing[]) => isDeepStrictEqual([...actual].sort(), wanted.map(item => item.resource_id).sort());
    need(same(ids, due.selected), `The listings covered are not the ones due: ${due.selected.map(item => item.resource_id).join(', ') || 'none'}.`);
    need(same(result.deferred, due.deferred), 'The deferred list does not match the other due listings.');
  }

  for (const item of result.listings) {
    const say = (condition: unknown, message: string) => need(condition, `${item.resource_id}: ${message}`);
    const resource = data.resources.find(candidate => candidate.id === item.resource_id);
    if (!resource || !isPublished(resource)) { say(false, 'not a published listing.'); continue; }
    say(item.listing_sha256 === listingHash(data, resource), 'listing fingerprint does not match.');
    const sources = new Map(item.sources.map(source => [source.id, source]));
    say(sources.size === item.sources.length, 'source IDs repeat.');
    for (const source of item.sources) {
      say(validDate(source.checked_on) && source.checked_on <= today, `source ${source.id} has an invalid or future check date.`);
      say(source.access === 'unavailable' ? source.scope === 'silent' && !source.excerpt : source.scope === 'silent' || source.excerpt, `source ${source.id} needs an exact excerpt if it was read for hours, and none if it was unavailable.`);
      say(source.scope !== 'dated' || (source.applies_from && source.applies_to && validDate(source.applies_from) && validDate(source.applies_to) && source.applies_from <= source.applies_to), `dated source ${source.id} needs a start and an end date.`);
    }
    const speaking = item.sources.filter(source => source.access === 'read' && source.scope !== 'silent');
    const official = speaking.filter(source => source.source_kind === 'provider' || source.source_kind === 'local_authority');
    if (item.conclusion === 'confirmed_unchanged') say(official.some(source => source.scope === (resource.schedule.kind === 'dated' ? 'dated' : 'recurring')), 'an official source must state the published hours. Silence confirms nothing.');
    if (item.conclusion === 'nothing_published') say(item.sources.some(source => source.access === 'read') && !speaking.length, 'nothing_published means sources were read and none gave hours.');
    if (item.conclusion === 'source_unavailable') say(!item.sources.some(source => source.access === 'read'), 'source_unavailable means no source could be read.');
    if (item.conclusion === 'sources_conflict') say(speaking.length > 1, 'a conflict needs at least two sources that give hours.');
    if (['sources_conflict', 'nothing_published', 'source_unavailable'].includes(item.conclusion)) say(item.open_questions.length, 'an unresolved listing needs a question for a person.');
    const urgent = due.selected.some(candidate => candidate.resource_id === item.resource_id && candidate.priority === 1);
    say(!urgent || item.open_questions.length || (resource.schedule.kind !== 'dated' && official.some(source => source.scope === 'dated')) || item.corrections.some(correction => correction.path !== 'schedule.note' && correction.path.startsWith('schedule.') && correction.change_kind !== 'bookkeeping'), 'was due for a holiday or an ending schedule, so it needs official dated hours, a schedule correction or an open question.');
    say(item.corrections.length > 0 === (item.conclusion === 'correction_proposed'), 'corrections go with correction_proposed, and only with it.');
    if (!item.corrections.length) continue;

    const target = changed.resources.find(candidate => candidate.id === item.resource_id)!;
    say(new Set(item.corrections.map(correction => correction.path)).size === item.corrections.length, 'a field is corrected twice.');
    say(item.corrections.some(correction => correction.change_kind !== 'bookkeeping'), 'evidence changes alone are not a correction.');
    for (const correction of item.corrections) {
      const { path } = correction, tell = (condition: unknown, message: string) => say(condition, `${path} ${message}`);
      if (!job.correctable_paths[correction.change_kind].includes(path)) { tell(false, `cannot be changed as a ${correction.change_kind} correction. Raise it as an open question.`); continue; }
      tell(isDeepStrictEqual(correction.current, valueAt(resource, path) ?? null), 'does not have the stated current value.');
      tell(!isDeepStrictEqual(correction.proposed, correction.current), 'is not changed.');
      const cited = correction.source_ids.map(id => sources.get(id));
      tell(cited.every(source => source && speaking.includes(source)), 'cites a source that is missing, unread or silent.');
      if (correction.change_kind === 'recurring') tell(cited.some(source => source && official.includes(source) && source.scope === 'recurring'), 'needs an official source for the regular hours. Holiday or temporary hours cannot replace them.');
      if (correction.change_kind === 'dated') tell(cited.some(source => source && official.includes(source)), 'needs an official source.');
      setAt(target, path, correction.proposed);
    }
    // Confirm nothing already on record was dropped, and every new dated entry is inside a cited period.
    const keeps = (path: string, key: string) => {
      const before = (valueAt(resource, path) ?? []) as Record<string, unknown>[], after = valueAt(target, path) ?? [];
      return Array.isArray(after) && before.every(old => after.some(entry => entry?.[key] === old[key] && (path !== 'evidence' || (isDeepStrictEqual({ ...entry, checked_on: old.checked_on }, old) && String(entry.checked_on) >= String(old.checked_on)))));
    };
    say(keeps('evidence', 'id'), 'existing evidence was removed or rewritten.');
    say(keeps('schedule.exceptions', 'date') && keeps('notices', 'id'), 'an existing dated exception or notice was removed.');
    const exceptions = item.corrections.find(correction => correction.path === 'schedule.exceptions');
    if (exceptions && Array.isArray(exceptions.proposed)) for (const entry of exceptions.proposed as Resource['schedule']['exceptions']) {
      if (resource.schedule.exceptions.some(old => isDeepStrictEqual(old, entry))) continue;
      say(exceptions.source_ids.some(id => { const source = sources.get(id); return source && (source.scope === 'recurring' || (source.applies_from! <= entry?.date && entry?.date <= source.applies_to!)); }), `the ${entry?.date} exception is outside every cited period.`);
    }
  }

  const conclusions = result.listings.map(item => item.conclusion);
  const expected = conclusions.some(item => ['sources_conflict', 'nothing_published', 'source_unavailable'].includes(item)) || result.listings.some(item => item.open_questions.length) ? 'review_required' : conclusions.includes('correction_proposed') ? 'proposed_changes_prepared' : 'no_changes_required';
  need(stopped ? result.problems.length : result.outcome === expected, stopped ? 'A blocked or failed result must say what went wrong.' : `The outcome should be ${expected}.`);
  if (!errors.length) try { assertDataset(changed); } catch (error) { errors.push(`The corrected listings are not valid: ${(error as Error).message}`); }
  return errors.length ? { errors } : { errors, dataset: changed };
}
