// SPDX-License-Identifier: MPL-2.0
// The only listing changes that may be made without a person, each with a rule that code can check.
// Every function here is pure. The same code prepares a change, reviews it in GitHub and guards its release.
import { isDeepStrictEqual } from 'node:util';
import type { Dataset, Resource } from '../../src/types.ts';
import { assertDataset, isPublished, validDate } from '../../src/validation.ts';
import { listingHash, sha256 } from '../identity.ts';
import { asChangeRecord, readListingKey, type Change, type ChangeRecord, type Correction, type Policy } from './contract.ts';
import { aboutDate, aboutDay, aboutSeason, alarming, normalize, quotedWhole, type Interval, type Verdict } from './excerpt.ts';

export type Escalation = { reason: string; detail: string };
export type Evidence = { url: string; excerpt: string; observed_at: string; capture_sha256: string; /** Whole page text when available; the excerpt itself on replay. */ page: string };
type Weekly = Resource['schedule']['weekly'][number];
type Exception = Resource['schedule']['exceptions'][number];
type Proposed = Pick<Change, 'rule' | 'path' | 'current' | 'proposed' | 'affected_from' | 'affected_to'>;

const dayWords = ['Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays', 'Sundays'];
const isIntervals = (value: unknown): value is Interval[] => Array.isArray(value) && value.every(item => item && typeof item === 'object' && Object.keys(item).sort().join() === 'closes,opens' && Object.values(item).every(time => typeof time === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time))) && value.every(item => item.opens < item.closes);
/** Where a path points in the listing, in the reduced form a correction uses. */
export function valueOf(resource: Resource, path: string): unknown {
  const { schedule } = resource, [, date] = /date=(.+)\]/.exec(path) ?? [], [, day] = /day=(\d)\]/.exec(path) ?? [];
  if (date) { const entry = schedule.exceptions.find(item => item.date === date); return entry ? { date, intervals: entry.intervals } : null; }
  if (day) return schedule.weekly.find(item => item.day === Number(day)) ?? null;
  return path === 'verification.reviewed_on' ? resource.verification.reviewed_on : (path === 'schedule.valid_from' ? schedule.valid_from : path === 'schedule.valid_to' ? schedule.valid_to : undefined) ?? null;
}
const clock = (time: string) => { const [h, m] = time.split(':').map(Number) as [number, number]; return time === '12:00' ? ['noon', ''] : [`${h % 12 || 12}${m ? `:${String(m).padStart(2, '0')}` : ''}`, h < 12 ? 'a.m.' : 'p.m.']; };
const range = ({ opens, closes }: Interval) => { const [from, half] = clock(opens), [to, last] = clock(closes); return `${from}${half && half !== last ? ` ${half}` : ''}–${to}${last ? ` ${last}` : ''}`; };
/** The plain summary shown for simple weekly hours, or nothing when the hours are not simple. */
export function weeklyNote(weekly: Weekly[]): string | undefined {
  const open = weekly.filter(item => item.state === 'published').sort((a, b) => a.day - b.day);
  if (!open.length || weekly.some(item => item.state === 'unknown') || !open.every(item => isDeepStrictEqual(item.intervals, open[0]!.intervals))) return undefined;
  const days = open.map(item => dayWords[item.day - 1]!);
  return `${days.length > 1 ? `${days.slice(0, -1).join(', ')} and ${days.at(-1)}` : days[0]}, ${open[0]!.intervals.map(range).join(' and ')}`;
}
const mentionsHours = (text: string) => /\d ?(?:am|pm)\b|\d:\d{2}|\b(?:mon|tues|wednes|thurs|fri|satur|sun)days?\b|\bweek(?:day|end)s?\b/.test(normalize(text));
const strings = (value: unknown): string[] => typeof value === 'string' ? [value] : value && typeof value === 'object' ? Object.values(value).flatMap(strings) : [];

const sharedHosts = /(?:^|\.)(?:facebook|instagram|x|twitter|tiktok|youtube|linktr|google|wixsite|eventbrite|weebly|blogspot|wordpress)\.(?:com|ee)$/;
const host = (url: string) => new URL(url).hostname.replace(/^www\./, '');
/** A page counts as the provider's own only if a person already recorded that site as this provider's, and no other listing uses it. */
export function sourceProblem(data: Dataset, resource: Resource, url: string): Escalation | undefined {
  const providers = (item: Resource) => item.evidence.filter(entry => entry.source_kind === 'provider' && entry.url).map(entry => host(entry.url!));
  let name: string; try { const parsed = new URL(url); if (parsed.protocol !== 'https:' || parsed.username || parsed.port) throw new Error(); name = host(url); } catch { return { reason: 'source_not_recognized', detail: 'The source address is not usable.' }; }
  if (!providers(resource).includes(name)) return { reason: 'source_not_recognized', detail: `${name} is not already recorded as this provider's own site.` };
  if (sharedHosts.test(name)) return { reason: 'source_is_shared_platform', detail: `${name} hosts pages for many organizations.` };
  if (data.resources.some(item => item.id !== resource.id && item.publication_status !== 'withdrawn' && providers(item).includes(name))) return { reason: 'source_covers_several_listings', detail: `${name} also serves another listing, so hours could belong to a different place.` };
  return undefined;
}

/** Every reason a person must decide this change. None means the rule is satisfied. */
export function checkChange(data: Dataset, resource: Resource, change: Proposed, evidence: Evidence[], today: string): Escalation[] {
  const found: Escalation[] = [], { schedule } = resource, say = (reason: string, detail: string) => { found.push({ reason, detail: `${change.path}: ${detail}` }); };
  const [, date] = /^schedule\.exceptions\[date=(\d{4}-\d{2}-\d{2})\]$/.exec(change.path) ?? [], [, day] = /^schedule\.weekly\[day=([1-7])\]$/.exec(change.path) ?? [];
  const expected = change.rule === 'regular_hours' ? day : change.rule === 'season_dates' ? /^schedule\.valid_(?:from|to)$/.test(change.path) : change.rule === 'review_refreshed' ? change.path === 'verification.reviewed_on' : date;
  if (!expected) return [{ reason: 'outside_permitted_fields', detail: `${change.path} cannot be changed under ${change.rule}.` }];
  if (!isDeepStrictEqual(change.current, valueOf(resource, change.path))) say('current_value_differs', 'the listing does not have the stated current value.');
  if (isDeepStrictEqual(change.current, change.proposed)) say('nothing_to_change', 'the proposed value is the current one.');
  if (!isPublished(resource) || resource.service_condition !== 'active') say('service_not_active', 'the listing is not an active, published service.');

  if (change.rule === 'past_exception_removed') {
    if (change.proposed !== null || date! >= today) say('not_past', 'only a date that has passed can be removed.');
    if (schedule.kind !== 'weekly') say('schedule_not_simple', 'past dates of a dated schedule are its record.');
    if (change.affected_from !== date || change.affected_to !== date) say('affected_dates_differ', 'the affected dates must be that date.');
    return found;
  }
  if (!schedule.confirmed || !['weekly', 'dated'].includes(schedule.kind)) say('schedule_not_confirmed', 'the published schedule is itself unsettled.');
  if (!evidence.length) say('evidence_missing', 'no source is cited.');
  for (const item of evidence) {
    const problem = sourceProblem(data, resource, item.url); if (problem) found.push(problem);
    if (!quotedWhole(item.page, item.excerpt)) say('quote_not_found', 'the quotation is not on the page as a whole sentence or line.');
    if (alarming.test(normalize(item.excerpt)) || /\bpermanently closed|clos(?:ed|ing) permanently\b/.test(normalize(item.page))) say('possible_closure_or_move', 'the source mentions a lasting closure or a move.');
  }
  // Every cited excerpt must agree, and nothing else on those pages may disagree.
  const support = (ask: (text: string) => Verdict) => {
    const quoted = evidence.map(item => ask(item.excerpt)), pages = evidence.map(item => ask(item.page));
    if (!quoted.includes('supports')) say('not_stated_plainly', 'the quotation does not plainly state this value.');
    if ([...quoted, ...pages].includes('contradicts')) say('sources_conflict', 'the source also gives a different value.');
    else if ([...quoted, ...pages].includes('unclear')) say('unclear_wording', 'the source has wording about this that needs a person to read.');
  };
  const direct = (ids: string[]) => ids.some(id => resource.evidence.find(entry => entry.id === id)?.source_kind === 'direct_confirmation');
  if (change.rule === 'dated_exception') {
    const next = change.proposed as Partial<Exception> | null, old = schedule.exceptions.find(item => item.date === date);
    if (!next || !isDeepStrictEqual(Object.keys(next).sort(), ['date', 'intervals']) || next.date !== date || !isIntervals(next.intervals)) { say('invalid_value', 'a dated entry needs its date and its hours, and nothing else.'); return found; }
    if (!validDate(date!) || date! < today || date! > `${Number(today.slice(0, 4)) + 1}${today.slice(4)}`) say('date_out_of_range', 'the date has passed or is more than a year away.');
    if (change.affected_from !== date || change.affected_to !== date) say('affected_dates_differ', 'the affected dates must be that date.');
    if (old?.confirmed && direct(old.evidence_ids)) say('directly_confirmed', 'the entry came from the provider directly.');
    if (schedule.kind === 'dated') say('schedule_not_simple', 'a season of dates is described in words that a person must rewrite.');
    support(text => aboutDate(text, date!, next.intervals!));
  } else if (change.rule === 'regular_hours') {
    const next = change.proposed as Partial<Weekly> | null;
    if (schedule.kind !== 'weekly' || !next || !isDeepStrictEqual(Object.keys(next).sort(), ['day', 'intervals', 'state']) || next.day !== Number(day) || !isIntervals(next.intervals) || (next.state === 'published') !== next.intervals.length > 0 || !['published', 'closed'].includes(next.state!)) { say('invalid_value', 'a weekday needs its number, state and hours, and nothing else.'); return found; }
    if (change.affected_from !== today || change.affected_to !== null) say('affected_dates_differ', 'regular hours apply from today with no end.');
    if (direct(schedule.evidence_ids)) say('directly_confirmed', 'the regular hours came from the provider directly.');
    if (mentionsHours(schedule.note) && normalize(schedule.note).replace(/\.$/, '') !== normalize(weeklyNote(schedule.weekly) ?? '\0')) say('other_text_mentions_hours', 'the schedule note describes the hours in its own words.');
    if (strings({ ...resource, schedule: null, evidence: null, id: null, official_url: null }).some(mentionsHours)) say('other_text_mentions_hours', 'other text in the listing mentions days or times.');
    if (schedule.weekly.every(item => (item.day === next.day ? next.state : item.state) === 'closed')) say('possible_closure_or_move', 'this would close every day of the week.');
    support(text => aboutDay(text, next.day!, next.intervals!));
  } else if (change.rule === 'season_dates') {
    const value = change.proposed, edge = change.path.slice('schedule.'.length) as 'valid_from' | 'valid_to';
    if (typeof value !== 'string' || !validDate(value)) { say('invalid_value', 'a season date must be a calendar date.'); return found; }
    if (change.affected_from !== value || change.affected_to !== value) say('affected_dates_differ', 'the affected dates must be the new date.');
    if (schedule.kind !== 'weekly') say('schedule_not_simple', 'a season of dates is described in words that a person must rewrite.');
    if (/\d/.test(schedule.note) && normalize(schedule.note).replace(/\.$/, '') !== normalize(weeklyNote(schedule.weekly) ?? '\0')) say('other_text_mentions_hours', 'the schedule note may describe the season in its own words.');
    if (edge === 'valid_to' && value < today) say('date_out_of_range', 'an end date in the past needs a person.');
    support(text => aboutSeason(text, edge, value));
  } else {
    if (change.proposed !== today || change.affected_from !== today || change.affected_to !== today) say('invalid_value', 'a review is dated the day it happened.');
    if (schedule.kind !== 'weekly' || schedule.weekly.some(item => item.state === 'unknown')) say('schedule_not_simple', 'only plain weekly hours can be rechecked without a person.');
    if (direct(schedule.evidence_ids)) say('directly_confirmed', 'the regular hours came from the provider directly.');
    const cited = new Set(evidence.map(item => item.url));
    if (resource.evidence.some(entry => schedule.evidence_ids.includes(entry.id) && entry.url && !cited.has(entry.url))) say('evidence_missing', 'every source behind the regular hours must be read again.');
    for (const item of schedule.weekly.filter(entry => entry.state === 'published')) support(text => aboutDay(text, item.day, item.intervals as Interval[]));
  }
  return found.filter((item, index) => found.findIndex(other => isDeepStrictEqual(other, item)) === index);
}

/** Apply checked changes to one listing. Notes and evidence entries are written here, never by the worker. */
function applyTo(resource: Resource, changes: Change[], today: string): Resource {
  const next = structuredClone(resource), { schedule } = next, ids = new Map<string, string>();
  const cite = (change: Change) => change.sources.map(({ url }) => {
    if (!ids.has(url)) {
      let id = `provider-check-${today}`; for (let n = 2; next.evidence.some(item => item.id === id); n++) id = `provider-check-${today}-${n}`;
      next.evidence.push({ id, source_kind: 'provider', url, checked_on: today, note: `Provider page checked ${today}. It states these hours in plain words.`, supports: ['schedule'] });
      ids.set(url, id);
    }
    return ids.get(url)!;
  });
  for (const change of changes) {
    const evidence_ids = cite(change), date = /date=(.+)\]/.exec(change.path)?.[1];
    if (change.rule === 'dated_exception' || change.rule === 'past_exception_removed') {
      schedule.exceptions = schedule.exceptions.filter(item => item.date !== date);
      if (change.rule === 'dated_exception') {
        const { intervals } = change.proposed as { intervals: Exception['intervals'] };
        schedule.exceptions.push({ date: date!, confirmed: true, intervals, note: intervals.length ? 'Hours for this date only, according to the provider.' : 'Closed on this date, according to the provider.', evidence_ids });
        schedule.exceptions.sort((a, b) => a.date < b.date ? -1 : 1);
      }
      continue;
    }
    if (change.rule === 'regular_hours') {
      const weekly = change.proposed as Weekly, note = mentionsHours(schedule.note);
      schedule.weekly = schedule.weekly.map(item => item.day === weekly.day ? weekly : item);
      if (note) schedule.note = weeklyNote(schedule.weekly) ? `${weeklyNote(schedule.weekly)}` : 'Regular weekly hours are listed below.';
    } else if (change.rule === 'season_dates') { if (change.path.endsWith('valid_to')) schedule.valid_to = change.proposed as string; else schedule.valid_from = change.proposed as string; }
    schedule.evidence_ids = [...new Set([...schedule.evidence_ids, ...evidence_ids])];
  }
  // An earlier automated check that nothing cites any more is replaced by today's.
  if (ids.size) {
    const current = [...ids.values()];
    if (current.some(id => schedule.evidence_ids.includes(id))) schedule.evidence_ids = schedule.evidence_ids.filter(id => !/^provider-check-/.test(id) || current.includes(id));
    const used = new Set([...schedule.evidence_ids, ...schedule.exceptions.flatMap(item => item.evidence_ids), ...(next.notices ?? []).flatMap(item => item.evidence_ids)]);
    next.evidence = next.evidence.filter(item => !/^provider-check-/.test(item.id) || used.has(item.id));
    if (next.verification.reviewed_on < today) next.verification.reviewed_on = today;
  }
  if (next.updated_on < today) next.updated_on = today;
  return next;
}
/** Changes that are each fine can still add up to a closure. */
function lastingClosure(before: Resource, after: Resource): boolean {
  const closed = (item: Resource) => item.schedule.exceptions.filter(entry => !entry.intervals.length).length;
  return (after.schedule.kind === 'weekly' && after.schedule.weekly.every(item => item.state === 'closed')) || closed(after) - closed(before) > 31;
}
/** Rewrite only the changed listings, so every other byte of the file stays as it was. */
function splice(text: string, changed: Map<string, Resource>): string {
  const start = /^ {2}"resources": \[/m.exec(text); if (!start) throw new Error('The listings file has an unexpected layout');
  let out = text.slice(0, start.index + start[0].length), at = start.index + start[0].length, depth = 0, from = -1, quoted = false;
  for (let index = at; index < text.length; index++) {
    const char = text[index];
    if (quoted) { if (char === '\\') index++; else if (char === '"') quoted = false; continue; }
    if (char === '"') quoted = true;
    else if (char === '{' || char === '[') { if (!depth++) from = index; }
    else if (char === ']' && !depth) break;
    else if ((char === '}' || char === ']') && !--depth) {
      const item = JSON.parse(text.slice(from, index + 1)) as Resource, next = changed.get(item.id);
      out += text.slice(at, from) + (next ? JSON.stringify(next, null, 2).replaceAll('\n', '\n    ') : text.slice(from, index + 1)); at = index + 1;
    }
  }
  return out + text.slice(at);
}
export function applyChanges(text: string, changes: Change[], today: string): string {
  const data = JSON.parse(text) as Dataset, changed = new Map<string, Resource>();
  for (const id of new Set(changes.map(change => readListingKey(change.listing_key)?.id))) {
    const resource = data.resources.find(item => item.id === id); if (!resource) throw new Error(`Unknown listing: ${id}`);
    const next = applyTo(resource, changes.filter(change => readListingKey(change.listing_key)?.id === id), today);
    if (lastingClosure(resource, next)) throw new Error(`${id}: together these changes would close the service (possible_closure_or_move)`);
    changed.set(resource.id, next);
  }
  const next = splice(text, changed), after: unknown = JSON.parse(next);
  if (!isDeepStrictEqual(after, { ...data, resources: data.resources.map(item => changed.get(item.id) ?? item) })) throw new Error('The rewritten file does not match the intended change');
  assertDataset(after);
  return next;
}
export const asEvidence = (change: Change): Evidence[] => change.sources.map(source => ({ ...source, page: source.excerpt }));

/** Work a recorded change out again from the previous listings. Returns every problem, and the listings only when there are none. */
export function replay(value: unknown, baseText: string, policy: Policy, options: { checkPolicy?: string } = {}): { errors: string[]; text?: string; record?: ChangeRecord } {
  let record: ChangeRecord;
  try { record = asChangeRecord(value); } catch (error) { return { errors: [(error as Error).message] }; }
  const errors: string[] = [], data = JSON.parse(baseText) as Dataset, community = policy.communities[record.community];
  assertDataset(data);
  if (!community) errors.push(`${record.community} is not part of this job.`);
  if (record.job_id !== policy.job_id) errors.push('The record belongs to another job.');
  if (options.checkPolicy && record.policy_sha256 !== options.checkPolicy) errors.push('The record was made under different settings.');
  if (record.base_dataset_sha256 !== sha256(baseText)) errors.push('The record starts from different listings.');
  if (!validDate(record.recorded_on)) errors.push('The record date is invalid.');
  if (new Set(record.changes.map(change => change.listing_key + change.path)).size !== record.changes.length) errors.push('A field is changed twice.');
  if (new Set(record.changes.map(change => change.listing_key)).size > policy.max_listings) errors.push('The record covers too many listings.');
  for (const change of record.changes) {
    const key = readListingKey(change.listing_key), resource = data.resources.find(item => item.id === key?.id);
    if (!key || key.community !== record.community || !resource) { errors.push(`${change.listing_key} is not a listing in ${record.community}.`); continue; }
    if (!community?.autonomous_listings.includes(resource.id)) errors.push(`${resource.id} is not cleared for changes without a person.`);
    if (change.listing_sha256 !== listingHash(data, resource)) errors.push(`${resource.id}: the listing fingerprint does not match.`);
    if (change.sources.some(source => Math.abs(Date.parse(source.observed_at) - Date.parse(`${record.recorded_on}T12:00:00Z`)) > 2 * 86400000)) errors.push(`${resource.id}: the evidence is old.`);
    errors.push(...checkChange(data, resource, change, asEvidence(change), record.recorded_on).map(item => `${resource.id}: ${item.detail} (${item.reason})`));
  }
  if (errors.length) return { errors };
  try {
    const text = applyChanges(baseText, record.changes, record.recorded_on);
    return record.result_dataset_sha256 === sha256(text) ? { errors, text, record } : { errors: ['The recorded result does not match the changes.'] };
  } catch (error) { return { errors: [(error as Error).message] }; }
}
export const correctionFields = ({ rule, path, current, proposed, affected_from, affected_to }: Correction): Proposed => ({ rule, path, current, proposed, affected_from, affected_to });
/** Move an accepted change onto newer listings. It still has to pass every rule, and the changed listings must be untouched. */
export function rebase(record: ChangeRecord, text: string, policy: Policy): ReturnType<typeof replay> {
  let next: ChangeRecord;
  try { next = { ...record, base_dataset_sha256: sha256(text), result_dataset_sha256: sha256(applyChanges(text, record.changes, record.recorded_on)) }; } catch (error) { return { errors: [(error as Error).message] }; }
  return replay(next, text, policy);
}
