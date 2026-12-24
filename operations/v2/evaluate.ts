// SPDX-License-Identifier: MPL-2.0
// Decides what a worker's result means. The worker reports; this code settles, suggests, publishes or escalates.
import { isDeepStrictEqual } from 'node:util';
import type { Dataset, Site } from '../../src/types.ts';
import { assertDataset } from '../../src/validation.ts';
import { canonical, listingHash, sha256 } from '../identity.ts';
import { applyChanges, checkChange, correctionFields, sourceProblem, type Escalation, type Evidence } from './corrections.ts';
import { policyHash, readListingKey, type Change, type ChangeRecord, type Finding, type JobResult, type Packet, type Policy } from './contract.ts';
import { aboutDay, quotedWhole } from './excerpt.ts';
import { nextAfterConfirmed, nextAfterUnresolved, uncertainHolidays } from './schedule.ts';

/** What the execution service itself saw at an address. The worker's own reading is never enough. */
export type Capture = { url: string; observed_at: string; status: 'read' | 'unavailable'; text: string; sha256: string };
export type Outcome = 'Confirmed unchanged' | 'Correction suggested' | 'Needs confirmation' | 'Source inaccessible' | 'Conflicting evidence';
export type Settled = { listing_key: string; outcome: Outcome; disposition: 'settled' | 'propose' | 'publish' | 'follow_up'; next_investigation: string; changes: Change[]; escalations: Escalation[]; questions: string[] };
export type Evaluation = { errors: string[]; settled: Settled[]; record?: ChangeRecord; text?: string };
export type Context = { packet: Packet; policy: Policy; site: Site; datasetText: string; captures: ReadonlyMap<string, Capture>; now: Date };

const minutes = 60000;
/** Problems with the result as a whole. Any one of them means nothing in it is accepted. */
export function checkEnvelope(result: JobResult, { packet, policy, datasetText, now }: Omit<Context, 'captures' | 'site'>): string[] {
  const errors: string[] = [], need = (condition: unknown, message: string) => { if (!condition) errors.push(message); };
  const data = JSON.parse(datasetText) as Dataset, started = Date.parse(result.started_at), finished = Date.parse(result.finished_at);
  need(isDeepStrictEqual(result.reference, packet.reference), 'The result answers a different reference.');
  need(result.job_id === packet.job_id && packet.job_id === policy.job_id, 'The result is for a different job.');
  need(isDeepStrictEqual(result.base, packet.base), 'The result was made against a different source.');
  need(packet.base.dataset_sha256 === sha256(datasetText), 'The listings changed since this work was issued.');
  need(result.policy_sha256 === packet.policy_sha256 && packet.policy_sha256 === policyHash(policy), 'The settings changed since this work was issued.');
  need(started >= Date.parse(packet.issued_at) - minutes && started <= finished && finished <= now.getTime() + minutes, 'The start and finish times do not fit this run.');
  need(now.getTime() < Date.parse(packet.expires_at), 'The run has expired.');
  const wanted = packet.listings.map(item => item.listing_key).sort(), given = result.findings.map(item => item.listing_key).sort();
  if (result.status !== 'completed') { need(result.problems.length, 'A blocked or failed result must say what went wrong.'); return errors; }
  need(isDeepStrictEqual(wanted, given), 'A completed result needs exactly one finding for each assigned listing.');
  for (const finding of result.findings) {
    const say = (condition: unknown, message: string) => need(condition, `${finding.listing_key}: ${message}`);
    const listing = packet.listings.find(item => item.listing_key === finding.listing_key), resource = data.resources.find(item => item.id === readListingKey(finding.listing_key)?.id);
    if (!listing || !resource) continue;
    say(finding.listing_sha256 === listing.listing_sha256 && listing.listing_sha256 === listingHash(data, resource), 'the listing fingerprint does not match.');
    const ids = finding.sources.map(source => source.id), sources = new Set(ids);
    say(sources.size === ids.length, 'source IDs repeat.');
    say(finding.sources.length, 'at least one source must have been tried.');
    for (const source of finding.sources) {
      const at = Date.parse(source.observed_at);
      say(at >= Date.parse(packet.issued_at) - minutes && at <= now.getTime() + minutes, `source ${source.id} was not read during this run.`);
      say(source.access === 'read' ? (source.scope === 'silent') === !source.excerpt : source.scope === 'silent' && !source.excerpt, `source ${source.id} needs an exact quotation if it gives hours, and none otherwise.`);
    }
    say(finding.corrections.length > 0 === (finding.conclusion === 'correction_suggested'), 'corrections go with correction_suggested, and only with it.');
    say(new Set(finding.corrections.map(item => item.path)).size === finding.corrections.length, 'a field is corrected twice.');
    for (const correction of finding.corrections) say(correction.source_ids.every(id => sources.has(id) && finding.sources.find(source => source.id === id)!.excerpt), `${correction.path} cites a source that is missing or silent.`);
    if (finding.conclusion === 'confirmed_unchanged') say(finding.sources.some(source => source.excerpt), 'silence confirms nothing.');
    if (finding.conclusion === 'source_unavailable') say(finding.sources.every(source => source.access === 'unavailable'), 'source_unavailable means no source could be read.');
    if (['needs_confirmation', 'sources_conflict', 'source_unavailable'].includes(finding.conclusion)) say(finding.open_questions.length, 'an unsettled listing needs a question for a person.');
  }
  return errors;
}

export function evaluate(result: JobResult, context: Context): Evaluation {
  const { packet, policy, site, datasetText, captures, now } = context, errors = checkEnvelope(result, context);
  if (errors.length || result.status !== 'completed') return { errors, settled: [] };
  const data = JSON.parse(datasetText) as Dataset; assertDataset(data);
  const { today, community, reference: { mode } } = packet, cleared = policy.communities[community]?.autonomous_listings ?? [];
  const settled = result.findings.map((finding): Settled => {
    const resource = data.resources.find(item => item.id === readListingKey(finding.listing_key)!.id)!, escalations: Escalation[] = [];
    const evidenceFor = (ids: string[]): Evidence[] => finding.sources.filter(source => ids.includes(source.id) && source.excerpt).flatMap(source => {
      const capture = captures.get(source.url);
      if (!capture || capture.status !== 'read' || now.getTime() - Date.parse(capture.observed_at) > policy.capture_max_age_minutes * minutes) { escalations.push({ reason: 'source_inaccessible', detail: `${source.url} could not be read independently.` }); return []; }
      return [{ url: source.url, excerpt: source.excerpt!, observed_at: capture.observed_at, capture_sha256: capture.sha256, page: capture.text }];
    });
    const change = (fields: Omit<Change, 'listing_key' | 'listing_sha256' | 'validation' | 'sources'>, evidence: Evidence[]): Change => ({ listing_key: finding.listing_key, listing_sha256: finding.listing_sha256, ...fields, validation: 'passed', sources: evidence.map(({ url, excerpt, observed_at, capture_sha256 }) => ({ url, excerpt, observed_at, capture_sha256 })) });
    const follow = (outcome: Outcome): Settled => ({ listing_key: finding.listing_key, outcome, disposition: 'follow_up', next_investigation: nextAfterUnresolved(resource, site, policy, today), changes: [], escalations: escalations.filter((item, index) => escalations.findIndex(other => isDeepStrictEqual(other, item)) === index), questions: finding.open_questions });
    const outcomeFor = (): Outcome => escalations.some(item => item.reason === 'sources_conflict') ? 'Conflicting evidence' : escalations.some(item => item.reason === 'source_inaccessible') ? 'Source inaccessible' : 'Needs confirmation';

    if (finding.conclusion === 'source_unavailable') return follow('Source inaccessible');
    if (finding.conclusion === 'sources_conflict') return follow('Conflicting evidence');
    if (finding.conclusion === 'needs_confirmation' || finding.open_questions.length) return follow('Needs confirmation');

    let after = resource; const changes: Change[] = [];
    if (finding.conclusion === 'correction_suggested') {
      for (const correction of finding.corrections) {
        const evidence = evidenceFor(correction.source_ids), problems = checkChange(data, resource, correctionFields(correction), evidence, today);
        escalations.push(...problems); changes.push(change(correctionFields(correction), evidence));
      }
      if (!escalations.length) try { after = (JSON.parse(applyChanges(datasetText, changes, today)) as Dataset).resources.find(item => item.id === resource.id)!; } catch (error) { escalations.push({ reason: 'validation_failed', detail: (error as Error).message }); }
    } else {
      const evidence = evidenceFor(finding.sources.map(source => source.id));
      for (const item of evidence) if (!quotedWhole(item.page, item.excerpt)) escalations.push({ reason: 'quote_not_found', detail: `The quotation is not on ${item.url} as a whole sentence or line.` });
      if (!evidence.some(item => !['source_not_recognized'].includes(sourceProblem(data, resource, item.url)?.reason ?? ''))) escalations.push({ reason: 'source_not_recognized', detail: 'No cited page is already recorded as the provider’s own.' });
      if (resource.schedule.kind === 'weekly') for (const item of resource.schedule.weekly.filter(entry => entry.state === 'published')) if (evidence.some(entry => aboutDay(entry.excerpt, item.day, item.intervals) === 'contradicts')) escalations.push({ reason: 'sources_conflict', detail: 'The quotation gives different hours from the listing.' });
      if (mode === 'execution' && !escalations.length && cleared.includes(resource.id)) {
        const fields = { rule: 'review_refreshed' as const, path: 'verification.reviewed_on', current: resource.verification.reviewed_on, proposed: today, affected_from: today, affected_to: today };
        // A review that code cannot confirm is still a sound finding. It just does not touch the public review date.
        if (!checkChange(data, resource, fields, evidence, today).length) changes.push(change(fields, evidence));
      }
    }
    const holidays = uncertainHolidays(after, site, today, policy.holiday_lookahead_days);
    if (holidays.length) escalations.push({ reason: 'holiday_unconfirmed', detail: `No confirmed hours for ${holidays.join(', ')}.` });
    if (after.schedule.valid_to && after.schedule.valid_to < today) escalations.push({ reason: 'season_ended', detail: `The published schedule ended ${after.schedule.valid_to}.` });

    if (escalations.length) {
      const partly = finding.conclusion === 'correction_suggested';
      const settledAs = follow(outcomeFor()); return partly && settledAs.outcome === 'Needs confirmation' ? { ...settledAs, outcome: 'Correction suggested' } : settledAs;
    }
    const next = nextAfterConfirmed(after, site, policy, today);
    if (!changes.length) return { listing_key: finding.listing_key, outcome: 'Confirmed unchanged', disposition: 'settled', next_investigation: next, changes, escalations, questions: [] };
    if (mode === 'execution' && !cleared.includes(resource.id)) { escalations.push({ reason: 'not_cleared', detail: `${resource.id} is not cleared for changes without a person.` }); return { ...follow('Correction suggested'), disposition: 'propose', changes }; }
    return { listing_key: finding.listing_key, outcome: finding.conclusion === 'confirmed_unchanged' ? 'Confirmed unchanged' : 'Correction suggested', disposition: mode === 'execution' ? 'publish' : mode === 'proposal' ? 'propose' : 'follow_up', next_investigation: mode === 'execution' ? next : nextAfterUnresolved(resource, site, policy, today), changes, escalations, questions: [] };
  });
  const changes = settled.filter(item => item.disposition === 'publish').flatMap(item => item.changes);
  if (!changes.length) return { errors, settled };
  const text = applyChanges(datasetText, changes, today);
  const record: ChangeRecord = { version: 2, run_id: packet.reference.run_id, job_id: packet.job_id, community, recorded_on: today, policy_sha256: packet.policy_sha256, base_dataset_sha256: packet.base.dataset_sha256, result_dataset_sha256: sha256(text), changes };
  return { errors, settled, record, text };
}
/** Same content, same identity, whatever the key order. */
export const resultHash = (result: JobResult) => sha256(canonical(result));
export type { Finding };
