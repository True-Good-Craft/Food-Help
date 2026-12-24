// SPDX-License-Identifier: MPL-2.0
// Direct execution: the assigned agent reads and writes the operational records itself, one step at a time.
// This code opens no connection. It is given what the agent just read, and answers with the only thing to do next.
// A step never moves on until a fresh read shows the last writes. If anything is uncertain it stops for a person.
import { isDeepStrictEqual } from 'node:util';
import { localTime } from '../../src/domain.ts';
import type { Dataset, Site } from '../../src/types.ts';
import { listingHash, sha256 } from '../identity.ts';
import { actionsFor, refusals, type Action, type Authority } from './authority.ts';
import { asPacket, policyHash, readListingKey, Refusal, type JobResult, type Mode, type Packet, type Policy, type Reference } from './contract.ts';
import { evaluate, type Capture, type Settled } from './evaluate.ts';
import { followUpKey, investigated, nextDue, openQuestions, summarize, webEvidence, webKey } from './records.ts';
import { selectBatch, type QueueRow } from './schedule.ts';

/** Every record field this job touches, by table. The agent looks their IDs up once per run. */
export const fieldNames = {
  Tasks: ['Title', 'Status', 'Agent', 'Project', 'Community', 'Priority', 'Next Action', 'Escalate to Jamie', 'Type', 'Handoff note', 'Waiting On', 'Listings', 'Outcome', 'Completion Evidence', 'Completed At', 'Owner', 'Created by', 'Worker Queue', 'Task Key', 'Standing Orders', 'Linked Project', 'Authorizations', 'Active Verification Listings'],
  Listings: ['Listing Key', 'Community', 'Published State', 'Source Hash', 'Last Investigation', 'Investigation Outcome', 'Next Investigation', 'Pending Resolution', 'Active Assignment', 'Pending Proposal', 'Consecutive Failures'],
  'Standing Orders': ['Order ID', 'Status', 'Dispatcher', 'Assigned Agent', 'Project', 'Community', 'Job Registry', 'Execution Mode', 'Next Due', 'Scheduled Time', 'Time Zone', 'Maximum Workload', 'Maximum Retries', 'Emergency Stop', 'Approval Policy', 'Last Run', 'Last Successful Run', 'Last Outcome', 'Consecutive Failures'],
  Projects: ['Project Key', 'Project Name', 'Automation Enabled', 'Emergency Stop', 'Maximum Authority', 'Repository'],
  'Job Registry': ['Job Key', 'Project', 'Status', 'Enabled', 'Emergency Stop', 'Mode Limit', 'Contract Version'],
  Authorizations: ['Authorization ID', 'Status', 'Project', 'Standing Order', 'Operation', 'Target', 'Approved Revision', 'Granted By', 'Granted At', 'Expires At', 'Revoked', 'Decision Evidence', 'Delegated To'],
  Communities: ['Name', 'Community Key'],
  Agents: ['Name', 'Operational Role'],
  Communications: ['Subject', 'Channel', 'Direction', 'Occurred At', 'Source System', 'Source Key', 'Original URL', 'Relevant Content', 'Triage Status', 'Communities', 'Listings', 'Supported Tasks', 'Logged by', 'Project', 'Linked Project'],
} as const;
export type Table = keyof typeof fieldNames;
export type FieldIds = Record<string, Record<string, string>>;
export type RawRecord = { id: string; cellValuesByFieldId?: Record<string, unknown>; fields?: Record<string, unknown> };
/** One answered query. `fields` lists what was asked for, because an empty field looks the same as one nobody read. */
export type Read = { query: string; fields: string[]; total: number; records: RawRecord[] };
export type Reads = { read_at: string; reads: Read[] };
export type Query = { query: string; table: Table; where: { field: string; field_id: string; is: '=' | 'contains' | 'any of' | 'none of'; value: string | string[] }[] | { record_ids: string[] }; fields: string[] };
export type DirectWrite = { table: Table; what: string; record_id: string | null; fields: Record<string, unknown> };
export type Stage = 'pickup' | 'check' | 'claiming' | 'reserving' | 'research' | 'looking' | 'creating' | 'recording' | 'closing' | 'advancing' | 'done' | 'stopped';
type Expected = { table: Table; what: string; id: string | null; key?: [string, string]; values: Record<string, unknown> };
export type DirectRun = { version: 1; stage: Stage; agent: string; wanted: Query[]; stepped_at: string; attempt?: string; started_at?: string; task_id?: string; task_key?: string; next_due?: string; expected: Expected[]; unconfirmed: number; refused: number; packet?: Packet; records: Record<string, string>; settled?: Settled[]; result?: JobResult; excluded: { listing_key: string; reason: string }[] };
/** `exit`: end quietly. `stop`: do any writes given, then report. The rest say what to do before the next step. */
export type Answer = { action: 'read' | 'write' | 'research' | 'fix_result' | 'read_again' | 'done' | 'exit' | 'stop'; message: string; reasons?: string[]; writes?: DirectWrite[]; packet?: Packet; read?: Query[] };
export type Source = { revision: string; datasetText: string; site: Site };
export type StepInput = { run: DirectRun; reads?: Reads; ids: FieldIds; policy: Policy; source: Source; result?: JobResult; captures?: ReadonlyMap<string, Capture>; now: Date; random: () => string };

const readMinutes = 10, maxResults = 3;
const projectTag = 'Food Help', operator = 'Governance authority';
const slugOf = (key: string) => /^v1:\["([a-z0-9-]+)","(so-001-(\d{4}-\d{2}-\d{2}))"\]$/.exec(key);
const ceilings: Record<string, Mode> = { 'Read only': 'simulation', 'Research and propose': 'proposal', 'Stage draft PR': 'proposal', 'Execute after approval': 'proposal', 'Standing authorization': 'execution' };
const operations: Record<string, Action> = { Research: 'research', 'Prepare proposal': 'propose', 'Stage pull request': 'open_pull_request', 'Merge pull request': 'merge', 'Publish listing': 'release' };
const asMode = (name: string | null) => (name ?? '').toLowerCase() as Mode;

/** One form for every way a value can arrive, so a write can be compared with what was read back. */
function plain(value: unknown): unknown {
  if (value === undefined || value === null || value === '' || value === false) return null;
  if (Array.isArray(value)) return value.length ? value.map(item => item && typeof item === 'object' && 'id' in item ? item.id : item).sort() : null;
  if (typeof value === 'object') return 'name' in value ? value.name : value;
  if (typeof value === 'string') return /^\d{4}-\d\d-\d\dT.*Z$/.test(value) ? new Date(value).toISOString().slice(0, 16) : value.trim();
  return value;
}
class Row {
  readonly id: string; readonly #cells: Record<string, unknown>; readonly #ids: Record<string, string>;
  constructor(raw: RawRecord, ids: Record<string, string>) { this.id = raw.id; this.#cells = raw.cellValuesByFieldId ?? raw.fields ?? {}; this.#ids = ids; }
  raw(name: string): unknown { const id = this.#ids[name]; if (!id) throw new Refusal('field_unknown', `The ID of ${name} is missing.`); return this.#cells[id]; }
  value(name: string): unknown { return plain(this.raw(name)); }
  text(name: string): string | null { const value = this.value(name); return typeof value === 'string' ? value : null; }
  on(name: string): boolean { return this.raw(name) === true; }
  filled(name: string): boolean { return this.value(name) !== null; }
  links(name: string): { id: string; name?: string }[] { const value = this.raw(name); return Array.isArray(value) ? value as { id: string; name?: string }[] : []; }
  only(name: string): string | undefined { const links = this.links(name); return links.length === 1 ? links[0]!.id : undefined; }
  number(name: string): number { const value = this.raw(name); return typeof value === 'number' ? value : 0; }
}
export function beginRun(agent: string, ids: FieldIds, now: Date): DirectRun {
  if (!/^[\w ()-]{2,60}$/.test(agent)) throw new Refusal('agent_unknown', 'Give the exact name of the agent as it appears in the Agents table.');
  for (const [table, names] of Object.entries(fieldNames)) for (const name of names) if (!ids[table]?.[name]) throw new Refusal('field_unknown', `The ID of ${table}: ${name} is missing.`);
  return { version: 1, stage: 'pickup', agent, wanted: [query(ids, 'pickup', 'Tasks', [['Worker Queue', '=', `${projectTag}|${agent}`]])], stepped_at: now.toISOString(), expected: [], unconfirmed: 0, refused: 0, records: {}, excluded: [] };
}
function query(ids: FieldIds, name: string, table: Table, where: [string, '=' | 'contains' | 'any of' | 'none of', string | string[]][] | string[]): Query {
  const records = where.every(item => typeof item === 'string');
  return { query: name, table, where: records && where.length ? { record_ids: where as string[] } : (where as [string, '=', string][]).map(([field, is, value]) => ({ field, field_id: ids[table]![field]!, is, value })), fields: fieldNames[table].map(field => ids[table]![field]!) };
}

export function step(input: StepInput): { run: DirectRun; answer: Answer } {
  const { ids, policy, source, now } = input, run = structuredClone(input.run), today = localTime(now, policy.time_zone).date;
  if (run.stage === 'done' || run.stage === 'stopped') throw new Refusal('run_closed', `This run is ${run.stage}. Do not start another for the same task.`);
  const data = JSON.parse(source.datasetText) as Dataset;

  const answers = new Map<string, Row[]>();
  const rows = (name: string) => { const found = answers.get(name); if (!found) throw new Refusal('read_missing', `The read named ${name} is missing.`); return found; };
  const one = (name: string, what: string) => { const found = rows(name); if (found.length !== 1) throw new Refusal('record_not_unique', `Expected exactly one ${what}, found ${found.length}.`); return found[0]!; };
  const reply = (stage: Stage, answer: Omit<Answer, 'read'>, wanted: Query[] = []) => { run.stage = stage; run.wanted = wanted; run.stepped_at = now.toISOString(); run.unconfirmed = 0; return { run, answer: { ...answer, ...(wanted.length ? { read: wanted } : {}) } }; };
  const q = (name: string, table: Table, where: Parameters<typeof query>[3]) => query(ids, name, table, where);

  // A read that failed, is old or is incomplete is an error. It is never an empty queue.
  const { reads } = input; if (!reads) return { run, answer: { action: 'read', message: 'Read these records, then step again.', read: run.wanted } };
  const at = Date.parse(reads.read_at);
  if (!(at >= Date.parse(run.stepped_at) - 1000 && at <= now.getTime() + 60000 && now.getTime() - at <= readMinutes * 60000)) throw new Refusal('stale_read', 'Read the records again. These were read before the last step, or too long ago.');
  for (const wanted of run.wanted) {
    const found = reads.reads.filter(item => item.query === wanted.query);
    if (found.length !== 1 || !Array.isArray(found[0]!.records)) throw new Refusal('read_missing', `The read named ${wanted.query} is missing or repeated. A failed read is an error, not an empty result.`);
    const [read] = found; if (read!.total !== read!.records.length) throw new Refusal('read_incomplete', `${wanted.query}: ${read!.records.length} of ${read!.total} records. Read every page.`);
    const missed = wanted.fields.filter(id => !read!.fields.includes(id)); if (missed.length) throw new Refusal('read_incomplete', `${wanted.query}: ${missed.length} fields were not read.`);
    answers.set(wanted.query, read!.records.map(item => new Row(item, ids[wanted.table]!)));
  }

  const lifecycle = () => [q('task', 'Tasks', [run.task_id!]), q('pickup', 'Tasks', [['Worker Queue', '=', `${projectTag}|${run.agent}`]]), ...authorityQueries()];
  const listings = (community: string) => q('listings', 'Listings', [['Community', 'contains', community]]);
  const authorityQueries = () => [q('order', 'Standing Orders', [['Order ID', '=', policy.order_id]]), q('project', 'Projects', [['Project Key', '=', policy.project_key]]), q('job', 'Job Registry', [['Job Key', '=', policy.job_id]]), q('grants', 'Authorizations', [['Standing Order', 'contains', policy.order_id]]), q('community', 'Communities', [['Community Key', 'any of', Object.keys(policy.communities)]]), q('operator', 'Agents', [['Operational Role', '=', operator]])];
  const lines = (task: Row) => [...(task.text('Handoff note') ?? '').matchAll(/^\[attempt (\S+) started (\S+) by (.+)\]$/gm)].map(([, attempt, started]) => ({ attempt: attempt!, started: started! }));
  const mine = (task: Row) => task.text('Status') === 'In progress' && lines(task).at(-1)?.attempt === run.attempt;

  /** Everything that must be true of the live records right now. */
  const check = (task: Row, starting: boolean): string[] => {
    const order = one('order', 'standing order'), project = one('project', 'project'), job = one('job', 'registered job'), place = order.only('Community'), community = rows('community').find(item => item.id === place);
    const no: string[] = [], need = (condition: unknown, code: string) => { if (!condition) no.push(code); };
    const mode = asMode(order.text('Execution Mode')), slug = slugOf(task.text('Task Key') ?? '');
    need(slug && slug[1] === community?.text('Community Key') && slug[3]! <= today, 'task_key_not_valid');
    need(task.text('Project') === projectTag && task.only('Linked Project') === project.id && order.only('Project') === project.id && job.only('Project') === project.id, 'wrong_project');
    need(place && task.only('Community') === place, 'wrong_community');
    need(task.only('Standing Orders') === order.id && task.text('Type') === 'Verification', 'not_this_order');
    need(order.only('Job Registry') === job.id, 'job_not_registered');
    need(task.links('Agent').length === 1 && task.links('Agent')[0]!.name === run.agent && order.only('Assigned Agent') === task.only('Agent'), 'not_the_assigned_agent');
    need(order.only('Dispatcher') && task.only('Created by') === order.only('Dispatcher'), 'not_from_the_dispatcher');
    need(order.number('Maximum Workload') === policy.max_listings && order.number('Maximum Retries') === policy.automatic_retries && order.text('Scheduled Time') === policy.run_at && order.text('Time Zone') === policy.time_zone, 'limits_differ');
    need(mode === 'investigation', 'mode_not_available_directly');
    const linked = new Set(task.links('Authorizations').map(item => item.id));
    const authority: Authority = {
      project: { project_key: project.text('Project Key') ?? '', automation_enabled: project.on('Automation Enabled'), emergency_stop: project.on('Emergency Stop'), mode_limit: ceilings[project.text('Maximum Authority') ?? ''] ?? 'simulation' },
      order: { order_id: order.text('Order ID') ?? '', status: order.text('Status') ?? '', emergency_stop: order.on('Emergency Stop'), mode, community: community?.text('Community Key') ?? '', next_due: order.raw('Next Due') as string ?? null, standing_authorization: order.text('Approval Policy') === 'Standing authorization' },
      job: { job_id: job.text('Job Key') ?? '', status: job.text('Status') ?? '', enabled: job.on('Enabled'), emergency_stop: job.on('Emergency Stop'), mode_limit: asMode(job.text('Mode Limit')), contract_version: job.text('Contract Version') ?? '' },
      grants: rows('grants').filter(grant => linked.has(grant.id) && grant.only('Project') === project.id && grant.only('Standing Order') === order.id && grant.only('Delegated To') === task.only('Agent')).map(grant => {
        const [order_id = '', job_id = '', name = '', limit = ''] = (grant.text('Target') ?? '').split(/\s*•\s*/), action = operations[grant.text('Operation') ?? ''];
        return { authorization_id: grant.text('Authorization ID') ?? '', status: grant.text('Status') ?? '', project_key: policy.project_key, order_id, job_id, community: name && name === community?.text('Name') ? community.text('Community Key')! : '', mode: asMode(/^(\w+) only$/.exec(limit)?.[1] ?? ''), actions: action ? [action] : [], approved_revision: grant.text('Approved Revision') ?? '', granted_by_operator: grant.filled('Granted By') && grant.filled('Decision Evidence'), granted_at: String(grant.raw('Granted At')), expires_at: String(grant.raw('Expires At')), revoked: grant.on('Revoked') };
      }),
    };
    for (const action of actionsFor[mode] ?? []) no.push(...refusals(action, reference(slug?.[2] ?? 'none', mode), authority, policy, now, { starting }));
    return [...new Set(no)].sort((a, b) => Number(b === 'emergency_stop') - Number(a === 'emergency_stop'));
  };
  const reference = (occurrence: string, mode: Mode): Reference => ({ version: 2, mode, project_key: 'food-help', order_id: policy.order_id, operation: policy.operation, task_key: occurrence, occurrence_id: occurrence, run_id: run.attempt ?? occurrence });

  const send = (items: Expected[]): DirectWrite[] => { run.expected = items; return items.map(({ table, what, id, values }) => ({ table, what, record_id: id, fields: Object.fromEntries(Object.entries(values).map(([name, value]) => [ids[table]![name]!, value])) })); };
  const update = (table: Table, id: string, what: string, values: Record<string, unknown>): Expected => ({ table, what, id, values });
  const everyRow = () => [...answers.values()].flat();
  /** What the last writes should have left, and did not. */
  const missing = () => run.expected.filter(item => {
    const found = item.id ? everyRow().filter(row => row.id === item.id) : rows(item.table === 'Tasks' ? 'new_tasks' : 'new_communications').filter(row => row.text(item.key![0]) === item.key![1]);
    if (!found.length || (!item.id && found.length > 1)) return true;
    return !found.every(row => Object.entries(item.values).every(([name, value]) => isDeepStrictEqual(row.value(name), plain(value))));
  });
  /** Stop for a person. The task is flagged only while it is certainly still this run's own. Reservations stay, so nothing else picks them up. */
  const stop = (message: string, reasons: string[] = []) => {
    const task = everyRow().find(row => row.id === run.task_id), text = [message, ...reasons].join(' ');
    const writes = run.attempt && task && mine(task) ? send([update('Tasks', task.id, 'Hold this task for a person', { Status: 'Review', 'Escalate to Jamie': true, 'Next Action': today, 'Waiting On': `Jamie to decide. ${text}`, 'Handoff note': `${task.text('Handoff note')}\n${today}: stopped at "${run.stage}". ${text}` })]) : [];
    return reply('stopped', { action: 'stop', message, reasons, writes });
  };
  /** The claim, the authority and the reservations, all still as this run left them. */
  const trouble = (reserved: boolean): string[] => {
    const task = one('task', 'task'); if (!mine(task)) return ['ownership_changed'];
    if (rows('pickup').some(row => row.id !== task.id && row.text('Status') === 'In progress')) return ['overlapping_execution'];
    const no = check(task, true);
    if (reserved) for (const item of run.packet!.listings) {
      const row = rows('listings').find(entry => entry.id === run.records[item.listing_key]);
      if (!row || row.only('Active Assignment') !== task.id) no.push(`reservation_lost ${item.listing_key}`);
      else if (row.filled('Pending Resolution') || row.filled('Pending Proposal') || row.text('Published State') !== 'Published' || row.text('Source Hash') !== item.listing_sha256) no.push(`listing_changed ${item.listing_key}`);
    }
    return no;
  };

  if (run.stage === 'pickup') {
    const queue = rows('pickup').filter(row => row.text('Worker Queue') === `${projectTag}|${run.agent}`), active = queue.filter(row => row.text('Status') === 'In progress');
    const due = queue.filter(row => row.text('Status') === 'Ready' && (row.text('Next Action') ?? '') <= today);
    if (active.length) {
      const old = active.find(row => { const started = Date.parse(lines(row).at(-1)?.started ?? ''); return !(now.getTime() - started < policy.run_minutes * 60000); });
      if (!old) return reply('stopped', { action: 'exit', message: 'Another run of this agent is still working. Do nothing.' });
      const linked = old.links('Listings').length, held = old.links('Active Verification Listings').length;
      const state = !linked ? 'It was claimed and nothing else is recorded.' : held === linked ? `It reserved ${linked} listings and recorded no results.` : held ? `Results were partly recorded: ${held} of ${linked} listings are still reserved.` : 'Its results look recorded, but it was not closed.';
      if (old.on('Escalate to Jamie')) return reply('stopped', { action: 'exit', message: `An interrupted run is already waiting for a person. ${state}` });
      return reply('stopped', { action: 'stop', message: `An earlier run was interrupted. ${state} Do not continue or repeat it.`, reasons: ['interrupted_run'], writes: send([update('Tasks', old.id, 'Flag the interrupted run', { 'Escalate to Jamie': true, 'Waiting On': `Jamie to decide. The run was interrupted. ${state}` })]) });
    }
    if (!due.length) return reply('stopped', { action: 'exit', message: 'Nothing is assigned. End the session without writing or reporting anything.' });
    if (due.length > 1) return stop('More than one assignment is ready. Only one may exist.', ['duplicate_assignment']);
    const [task] = due, key = task!.text('Task Key') ?? '';
    if (!task!.filled('Next Action') || !slugOf(key)) return stop('The assignment is incomplete or is not a job this repository defines.', ['task_key_not_valid']);
    run.task_id = task!.id; run.task_key = key;
    return reply('check', { action: 'read', message: `Found ${slugOf(key)![2]}. Read the governance and records it depends on.` }, [...lifecycle(), q('same_key', 'Tasks', [['Task Key', '=', key]]), q('open_batches', 'Tasks', [['Task Key', 'contains', '"so-001-'], ['Status', 'none of', ['Done', 'Cancelled']]])]);
  }
  if (run.stage === 'check') {
    const task = one('task', 'task'), order = one('order', 'standing order'), no = check(task, true); one('operator', 'operator');
    if (task.text('Status') !== 'Ready' || lines(task).length) no.push('already_started');
    if (rows('same_key').length !== 1) no.push('duplicate_task_key');
    if (rows('open_batches').some(row => row.id !== task.id) || rows('pickup').some(row => row.id !== task.id && row.text('Status') === 'In progress')) no.push('earlier_batch_open');
    if (no.length) return stop('This assignment may not start. Nothing was claimed.', no);
    run.attempt = `${slugOf(run.task_key!)![2]}-${sha256(input.random()).slice(0, 8)}`; run.started_at = now.toISOString(); run.next_due = order.raw('Next Due') as string;
    const place = rows('community').find(item => item.id === order.only('Community'))!;
    return reply('claiming', { action: 'write', message: 'Claim the task, then read it back.', writes: send([update('Tasks', task.id, 'Claim the task', { Status: 'In progress', 'Handoff note': `${task.text('Handoff note') ?? ''}\n[attempt ${run.attempt} started ${run.started_at} by ${run.agent}]`.trim() })]) }, [...lifecycle(), listings(place.text('Name')!)]);
  }

  // From here on the last writes must be visible before anything else happens. They are never sent twice.
  const lost = run.stage === 'research' || run.stage === 'looking' ? [] : missing();
  if (lost.length) {
    if (!run.unconfirmed++) { run.stepped_at = now.toISOString(); return { run, answer: { action: 'read_again', message: 'The last writes are not all visible. Do not send them again. Read once more, then step again.', reasons: lost.map(item => item.what), read: run.wanted } }; }
    return stop('It is not known whether every write arrived.', lost.map(item => item.what));
  }
  const now_ = now.toISOString(), place = answers.has('community') ? rows('community').find(item => item.id === one('order', 'standing order').only('Community')) : undefined;

  if (run.stage === 'claiming') {
    const no = trouble(false); if (no.length) return stop('The run may not continue.', no);
    const community = place!.text('Community Key')!, task = one('task', 'task');
    const queue = rows('listings').map((row): QueueRow => ({ listing_key: row.text('Listing Key') ?? '', published_state: row.text('Published State') ?? '', source_hash: row.text('Source Hash') ?? '', last_investigation: row.text('Last Investigation'), investigation_outcome: row.text('Investigation Outcome') ?? '', next_investigation: row.text('Next Investigation'), pending_resolution: row.filled('Pending Resolution'), active_assignment: row.filled('Active Assignment'), pending_proposal: row.filled('Pending Proposal'), consecutive_failures: row.number('Consecutive Failures') }));
    const batch = selectBatch({ rows: queue, data, site: source.site, community, policy, today }); run.excluded = batch.excluded;
    if (!batch.selected.length) {
      const wrong = batch.excluded.filter(item => ['fingerprint_mismatch', 'duplicate_identifier', 'unknown_listing', 'invalid_date'].includes(item.reason));
      if (wrong.length) return stop('No listing can be checked, because the queue does not match this repository.', wrong.map(item => `${item.reason} ${item.listing_key}`));
      run.settled = []; return finish(task);
    }
    for (const item of batch.selected) run.records[item.listing_key] = rows('listings').find(row => row.text('Listing Key') === item.listing_key)!.id;
    run.packet = asPacket({ version: 2, reference: reference(slugOf(run.task_key!)![2]!, 'investigation'), job_id: policy.job_id, community, base: { source_revision: source.revision, dataset_sha256: sha256(source.datasetText) }, policy_sha256: policyHash(policy), issued_at: run.started_at, expires_at: new Date(Date.parse(run.started_at!) + policy.run_minutes * 60000).toISOString(), today,
      listings: batch.selected.map(item => ({ listing_key: item.listing_key, listing_sha256: listingHash(data, item.resource), priority: item.priority, reasons: item.reasons, organization: data.organizations.find(entry => entry.id === item.resource.organization_id)!.name, record: item.resource })) });
    return reply('reserving', { action: 'write', message: `Reserve these ${batch.selected.length} listings, then read them back. Do not research yet.`, writes: send([...batch.selected.map(item => update('Listings', run.records[item.listing_key]!, `Reserve ${item.listing_key}`, { 'Active Assignment': [task.id] })), update('Tasks', task.id, 'Link the selected listings', { Listings: batch.selected.map(item => run.records[item.listing_key]!) })]) }, everythingFor(place!));
  }
  if (run.stage === 'closing' || run.stage === 'advancing') {
    const order = one('order', 'standing order');
    if (run.stage === 'advancing') return reply('done', { action: 'done', message: `Finished ${run.attempt}. ${summarize(run.settled!)}` });
    if (order.raw('Next Due') !== run.next_due) return stop('The task is done, but someone else already moved the standing order. Leave it as it is.', ['order_already_advanced']);
    return reply('advancing', { action: 'write', message: 'Advance the standing order once, then read it back.', writes: send([update('Standing Orders', order.id, 'Advance the standing order', { 'Last Run': run.started_at, 'Last Successful Run': now_, 'Last Outcome': summarize(run.settled!), 'Consecutive Failures': 0, 'Next Due': nextDue(today, policy) })]) }, [q('order', 'Standing Orders', [order.id])]);
  }
  const task = one('task', 'task');
  if (run.stage === 'recording') return mine(task) ? finish(task) : stop('The results are recorded, but the task changed hands.', ['ownership_changed']);
  const no = trouble(true); if (no.length) return stop('The run may not continue.', no);
  const { packet } = run; if (now.getTime() >= Date.parse(packet!.expires_at)) return stop(`The run passed its ${policy.run_minutes}-minute limit.`, ['run_expired']);

  if (run.stage === 'reserving') return reply('research', { action: 'research', message: 'Check exactly these listings on the provider pages, save each page with "capture", write the result, then read again and step with --result.', packet: packet! }, everythingFor(place!));
  if (run.stage === 'research') {
    const { result, captures = new Map<string, Capture>() } = input;
    if (!result) return { run, answer: { action: 'research', message: 'Step with --result once the result is written.', packet: packet!, read: run.wanted } };
    if (result.status !== 'completed') return stop(`The work was reported as ${result.status}.`, result.problems);
    const uncaptured = result.findings.flatMap(item => item.sources).filter(item => item.excerpt && !captures.has(item.url)).map(item => `${item.url} is quoted but was not saved with "capture".`);
    const verdict = evaluate(result, { packet: packet!, policy, site: source.site, datasetText: source.datasetText, captures, now }), errors = [...verdict.errors, ...uncaptured];
    if (errors.length) {
      if (packet!.base.dataset_sha256 !== sha256(source.datasetText) || packet!.policy_sha256 !== policyHash(policy)) return stop('The published listings or settings changed during the run.', ['stale_source']);
      if (++run.refused >= maxResults) return stop(`The result was refused ${maxResults} times.`, errors);
      run.stepped_at = now_; return { run, answer: { action: 'fix_result', message: 'Correct the result, never the rules. Nothing was written.', reasons: errors, read: run.wanted } };
    }
    run.settled = verdict.settled; run.result = result;
    const tasks = run.settled.filter(item => item.disposition !== 'settled').map(item => taskKeyFor(item)), notes = [...evidence().keys()];
    return reply('looking', { action: 'read', message: 'The result is sound. Confirm that none of its records exist yet.' }, [...everythingFor(place!), ...createdQueries(tasks, notes)]);
  }
  if (run.stage === 'looking') {
    if (rows('new_tasks').length || rows('new_communications').length) return stop('Records from this check already exist, so an earlier attempt got this far.', ['already_recorded']);
    const agent = task.only('Agent')!, person = one('operator', 'operator').id, project = one('project', 'project'), order = one('order', 'standing order'), items: Expected[] = [];
    for (const [key, item] of evidence()) items.push({ table: 'Communications', id: null, key: ['Source Key', key], what: `Evidence from ${item.source.url}`, values: { ...webEvidence(item.source), 'Source Key': key, Subject: `Hours check ${packet!.today}: ${new URL(item.source.url).hostname}`, 'Triage Status': 'Reviewed', Communities: [place!.id], Listings: item.listings.map(entry => run.records[entry]!), 'Supported Tasks': [task.id], 'Logged by': [agent], Project: projectTag, 'Linked Project': [project.id] } });
    for (const item of run.settled!.filter(entry => entry.disposition !== 'settled')) {
      const listing = packet!.listings.find(entry => entry.listing_key === item.listing_key)!, text = question(item);
      items.push({ table: 'Tasks', id: null, key: ['Task Key', taskKeyFor(item)], what: `One follow-up for ${item.listing_key}`, values: { Title: `Verify schedule — ${listing.record.name}`, Type: 'Verification', Status: 'Review', Priority: 'Normal', Agent: [person], ...(task.links('Owner').length ? { Owner: task.links('Owner').map(entry => entry.id) } : {}), 'Created by': [agent], 'Task Key': taskKeyFor(item), 'Next Action': item.next_investigation, 'Escalate to Jamie': true, 'Waiting On': 'Jamie to confirm with the provider.', 'Handoff note': `${text}\nFrom ${run.attempt}. Published hours are unchanged.`, Project: projectTag, 'Linked Project': [project.id], Community: [place!.id], Listings: [run.records[item.listing_key]!], 'Standing Orders': [order.id] } });
    }
    if (!items.length) return record(new Map());
    return reply('creating', { action: 'write', message: 'Create these records once each, then read them back.', writes: send(items) }, [...everythingFor(place!), ...createdQueries(items.filter(item => item.table === 'Tasks').map(item => item.key![1]), [...evidence().keys()])]);
  }
  if (run.stage === 'creating') return record(new Map(rows('new_tasks').map(row => [row.text('Task Key')!, row.id])));
  throw new Refusal('run_closed', 'This run has no next step.');

  function everythingFor(community: Row): Query[] { return [...lifecycle(), listings(community.text('Name')!)]; }
  function createdQueries(tasks: string[], notes: string[]): Query[] { const none = ['(none)']; return [q('new_tasks', 'Tasks', [['Task Key', 'any of', tasks.length ? tasks : none]]), q('new_communications', 'Communications', [['Source Key', 'any of', notes.length ? notes : none]])]; }
  function taskKeyFor(item: Settled): string { return followUpKey(run.packet!.community, readListingKey(item.listing_key)!.id, run.packet!.today); }
  function question(item: Settled): string {
    const { corrections } = run.result!.findings.find(entry => entry.listing_key === item.listing_key)!;
    return [openQuestions(item), ...corrections.map(entry => `Suggested: ${entry.path} from ${JSON.stringify(entry.current)} to ${JSON.stringify(entry.proposed)}.`)].join('\n');
  }
  /** One evidence record per quotation, even when several listings share the page. */
  function evidence(): Map<string, { source: { url: string; excerpt: string; observed_at: string }; listings: string[] }> {
    const found = new Map<string, { source: { url: string; excerpt: string; observed_at: string }; listings: string[] }>();
    for (const finding of run.result!.findings) for (const { url, excerpt, observed_at } of finding.sources) if (excerpt) {
      const key = webKey(url, excerpt, run.packet!.today), item = found.get(key) ?? { source: { url, excerpt, observed_at }, listings: [] };
      if (!item.listings.includes(finding.listing_key)) item.listings.push(finding.listing_key); found.set(key, item);
    }
    return found;
  }
  function record(tasks: Map<string, string>) {
    return reply('recording', { action: 'write', message: 'Record each outcome. This also releases the settled listings.', writes: send(run.settled!.map(item => update('Listings', run.records[item.listing_key]!, `Record ${item.listing_key}`, { ...investigated(item, run.packet!.today), 'Active Assignment': item.disposition === 'settled' ? [] : [tasks.get(taskKeyFor(item))!], ...(item.disposition === 'settled' ? {} : { 'Pending Resolution': question(item) }) }))) }, everythingFor(place!));
  }
  function finish(own: Row) {
    const repository = one('project', 'project').text('Repository'), { packet, settled } = run, found = run.result?.findings ?? [];
    const outcome = [`${settled!.length ? summarize(settled!) : 'No eligible listings.'}`, `Attempt ${run.attempt}, ${run.started_at} to ${now_}, by ${run.agent}. Revision ${packet?.base.source_revision ?? source.revision}.`,
      ...(settled ?? []).map(item => `${item.listing_key} (${packet!.listings.find(entry => entry.listing_key === item.listing_key)!.listing_sha256.slice(0, 12)}): ${item.outcome}, next ${item.next_investigation}. ${found.find(entry => entry.listing_key === item.listing_key)!.sources.map(entry => `${entry.access === 'read' ? 'Read' : 'Could not read'} ${entry.url} at ${entry.observed_at}.`).join(' ')}${item.disposition === 'settled' ? '' : ` Open: ${question(item)}`}`),
      ...run.excluded.filter(item => ['fingerprint_mismatch', 'duplicate_identifier', 'missing_identifier', 'unknown_listing', 'invalid_date', 'failed_before'].includes(item.reason)).map(item => `Not considered: ${item.listing_key || 'a row without a key'} (${item.reason}).`)].join('\n');
    const order = one('order', 'standing order');
    return reply('closing', { action: 'write', message: 'Close the task, then read it back.', writes: send([update('Tasks', own.id, 'Complete the task', { Status: 'Done', Outcome: outcome, 'Completed At': now_, ...(repository ? { 'Completion Evidence': `${repository}/commit/${packet?.base.source_revision ?? source.revision}` } : {}) })]) }, [q('task', 'Tasks', [own.id]), q('order', 'Standing Orders', [order.id])]);
  }
}
