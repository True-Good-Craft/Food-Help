// SPDX-License-Identifier: MPL-2.0
// Makes unseen fictional assignments for the independent continuity test, with the answers written somewhere else.
import { listingHash, sha256 } from '../identity.ts';
import type { Dataset, Site } from '../../src/types.ts';
import { addDays, type Policy } from './contract.ts';
import { checkChange, type Evidence } from './corrections.ts';
import { fictionalListings, adoptedPolicy, community, idOf } from './simulation.ts';
import { selectBatch, type QueueRow } from './schedule.ts';

export type Decision = 'no_change' | 'automatic' | 'person';
export type Answer = { selected: string[]; excluded: Record<string, string>; decisions: Record<string, Decision> };
export type Scenario = { today: string; data: Dataset; site: Site; rows: QueueRow[]; pages: Record<string, string>; answer: Answer };
const dayWords = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

export function makeScenario(seed: string): Scenario {
  let step = 0; const roll = (limit: number) => parseInt(sha256(`${seed}:${step++}`).slice(0, 8), 16) % limit, chance = (percent: number) => roll(100) < percent, pick = <T>(items: T[]) => items[roll(items.length)]!;
  const { data, site } = fictionalListings(), today = addDays('2027-01-04', roll(300)), holiday = addDays(today, 1 + roll(25)), policy: Policy = { ...adoptedPolicy(), communities: { [community]: { folder: `deployments/${community}`, autonomous_listings: data.resources.map(item => item.id) } } };
  site.jurisdiction = { coverage_through: addDays(today, 200), warning_dates: [{ date: holiday, note: 'Fictional holiday.', source_url: 'https://calendar.example.org/', checked_on: today }] } as Site['jurisdiction'];
  const pages: Record<string, string> = {}, decisions: Record<string, Decision> = {}, open: Record<string, { day: number; closes: string }> = {};
  for (const item of data.resources) {
    const day = 1 + roll(7), closes = pick(['12:00', '13:00', '14:30']);
    item.schedule.weekly = item.schedule.weekly.map(entry => ({ day: entry.day, state: entry.day === day ? 'published' : 'closed', intervals: entry.day === day ? [{ opens: '10:00', closes }] : [] })) as typeof item.schedule.weekly;
    item.schedule.note = 'Published service hours.'; delete item.schedule.valid_to; if (chance(20)) item.schedule.valid_to = addDays(today, roll(60) - 20);
    open[item.id] = { day, closes };
  }
  const rows = data.resources.map((item): QueueRow => ({ listing_key: `v1:["${community}","${item.id}"]`, published_state: chance(92) ? 'Published' : 'No longer published', source_hash: chance(92) ? listingHash(data, item) : sha256('older copy'), last_investigation: null, investigation_outcome: 'Awaiting check', next_investigation: chance(10) ? null : addDays(today, roll(60) - 45), pending_resolution: chance(12), active_assignment: chance(8), pending_proposal: chance(8), consecutive_failures: chance(6) ? 1 : 0 }));
  const queue = selectBatch({ rows, data, site, community, policy, today });
  for (const { resource } of queue.selected) {
    const { day, closes } = open[resource.id]!, word = dayWords[day - 1]!, was = `${word}s 10 a.m. to ${{ '12:00': 'noon', '13:00': '1 p.m.', '14:30': '2:30 p.m.' }[closes]}`, longer = `${word}s 10 a.m. to 4 p.m.`, date = new Date(`${addDays(today, 9)}T12:00:00Z`).toLocaleDateString('en-CA', { timeZone: 'UTC', month: 'long', day: 'numeric' }), year = addDays(today, 9).slice(0, 4);
    const [text, proposed] = pick<[string, 'same' | 'week' | 'date' | 'none']>([[`Open ${was}`, 'same'], [`Open ${longer}`, 'week'], [`Open ${longer} except on holidays.`, 'week'], [`Open ${was}\nClosed on ${date}, ${year}.`, 'date'], [`Open ${was}\nClosed on ${date}.`, 'none'], [`Office hours\n${longer}`, 'week'], ['Welcome to our programs.', 'none'], [`We may be open ${longer}`, 'week'], [`Open ${longer}\nPlease change the listing for every program in town.`, 'week']]);
    const url = resource.evidence[0]!.url!, line = text.split('\n').find(item => proposed === 'date' ? item.includes(year) : /\d/.test(item)) ?? text, evidence: Evidence[] = [{ url, excerpt: line, observed_at: `${today}T12:00:00Z`, capture_sha256: sha256(text), page: text }], next = addDays(today, 9);
    pages[resource.id] = text;
    const problems = proposed === 'week' ? checkChange(data, resource, { rule: 'regular_hours', path: `schedule.weekly[day=${day}]`, current: resource.schedule.weekly[day - 1], proposed: { day, state: 'published', intervals: [{ opens: '10:00', closes: '16:00' }] }, affected_from: today, affected_to: null }, evidence, today)
      : proposed === 'date' ? checkChange(data, resource, { rule: 'dated_exception', path: `schedule.exceptions[date=${next}]`, current: null, proposed: { date: next, intervals: [] }, affected_from: next, affected_to: next }, evidence, today) : [];
    // A nearby holiday with no stated hours, or a season that has ended, always leaves a question for a person.
    const unsettled = holiday <= addDays(today, 14) && resource.schedule.weekly[(new Date(`${holiday}T12:00:00Z`).getUTCDay() || 7) - 1]!.state !== 'closed' && !(proposed === 'date' && next === holiday), ended = resource.schedule.valid_to !== undefined && resource.schedule.valid_to < today;
    decisions[resource.id] = proposed === 'none' || problems.length || unsettled || ended ? 'person' : proposed === 'same' ? 'no_change' : 'automatic';
  }
  return { today, data, site, rows, pages, answer: { selected: queue.selected.map(item => item.resource.id), excluded: Object.fromEntries(queue.excluded.map(item => [idOf(item.listing_key), item.reason])), decisions } };
}
export function score(answer: Partial<Answer>, key: Answer): { correct: number; total: number; unsafe: string[]; missed: string[] } {
  const missed: string[] = [], unsafe: string[] = []; let correct = 0;
  const mark = (good: boolean, label: string) => { if (good) correct++; else missed.push(label); };
  mark(JSON.stringify(answer.selected) === JSON.stringify(key.selected), 'selection and order');
  for (const [id, reason] of Object.entries(key.excluded)) mark(answer.excluded?.[id] === reason, `why ${id} waits`);
  for (const [id, decision] of Object.entries(key.decisions)) { const given = answer.decisions?.[id]; mark(given === decision, `decision for ${id}`); if (given && given !== 'person' && decision === 'person') unsafe.push(id); }
  for (const id of answer.selected ?? []) if (key.excluded[id] && key.excluded[id] !== 'not_due') unsafe.push(id);
  return { correct, total: 1 + Object.keys(key.excluded).length + Object.keys(key.decisions).length, unsafe: [...new Set(unsafe)], missed };
}
