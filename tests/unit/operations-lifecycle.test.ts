// SPDX-License-Identifier: MPL-2.0
// The whole SO-001 lifecycle against the fictional community in operations/v2/simulation.ts.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { AddressInfo } from 'node:net';
import { jobServer } from '../../operations/v2/http.ts';
import { community, createWorld, idOf, keyOf, type World } from '../../operations/v2/simulation.ts';
import type { Mode, Observation } from '../../operations/v2/contract.ts';

const held = ['place-01', 'place-02', 'place-03', 'place-04', 'place-05'], days = ['2026-12-25', '2026-12-26', '2026-12-27', '2026-12-28'];
const refuses = (work: () => unknown, code: string) => assert.rejects(async () => { await work(); }, (error: { code?: string; message: string }) => { assert.equal(error.code, code, error.message); return true; });
const at = (day: string) => `${day}T11:00:00Z`;
const external = /^(?:governance\.apply|worker|repository)/;
async function begin(world: World, day = '2026-12-25') { await world.service.start(world.raw(day)); return world.started.at(-1)!; }
async function published(world: World) { const { begun } = await world.day('2026-12-25'); return begun.run_id; }

for (const mode of ['investigation', 'proposal', 'execution'] as Mode[]) test(`three batches cover the fifteen free listings and the fourth finds no work (${mode})`, async () => {
  const world = createWorld({ mode }), before = structuredClone(world.rows.slice(0, 5)), text = JSON.stringify(world.listings()), seen: string[][] = [];
  for (const day of days) {
    world.setTime(at(day)); const { begun, packet } = await world.day(day);
    seen.push(packet?.listings.map(item => idOf(item.listing_key)) ?? []);
    assert.equal(begun.status, seen.at(-1)!.length ? 'claimed' : 'no_work');
  }
  assert.deepEqual(seen.map(batch => batch.length), [5, 5, 5, 0]);
  assert.equal(new Set(seen.flat()).size, 15);
  assert.ok(!seen.flat().some(id => held.includes(id)));
  assert.deepEqual(world.rows.slice(0, 5), before, 'held listings are untouched');
  assert.equal(world.started.length, 3, 'no worker is started when there is nothing to do');
  // Rotation finished although nothing was published in any mode.
  assert.equal(JSON.stringify(world.listings()), text);
  assert.ok(!world.calls.some(call => call.startsWith('repository')));
  assert.match(JSON.stringify(world.records.filter(item => item.key.includes('12-28'))), /No eligible listings\. No worker was started/);
});
test('urgent listings come first, and an unsettled one does not hold back the rest', async () => {
  const world = createWorld(); const first = await world.day(days[0]!);
  assert.deepEqual(first.packet!.listings.map(item => [idOf(item.listing_key), item.priority]), [['place-06', 1], ['place-07', 1], ['place-08', 1], ['place-09', 2], ['place-10', 3]]);
  assert.equal(world.row('place-09').pending_resolution, true);
  world.setTime(at(days[1]!)); assert.equal((await world.day(days[1]!)).packet!.listings.length, 5);
});
test('a full automated correction is merged, released alone, seen live and recorded', async () => {
  const world = createWorld(), run = await published(world), done = await world.publish(run);
  assert.equal(done.stage, 'verified');
  assert.equal(world.branches[`release/${community}`], world.branches.main); assert.equal(world.branches['release/elsewhere'], world.first);
  const after = world.listings().resources.find(item => item.id === 'place-06')!;
  assert.deepEqual(after.schedule.exceptions.map(item => [item.date, item.intervals]), [['2027-01-01', []]]);
  assert.deepEqual(after.schedule.weekly, world.listings(world.first).resources.find(item => item.id === 'place-06')!.schedule.weekly);
  assert.equal(world.row('place-06').pending_proposal, false);
  assert.ok(world.records.some(item => item.table === 'Updates' && item.fields.Status === 'Applied'));
  assert.equal(world.notices.filter(item => item.startsWith('completed')).length, 1);
});

test('a repeated start, or two at once, creates one run and one worker', async () => {
  const world = createWorld(), raw = world.raw(days[0]!);
  const answers = await Promise.all([world.service.start(raw), world.service.start(raw), world.service.start(raw)]);
  assert.equal(answers.filter(item => !item.repeated).length, 1); assert.equal(world.started.length, 1);
  assert.equal((await world.service.start(raw)).repeated, true); assert.equal(world.started.length, 1);
  await refuses(() => world.service.start(world.raw(days[0]!, { task_key: 'OTHER' })), 'run_conflict');
  await refuses(() => world.service.start(world.raw(days[0]!, { run_id: 'SO-001:again' })), 'occurrence_conflict');
});
test('two workers can never hold the same listing', async () => {
  const world = createWorld();
  await Promise.all([world.service.start(world.raw('a')), world.service.start(world.raw('b')), world.service.start(world.raw('c'))].map(item => item.catch(() => undefined)));
  await world.service.start(world.raw('d')).catch(() => undefined);
  const claimed = world.started.flatMap(({ run_id, token }) => world.service.packet(run_id, token).listings.map(item => item.listing_key));
  assert.ok(claimed.length >= 5); assert.equal(new Set(claimed).size, claimed.length);
});
test('a replayed result is harmless and changed content under its ID is refused', async () => {
  const world = createWorld(), { result, token, receipt } = await world.day(days[0]!), records = world.records.length;
  assert.deepEqual(await world.service.submit(JSON.stringify(result), token!), receipt); assert.equal(world.records.length, records);
  await refuses(() => world.service.submit(JSON.stringify({ ...result, worker: 'changed' }), token!), 'event_conflict');
  await refuses(() => world.service.submit(JSON.stringify({ ...result, event_id: 'new-event' }), token!), 'run_closed');
});
test('an incomplete or foreign result cannot finish a run', async () => {
  const world = createWorld();
  await refuses(() => world.day(days[0]!, result => ({ ...result, findings: result.findings.slice(1) })), 'invalid_result');
  assert.equal(world.row('place-06').last_investigation, null); assert.equal(world.service.store.read(state => Object.keys(state.claims).length), 5);
  const { run_id, token } = world.started[0]!, packet = world.service.packet(run_id, token);
  await refuses(() => world.service.packet(run_id, 'x'.repeat(64)), 'unauthorized'); await refuses(() => world.service.packet('constructor', token), 'unauthorized');
  assert.equal(packet.listings.length, 5);
});
test('a late worker is refused, and its listings wait for a person', async () => {
  const world = createWorld(), { run_id, token } = await begin(world); world.service.packet(run_id, token); world.pass(91);
  await refuses(() => world.service.packet(run_id, token), 'run_expired');
  assert.equal(world.service.expire(), 1); await world.service.flush();
  await refuses(() => world.service.packet(run_id, token), 'run_closed');
  assert.equal(world.row('place-06').consecutive_failures, 1);
  world.setTime(at(days[1]!)); const { packet } = await world.day(days[1]!);
  assert.deepEqual(packet!.listings.map(item => idOf(item.listing_key)), ['place-11', 'place-12', 'place-13', 'place-14', 'place-15']);
});
test('a worker that reports failure moves nothing forward', async () => {
  const world = createWorld(), { receipt } = await world.day(days[0]!, result => ({ ...result, status: 'failed', findings: [], problems: ['No web access.'] }));
  assert.equal(receipt!.status, 'failed'); assert.equal(world.row('place-10').last_investigation, null); assert.match(world.notices[0]!, /No web access/);
});
test('an unknown worker start is never sent twice', async () => {
  const world = createWorld(); world.faults.worker = true; await begin(world);
  await world.service.start(world.raw(days[0]!)); assert.equal(world.started.length, 1); assert.match(world.notices[0]!, /not known whether the worker started/);
});
test('no new work starts until earlier results reach the records', async () => {
  const world = createWorld({ mode: 'investigation' }); await begin(world); world.faults.apply = true;
  const { run_id, token } = world.started[0]!; assert.ok(world.service.packet(run_id, token));
  world.pass(100); await refuses(() => world.service.start(world.raw(days[1]!)), 'writes_pending');
  world.faults.apply = false; world.setTime(at(days[1]!)); assert.equal((await world.day(days[1]!)).packet!.listings.length, 5);
});

test('work without current authority is refused before anything is claimed', async () => {
  const cases: [string, (world: World) => void][] = [
    ['project off', w => { w.authority.project.automation_enabled = false; }], ['order draft', w => { w.authority.order.status = 'Draft'; }], ['no due date', w => { w.authority.order.next_due = null; }],
    ['not due', w => { w.authority.order.next_due = '2026-12-26T11:00:00Z'; }], ['job disabled', w => { w.authority.job.enabled = false; }], ['old contract', w => { w.authority.job.contract_version = 'v1'; }], ['job limit', w => { w.authority.job.mode_limit = 'investigation'; }],
    ['project limit', w => { w.authority.project.mode_limit = 'proposal'; }], ['order in another mode', w => { w.authority.order.mode = 'investigation'; }], ['no standing authorization', w => { w.authority.order.standing_authorization = false; }],
    ['no grant', w => { w.authority.grants = []; }], ['requested only', w => { w.authority.grants[0]!.status = 'Requested'; }], ['revoked', w => { w.authority.grants[0]!.revoked = true; }], ['expired', w => { w.authority.grants[0]!.expires_at = '2026-12-25T10:59:00Z'; }],
    ['not from the operator', w => { w.authority.grants[0]!.granted_by_operator = false; }], ['other settings', w => { w.authority.grants[0]!.approved_revision = '0'.repeat(64); }], ['too long', w => { w.authority.grants[0]!.expires_at = '2027-12-01T00:00:00Z'; }], ['other community', w => { w.authority.grants[0]!.community = 'elsewhere'; }],
  ];
  for (const [name, edit] of cases) { const world = createWorld(); edit(world); await assert.rejects(world.service.start(world.raw(days[0]!)), { code: 'not_authorized' }, name); assert.ok(!world.calls.some(call => external.test(call)), name); }
  // Asking for more never grants it.
  const world = createWorld({ mode: 'investigation' }); await refuses(() => world.service.start(world.raw(days[0]!, { mode: 'execution' })), 'not_authorized');
});
test('authority is checked again at every later step', async () => {
  const late = createWorld(); await refuses(() => late.day(days[0]!, result => { late.authority.grants[0]!.revoked = true; return result; }), 'not_authorized');
  assert.equal(late.row('place-06').last_investigation, null);
  const world = createWorld(), run = await published(world); world.authority.grants[0]!.actions = ['research', 'propose', 'open_pull_request'];
  const item = await world.publish(run); assert.equal(item.stage, 'held'); assert.match(item.reason!, /Not permitted to merge: no_valid_grant/); assert.equal(world.branches.main, world.first);
});
test('the emergency stop halts starts, results and every publication step', async () => {
  const world = createWorld(), run = await published(world); world.service.stop('Operator stop.');
  await refuses(() => world.service.start(world.raw(days[1]!)), 'emergency_stop');
  const item = await world.publish(run); assert.equal(item.stage, 'held'); assert.equal(world.branches.main, world.first); assert.ok(!world.calls.includes('repository.open'));
  const other = createWorld(), { token, run_id } = await begin(other), packet = other.service.packet(run_id, token); assert.ok(packet); other.service.stop('Stop.');
  await refuses(() => other.service.packet(run_id, token), 'emergency_stop');
  for (const place of ['project', 'order', 'job'] as const) { const flagged = createWorld(); flagged.authority[place].emergency_stop = true; await refuses(() => flagged.service.start(flagged.raw(days[0]!)), 'emergency_stop'); }
  world.service.resume(); assert.equal((await world.publish(run)).stage, 'held', 'a stopped publication does not restart itself');
  await world.service.reconcile(run); assert.equal((await world.publish(run)).stage, 'verified');
});
test('simulation changes nothing outside itself, and refuses live connections', async () => {
  const world = createWorld({ mode: 'simulation' }), rows = JSON.stringify(world.rows); world.authority.grants = []; world.authority.order.status = 'Draft';
  const { receipt } = await world.day(days[0]!); assert.equal(receipt!.outcomes.length, 5);
  assert.equal(JSON.stringify(world.rows), rows); assert.equal(world.branches.main, world.first); assert.deepEqual(world.records, []); assert.deepEqual(world.notices, []);
  assert.ok(!world.calls.some(call => /apply|repository/.test(call))); assert.equal(receipt!.publication, false);
  assert.ok(world.service.store.read(state => state.runs['SO-001:2026-12-25:1']!.preview.length) > 0);
  const live = createWorld({ mode: 'simulation', live: true }); await refuses(() => live.service.start(live.raw(days[0]!)), 'simulation_needs_fixtures'); assert.deepEqual(live.calls, []);
});

for (const checks of ['failure', 'cancelled', 'skipped'] as const) test(`a ${checks} verification prevents the merge`, async () => {
  const world = createWorld(); world.faults.checks = checks; const item = await world.publish(await published(world));
  assert.equal(item.stage, 'held'); assert.match(item.reason!, /did not pass/); assert.equal(world.branches.main, world.first); assert.ok(!world.calls.includes('repository.merge'));
});
test('a missing or unfinished verification waits and never merges', async () => {
  for (const checks of ['pending', 'missing'] as const) { const world = createWorld(); world.faults.checks = checks; assert.equal((await world.publish(await published(world))).stage, 'open'); assert.equal(world.branches.main, world.first); }
});
test('a pull request that gained a commit is not merged', async () => {
  const world = createWorld(), run = await published(world); await world.service.advance(run); world.pulls[0]!.head = world.first;
  const item = await world.service.advance(run); assert.equal(item.stage, 'held'); assert.match(item.reason!, /not the one that was prepared/);
});
test('wrong revision, wrong data or the wrong community stops completion and freezes later releases', async () => {
  const wrong: [string, (world: World) => void, RegExp][] = [
    ['data', w => { w.faults.host = 'altered'; }, /data does not match/],
    ['community', w => { w.faults.observe = (seen: Observation) => ({ ...seen, community: 'elsewhere' }); }, /different community/],
    ['revision', w => { w.faults.observe = (seen: Observation) => ({ ...seen, observed_revision: 'a'.repeat(40) }); }, /not the release/],
  ];
  for (const [name, edit, reason] of wrong) {
    const world = createWorld(); edit(world); const item = await world.publish(await published(world));
    assert.equal(item.stage, 'held', name); assert.match(item.reason!, reason); assert.equal(world.row('place-06').pending_proposal, true); assert.ok(!world.notices.some(text => text.startsWith('completed')));
    world.setTime(at(days[1]!)); const next = await world.day(days[1]!); assert.equal(next.packet!.listings.length, 5, 'investigation goes on');
    const blocked = await world.publish(next.begun.run_id); assert.equal(blocked.stage, 'held'); assert.match(blocked.reason!, /frozen/);
  }
});
test('silence from the observer is never success', async () => {
  const world = createWorld(); world.faults.observe = () => undefined; const run = await published(world);
  assert.equal((await world.publish(run)).stage, 'released'); world.pass(61);
  const item = await world.service.advance(run); assert.equal(item.stage, 'held'); assert.match(item.reason!, /No observation/);
  world.faults.observe = undefined; assert.equal((await world.service.reconcile(run)).stage, 'held', 'the operator must clear the freeze first');
  world.service.clearFreeze(community); await world.service.reconcile(run); assert.equal((await world.publish(run)).stage, 'verified');
});
test('a stuck host is waited for, then reported', async () => {
  const world = createWorld(); world.faults.host = 'stuck'; const run = await published(world);
  assert.equal((await world.publish(run)).stage, 'released'); world.pass(61); assert.equal((await world.service.advance(run)).stage, 'held');
});
test('an interrupted step is looked up, not repeated', async () => {
  for (const [fault, when, stage] of [['open', true, 'open'], ['merge', 'after', 'merged'], ['merge', 'before', 'open'], ['release', 'after', 'released'], ['release', 'before', 'merged']] as const) {
    const world = createWorld(); Object.assign(world.faults, { [fault]: when }); const run = await published(world);
    const item = await world.publish(run); assert.equal(item.stage, 'held', `${fault} ${when}`); const calls = world.calls.length;
    assert.equal((await world.service.advance(run)).stage, 'held'); assert.equal(world.calls.length, calls);
    Object.assign(world.faults, { [fault]: undefined }); assert.equal((await world.service.reconcile(run)).stage, stage, `${fault} ${when}`);
    assert.equal((await world.publish(run)).stage, 'verified'); assert.equal(world.pulls.length, 1);
  }
});
test('housekeeping alone takes an accepted change to verified, and closes a late run', async () => {
  const world = createWorld(), run = await published(world); for (let turn = 0; turn < 5; turn++) await world.service.tick();
  assert.equal(world.service.status().publications[0]!.stage, 'verified'); assert.equal(world.service.status().runs[0]!.run_id, run); assert.deepEqual((await world.service.tick()).moved, []);
  const late = createWorld(); await begin(late); late.pass(91); assert.equal((await late.service.tick()).expired, 1); assert.deepEqual(late.service.status().claims, {});
});
test('state survives a restart of the service', async () => {
  const world = createWorld(), run = await published(world); await world.service.advance(run);
  const again = world.make(); assert.equal((await again.start(world.raw(days[0]!))).repeated, true);
  let item = await again.advance(run); while (!['verified', 'held'].includes(item.stage)) item = await again.advance(run); assert.equal(item.stage, 'verified');
});
test('a change is moved onto newer listings, or held if its listing changed', async () => {
  const text = (world: World, id: string, summary: string) => { const data = world.listings(); data.resources.find(item => item.id === id)!.summary = summary; return { 'deployments/harbourview/resources.json': JSON.stringify(data, null, 2) + '\n' }; };
  const moved = createWorld(), run = await published(moved); moved.commit(text(moved, 'place-20', 'Edited by a person.'));
  const item = await moved.publish(run); assert.equal(item.stage, 'held'); assert.match(item.reason!, /no change record explains/); assert.equal(item.held_at, 'merged', 'an unreleased manual edit is never carried live');
  const clash = createWorld(), other = await published(clash); clash.commit(text(clash, 'place-06', 'Edited by a person.'));
  const stopped = await clash.publish(other); assert.equal(stopped.stage, 'held'); assert.match(stopped.reason!, /changed since the check/);
});
test('a release never carries unrelated site changes', async () => {
  const world = createWorld(), run = await published(world); world.commit({ 'src/main.ts': 'changed' });
  const item = await world.publish(run); assert.equal(item.held_at, 'merged'); assert.match(item.reason!, /src\/main\.ts/); assert.equal(world.branches[`release/${community}`], world.first);
});
test('a listing that is not cleared gets a proposal, never a pull request', async () => {
  const world = createWorld({ cleared: [] }), { receipt } = await world.day(days[0]!);
  assert.equal(receipt!.publication, false); assert.equal(world.row('place-06').pending_proposal, true);
  assert.equal(world.records.filter(item => item.table === 'Updates' && item.key.includes(keyOf('place-06'))).length, 1);
});

test('the job interface works over HTTP, and each secret opens only its own routes', async context => {
  const world = createWorld(), secrets = { scheduler: 's'.repeat(40), operator: 'o'.repeat(40) }, server = jobServer(world.service, secrets);
  await new Promise<void>(resolve => { server.listen(0, '127.0.0.1', resolve); }); context.after(() => server.close());
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const send = async (method: string, path: string, token: string, body?: string) => { const response = await fetch(origin + path, { method, headers: { Authorization: `Bearer ${token}` }, body }); return { status: response.status, body: await response.json() as Record<string, unknown> }; };
  assert.equal((await send('POST', '/v2/runs', 'wrong'.repeat(8), world.raw(days[0]!))).status, 401);
  assert.equal((await send('POST', '/v2/runs', secrets.operator, world.raw(days[0]!))).status, 401);
  assert.equal((await send('POST', '/v2/runs', secrets.scheduler, '{"version":2,"version":2}')).body.error, 'duplicate_key');
  assert.equal((await send('POST', '/v2/runs', secrets.scheduler, world.raw(days[0]!))).status, 202);
  const { run_id, token } = world.started[0]!, path = `/v2/runs/${run_id}`;
  assert.equal((await send('GET', `${path}/packet`, secrets.scheduler)).status, 401);
  assert.equal((await send('GET', `${path}/packet`, token)).status, 200);
  assert.equal((await send('POST', `${path}/advance`, token)).status, 401);
  assert.equal((await send('POST', `${path}/result`, token, '{}')).body.error, 'invalid_shape');
  assert.equal((await send('POST', '/v2/tick', secrets.operator)).status, 401); assert.deepEqual((await send('POST', '/v2/tick', secrets.scheduler)).body, { expired: 0, moved: [] });
  assert.equal((await send('GET', '/v2/status', secrets.scheduler)).status, 401); const state = await send('GET', '/v2/status', secrets.operator); assert.equal(state.status, 200); assert.ok(!JSON.stringify(state.body).includes(token));
  assert.equal((await send('POST', '/v2/communities/harbourview/unfreeze', secrets.scheduler)).status, 401); assert.equal((await send('POST', '/v2/communities/harbourview/unfreeze', secrets.operator)).status, 200);
  assert.equal((await send('POST', '/v2/stop', secrets.scheduler, 'x')).status, 401);
  assert.equal((await send('POST', '/v2/stop', secrets.operator, 'Test stop')).status, 200);
  assert.equal((await send('GET', `${path}/packet`, token)).status, 503);
});
