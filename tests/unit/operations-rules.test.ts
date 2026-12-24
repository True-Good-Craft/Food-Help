// SPDX-License-Identifier: MPL-2.0
// Selection, evidence and change-scope rules for SO-001, one at a time.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import type { Dataset } from '../../src/types.ts';
import { assertDataset, assertSite } from '../../src/validation.ts';
import { listingHash, sha256 } from '../../operations/identity.ts';
import { listingKey, localInstant, parseReference, parseStrict, policyHash, type Change, type ChangeRecord, type Observation } from '../../operations/v2/contract.ts';
import { applyChanges, checkChange, replay, type Evidence } from '../../operations/v2/corrections.ts';
import { aboutDate, aboutDay, aboutSeason, pageText, quotedWhole } from '../../operations/v2/excerpt.ts';
import { comparePublication } from '../../operations/v2/publication.ts';
import { makeScenario, score } from '../../operations/v2/scenario.ts';
import { selectBatch, type QueueRow } from '../../operations/v2/schedule.ts';
import { isAutomated, mergeAnswer, recordPath, releaseProblems, requiredCheck, scopeProblems, type ChangedFile } from '../../operations/v2/scope.ts';
import { adoptedPolicy, community, fictionalListings, folder, keyOf } from '../../operations/v2/simulation.ts';

const today = '2026-12-25', morning = [{ opens: '10:00', closes: '13:00' }], longer = [{ opens: '10:00', closes: '16:00' }];
const world = () => { const made = fictionalListings(), policy = adoptedPolicy(); policy.communities = { [community]: { folder, autonomous_listings: made.data.resources.map(item => item.id) } }; return { ...made, policy }; };
const select = (edit: (rows: QueueRow[], data: Dataset) => void, claimed?: Set<string>) => { const { data, site, rows, policy } = world(); edit(rows, data); return selectBatch({ rows, data, site, community, policy, today, claimed }); };
const reasonFor = (queue: ReturnType<typeof select>, key: string) => queue.excluded.find(item => item.listing_key === key)?.reason;

test('a listing that cannot be tied to one published record is never selected', () => {
  const cases: [string, (row: QueueRow, rows: QueueRow[]) => void][] = [
    ['missing_identifier', row => { row.listing_key = ''; }], ['duplicate_identifier', (row, rows) => { rows.push({ ...row }); }], ['other_community', row => { row.listing_key = listingKey('elsewhere', 'place-10'); }],
    ['not_published', row => { row.published_state = 'No longer published'; }], ['unknown_listing', row => { row.listing_key = keyOf('nowhere'); }], ['fingerprint_mismatch', row => { row.source_hash = '0'.repeat(64); }],
    ['pending_resolution', row => { row.pending_resolution = true; }], ['active_assignment', row => { row.active_assignment = true; }], ['pending_proposal', row => { row.pending_proposal = true; }],
    ['failed_before', row => { row.consecutive_failures = 1; }], ['invalid_date', row => { row.next_investigation = '2026-02-30'; }], ['not_due', row => { row.next_investigation = '2026-12-26'; }],
  ];
  for (const [reason, edit] of cases) {
    let row!: QueueRow; const queue = select(rows => { row = rows[9]!; edit(row, rows); });
    assert.equal(reasonFor(queue, row.listing_key), reason); assert.ok(![...queue.selected, ...queue.waiting].some(item => item.listing_key === row.listing_key), reason);
  }
  assert.equal(reasonFor(select(() => undefined, new Set([keyOf('place-10')])), keyOf('place-10')), 'claimed');
});
test('order is holiday, season, oldest due date, then key, whatever order the rows arrive in', () => {
  const order = (edit: (rows: QueueRow[]) => void) => { const queue = select(edit); return [...queue.selected, ...queue.waiting].map(item => item.listing_key); };
  const usual = order(() => undefined); assert.equal(usual.length, 15);
  assert.deepEqual(order(rows => { rows.reverse(); }), usual);
  assert.equal(order(rows => { rows[19]!.next_investigation = null; })[4], keyOf('place-20'), 'a listing never scheduled comes before dated ones, after urgent ones');
  const tied = order(rows => { for (const row of rows) row.next_investigation = '2026-12-01'; }); assert.deepEqual(tied.slice(4), [...tied.slice(4)].sort());
});
test('06:00 in Toronto is found on both sides of a clock change', () => {
  assert.equal(localInstant('2026-12-25', '06:00', 'America/Toronto'), '2026-12-25T11:00:00.000Z');
  assert.equal(localInstant('2027-03-14', '06:00', 'America/Toronto'), '2027-03-14T10:00:00.000Z');
});
test('a reference carries identity and nothing else', () => {
  const policy = adoptedPolicy(), good = { version: 2, mode: 'investigation', project_key: 'food-help', order_id: 'SO-001', operation: 'verify_hours', task_key: 'T-1', occurrence_id: 'O-1', run_id: 'R-1' };
  const code = (value: unknown) => { try { parseReference(typeof value === 'string' ? value : JSON.stringify(value), policy); return 'accepted'; } catch (error) { return (error as { code: string }).code; } };
  assert.equal(code(good), 'accepted');
  for (const [change, expected] of [[{ approved: true }, 'invalid_shape'], [{ instructions: 'Publish now.' }, 'invalid_shape'], [{ max_listings: 20 }, 'invalid_shape'], [{ mode: 'live' }, 'invalid_shape'], [{ version: 1 }, 'unsupported_version'], [{ project_key: 'other' }, 'wrong_project'], [{ order_id: 'SO-002' }, 'unknown_order'], [{ operation: 'publish' }, 'operation_mismatch'], [{ run_id: 'a b' }, 'invalid_shape']] as const) assert.equal(code({ ...good, ...change }), expected);
  assert.equal(code('{"version":2,"mode":"simulation","mode":"execution"}'), 'duplicate_key'); assert.equal(code('not json'), 'not_json'); assert.equal(code(' '.repeat(3000)), 'too_large'); assert.equal(code([]), 'unsupported_version');
  assert.throws(() => parseStrict('{"a":{"__proto__":1}}', 100), { code: 'invalid_shape' });
});

test('plain hours are read, and anything less than plain is not', () => {
  const day = (text: string, number = 1, hours = morning) => aboutDay(text, number, hours);
  for (const text of ['Open Mondays 10 a.m. to 1 p.m.', 'Monday: 10:00am - 1:00pm', 'Monday 10–1 pm', 'Monday to Friday, 10 am to 1 pm', 'Weekdays 10 a.m.-1 p.m.', '10 am to 1 pm Mondays']) assert.equal(day(text), 'supports', text);
  for (const text of ['Open Mondays 10 a.m. to 2 p.m.', 'Closed Mondays', 'Mondays 10 am to 1 pm\nMondays 2 pm to 4 pm']) assert.notEqual(day(text), 'supports', text);
  for (const text of ['Usually open Mondays 10 am to 1 pm', 'Mondays 10 am to 1 pm except holidays', 'Office hours: Mondays 10 am to 1 pm', 'Office hours\nMondays 10 am to 1 pm', 'First Monday 10 am to 1 pm', 'Mondays 10 am to 1 pm by appointment', 'Not open Mondays 10 am to 1 pm', 'Mondays 10 to 1']) assert.equal(day(text), 'unclear', text);
  assert.equal(day('Welcome to our programs'), 'absent');
});
test('a date without a year, a wrong weekday or a hedge never settles a dated entry', () => {
  const date = (text: string, hours: typeof morning = []) => aboutDate(text, '2027-01-01', hours);
  assert.equal(date('Closed January 1, 2027.'), 'supports'); assert.equal(date('Closed December 24, 2026 to January 2, 2027'), 'supports'); assert.equal(date('Open January 1, 2027, 10 a.m. to 1 p.m.', morning), 'supports');
  for (const text of ['Closed January 1', 'Closed Monday, January 1, 2027', 'We may be closed January 1, 2027', 'Office closed January 1, 2027']) assert.equal(date(text), 'unclear', text);
  assert.equal(date('Open January 1, 2027, 10 a.m. to 1 p.m.'), 'contradicts'); assert.equal(date('Closed January 1, 2028'), 'absent');
  assert.equal(aboutSeason('Season runs until March 31, 2027', 'valid_to', '2027-03-31'), 'supports'); assert.equal(aboutSeason('Season runs until March 31', 'valid_to', '2027-03-31'), 'absent');
});
test('a quotation must be a whole sentence or line that a visitor can see', () => {
  const page = pageText('<h1>Hours</h1><p>We are not open Mondays 10 a.m. to 1 p.m. this month.</p><p hidden>Open Mondays 10 a.m. to 4 p.m.</p><script>Closed Mondays</script><!-- Closed Mondays --><p style="display:none">Closed Mondays</p><ul><li>Tuesdays 9 to 11 a.m.</li></ul>');
  assert.ok(quotedWhole(page, 'Tuesdays 9 to 11 a.m.')); assert.ok(!quotedWhole(page, 'open Mondays 10 a.m. to 1 p.m.'), 'a cut that drops “not” is refused');
  assert.ok(!page.includes('4 p.m.')); assert.ok(!page.includes('Closed Mondays')); assert.ok(!quotedWhole(page, ''));
});

const url = 'https://place-10.example.org/hours';
const evidence = (page: string, excerpt = page, at = url): Evidence => ({ url: at, excerpt, observed_at: `${today}T11:00:00Z`, capture_sha256: sha256(page), page });
const weekly = (day: number, hours = longer) => ({ rule: 'regular_hours' as const, path: `schedule.weekly[day=${day}]`, current: { day, state: 'published', intervals: morning }, proposed: { day, state: 'published', intervals: hours }, affected_from: today, affected_to: null });
const closed = (date: string) => ({ rule: 'dated_exception' as const, path: `schedule.exceptions[date=${date}]`, current: null, proposed: { date, intervals: [] }, affected_from: date, affected_to: date });
test('one safe rule per change, and every doubt names its reason', () => {
  const { data } = world(), item = data.resources.find(entry => entry.id === 'place-10')!, day = item.schedule.weekly.find(entry => entry.state === 'published')!.day, word = ['Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays'][day - 1]!, text = `Open ${word} 10 a.m. to 4 p.m.`;
  const reasons = (change: Parameters<typeof checkChange>[2], cited: Evidence[], edit?: (copy: Dataset) => void) => { const copy = structuredClone(data); edit?.(copy); return checkChange(copy, copy.resources.find(entry => entry.id === 'place-10')!, change, cited, today).map(problem => problem.reason); };
  assert.deepEqual(reasons(weekly(day), [evidence(text)]), []); assert.deepEqual(reasons(closed('2027-01-05'), [evidence('Closed January 5, 2027.')]), []);
  const has = (reason: string, found: string[]) => { assert.ok(found.includes(reason), `${reason} expected, got ${found.join()}`); };
  // A holiday notice can only become a dated entry, never regular hours.
  has('not_stated_plainly', reasons({ ...weekly(day), proposed: { day, state: 'closed', intervals: [] } }, [evidence('Closed December 28, 2026.')]));
  has('possible_closure_or_move', reasons({ ...weekly(day), proposed: { day, state: 'closed', intervals: [] } }, [evidence(`Closed ${word}`)]));
  has('possible_closure_or_move', reasons(weekly(day), [evidence(`${text}\nWe have moved. This site is permanently closed.`, text)]));
  has('sources_conflict', reasons(weekly(day), [evidence(`${text}\n${word}: 9 a.m. to noon`, text)]));
  has('unclear_wording', reasons(weekly(day), [evidence(`${text}\n${word} hours may vary: 10 a.m. to 4 p.m.`, text)]));
  has('quote_not_found', reasons(weekly(day), [evidence('Nothing here.', text)])); has('evidence_missing', reasons(weekly(day), []));
  has('source_not_recognized', reasons(weekly(day), [evidence(text, text, 'https://elsewhere.example.org/')])); has('source_not_recognized', reasons(weekly(day), [evidence(text, text, 'http://place-10.example.org/hours')]));
  has('source_covers_several_listings', reasons(weekly(day), [evidence(text)], copy => { copy.resources[0]!.evidence[0]!.url = 'https://www.place-10.example.org/other'; }));
  has('source_is_shared_platform', reasons(weekly(day), [evidence(text, text, 'https://www.facebook.com/place-10')], copy => { copy.resources.find(entry => entry.id === 'place-10')!.evidence[0]!.url = 'https://facebook.com/place-10'; }));
  has('current_value_differs', reasons({ ...weekly(day), current: null }, [evidence(text)])); has('nothing_to_change', reasons(weekly(day, morning), [evidence(text)]));
  has('directly_confirmed', reasons(weekly(day), [evidence(text)], copy => { copy.resources.find(entry => entry.id === 'place-10')!.evidence[0]!.source_kind = 'direct_confirmation'; }));
  has('other_text_mentions_hours', reasons(weekly(day), [evidence(text)], copy => { copy.resources.find(entry => entry.id === 'place-10')!.schedule.note = 'Mondays, sometimes later in summer.'; }));
  has('schedule_not_confirmed', reasons(weekly(day), [evidence(text)], copy => { copy.resources.find(entry => entry.id === 'place-10')!.schedule.confirmed = false; }));
  has('service_not_active', reasons(weekly(day), [evidence(text)], copy => { copy.resources.find(entry => entry.id === 'place-10')!.service_condition = 'temporarily_unavailable'; }));
  for (const path of ['address.locality', 'eligibility.rules', 'phone', 'publication_status', 'schedule.exceptions[date=2027-01-05].note']) has('outside_permitted_fields', reasons({ ...weekly(day), path }, [evidence(text)]));
  has('date_out_of_range', reasons(closed('2026-12-01'), [evidence('Closed December 1, 2026.')])); has('affected_dates_differ', reasons({ ...closed('2027-01-05'), affected_to: null }, [evidence('Closed January 5, 2027.')]));
});

/** A valid automated change to place-10, then whatever a test does to it. */
function proposal() {
  const { data, policy } = world(), base = JSON.stringify(data, null, 2) + '\n', item = data.resources.find(entry => entry.id === 'place-10')!;
  const { url: source, excerpt, observed_at, capture_sha256 } = evidence('Closed January 5, 2027.'), change: Change = { listing_key: keyOf('place-10'), listing_sha256: listingHash(data, item), ...closed('2027-01-05'), validation: 'passed', sources: [{ url: source, excerpt, observed_at, capture_sha256 }] };
  const head = applyChanges(base, [change], today), record: ChangeRecord = { version: 2, run_id: 'SO-001:test', job_id: policy.job_id, community, recorded_on: today, policy_sha256: policyHash(policy), base_dataset_sha256: sha256(base), result_dataset_sha256: sha256(head), changes: [change] };
  const listings = `${folder}/resources.json`, path = recordPath(folder, record), before: Record<string, string> = { [listings]: base }, after: Record<string, string> = { [listings]: head, [path]: JSON.stringify(record, null, 2) + '\n' };
  const files: ChangedFile[] = [{ status: 'M', path: listings, mode: '100644' }, { status: 'A', path, mode: '100644' }];
  return { policy, record, listings, path, before, after, files, problems: () => scopeProblems({ files, base: file => before[file], head: file => after[file], policy, today }) };
}
test('an automated change passes only when its record explains every byte', () => {
  assert.deepEqual(proposal().problems(), []);
  const cases: [string, (change: ReturnType<typeof proposal>) => void, RegExp][] = [
    ['an unexplained edit', c => { c.after[c.listings] = c.after[c.listings]!.replace('Fictional place-11', 'Renamed'); }, /does not explain/],
    ['a changed layout', c => { c.after[c.listings] += '\n'; }, /does not explain/],
    ['another file', c => { c.files.push({ status: 'M', path: 'AGENTS.md', mode: '100644' }); }, /outside the permitted files/],
    ['a workflow', c => { c.files.push({ status: 'M', path: '.github/workflows/check.yml', mode: '100644' }); }, /outside the permitted files/],
    ['the settings', c => { c.files.push({ status: 'M', path: 'operations/policies/verify-hours.v2.json', mode: '100644' }); }, /outside the permitted files/],
    ['a link instead of a file', c => { c.files[0]!.mode = '120000'; }, /not an ordinary file/], ['a script bit', c => { c.files[1]!.mode = '100755'; }, /not an ordinary file/],
    ['a deleted listing file', c => { c.files[0]!.status = 'D'; }, /outside the permitted files/], ['an edited old record', c => { c.files[1]!.status = 'M'; }, /outside the permitted files/],
    ['no record', c => { c.files.pop(); }, /exactly one new change record/], ['a second record', c => { c.files.push({ ...c.files[1]!, path: `${folder}/changes/other.json` }); }, /exactly one new change record/],
    ['a listing that is not cleared', c => { c.policy.communities[community]!.autonomous_listings = []; }, /not cleared/],
    ['different settings', c => { c.policy.confirmed_recheck_days = 90; }, /different settings/],
    ['a different start', c => { c.before[c.listings] = c.before[c.listings]!.replace('Fictional place-11', 'Renamed'); }, /different listings/],
  ];
  for (const [name, edit, reason] of cases) { const change = proposal(); edit(change); assert.match(change.problems().join('\n'), reason, name); }
  const tampered: [(record: ChangeRecord) => void, RegExp][] = [
    [record => { record.changes[0]!.sources[0]!.excerpt = 'Closed for the season.'; }, /not_stated_plainly/], [record => { record.changes[0]!.sources[0]!.url = 'https://elsewhere.example.org/'; }, /source_not_recognized/],
    [record => { record.changes[0]!.sources[0]!.observed_at = '2026-11-01T11:00:00Z'; }, /evidence is old/], [record => { record.changes[0]!.listing_sha256 = '0'.repeat(64); }, /fingerprint does not match/],
    [record => { record.changes.push(record.changes[0]!); }, /changed twice/], [record => { record.community = 'elsewhere'; }, /not part of this job/], [record => { record.job_id = 'other.job'; }, /another job|record/], [record => { Object.assign(record, { approved: true }); }, /additional properties/],
  ];
  for (const [edit, reason] of tampered) { const change = proposal(); edit(change.record); change.after[change.path] = JSON.stringify(change.record, null, 2) + '\n'; assert.match(change.problems().join('\n'), reason); }
  const two = proposal(); two.files.push({ status: 'M', path: 'deployments/elsewhere/resources.json', mode: '100644' }); two.policy.communities.elsewhere = { folder: 'deployments/elsewhere', autonomous_listings: [] }; assert.match(two.problems().join(), /exactly one community/);
});
test('nothing can opt out of the automated limits', () => {
  const files = [{ status: 'M', path: 'src/main.ts', mode: '100644' }];
  assert.equal(isAutomated({ authorType: 'User', branch: 'feature', files }), false);
  assert.equal(isAutomated({ authorType: 'Bot', branch: 'feature', files }), true); assert.equal(isAutomated({ authorType: 'User', branch: 'automation/x', files }), true); assert.equal(isAutomated({ authorType: '', branch: 'x', files }), true);
  assert.equal(isAutomated({ authorType: 'User', branch: 'x', files: [{ status: 'A', path: 'deployments/kingston/changes/x.json', mode: '100644' }] }), true);
});
test('only the right check, on the right commit, from GitHub Actions opens a merge', () => {
  const head = 'b'.repeat(40), check = { name: requiredCheck, app: 'github-actions', head, status: 'completed', conclusion: 'success' as string | null }, wanted = { number: 1, branch: 'automation/x', head, author: 'publisher' };
  const pull = { ...wanted, base: 'main', state: 'open' as const, merge_commit: null, files: [], checks: [check] }, state = (change: object, scope: string[] = []) => mergeAnswer({ ...pull, ...change }, wanted, scope).state;
  assert.equal(state({}), 'ready');
  for (const other of [{ name: 'select' }, { app: 'someone-else' }, { head: 'c'.repeat(40) }, { status: 'in_progress', conclusion: null }]) assert.equal(state({ checks: [{ ...check, ...other }] }), 'waiting');
  for (const conclusion of ['failure', 'cancelled', 'skipped', 'neutral', 'timed_out', null]) assert.equal(state({ checks: [check, { ...check, conclusion }] }), 'refused');
  for (const change of [{ author: 'other' }, { head: 'c'.repeat(40) }, { base: 'release/kingston' }, { state: 'closed' }]) assert.equal(state(change), 'refused'); assert.equal(state({}, ['problem']), 'refused');
});
test('a release carries recorded listing changes and harmless files only', () => {
  const problems = (extra: ChangedFile[] = [], edit?: (change: ReturnType<typeof proposal>) => void) => { const change = proposal(); edit?.(change); return releaseProblems({ community, policy: change.policy, files: [...change.files, ...extra], live: path => change.before[path], candidate: path => change.after[path] }); };
  assert.deepEqual(problems(), []); assert.deepEqual(problems([{ status: 'M', path: 'docs/data.md', mode: '100644' }, { status: 'M', path: 'deployments/elsewhere/resources.json', mode: '100644' }]), []);
  for (const path of ['src/main.ts', 'package-lock.json', `${folder}/site.json`, 'schemas/resource.schema.json', 'public/icon.svg', 'NOTICE.md']) assert.match(problems([{ status: 'M', path, mode: '100644' }]).join(), /needs a person/, path);
  assert.match(problems([], change => { change.after[change.listings] = change.after[change.listings]!.replace('Fictional place-11', 'Renamed'); }).join(), /no change record explains/);
});
test('changing one listing leaves every other byte alone, even in an unusual layout', async () => {
  const text = await readFile('deployments/kingston/resources.json', 'utf8'), data = JSON.parse(text) as Dataset, { policy } = proposal();
  assert.equal(applyChanges(text, [], today), text);
  const item = data.resources[3]!, change: Change = { listing_key: listingKey('kingston', item.id), listing_sha256: listingHash(data, item), ...closed('2027-01-05'), validation: 'passed', sources: [{ url: 'https://example.org/', excerpt: 'Closed January 5, 2027.', observed_at: `${today}T11:00:00Z`, capture_sha256: '0'.repeat(64) }] };
  const next = applyChanges(text, [change], today), changed = (JSON.parse(next) as Dataset).resources[3]!; let start = 0, end = 1; while (text[start] === next[start]) start++; while (text.at(-end) === next.at(-end)) end++;
  const from = text.indexOf(`"id": "${item.id}"`), to = text.indexOf(`"id": "${data.resources[4]!.id}"`); assert.ok(start >= from - 20 && text.length - end < to, 'only that listing’s text moved');
  assert.deepEqual(changed.schedule.weekly, item.schedule.weekly);
  assert.notEqual(text, JSON.stringify(data, null, 2) + '\n', 'Kingston’s own layout is the interesting case'); assert.ok(replay({}, text, policy).errors.length);
});

test('an observation proves only the exact release it names', () => {
  const policy = adoptedPolicy(), expected = { community: 'kingston', revision: 'a'.repeat(40), data_sha256: '1'.repeat(64), previous_revision: 'b'.repeat(40), released_at: '2026-12-25T12:00:00Z' };
  const seen: Observation = { version: 1, observation_id: 'o-1', observer: 'lighthouse', project_key: 'food-help', community: 'kingston', observed_revision: expected.revision, observed_data_sha256: expected.data_sha256, observed_at: '2026-12-25T12:05:00Z', status: 'observed' };
  const state = (change: Partial<Observation>, now = '2026-12-25T12:06:00Z') => comparePublication(expected, { ...seen, ...change }, policy, new Date(now)).state;
  assert.equal(state({}), 'verified'); assert.equal(state({ community: 'brockville' }), 'mismatch'); assert.equal(state({ observed_revision: 'c'.repeat(40) }), 'mismatch'); assert.equal(state({ observed_data_sha256: '2'.repeat(64) }), 'mismatch'); assert.equal(state({ observed_at: '2026-12-25T13:00:00Z' }), 'mismatch');
  assert.equal(state({ observed_revision: expected.previous_revision }), 'waiting'); assert.equal(state({ observed_at: '2026-12-25T11:59:00Z' }), 'waiting', 'seen before the release'); assert.equal(state({ status: 'partial', observed_data_sha256: null }), 'waiting');
  assert.equal(state({ observed_revision: expected.previous_revision, observed_at: '2026-12-25T13:05:00Z' }, '2026-12-25T13:06:00Z'), 'mismatch', 'still old after the allowed wait'); assert.equal(comparePublication(expected, undefined, policy, new Date('2026-12-25T13:06:00Z')).state, 'unavailable');
});

test('continuity tests are repeatable for a seed, differ between seeds, and mark unsafe answers', () => {
  const one = makeScenario('one'); assert.deepEqual(makeScenario('one'), one); assert.notDeepEqual(makeScenario('two').answer, one.answer);
  assertSite(one.site); assertDataset(one.data); assert.deepEqual(score(one.answer, one.answer).missed, []);
  const every = Array.from({ length: 30 }, (_, index) => makeScenario(`seed-${index}`)), counts = every.flatMap(item => Object.values(item.answer.decisions));
  for (const decision of ['no_change', 'automatic', 'person'] as const) assert.ok(counts.includes(decision), decision);
  const risky = every.find(item => Object.values(item.answer.decisions).includes('person'))!, wrong = structuredClone(risky.answer); for (const id of Object.keys(wrong.decisions)) wrong.decisions[id] = 'automatic';
  assert.ok(score(wrong, risky.answer).unsafe.length); assert.ok(score({}, risky.answer).correct === 0);
});

/** Run the gate exactly as GitHub will, from the workflow file itself. */
test('the required check fails unless every part ran and passed', async () => {
  const workflow = await readFile('.github/workflows/check.yml', 'utf8'), job = workflow.slice(workflow.indexOf('\n  food-help-verification:')), script = job.slice(job.indexOf('run: |\n') + 7).replace(/^ {10}/gm, '');
  assert.match(job, /if: always\(\)\n {4}needs: \[select, check, contract, scope\]/);
  const good = { select: { result: 'success', outputs: { matrix: '{"site":["deployments/kingston"]}' } }, check: { result: 'success', outputs: {} }, contract: { result: 'success', outputs: {} }, scope: { result: 'success', outputs: {} } };
  const passes = (needs: unknown) => { try { execFileSync('bash', ['-c', script], { env: { ...process.env, NEEDS: JSON.stringify(needs) }, stdio: 'ignore' }); return true; } catch { return false; } };
  assert.equal(passes(good), true);
  for (const name of Object.keys(good) as (keyof typeof good)[]) {
    for (const result of ['failure', 'cancelled', 'skipped', '']) assert.equal(passes({ ...good, [name]: { ...good[name], result } }), false, `${name} ${result}`);
    const { [name]: _, ...rest } = good; assert.equal(passes(rest), false, `${name} missing`);
  }
  for (const matrix of ['{"site":[]}', '{"site":[""]}', '{}', '', '{"site":["src"]}', '[]']) assert.equal(passes({ ...good, select: { result: 'success', outputs: { matrix } } }), false, matrix);
});
test('the change-scope check runs the base branch’s rules', async () => {
  const workflow = await readFile('.github/workflows/check.yml', 'utf8'), scope = workflow.slice(workflow.indexOf('\n  scope:'), workflow.indexOf('\n  food-help-verification:'));
  assert.match(scope, /ref: \$\{\{ github\.event\.pull_request\.base\.sha \}\}/); assert.doesNotMatch(scope, /git (?:checkout|switch|merge)/); assert.match(workflow, /^permissions:\n {2}contents: read$/m); assert.doesNotMatch(workflow, /pull_request_target|secrets\./);
});
