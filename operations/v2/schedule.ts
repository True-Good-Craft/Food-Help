// SPDX-License-Identifier: MPL-2.0
// Which listings may be investigated, in what order, and when each is due again.
import type { Dataset, Resource, Site } from '../../src/types.ts';
import { isPublished, validDate } from '../../src/validation.ts';
import { listingHash } from '../identity.ts';
import { addDays, readListingKey, weekday, type Policy } from './contract.ts';

/** One row of the operational queue. Only whether a hold exists is needed here, never its private text. */
export type QueueRow = { listing_key: string; published_state: string; source_hash: string; last_investigation: string | null; investigation_outcome: string; next_investigation: string | null; pending_resolution: boolean; active_assignment: boolean; pending_proposal: boolean; consecutive_failures: number };
export type Exclusion = 'missing_identifier' | 'duplicate_identifier' | 'other_community' | 'not_published' | 'unknown_listing' | 'fingerprint_mismatch' | 'pending_resolution' | 'active_assignment' | 'pending_proposal' | 'failed_before' | 'claimed' | 'invalid_date' | 'not_due';
export type Candidate = { listing_key: string; resource: Resource; priority: 1 | 2 | 3; due: string; reasons: string[] };
export type Queue = { selected: Candidate[]; waiting: Candidate[]; excluded: { listing_key: string; reason: Exclusion }[] };

/** Listed public holidays in the window on which this listing would normally run and has no confirmed entry. */
export function uncertainHolidays(resource: Resource, site: Site, from: string, days: number): string[] {
  const { schedule } = resource;
  return (site.jurisdiction?.warning_dates ?? []).map(item => item.date).sort().filter(date => date >= from && date <= addDays(from, days)
    && !schedule.exceptions.some(item => item.date === date && item.confirmed)
    && !(schedule.kind === 'dated' || (schedule.kind === 'weekly' && schedule.weekly.find(item => item.day === weekday(date))?.state === 'closed')));
}
const why = (row: QueueRow, today: string, claimed: ReadonlySet<string>): Exclusion | undefined =>
  row.published_state !== 'Published' ? 'not_published'
    : row.pending_resolution ? 'pending_resolution'
      : row.active_assignment ? 'active_assignment'
        : row.pending_proposal ? 'pending_proposal'
          : claimed.has(row.listing_key) ? 'claimed'
            : row.consecutive_failures > 0 ? 'failed_before' // Automatic retries are zero: a person clears the counter.
              : row.next_investigation && !validDate(row.next_investigation) ? 'invalid_date'
                : row.next_investigation && row.next_investigation > today ? 'not_due' : undefined;

export function selectBatch(input: { rows: QueueRow[]; data: Dataset; site: Site; community: string; policy: Policy; today: string; claimed?: ReadonlySet<string> }): Queue {
  const { rows, data, site, community, policy, today, claimed = new Set<string>() } = input;
  const excluded: Queue['excluded'] = [], candidates: Candidate[] = [];
  const counts = new Map<string, number>();
  for (const row of rows) counts.set(row.listing_key, (counts.get(row.listing_key) ?? 0) + 1);
  for (const row of rows) {
    const refuse = (reason: Exclusion) => { excluded.push({ listing_key: row.listing_key, reason }); };
    const key = readListingKey(row.listing_key ?? '');
    if (!key) { refuse('missing_identifier'); continue; }
    if (counts.get(row.listing_key)! > 1) { refuse('duplicate_identifier'); continue; }
    if (key.community !== community) { refuse('other_community'); continue; }
    const reason = why(row, today, claimed);
    if (reason) { refuse(reason); continue; }
    const resource = data.resources.find(item => item.id === key.id);
    if (!resource || !isPublished(resource)) { refuse('unknown_listing'); continue; }
    if (row.source_hash !== listingHash(data, resource)) { refuse('fingerprint_mismatch'); continue; }
    const holidays = uncertainHolidays(resource, site, today, policy.holiday_lookahead_days).map(date => `No confirmed hours for the ${date} holiday.`);
    const end = resource.schedule.valid_to, ending = end !== undefined && end <= addDays(today, policy.seasonal_lookahead_days);
    const due = row.next_investigation ?? '';
    candidates.push({ listing_key: row.listing_key, resource, due, priority: holidays.length ? 1 : ending ? 2 : 3,
      reasons: [...holidays, ...(ending ? [`Published schedule ${end < today ? 'ended' : 'ends'} ${end}.`] : []), due ? `Due ${due}.` : 'Never scheduled.'] });
  }
  candidates.sort((a, b) => a.priority - b.priority || (a.due < b.due ? -1 : a.due > b.due ? 1 : 0) || (a.listing_key < b.listing_key ? -1 : 1));
  return { selected: candidates.slice(0, policy.max_listings), waiting: candidates.slice(policy.max_listings), excluded };
}

/** Next date for a settled listing: the normal interval, or sooner when a holiday or an ending season needs a look first. */
export function nextAfterConfirmed(resource: Resource, site: Site, policy: Policy, today: string): string {
  const latest = addDays(today, policy.confirmed_recheck_days);
  const early = uncertainHolidays(resource, site, addDays(today, 1), policy.confirmed_recheck_days + policy.holiday_lookahead_days).map(date => addDays(date, -policy.holiday_lookahead_days));
  if (resource.schedule.valid_to) early.push(addDays(resource.schedule.valid_to, -policy.seasonal_lookahead_days));
  return [latest, ...early.filter(date => date > today)].sort()[0]!;
}
/** Follow-up date for an unsettled listing: a week, or the day before the first uncertain holiday if that is sooner. */
export function nextAfterUnresolved(resource: Resource, site: Site, policy: Policy, today: string): string {
  const holiday = uncertainHolidays(resource, site, today, policy.unresolved_followup_days)[0];
  const sooner = holiday ? addDays(holiday, -1) : undefined, usual = addDays(today, policy.unresolved_followup_days);
  return sooner && sooner < usual ? (sooner < today ? today : sooner) : usual;
}
