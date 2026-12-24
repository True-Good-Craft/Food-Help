// SPDX-License-Identifier: MPL-2.0
// Fictional operational records in memory, and an agent that follows operations/scheduled-agent.md to the letter.
import { sha256 } from '../identity.ts';
import { policyHash, type JobResult } from './contract.ts';
import { beginRun, fieldNames, step, type Answer, type DirectRun, type DirectWrite, type FieldIds, type Query, type RawRecord, type Reads, type Table } from './direct.ts';
import type { Capture } from './evaluate.ts';
import { pageText } from './excerpt.ts';
import { adoptedPolicy, community, fictionalListings, folder, idOf, scriptedWorker } from './simulation.ts';

type Link = { id: string; name: string };
type Cells = Record<string, unknown>;
export const fieldIds: FieldIds = Object.fromEntries(Object.entries(fieldNames).map(([table, names]) => [table, Object.fromEntries(names.map(name => [name, `${table}/${name}`]))]));
/** Which table a link field points to, and the name shown for its records. */
const linksTo: Record<string, Table> = { Agent: 'Agents', Community: 'Communities', Communities: 'Communities', Listings: 'Listings', 'Created by': 'Agents', 'Standing Orders': 'Standing Orders', 'Standing Order': 'Standing Orders', 'Linked Project': 'Projects', Authorizations: 'Authorizations', Dispatcher: 'Agents', 'Assigned Agent': 'Agents', 'Job Registry': 'Job Registry', 'Active Assignment': 'Tasks', 'Delegated To': 'Agents', 'Supported Tasks': 'Tasks', 'Logged by': 'Agents' };
const titles: Partial<Record<Table, string>> = { Tasks: 'Title', Listings: 'Listing Key', 'Standing Orders': 'Order ID', Projects: 'Project Name', 'Job Registry': 'Job Key', Authorizations: 'Authorization ID', Communities: 'Name', Agents: 'Name' };

export function createDirectWorld() {
  const { data, site, rows, pages } = fictionalListings(), policy = { ...adoptedPolicy(), communities: { [community]: { folder, autonomous_listings: [] } } };
  let now = new Date('2026-12-25T11:05:00Z'), counter = 0; const started = now;
  const tables = Object.fromEntries(Object.keys(fieldNames).map(name => [name, []])) as unknown as Record<Table, { id: string; cells: Cells }[]>;
  const add = (table: Table, cells: Cells, id = `${table}-${++counter}`) => { const row = { id, cells }; tables[table].push(row); return row; };
  const find = (id: string) => Object.values(tables).flat().find(row => row.id === id);
  const jamie = add('Agents', { Name: 'Jamie', 'Operational Role': 'Governance authority' }, 'jamie'), muse = add('Agents', { Name: 'Muse' }, 'muse'), claude = add('Agents', { Name: 'Claude' }, 'claude');
  const project = add('Projects', { 'Project Key': 'food-help', 'Project Name': 'Food Help', 'Automation Enabled': true, 'Maximum Authority': 'Research and propose', Repository: 'https://code.example.org/food-help' }, 'project');
  const place = add('Communities', { Name: 'Harbourview', 'Community Key': community }, 'place');
  const job = add('Job Registry', { 'Job Key': policy.job_id, Project: ['project'], Status: 'Ready', Enabled: true, 'Mode Limit': 'Investigation', 'Contract Version': 'v2' }, 'job');
  const order = add('Standing Orders', { 'Order ID': 'SO-001', Status: 'Active', Dispatcher: ['muse'], 'Assigned Agent': ['claude'], Project: ['project'], Community: ['place'], 'Job Registry': ['job'], 'Execution Mode': 'Investigation', 'Next Due': '2026-12-25T11:00:00.000Z', 'Scheduled Time': '06:00', 'Time Zone': 'America/Toronto', 'Maximum Workload': 5, 'Maximum Retries': 0, 'Approval Policy': 'Jamie required' }, 'order');
  const grant = add('Authorizations', { 'Authorization ID': 'AUTH-TEST', Status: 'Approved', Project: ['project'], 'Standing Order': ['order'], Operation: 'Research', Target: `SO-001 • ${policy.job_id} • Harbourview • Investigation only`, 'Approved Revision': policyHash(policy), 'Granted By': { id: 'person', name: 'Operator' }, 'Granted At': '2026-12-24T12:00:00.000Z', 'Expires At': '2027-01-20T12:00:00.000Z', 'Decision Evidence': 'Fictional decision.', 'Delegated To': ['claude'] }, 'grant');
  for (const [index, row] of rows.entries()) {
    const call = index < 5 ? [add('Tasks', { Title: `Call about ${idOf(row.listing_key)}`, Status: 'Ready', Agent: ['jamie'], Project: 'Food Help', Community: ['place'], Type: 'Verification', 'Next Action': '2026-12-24', 'Task Key': `v1:["${community}","verify-${idOf(row.listing_key)}-20261224"]`, 'Standing Orders': ['order'] }).id] : [];
    add('Listings', { 'Listing Key': row.listing_key, Community: ['place'], 'Published State': 'Published', 'Source Hash': row.source_hash, 'Investigation Outcome': 'Awaiting check', 'Next Investigation': row.next_investigation, 'Consecutive Failures': 0, ...(index < 5 ? { 'Pending Resolution': 'Call the provider.', 'Active Assignment': call } : {}) }, `listing-${index + 1}`);
  }
  /** What the live queue formula does: scheduled work for an agent, never the operator's own. */
  const queueOf = ({ cells }: { cells: Cells }) => { const agent = ((cells.Agent as string[] | undefined) ?? []).map(id => find(id)!.cells.Name as string).join(', '); return ['Ready', 'In progress'].includes(cells.Status as string) && cells['Standing Orders'] && agent && agent !== 'Jamie' && cells.Project ? `${cells.Project as string}|${agent}` : null; };
  const link = (table: Table, field: string): Table | undefined => field === 'Project' ? (['Tasks', 'Communications'].includes(table) ? undefined : 'Projects') : linksTo[field];
  const shown = (table: Table, row: { id: string; cells: Cells }, field: string): unknown => {
    if (field === 'Worker Queue') return queueOf(row);
    if (field === 'Active Verification Listings') return tables.Listings.filter(item => (item.cells['Active Assignment'] as string[] | undefined)?.includes(row.id)).map(({ id }) => ({ id, name: id }));
    const value = row.cells[field], target = link(table, field);
    return target && Array.isArray(value) ? value.map((id: string): Link => ({ id, name: String(find(id)?.cells[titles[target]!] ?? id) })) : value;
  };
  const text = (value: unknown) => Array.isArray(value) ? value.map((item: Link) => item.name).join(', ') : String(value ?? '');
  const faults: { partial?: boolean; edit?: (reads: Reads) => Reads } = {}, log: string[] = [];

  function answer(queries: Query[]): Reads {
    const reads: Reads = { read_at: now.toISOString(), reads: queries.map(item => {
      const { table, where } = item, found = tables[table].filter(row => 'record_ids' in where ? where.record_ids.includes(row.id) : where.every(({ field, is, value }) => { const seen = text(shown(table, row, field)); return is === '=' ? seen === value : is === 'contains' ? seen.includes(value as string) : value.includes(seen) === (is === 'any of'); }));
      return { query: item.query, fields: item.fields, total: found.length, records: found.map((row): RawRecord => ({ id: row.id, cellValuesByFieldId: Object.fromEntries(fieldNames[table].map(name => [fieldIds[table]![name]!, shown(table, row, name)] as const).filter(([, value]) => !(value === undefined || value === null || value === false || value === '' || (Array.isArray(value) && !value.length)))) })) };
    }) };
    log.push(`read ${queries.map(item => item.query).join(', ')}`);
    return faults.edit ? faults.edit(reads) : reads;
  }
  function apply(writes: DirectWrite[]): void {
    for (const write of faults.partial ? writes.slice(0, Math.max(1, writes.length - 1)) : writes) {
      log.push(`write ${write.table}`);
      const cells = Object.fromEntries(Object.entries(write.fields).map(([id, value]) => [id.slice(write.table.length + 1), value]));
      if (write.record_id) Object.assign(find(write.record_id)!.cells, cells); else add(write.table, cells);
    }
  }
  const look = (url: string): Capture => { const html = pages[url], page = html === undefined ? '' : pageText(html); return { url, observed_at: now.toISOString(), status: html === undefined ? 'unavailable' : 'read', text: page, sha256: sha256(html ?? '') }; };
  /** Muse's part: one Ready task on a due day, unless a batch is open or nothing is eligible. */
  function dispatch(edit: Cells = {}): { id: string; cells: Cells } | undefined {
    const today = now.toISOString().slice(0, 10), key = `v1:["${community}","so-001-${today}"]`;
    const free = tables.Listings.some(({ cells }) => !cells['Pending Resolution'] && !(cells['Active Assignment'] as string[] | undefined)?.length && (cells['Next Investigation'] as string) <= today);
    if (!free || Date.parse(order.cells['Next Due'] as string) > now.getTime() || tables.Tasks.some(row => row.cells['Task Key'] === key)) return undefined;
    return add('Tasks', { Title: `Check hours ${today}`, Status: 'Ready', Agent: ['claude'], Project: 'Food Help', 'Linked Project': ['project'], Community: ['place'], Type: 'Verification', 'Created by': ['muse'], 'Next Action': today, 'Task Key': key, 'Standing Orders': ['order'], Authorizations: ['grant'], 'Handoff note': 'food-help.verify-hours, Investigation, at most 5 listings.', ...edit });
  }
  /** One scheduled session. `until` abandons it at that action, as a lost session would. */
  function session(options: { until?: (answer: Answer, run: DirectRun) => boolean; edit?: (result: JobResult) => JobResult; between?: (answer: Answer, run: DirectRun) => void; agent?: string } = {}) {
    let run = beginRun(options.agent ?? 'Claude', fieldIds, now), result: JobResult | undefined, last: Answer; const steps: Answer[] = [];
    for (let turn = 0; turn < 40; turn++) {
      now = new Date(now.getTime() + 1000);
      const reads = answer(run.wanted), captures = new Map(Object.keys(pages).map(url => [url, look(url)]));
      ({ run, answer: last } = step({ run, reads, ids: fieldIds, policy, source: { revision: 'a'.repeat(40), datasetText: JSON.stringify(data, null, 2) + '\n', site }, result, captures, now, random: () => `attempt-${++counter}` }));
      steps.push(last); if (options.until?.(last, run)) break;
      if (last.writes) apply(last.writes);
      options.between?.(last, run);
      if (last.packet) result = (options.edit ?? (item => item))(scriptedWorker(last.packet, look, `${last.packet.reference.run_id}:result`, now));
      if (['done', 'exit', 'stop'].includes(last.action)) break;
    }
    return { run, last: last!, steps };
  }
  return { data, policy, pages, tables, faults, log, find, add, dispatch, session, answer, apply, records: { jamie, muse, claude, project, place, job, order, grant }, now: () => now, started, setTime: (value: string) => { now = new Date(value); }, listing: (number: number) => find(`listing-${number}`)!.cells };
}
export type DirectWorld = ReturnType<typeof createDirectWorld>;

/** Four days, for `npm run job -- simulate`. Returns whether they went as they must. */
export function simulateDirect(print: (line: string) => void): boolean {
  const world = createDirectWorld(), held = JSON.stringify(world.tables.Listings.slice(0, 5)); let batches = 0;
  for (const day of ['2026-12-25', '2026-12-26', '2026-12-27', '2026-12-28']) {
    world.setTime(`${day}T11:05:00Z`); world.dispatch(); const { last, run } = world.session(); if (last.action === 'done') batches++;
    print(`${day}  ${last.action === 'exit' ? 'Nothing assigned. One read, no writes.' : run.settled!.map(item => `${idOf(item.listing_key)}: ${item.outcome.toLowerCase()}`).join('; ')}`);
  }
  const untouched = JSON.stringify(world.tables.Listings.slice(0, 5)) === held;
  print(`Held listings untouched: ${untouched}. Batches completed: ${batches}.`); return untouched && batches === 3;
}
