// SPDX-License-Identifier: MPL-2.0
// What an accepted result means for the operational records. Shared by direct execution and the simulated service.
import { sha256 } from '../identity.ts';
import { addDays, listingKey, localInstant, type Policy } from './contract.ts';
import type { Settled } from './evaluate.ts';

export const openQuestions = (item: Settled) => [...item.questions, ...item.escalations.map(entry => entry.detail)].join('\n') || 'A correction was suggested. Decide whether to propose it.';
/** Investigation dates move when a result is accepted, whatever happens to publication. */
export const investigated = (item: Settled, today: string) => ({ 'Last Investigation': today, 'Investigation Outcome': item.outcome, 'Next Investigation': item.next_investigation, 'Consecutive Failures': 0 });
export const followUpKey = (community: string, id: string, today: string) => listingKey(community, `verify-${id}-${today}`);
export const webKey = (url: string, excerpt: string, today: string) => `web:${sha256(`${url} ${excerpt}`).slice(0, 24)}:${today}`;
export const webEvidence = (source: { url: string; excerpt: string; observed_at: string }) => ({ Channel: 'Other', Direction: 'Internal', 'Source System': 'Web', 'Original URL': source.url, 'Occurred At': source.observed_at, 'Relevant Content': source.excerpt });
export function summarize(settled: Settled[]): string {
  return `${settled.length} checked; ${settled.filter(item => item.outcome === 'Confirmed unchanged').length} confirmed; ${settled.flatMap(item => item.changes).length} changes prepared; ${settled.filter(item => ['follow_up', 'propose'].includes(item.disposition)).length} need a person.`;
}
export const nextDue = (today: string, policy: Policy) => localInstant(addDays(today, 1), policy.run_at, policy.time_zone);
