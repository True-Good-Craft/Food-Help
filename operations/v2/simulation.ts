// SPDX-License-Identifier: MPL-2.0
// A fictional community, provider pages, Git host, records and observer, all in memory. Nothing here opens a connection.
// Harbourview does not exist. Its listings copy the shape of a real queue: twenty published, five of them held.
import { readFileSync } from 'node:fs';
import type { Dataset, Site } from '../../src/types.ts';
import { publicDataHash } from '../../scripts/lib/public-data.ts';
import { listingHash, sha256 } from '../identity.ts';
import type { Action, Authority, Grant } from './authority.ts';
import { listingKey, policyHash, readListingKey, type Correction, type Finding, type JobResult, type Mode, type Observation, type Packet, type Policy, type Reference } from './contract.ts';
import type { Capture } from './evaluate.ts';
import { pageText } from './excerpt.ts';
import { scopeProblems, requiredCheck, type ChangedFile, type PullRequest } from './scope.ts';
import { ExecutionService, memoryStore, type Ports, type Write } from './service.ts';
import type { QueueRow } from './schedule.ts';
import { actionsFor } from './authority.ts';

const json = <T>(file: string) => JSON.parse(readFileSync(new URL(file, import.meta.url), 'utf8')) as T;
export const adoptedPolicy = () => json<Policy>('../policies/verify-hours.v2.json');
export const community = 'harbourview', folder = `deployments/${community}`;
export const keyOf = (id: string) => listingKey(community, id);
const dayWords = ['Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays', 'Sundays'];

/** place-01 to place-20. The first five are held. 06 to 08 open on Fridays, so New Year's Day is uncertain; 09 has a season that ended. */
export function fictionalListings(): { data: Dataset; site: Site; rows: QueueRow[]; pages: Record<string, string> } {
  const example = json<Dataset>('../../examples/exampleville/resources.json'), base = example.resources.find(item => item.id === 'community-table')!;
  const names = Array.from({ length: 20 }, (_, index) => `place-${String(index + 1).padStart(2, '0')}`), pages: Record<string, string> = {};
  const resources = names.map((id, index) => {
    const item = structuredClone(base), day = index >= 5 && index <= 7 ? 5 : index % 4 + 1, url = `https://${id}.example.org/hours`, reviewed = `2026-${index < 10 ? '09' : '10'}-${String(index % 10 + 10)}`;
    Object.assign(item, { id, organization_id: id, name: `Fictional ${id}`, official_url: url, time_zone: 'America/Toronto', updated_on: reviewed });
    item.schedule = { kind: 'weekly', confirmed: true, note: `${dayWords[day - 1]}, 10 a.m.–1 p.m.`, exceptions: [], evidence_ids: ['provider-page'],
      weekly: [1, 2, 3, 4, 5, 6, 7].map(number => ({ day: number, state: number === day ? 'published' as const : 'closed' as const, intervals: number === day ? [{ opens: '10:00', closes: '13:00' }] : [] })) };
    if (id === 'place-09') item.schedule.valid_to = '2026-12-10';
    item.verification = { ...item.verification, reviewed_on: reviewed };
    item.evidence = [{ id: 'provider-page', source_kind: 'provider', url, checked_on: reviewed, note: 'Fictional provider page.', supports: ['name', 'food_access_purpose', 'cost', 'schedule', 'access.walk_in', 'access.appointment_required'] }];
    pages[url] = `<html><body><h1>${item.name}</h1><p>Open ${dayWords[day - 1]} 10 a.m. to 1 p.m.</p>${day === 5 ? '<p>Closed on January 1, 2027.</p>' : ''}</body></html>`;
    return item;
  });
  const data = { ...example, organizations: names.map(id => ({ id, name: `Fictional ${id}` })), resources } as Dataset;
  const site = { ...json<Site>('../../examples/exampleville/site.json'), deployment_id: community, site_name: 'Harbourview Food Help', time_zone: 'America/Toronto', jurisdiction: { coverage_through: '2027-06-30', warning_dates: [{ date: '2027-01-01', note: 'Fictional holiday.', source_url: 'https://calendar.example.org/', checked_on: '2026-12-01' }] } } as unknown as Site;
  const rows = resources.map((item, index): QueueRow => ({ listing_key: keyOf(item.id), published_state: 'Published', source_hash: listingHash(data, item), last_investigation: null, investigation_outcome: 'Awaiting check', next_investigation: `2026-11-${String(index + 1).padStart(2, '0')}`, pending_resolution: index < 5, active_assignment: index < 5, pending_proposal: false, consecutive_failures: 0 }));
  return { data, site, rows, pages };
}

type Commit = { id: string; parent: string | null; files: Record<string, string> };
export type Faults = { checks?: 'success' | 'failure' | 'cancelled' | 'skipped' | 'pending' | 'missing'; open?: boolean; merge?: 'before' | 'after'; release?: 'before' | 'after'; apply?: boolean; worker?: boolean; observe?: (seen: Observation) => unknown; host?: 'stuck' | 'altered' };
export type World = ReturnType<typeof createWorld>;
export function createWorld(input: { mode?: Mode; now?: string; cleared?: string[]; live?: boolean } = {}) {
  const { mode = 'execution' } = input, { data, site, rows, pages } = fictionalListings();
  const policy: Policy = { ...adoptedPolicy(), communities: { [community]: { folder, autonomous_listings: input.cleared ?? data.resources.map(item => item.id) } } };
  let now = new Date(input.now ?? '2026-12-25T11:00:00Z'), counter = 0;
  const faults: Faults = {}, calls: string[] = [], notices: string[] = [], started: { run_id: string; token: string }[] = [], records: Write[] = [], applied = new Set<string>();
  const authority: Authority = {
    project: { project_key: 'food-help', automation_enabled: true, emergency_stop: false, mode_limit: 'execution' },
    order: { order_id: 'SO-001', status: 'Active', emergency_stop: false, mode, community, next_due: '2026-12-25T11:00:00Z', standing_authorization: true },
    job: { job_id: policy.job_id, status: 'Ready', enabled: true, emergency_stop: false, mode_limit: 'execution', contract_version: 'v2' },
    grants: [{ authorization_id: 'AUTH-TEST', status: 'Approved', project_key: 'food-help', order_id: 'SO-001', job_id: policy.job_id, community, mode, actions: [...actionsFor[mode]] as Action[], approved_revision: policyHash(policy), granted_by_operator: true, granted_at: '2026-12-24T12:00:00Z', expires_at: '2027-01-20T12:00:00Z', revoked: false } satisfies Grant],
  };
  // A small Git host.
  const commits = new Map<string, Commit>(), branches: Record<string, string> = {}, pulls: (Omit<PullRequest, 'files' | 'checks' | 'base'> & { from: string })[] = [];
  const commit = (parent: string | null, files: Record<string, string>) => { const id = sha256(`${parent}${JSON.stringify(files)}${counter++}`).slice(0, 40); commits.set(id, { id, parent, files }); return id; };
  const first = commit(null, { [`${folder}/site.json`]: JSON.stringify(site), [`${folder}/resources.json`]: JSON.stringify(data, null, 2) + '\n', 'README.md': 'Fictional.\n' });
  Object.assign(branches, { main: first, [`release/${community}`]: first, 'release/elsewhere': first });
  const at = (id: string) => commits.get(id)!, read = (id: string) => (path: string) => at(id).files[path];
  const diff = (from: string, to: string): ChangedFile[] => [...new Set([...Object.keys(at(from).files), ...Object.keys(at(to).files)])].filter(path => at(from).files[path] !== at(to).files[path]).sort().map(path => ({ path, mode: '100644', status: at(from).files[path] === undefined ? 'A' : at(to).files[path] === undefined ? 'D' : 'M' }));
  const ahead = (from: string, to: string) => { for (let id: string | null = to; id; id = at(id).parent) if (id === from) return true; return false; };
  const today = () => now.toISOString().slice(0, 10);

  const ports: Ports = {
    simulated: !input.live,
    governance: {
      read: () => { calls.push('governance.read'); return Promise.resolve(structuredClone({ authority, rows })); },
      apply: writes => {
        calls.push('governance.apply'); if (faults.apply) return Promise.reject(new Error('unreachable'));
        for (const write of writes) {
          if (applied.has(write.id)) continue; applied.add(write.id); records.push(write);
          const row = write.table === 'Listings' ? rows.find(item => item.listing_key === write.key) : undefined, { fields } = write;
          if (row) {
            if ('Last Investigation' in fields) row.last_investigation = fields['Last Investigation'] as string;
            if ('Next Investigation' in fields) row.next_investigation = fields['Next Investigation'] as string;
            if ('Investigation Outcome' in fields) row.investigation_outcome = fields['Investigation Outcome'] as string;
            if ('Pending Resolution' in fields) row.pending_resolution = Boolean(fields['Pending Resolution']);
            if ('Active Assignment' in fields) row.active_assignment = Boolean(fields['Active Assignment']);
            if ('Pending Proposal' in fields) row.pending_proposal = Boolean(fields['Pending Proposal']);
            if ('Consecutive Failures' in fields) row.consecutive_failures = typeof fields['Consecutive Failures'] === 'number' ? fields['Consecutive Failures'] : row.consecutive_failures + 1;
          }
          if (write.table === 'Standing Orders' && fields['Next Due']) authority.order.next_due = fields['Next Due'] as string;
        }
        return Promise.resolve();
      },
    },
    source: { read: () => Promise.resolve({ revision: branches.main!, datasetText: at(branches.main!).files[`${folder}/resources.json`]!, site }) },
    worker: { start: run => { calls.push('worker.start'); started.push(run); return faults.worker ? Promise.reject(new Error('timed out')) : Promise.resolve(); } },
    pages: { capture: url => { calls.push('pages.capture'); return Promise.resolve(look(url)); } },
    repository: {
      identity: 'food-help-publisher[bot]',
      open: ({ branch, base_revision, files }) => { calls.push('repository.open'); const head = commit(base_revision, { ...at(base_revision).files, ...files }); branches[branch] = head; pulls.push({ number: pulls.length + 1, branch, from: base_revision, head, author: 'food-help-publisher[bot]', state: 'open', merge_commit: null }); return faults.open ? Promise.reject(new Error('timed out')) : Promise.resolve({ number: pulls.length, head }); },
      find: branch => { const pull = pulls.find(item => item.branch === branch); return Promise.resolve(pull && { number: pull.number, head: pull.head }); },
      pull: number => {
        const { from, ...pull } = pulls[number - 1]!, files = diff(from, pull.head), scope = scopeProblems({ files, base: read(from), head: read(pull.head), policy, today: today() });
        const state = faults.checks ?? 'success', conclusion = scope.length ? 'failure' : state;
        return Promise.resolve({ ...pull, base: 'main', files, checks: state === 'missing' ? [] : [{ name: requiredCheck, app: 'github-actions', head: pull.head, status: state === 'pending' ? 'in_progress' : 'completed', conclusion: state === 'pending' ? null : conclusion }] });
      },
      merge: (number, head) => {
        calls.push('repository.merge'); if (faults.merge === 'before') return Promise.reject(new Error('timed out'));
        const pull = pulls[number - 1]!; if (pull.head !== head || pull.from !== branches.main) return Promise.reject(new Error('not mergeable'));
        pull.state = 'merged'; pull.merge_commit = branches.main = commit(pull.from, at(head).files);
        return faults.merge === 'after' ? Promise.reject(new Error('timed out')) : Promise.resolve({ commit: pull.merge_commit });
      },
      live: name => Promise.resolve(branches[`release/${name}`]!),
      release: (name, from, to) => {
        calls.push(`repository.release ${name}`); if (faults.release === 'before') return Promise.reject(new Error('timed out'));
        if (branches[`release/${name}`] !== from || !ahead(from, to)) return Promise.reject(new Error('refused'));
        branches[`release/${name}`] = to; return faults.release === 'after' ? Promise.reject(new Error('timed out')) : Promise.resolve();
      },
      compare: (from, to) => Promise.resolve({ ahead: ahead(from, to), files: diff(from, to), base: read(from), head: read(to) }),
    },
    observer: { latest: name => {
      const live = faults.host === 'stuck' ? first : branches[`release/${name}`]!, text = at(live).files[`${folder}/resources.json`]!;
      const seen: Observation = { version: 1, observation_id: `obs-${counter++}`, observer: 'lighthouse', project_key: 'food-help', community: name, observed_revision: live, observed_data_sha256: faults.host === 'altered' ? 'f'.repeat(64) : publicDataHash(site, JSON.parse(text) as Dataset), observed_at: now.toISOString(), status: 'observed' };
      return Promise.resolve(faults.observe ? faults.observe(seen) : seen);
    } },
    notify: message => { notices.push(`${message.kind}: ${message.text}`); return Promise.resolve(); },
  };
  const look = (url: string): Capture => { const html = pages[url], text = html === undefined ? '' : pageText(html); return { url, observed_at: now.toISOString(), status: html === undefined ? 'unavailable' : 'read', text, sha256: sha256(html ?? '') }; };
  const store = memoryStore(), make = (backing = store) => new ExecutionService({ policy, ports, store: backing, clock: () => now, random: () => sha256(`token-${counter++}`) });
  const service = make();
  const reference = (occurrence: string, patch: Partial<Reference> = {}): Reference => ({ version: 2, mode, project_key: 'food-help', order_id: 'SO-001', operation: 'verify_hours', task_key: `SO-001-${occurrence}`, occurrence_id: `SO-001:${occurrence}`, run_id: `SO-001:${occurrence}:1`, ...patch });
  return {
    policy, authority, rows, pages, site, faults, calls, notices, started, records, branches, pulls, commits, ports, store, service, reference, make, first,
    raw: (occurrence: string, patch: Partial<Reference> = {}) => JSON.stringify(reference(occurrence, patch)),
    now: () => now, setTime: (value: string) => { now = new Date(value); }, pass: (minutes: number) => { now = new Date(now.getTime() + minutes * 60000); },
    commit: (files: Record<string, string>) => { branches.main = commit(branches.main!, { ...at(branches.main!).files, ...files }); return branches.main; },
    listings: (revision = branches.main!) => JSON.parse(at(revision).files[`${folder}/resources.json`]!) as Dataset,
    row: (id: string) => rows.find(item => item.listing_key === keyOf(id))!,
    /** Start an occurrence, let the scripted worker answer, and return the receipt. */
    async day(occurrence: string, edit: (result: JobResult) => JobResult = result => result) {
      const begun = await service.start(this.raw(occurrence)); if (!begun.listings) return { begun };
      const { run_id, token } = started.at(-1)!, packet = service.packet(run_id, token), result = edit(scriptedWorker(packet, look, `${run_id}:result`, now));
      return { begun, packet, result, token, receipt: await service.submit(JSON.stringify(result), token) };
    },
    /** Take a publication as far as it will go. */
    async publish(run_id: string) { let item = await service.advance(run_id); for (let turn = 0; turn < 6 && !['verified', 'held'].includes(item.stage); turn++) item = await service.advance(run_id); return item; },
  };
}

/** A worker with no judgement: it reads the fictional page and reports what the page says. */
export function scriptedWorker(packet: Packet, look: (url: string) => Capture, event_id: string, now: Date): JobResult {
  const findings = packet.listings.map(({ listing_key, listing_sha256, record }): Finding => {
    const url = record.evidence[0]!.url!, page = look(url), at = now.toISOString(), base = { listing_key, listing_sha256, corrections: [] as Correction[], open_questions: [] as string[] };
    if (page.status === 'unavailable') return { ...base, conclusion: 'source_unavailable', sources: [{ id: 'page', url, observed_at: at, access: 'unavailable', scope: 'silent' }], open_questions: ['The page could not be read. Call the provider?'] };
    const lines = page.text.split('\n'), regular = lines.find(line => /days\b.*\d/.test(line)), dated = lines.filter(line => /\b20\d\d\b/.test(line)), sources: Finding['sources'] = [], corrections: Correction[] = [];
    if (regular) sources.push({ id: 'regular', url, observed_at: at, access: 'read', scope: 'recurring', excerpt: regular });
    for (const [index, line] of dated.entries()) {
      const found = /Closed on January 1, 2027/.test(line) ? '2027-01-01' : undefined; if (!found) continue;
      sources.push({ id: `dated-${index}`, url, observed_at: at, access: 'read', scope: 'dated', excerpt: line });
      if (!record.schedule.exceptions.some(item => item.date === found)) corrections.push({ rule: 'dated_exception', path: `schedule.exceptions[date=${found}]`, current: null, proposed: { date: found, intervals: [] }, affected_from: found, affected_to: found, source_ids: [`dated-${index}`] });
    }
    const hours = /10 a\.m\. to (\d) p\.m\./.exec(regular ?? ''), day = record.schedule.weekly.find(item => item.state === 'published')!;
    if (hours && day.intervals[0]!.closes !== `${Number(hours[1]) + 12}:00`) corrections.push({ rule: 'regular_hours', path: `schedule.weekly[day=${day.day}]`, current: day, proposed: { day: day.day, state: 'published', intervals: [{ opens: '10:00', closes: `${Number(hours[1]) + 12}:00` }] }, affected_from: packet.today, affected_to: null, source_ids: ['regular'] });
    if (!sources.length) return { ...base, conclusion: 'needs_confirmation', sources: [{ id: 'page', url, observed_at: at, access: 'read', scope: 'silent' }], open_questions: ['The page gives no hours. Are they still right?'] };
    if (record.schedule.valid_to && record.schedule.valid_to < packet.today) return { ...base, conclusion: 'needs_confirmation', sources, open_questions: ['The season ended. Are there new dates?'] };
    return { ...base, sources, corrections, conclusion: corrections.length ? 'correction_suggested' : 'confirmed_unchanged' };
  });
  return { version: 2, event_id, job_id: packet.job_id, reference: packet.reference, base: packet.base, policy_sha256: packet.policy_sha256, worker: 'scripted simulation', started_at: now.toISOString(), finished_at: now.toISOString(), status: 'completed', findings, problems: [] };
}
export const idOf = (key: string) => readListingKey(key)!.id;
