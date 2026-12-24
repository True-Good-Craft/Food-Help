// SPDX-License-Identifier: MPL-2.0
// Reference execution service. It holds every rule a real host must follow: authority, claims, duplicates, expiry,
// result acceptance, controlled writes, release and recovery. A host supplies storage and the connections in Ports.
// It contains no address, credential or provider name. Running it here is a simulation; it is not a deployed service.
import { timingSafeEqual } from 'node:crypto';
import type { Dataset, Site } from '../../src/types.ts';
import { assertDataset } from '../../src/validation.ts';
import { publicDataHash } from '../../scripts/lib/public-data.ts';
import { canonical, listingHash, sha256 } from '../identity.ts';
import { refusals, type Action, type Authority } from './authority.ts';
import { addDays, asObservation, asPacket, localInstant, parseReference, parseResult, policyHash, readListingKey, Refusal, type ChangeRecord, type Observation, type Packet, type Policy, type Reference } from './contract.ts';
import { rebase, sourceProblem } from './corrections.ts';
import { evaluate, resultHash, type Capture, type Settled } from './evaluate.ts';
import { localTime } from '../../src/domain.ts';
import { comparePublication, type Expected } from './publication.ts';
import { automationBranch, changesFolder, mergeAnswer, recordPath, releaseProblems, scopeProblems, type ChangedFile, type PullRequest, type ReadFile } from './scope.ts';
import { selectBatch, type QueueRow } from './schedule.ts';

export type Write = { id: string; table: 'Listings' | 'Tasks' | 'Communications' | 'Updates' | 'Operations Runs' | 'Operation Events' | 'Standing Orders'; key: string; fields: Record<string, unknown> };
export type Ports = {
  /** true only when every connection below is a local stand-in. Simulation mode refuses anything else. */
  simulated: boolean;
  governance: { read(): Promise<{ authority: Authority; rows: QueueRow[] }>; apply(writes: Write[]): Promise<void> };
  source: { read(): Promise<{ revision: string; datasetText: string; site: Site }> };
  /** Tell a worker that a run is ready. The token opens this run only. */
  worker: { start(run: { run_id: string; token: string }): Promise<void> };
  pages: { capture(url: string): Promise<Capture> };
  repository: {
    identity: string;
    open(input: { branch: string; base_revision: string; title: string; body: string; files: Record<string, string> }): Promise<{ number: number; head: string }>;
    find(branch: string): Promise<{ number: number; head: string } | undefined>;
    pull(number: number): Promise<PullRequest>;
    merge(number: number, head: string): Promise<{ commit: string }>;
    live(community: string): Promise<string>;
    release(community: string, from: string, to: string): Promise<void>;
    compare(from: string, to: string): Promise<{ ahead: boolean; files: ChangedFile[]; base: ReadFile; head: ReadFile }>;
  };
  /** An independent observer such as Lighthouse, never the worker or the publisher. */
  observer: { latest(community: string): Promise<unknown> };
  notify(message: { kind: 'exception' | 'completed'; run_id: string; text: string }): Promise<void>;
};
export type RunStatus = 'no_work' | 'dispatching' | 'claimed' | 'accepted' | 'failed' | 'expired' | 'stopped';
export type Run = { reference: Reference; reference_sha256: string; status: RunStatus; packet?: Packet; token_sha256?: string; attempts: number; excluded: { listing_key: string; reason: string }[]; settled?: Settled[]; preview: Write[]; reason?: string };
export type Stage = 'ready' | 'opening' | 'open' | 'merging' | 'merged' | 'releasing' | 'released' | 'verified' | 'held';
export type Publication = { run_id: string; community: string; stage: Stage; held_at?: Stage; reason?: string; branch: string; base_revision: string; record: ChangeRecord; files: Record<string, string>; keys: string[]; number?: number; head?: string; commit?: string; expected?: Expected };
export type State = { stopped: string | null; frozen: Record<string, string>; runs: Record<string, Run>; occurrences: Record<string, string>; claims: Record<string, string>; events: Record<string, { sha256: string; receipt: Receipt }>; publications: Record<string, Publication>; outbox: Write[]; notices: Parameters<Ports['notify']>[0][] };
export type Receipt = { run_id: string; status: RunStatus; outcomes: { listing_key: string; outcome: string; disposition: string; next_investigation: string; reasons: string[] }[]; publication: boolean };
export const emptyState = (): State => ({ stopped: null, frozen: {}, runs: {}, occurrences: {}, claims: {}, events: {}, publications: {}, outbox: [], notices: [] });
/** Storage must run each update alone and keep all of it or none of it. */
export type Store = { read<T>(look: (state: Readonly<State>) => T): T; update<T>(change: (state: State) => T): T };
export function memoryStore(initial: State = emptyState()): Store & { snapshot(): State } {
  let state = structuredClone(initial);
  return { read: look => look(state), update: change => { const draft = structuredClone(state), value = change(draft); state = draft; return value; }, snapshot: () => structuredClone(state) };
}
const same = (left: string, right: string) => left.length === right.length && timingSafeEqual(Buffer.from(left), Buffer.from(right));
const maxAttempts = 3;

export class ExecutionService {
  readonly policy: Policy; readonly ports: Ports; readonly store: Store; readonly clock: () => Date; readonly random: () => string;
  constructor(input: { policy: Policy; ports: Ports; store: Store; clock: () => Date; random: () => string }) { this.policy = input.policy; this.ports = input.ports; this.store = input.store; this.clock = input.clock; this.random = input.random; }

  /** A due occurrence from the scheduler. Safe to deliver any number of times. */
  async start(raw: string): Promise<{ run_id: string; status: RunStatus; repeated: boolean; listings: number }> {
    const reference = parseReference(raw, this.policy), hash = sha256(canonical(reference)), { run_id, occurrence_id, mode } = reference;
    const known = (state: Readonly<State>) => {
      const run = state.runs[run_id], other = state.occurrences[occurrence_id];
      if (run && run.reference_sha256 !== hash) throw new Refusal('run_conflict', 'This run ID was already used for a different reference.');
      if (!run && other) throw new Refusal('occurrence_conflict', 'This occurrence already has a run. Automatic retries are off.');
      return run && { run_id, status: run.status, repeated: true, listings: run.packet?.listings.length ?? 0 };
    };
    const earlier = this.store.read(known); if (earlier) return earlier;
    this.notStopped();
    if (mode === 'simulation' && !this.ports.simulated) throw new Refusal('simulation_needs_fixtures', 'Simulation never touches live records.');
    this.expire();
    const pendingWrites = () => { if (this.store.read(state => state.outbox.length)) throw new Refusal('writes_pending', 'Earlier results have not reached the operational records yet.'); };
    await this.flush(); pendingWrites();
    const { authority, rows } = await this.ports.governance.read(), source = await this.ports.source.read(), now = this.clock();
    if (mode !== 'simulation') this.allow('research', reference, authority, { starting: true });
    const community = authority.order.community, data = JSON.parse(source.datasetText) as Dataset; assertDataset(data);
    if (!this.policy.communities[community] || source.site.deployment_id !== community) throw new Refusal('wrong_community', 'The source is not the ordered community.');
    const token = this.random(), today = localTime(now, this.policy.time_zone).date;
    const result = this.store.update(state => {
      // Everything is decided again here, alone, so two deliveries or two workers can never both win.
      const again = known(state); if (again) return again;
      if (state.stopped) throw new Refusal('emergency_stop', state.stopped);
      if (state.outbox.length) throw new Refusal('writes_pending', 'Earlier results have not reached the operational records yet.');
      const queue = selectBatch({ rows, data, site: source.site, community, policy: this.policy, today, claimed: new Set(Object.keys(state.claims)) });
      const run: Run = { reference, reference_sha256: hash, status: 'no_work', attempts: 0, excluded: queue.excluded.map(({ listing_key, reason }) => ({ listing_key: listing_key ?? '', reason })), preview: [] };
      if (queue.selected.length) {
        run.status = 'dispatching'; run.token_sha256 = sha256(token);
        run.packet = asPacket({ version: 2, reference, job_id: this.policy.job_id, community, base: { source_revision: source.revision, dataset_sha256: sha256(source.datasetText) }, policy_sha256: policyHash(this.policy), issued_at: now.toISOString(), expires_at: new Date(now.getTime() + this.policy.run_minutes * 60000).toISOString(), today,
          listings: queue.selected.map(item => ({ listing_key: item.listing_key, listing_sha256: listingHash(data, item.resource), priority: item.priority, reasons: item.reasons, organization: data.organizations.find(entry => entry.id === item.resource.organization_id)!.name, record: item.resource })) });
        for (const item of queue.selected) state.claims[item.listing_key] = run_id;
      }
      state.runs[run_id] = run; state.occurrences[occurrence_id] = run_id;
      this.write(state, run, [
        { table: 'Operations Runs', key: run_id, fields: { 'Execution Identifier': occurrence_id, 'Execution Mode': mode[0]!.toUpperCase() + mode.slice(1), Trigger: 'Scheduled', Status: run.packet ? 'Running' : 'Completed', 'Started At': now.toISOString(), 'Retry Count': 0, 'Records Inspected': 0, ...(run.packet ? {} : { 'Finished At': now.toISOString(), Outcome: 'No eligible listings. No worker was started.' }) } },
        { table: 'Operation Events', key: `${run_id}:start`, fields: { Producer: 'Airtable', 'Event Type': run.packet ? 'Dispatched' : 'Investigation completed', 'Processing Status': 'Accepted', 'Observed At': now.toISOString(), Revision: source.revision } },
        { table: 'Standing Orders', key: reference.order_id, fields: { 'Last Run': now.toISOString(), ...(run.packet ? {} : { 'Last Successful Run': now.toISOString(), 'Last Outcome': 'No eligible listings.', 'Next Due': this.nextDue(today) }) } },
      ]);
      return { run_id, status: run.status, repeated: false, listings: queue.selected.length };
    });
    if (result.repeated || result.status !== 'dispatching') { await this.flush(); return result; }
    try { await this.ports.worker.start({ run_id, token }); }
    catch { // The worker may or may not have started, so nothing is sent again. The run expires by itself if nothing comes back.
      this.store.update(state => { this.tell(state, 'exception', run_id, 'It is not known whether the worker started. The run will expire if no result arrives.'); });
    }
    this.store.update(state => { if (state.runs[run_id]!.status === 'dispatching') state.runs[run_id]!.status = 'claimed'; });
    await this.flush();
    return { ...result, status: this.store.read(state => state.runs[run_id]!.status) };
  }

  packet(run_id: string, token: string): Packet { this.notStopped(); const run = this.opened(run_id, token); this.inTime(run); return run.packet!; }

  /** A worker's result. The same event is answered with the same receipt; the same ID with other content is refused. */
  async submit(raw: string, token: string): Promise<Receipt> {
    const result = parseResult(raw), hash = resultHash(result), { run_id } = result.reference, run = this.opened(run_id, token);
    const before = (state: Readonly<State>) => {
      const event = state.events[result.event_id];
      if (event && event.sha256 !== hash) throw new Refusal('event_conflict', 'This event ID was already used for different content.');
      return event?.receipt;
    };
    const repeated = this.store.read(before); if (repeated) return repeated;
    this.notStopped(); this.inTime(run);
    const { packet, reference } = { packet: run.packet!, reference: run.reference };
    const { authority } = await this.ports.governance.read(), source = await this.ports.source.read();
    if (reference.mode !== 'simulation') for (const action of reference.mode === 'investigation' ? ['research'] as const : ['research', 'propose'] as const) this.allow(action, reference, authority);
    if (authority.order.community !== packet.community) throw new Refusal('wrong_community', 'The order now names a different community.');
    if (sha256(source.datasetText) !== packet.base.dataset_sha256) throw new Refusal('stale_source', 'The listings changed since this work was issued.');
    const data = JSON.parse(source.datasetText) as Dataset; assertDataset(data);
    // Only sites a person already recorded for that listing are ever contacted. An address in a result cannot point this elsewhere.
    const captures = new Map<string, Capture>();
    for (const finding of result.findings) {
      const resource = data.resources.find(item => item.id === readListingKey(finding.listing_key)?.id);
      for (const { url, excerpt } of finding.sources) if (excerpt && resource && !captures.has(url) && sourceProblem(data, resource, url)?.reason !== 'source_not_recognized') captures.set(url, await this.ports.pages.capture(url).catch(() => ({ url, observed_at: this.clock().toISOString(), status: 'unavailable' as const, text: '', sha256: sha256('') })));
    }
    const verdict = evaluate(result, { packet, policy: this.policy, site: source.site, datasetText: source.datasetText, captures, now: this.clock() });
    const receipt = this.store.update(state => {
      const again = before(state); if (again) return again;
      const current = state.runs[run_id]!; this.inTime(current); if (state.stopped) throw new Refusal('emergency_stop', state.stopped);
      current.attempts++;
      if (verdict.errors.length) {
        if (current.attempts >= maxAttempts) this.fail(state, current, `The result was refused ${maxAttempts} times: ${verdict.errors[0]}`);
        return new Refusal('invalid_result', verdict.errors.join('\n'));
      }
      if (result.status !== 'completed') this.fail(state, current, `The worker reported ${result.status}: ${result.problems[0]}`);
      else this.accept(state, current, verdict.settled, captures, verdict.record, verdict.text, result.event_id);
      const answer: Receipt = { run_id, status: current.status, outcomes: verdict.settled.map(item => ({ listing_key: item.listing_key, outcome: item.outcome, disposition: item.disposition, next_investigation: item.next_investigation, reasons: item.escalations.map(entry => entry.reason) })), publication: Boolean(state.publications[run_id]) };
      state.events[result.event_id] = { sha256: hash, receipt: answer };
      return answer;
    });
    await this.flush();
    if (receipt instanceof Refusal) throw receipt;
    return receipt;
  }

  /** Close runs whose worker never answered in time. Their listings wait for a person, because retries are off. */
  expire(): number {
    const now = this.clock().getTime(), late = (run: Run) => ['claimed', 'dispatching'].includes(run.status) && now >= Date.parse(run.packet!.expires_at);
    if (!this.store.read(state => Object.values(state.runs).some(late))) return 0;
    return this.store.update(state => { const runs = Object.values(state.runs).filter(late); for (const run of runs) this.fail(state, run, 'No result arrived in time.', 'expired'); return runs.length; });
  }
  /** Deliver controlled writes and notices. Each write has a fixed ID, so delivering one again changes nothing. */
  async flush(): Promise<void> {
    const { writes, notices } = this.store.read(state => ({ writes: [...state.outbox], notices: [...state.notices] }));
    try {
      if (writes.length) { await this.ports.governance.apply(writes); const ids = new Set(writes.map(item => item.id)); this.store.update(state => { state.outbox = state.outbox.filter(item => !ids.has(item.id)); }); }
      for (const notice of notices) { await this.ports.notify(notice); this.store.update(state => { state.notices.shift(); }); }
    } catch { /* Kept for the next attempt. New work is refused while writes are waiting. */ }
  }
  /** The operator's switch. It outranks everything and survives restarts. */
  stop(reason: string): void { this.store.update(state => { state.stopped = reason || 'Stopped by the operator.'; }); }
  resume(): void { this.store.update(state => { state.stopped = null; }); }
  clearFreeze(community: string): void { this.store.update(state => { delete state.frozen[community]; }); }

  /** Move one accepted change a step closer to being live. Call it repeatedly; it never repeats a step whose result is unknown. */
  async advance(run_id: string): Promise<Publication> {
    const { repository } = this.ports, at = () => this.store.read(state => { const item = state.publications[run_id]; if (!item) throw new Refusal('unknown_publication', 'This run has nothing to publish.'); return structuredClone(item); });
    const move = (from: Stage, change: Partial<Publication>) => this.store.update(state => { const item = state.publications[run_id]!; if (item.stage !== from) throw new Refusal('step_conflict', 'Another worker already moved this publication.'); Object.assign(item, change); });
    const hold = async (from: Stage, reason: string, freeze = false) => { this.store.update(state => { this.hold(state, state.publications[run_id]!, from, reason, freeze); }); await this.flush(); return at(); };
    const item = at(), run = this.store.read(state => state.runs[run_id]!);
    if (item.stage === 'verified' || item.stage === 'held') return item;
    if (['opening', 'merging', 'releasing'].includes(item.stage)) return hold(item.stage, 'The last step was interrupted, so its result is unknown.');
    const permit = async (action: Action): Promise<string | undefined> => {
      const { stopped, frozen } = this.store.read(state => ({ stopped: state.stopped, frozen: state.frozen[item.community] }));
      if (stopped) return `Stopped: ${stopped}`; if (frozen) return `Releases for ${item.community} are frozen: ${frozen}`;
      const { authority } = await this.ports.governance.read(), no = refusals(action, run.reference, authority, this.policy, this.clock());
      if (authority.order.community !== item.community) no.push('wrong_community');
      return no.length ? `Not permitted to ${action.replaceAll('_', ' ')}: ${no.join(', ')}` : undefined;
    };

    if (item.stage === 'ready') {
      // One change at a time for each community, so each starts from the listings the last one left.
      const busy = this.store.read(state => Object.values(state.publications).some(other => other.run_id !== run_id && other.community === item.community && ['opening', 'open', 'merging', 'merged', 'releasing', 'released'].includes(other.stage)));
      const no = await permit('open_pull_request'); if (no) return hold('ready', no);
      if (busy) return at();
      const source = await this.ports.source.read();
      if (source.revision !== item.base_revision) {
        const { folder } = this.policy.communities[item.community]!, rebased = rebase(item.record, source.datasetText, this.policy);
        if (!rebased.text) return hold('ready', `The listings changed since the check. ${rebased.errors.join(' ')}`);
        Object.assign(item, { base_revision: source.revision, record: rebased.record, files: { [`${folder}/resources.json`]: rebased.text, [recordPath(folder, rebased.record!)]: JSON.stringify(rebased.record, null, 2) + '\n' } });
      }
      move('ready', { stage: 'opening', base_revision: item.base_revision, record: item.record, files: item.files });
      try {
        const { number, head } = await repository.open({ branch: item.branch, base_revision: item.base_revision, title: `Update ${item.community} hours`, body: `Automated listing maintenance.\n\n${item.keys.map(key => `- \`${readListingKey(key)!.id}\``).join('\n')}\n\nThe change record in this pull request gives each value, its source and the rule that allowed it.`, files: item.files });
        move('opening', { stage: 'open', number, head }); this.store.update(state => { this.event(state, run, 'GitHub', 'PR opened', head); });
      } catch { return hold('opening', 'It is not known whether the pull request was opened.'); }
    } else if (item.stage === 'open') {
      const pull = await repository.pull(item.number!), diff = await repository.compare(item.base_revision, item.head!), today = localTime(this.clock(), this.policy.time_zone).date;
      const answer = mergeAnswer(pull, { number: item.number!, branch: item.branch, head: item.head!, author: repository.identity }, scopeProblems({ files: diff.files, base: diff.base, head: diff.head, policy: this.policy, today }));
      if (answer.state === 'refused') return hold('open', answer.reasons.join(' '));
      if (answer.state === 'waiting') return at();
      const no = await permit('merge'); if (no) return hold('open', no);
      move('open', { stage: 'merging' });
      try { const { commit } = await repository.merge(item.number!, item.head!); move('merging', { stage: 'merged', commit }); this.store.update(state => { this.event(state, run, 'GitHub', 'Merged', commit); }); }
      catch { return hold('merging', 'It is not known whether the pull request merged.'); }
    } else if (item.stage === 'merged') {
      const live = await repository.live(item.community), diff = await repository.compare(live, item.commit!);
      const problems = releaseProblems({ community: item.community, policy: this.policy, files: diff.files, live: diff.base, candidate: diff.head }); if (!diff.ahead) problems.unshift('The live release is not an ancestor of this commit.');
      if (problems.length) return hold('merged', problems.join(' '));
      const no = await permit('release'); if (no) return hold('merged', no);
      const { folder } = this.policy.communities[item.community]!, site = JSON.parse(diff.head(`${folder}/site.json`)!) as Site;
      const expected: Expected = { community: item.community, revision: item.commit!, data_sha256: publicDataHash(site, JSON.parse(diff.head(`${folder}/resources.json`)!) as Dataset), previous_revision: live, released_at: this.clock().toISOString() };
      move('merged', { stage: 'releasing', expected });
      try { await repository.release(item.community, live, item.commit!); move('releasing', { stage: 'released' }); this.store.update(state => { this.event(state, run, 'GitHub', 'Released', item.commit!); }); }
      catch { return hold('releasing', 'It is not known whether the release branch moved.'); }
    } else if (item.stage === 'released') {
      let observation: Observation | undefined; try { const value = await this.ports.observer.latest(item.community); observation = value === undefined ? undefined : asObservation(value); } catch { observation = undefined; }
      const seen = comparePublication(item.expected!, observation, this.policy, this.clock());
      if (seen.state === 'waiting') return at();
      if (seen.state !== 'verified') return hold('released', `Publication is not confirmed. ${seen.reason}`, true);
      this.store.update(state => {
        const done = state.publications[run_id]!; if (done.stage !== 'released') return;
        done.stage = 'verified'; this.event(state, run, 'Lighthouse', 'Publication verified', item.commit!);
        this.write(state, run, [...item.keys.map(key => ({ table: 'Listings' as const, key, fields: { 'Pending Proposal': null } })), { table: 'Updates', key: `${run_id}:package`, fields: { Status: 'Applied', 'Release Commit': item.commit } }]);
        this.tell(state, 'completed', run_id, `${item.community}: ${item.keys.length} listing${item.keys.length === 1 ? '' : 's'} updated and confirmed live at ${item.commit!.slice(0, 7)}.`);
      });
    }
    await this.flush(); return at();
  }
  /** For the operator, after a hold. An unknown result is looked up, never assumed. Every gate still applies to the next step. */
  async reconcile(run_id: string): Promise<Publication> {
    const { repository } = this.ports, item = this.store.read(state => structuredClone(state.publications[run_id])); if (!item) throw new Refusal('unknown_publication', 'This run has nothing to publish.');
    if (item.stage !== 'held') return item;
    const change: Partial<Publication> = {};
    if (item.held_at === 'opening') { const found = await repository.find(item.branch); Object.assign(change, found ? { stage: 'open', ...found } : { stage: 'ready' }); }
    else if (item.held_at === 'merging') { const pull = await repository.pull(item.number!); if (pull.state === 'closed') return item; Object.assign(change, pull.state === 'merged' ? { stage: 'merged', commit: pull.merge_commit! } : { stage: 'open' }); }
    else if (item.held_at === 'releasing') { const live = await repository.live(item.community); if (live !== item.commit && live !== item.expected!.previous_revision) return item; change.stage = live === item.commit ? 'released' : 'merged'; }
    else if (item.held_at === 'released' && !this.store.read(state => state.frozen[item.community])) change.stage = 'released'; // Only after the operator has cleared the freeze.
    else if (item.held_at && ['ready', 'open', 'merged'].includes(item.held_at)) change.stage = item.held_at; // Nothing was attempted. Every gate is checked again.
    else return item;
    return this.store.update(state => { const next = state.publications[run_id]!; Object.assign(next, change); delete next.held_at; delete next.reason; return structuredClone(next); });
  }

  /** Regular housekeeping: close late runs, deliver what is waiting, and take each open publication one step. Safe to repeat. */
  async tick(): Promise<{ expired: number; moved: { run_id: string; stage: Stage }[] }> {
    const expired = this.expire(), moved: { run_id: string; stage: Stage }[] = []; await this.flush();
    for (const run_id of this.store.read(state => Object.values(state.publications).filter(item => !['verified', 'held'].includes(item.stage)).map(item => item.run_id))) moved.push({ run_id, stage: (await this.advance(run_id)).stage });
    return { expired, moved };
  }
  /** What the operator needs to see. It holds no token and no listing text. */
  status() {
    return this.store.read(state => ({ stopped: state.stopped, frozen: { ...state.frozen }, waiting_writes: state.outbox.length, waiting_notices: state.notices.length, claims: { ...state.claims },
      runs: Object.values(state.runs).map(({ reference, status, reason }) => ({ run_id: reference.run_id, mode: reference.mode, status, reason })),
      publications: Object.values(state.publications).map(({ run_id, community, stage, held_at, reason, number, commit }) => ({ run_id, community, stage, held_at, reason, pull_request: number, commit })) }));
  }

  private nextDue(today: string): string { return localInstant(addDays(today, 1), this.policy.run_at, this.policy.time_zone); }
  private notStopped(): void { const stopped = this.store.read(state => state.stopped); if (stopped) throw new Refusal('emergency_stop', stopped); }
  private allow(action: Action, reference: Reference, authority: Authority, options = {}): void { const no = refusals(action, reference, authority, this.policy, this.clock(), options); if (no.length) throw new Refusal(no.includes('emergency_stop') ? 'emergency_stop' : 'not_authorized', no.join(', ')); }
  private opened(run_id: string, token: string): Run { const run = this.store.read(state => Object.hasOwn(state.runs, run_id) ? state.runs[run_id] : undefined); if (!run?.token_sha256 || !same(run.token_sha256, sha256(token))) throw new Refusal('unauthorized', 'That run and token do not match.'); return run; }
  private inTime(run: Run): void { if (!['claimed', 'dispatching'].includes(run.status)) throw new Refusal('run_closed', `The run is ${run.status}.`); if (this.clock().getTime() >= Date.parse(run.packet!.expires_at)) throw new Refusal('run_expired', 'The run has expired.'); }
  /** Writes are queued with the decision that caused them. A simulation only keeps a preview. */
  private write(state: State, run: Run, writes: Omit<Write, 'id'>[]): void { for (const item of writes) { const entry = { id: sha256(canonical([run.reference.run_id, run.reference.mode, item, state.outbox.length])).slice(0, 32), ...item }; (run.reference.mode === 'simulation' ? run.preview : state.outbox).push(entry); } }
  private event(state: State, run: Run, producer: string, type: string, revision: string): void { this.write(state, run, [{ table: 'Operation Events', key: `${run.reference.run_id}:${type.toLowerCase().replaceAll(' ', '-')}`, fields: { Producer: producer, 'Event Type': type, Revision: revision, 'Processing Status': 'Accepted', 'Observed At': this.clock().toISOString() } }]); }
  private tell(state: State, kind: 'exception' | 'completed', run_id: string, text: string): void { if (state.runs[run_id]?.reference.mode !== 'simulation') state.notices.push({ kind, run_id, text }); }
  private release(state: State, run: Run): void { for (const item of run.packet!.listings) if (state.claims[item.listing_key] === run.reference.run_id) delete state.claims[item.listing_key]; }
  private fail(state: State, run: Run, reason: string, status: 'failed' | 'expired' = 'failed'): void {
    run.status = status; run.reason = reason; this.release(state, run);
    this.write(state, run, [{ table: 'Operations Runs', key: run.reference.run_id, fields: { Status: 'Failed', 'Finished At': this.clock().toISOString(), Outcome: reason } }, ...run.packet!.listings.map(item => ({ table: 'Listings' as const, key: item.listing_key, fields: { 'Consecutive Failures': { add: 1 } } })), { table: 'Operation Events', key: `${run.reference.run_id}:failed`, fields: { Producer: 'Food Help', 'Event Type': 'Failed', 'Processing Status': 'Accepted', 'Failure Reason': reason, 'Observed At': this.clock().toISOString() } }]);
    this.tell(state, 'exception', run.reference.run_id, `The run did not finish. ${reason} Its ${run.packet!.listings.length} listings wait until their failure count is cleared.`);
  }
  private hold(state: State, item: Publication, from: Stage, reason: string, freeze: boolean): void {
    if (item.stage !== from) return;
    item.held_at = from; item.stage = 'held'; item.reason = reason; if (freeze) state.frozen[item.community] = reason;
    const run = state.runs[item.run_id]!;
    this.write(state, run, [{ table: 'Operation Events', key: `${item.run_id}:held-${from}`, fields: { Producer: 'Food Help', 'Event Type': 'Review required', 'Processing Status': 'Held', 'Failure Reason': reason, 'Observed At': this.clock().toISOString() } }]);
    this.tell(state, 'exception', item.run_id, `${item.community}: publication held at "${from}". ${reason}`);
  }
  /** Investigation state moves on here, whether or not anything is ever published. */
  private accept(state: State, run: Run, settled: Settled[], captures: ReadonlyMap<string, Capture>, record: ChangeRecord | undefined, text: string | undefined, event_id: string): void {
    const packet = run.packet!, { run_id, order_id, mode } = run.reference, now = this.clock().toISOString();
    run.status = 'accepted'; run.settled = settled; this.release(state, run);
    const writes: Omit<Write, 'id'>[] = [];
    for (const item of settled) {
      const { id } = readListingKey(item.listing_key)!, task = `v1:${JSON.stringify([packet.community, `verify-${id}-${packet.today}`])}`, questions = [...item.questions, ...item.escalations.map(entry => entry.detail)];
      writes.push({ table: 'Listings', key: item.listing_key, fields: { 'Last Investigation': packet.today, 'Investigation Outcome': item.outcome, 'Next Investigation': item.next_investigation, 'Consecutive Failures': 0, ...(item.disposition === 'follow_up' ? { 'Pending Resolution': questions.join('\n') || 'A correction was suggested. Decide whether to propose it.', 'Active Assignment': task } : {}), ...(['propose', 'publish'].includes(item.disposition) ? { 'Pending Proposal': run_id } : {}) } });
      if (item.disposition !== 'settled') writes.push({ table: 'Tasks', key: task, fields: { Type: 'Verification', Status: item.disposition === 'follow_up' ? 'New' : 'Review', 'Next Action': item.next_investigation, 'Handoff note': questions.join('\n') || 'See the linked proposals.', Listings: item.listing_key } });
      for (const change of item.changes) for (const source of change.sources) writes.push({ table: 'Communications', key: `web:${sha256(`${source.url} ${source.excerpt}`).slice(0, 24)}:${packet.today}`, fields: { Channel: 'Other', Direction: 'Internal', 'Source System': 'Web', 'Original URL': source.url, 'Occurred At': source.observed_at, 'Relevant Content': source.excerpt, Listing: item.listing_key } });
      if (['propose', 'publish'].includes(item.disposition)) for (const change of item.changes) writes.push({ table: 'Updates', key: `${run_id}:${item.listing_key}:${change.path}`, fields: { Listing: item.listing_key, 'JSON Path': change.path, 'Current Value': canonical(change.current), 'Proposed Value': canonical(change.proposed), 'Source Quote': change.sources.map(source => source.excerpt).join('\n'), 'Listing Hash At Proposal': change.listing_sha256, Status: item.disposition === 'publish' ? 'In PR' : 'New', 'Package ID': run_id, Task: task } });
    }
    const exceptions = settled.filter(item => ['follow_up', 'propose'].includes(item.disposition));
    const summary = `${settled.length} checked; ${settled.filter(item => item.outcome === 'Confirmed unchanged').length} confirmed; ${settled.flatMap(item => item.changes).length} changes prepared; ${exceptions.length} need a person.`;
    writes.push({ table: 'Operations Runs', key: run_id, fields: { Status: exceptions.length ? 'Review' : 'Completed', 'Finished At': now, 'Records Inspected': settled.length, Exceptions: exceptions.length, 'Proposed Changes': settled.flatMap(item => item.changes).length, 'Validation Result': exceptions.length ? 'REVIEW' : 'GO', Outcome: summary, Evidence: [...captures.values()].map(item => `${item.status} ${item.url} ${item.observed_at} ${item.sha256}`).join('\n') } });
    writes.push({ table: 'Operation Events', key: event_id, fields: { Producer: 'Food Help', 'Event Type': 'Investigation completed', 'Processing Status': 'Accepted', 'Observed At': now, Revision: packet.base.source_revision } });
    // The occurrence is finished even if some listings still wait for a person or a release.
    writes.push({ table: 'Standing Orders', key: order_id, fields: { 'Last Successful Run': now, 'Last Outcome': summary, 'Consecutive Failures': 0, 'Next Due': this.nextDue(packet.today) } });
    this.write(state, run, writes);
    if (record && text !== undefined && mode === 'execution') {
      const { folder } = this.policy.communities[packet.community]!;
      state.publications[run_id] = { run_id, community: packet.community, stage: 'ready', branch: `${automationBranch}${packet.community}-${packet.today}-${sha256(run_id).slice(0, 8)}`, base_revision: packet.base.source_revision, record, files: { [`${folder}/resources.json`]: text, [recordPath(folder, record)]: JSON.stringify(record, null, 2) + '\n' }, keys: [...new Set(record.changes.map(change => change.listing_key))] };
    }
    if (exceptions.length) this.tell(state, 'exception', run_id, `${packet.community}: ${exceptions.map(item => `${readListingKey(item.listing_key)!.id} (${item.outcome.toLowerCase()}, follow up ${item.next_investigation})`).join('; ')}.`);
  }
}
export { changesFolder };
