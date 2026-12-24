// SPDX-License-Identifier: MPL-2.0
// Files and Git for direct.ts. The run folder is private working space under artifacts/, which Git ignores.
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { Dataset, Site } from '../../src/types.ts';
import { assertDataset, assertSite } from '../../src/validation.ts';
import { sha256 } from '../identity.ts';
import { parseResult, readListingKey, Refusal, type Policy } from './contract.ts';
import { sourceProblem } from './corrections.ts';
import { beginRun, step as next, type DirectRun, type FieldIds, type Reads, type Source } from './direct.ts';
import type { Capture } from './evaluate.ts';
import { pageText } from './excerpt.ts';

type Input = { folder: string; agent?: string; ids?: string; reads?: string; result?: string; url?: string; file?: string; policy: Policy; now: Date; json: <T>(file: string) => Promise<T>; save: (file: string, value: unknown) => Promise<void>; print: (value: unknown) => void };
type State = { run: DirectRun; ids: FieldIds };
const git = (...args: string[]) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 1 << 26 });
const pageLimit = 5_000_000;

/** The published listings on main. The rules in this checkout must be main's own, unmodified. */
function readSource(policy: Policy): Source {
  try { git('fetch', '--quiet', 'origin', 'main'); } catch { throw new Refusal('source_unavailable', 'GitHub could not be reached, so the current listings are unknown.'); }
  const folders = Object.values(policy.communities).map(item => item.folder);
  if (folders.length !== 1) throw new Refusal('wrong_community', 'Direct execution covers exactly one community.');
  const rules = ['operations', 'src', 'schemas', 'scripts', 'package.json', 'package-lock.json'];
  if (git('status', '--porcelain', '--', ...rules, ...folders).trim() || git('diff', '--name-only', 'FETCH_HEAD', '--', ...rules).trim()) throw new Refusal('not_current_main', 'Work from a clean checkout of the current main branch. The rules or listings here differ from it.');
  const revision = git('rev-parse', 'FETCH_HEAD').trim(), read = (file: string) => git('show', `${revision}:${folders[0]}/${file}`), datasetText = read('resources.json');
  const site: unknown = JSON.parse(read('site.json')), data: unknown = JSON.parse(datasetText); assertSite(site); assertDataset(data);
  return { revision, datasetText, site: site as Site };
}
function inside(folder: string): string {
  const full = path.resolve(folder), base = path.resolve('artifacts/operations');
  if (path.relative(base, full).startsWith('..') || full === base) throw new Refusal('folder_not_private', 'Keep the run folder under artifacts/operations/. It holds private records.');
  return full;
}
async function refusing(work: () => Promise<void>, print: Input['print']): Promise<void> {
  try { await work(); } catch (error) { if (!(error instanceof Refusal)) throw error; print({ action: 'error', code: error.code, message: error.message, note: 'Nothing changed. Correct this and step again, or stop and report it.' }); process.exitCode = 1; }
}
const savedPages = async (folder: string, json: Input['json']) => existsSync(`${folder}/captures.json`) ? json<(Capture & { method: string })[]>(`${folder}/captures.json`) : [];

export const step = (input: Input) => refusing(async () => {
  const { policy, now, json, save, print } = input, folder = inside(input.folder), file = `${folder}/run.json`;
  let state: State;
  if (existsSync(file)) state = await json<State>(file);
  else {
    if (!input.agent || !input.ids) throw new Refusal('first_step', 'The first step needs --agent and --ids.');
    const ids = await json<FieldIds>(input.ids); state = { ids, run: beginRun(input.agent, ids, now) }; await save(file, state);
  }
  const result = input.result ? parseResult(await readFile(input.result, 'utf8')) : undefined, captures = new Map((await savedPages(folder, json)).map(item => [item.url, item]));
  const { run, answer } = next({ run: state.run, reads: input.reads ? await json<Reads>(input.reads) : undefined, ids: state.ids, policy, source: readSource(policy), result, captures, now, random: () => crypto.randomUUID() });
  await save(file, { ...state, run });
  if (answer.packet) { await save(`${folder}/packet.json`, answer.packet); print({ ...answer, packet: `${path.relative('.', folder)}/packet.json` }); } else print(answer);
}, input.print);

export const capture = (input: Input) => refusing(async () => {
  const { json, save, print, now } = input, folder = inside(input.folder), { run } = await json<State>(`${folder}/run.json`), { url } = input;
  if (run.stage !== 'research' || !run.packet) throw new Refusal('not_researching', 'Pages are only read after the listings are reserved.');
  if (!url) throw new Refusal('url_missing', 'Give the page address with --url.');
  const data = JSON.parse(readSource(input.policy).datasetText) as Dataset, assigned = run.packet.listings.map(item => data.resources.find(entry => entry.id === readListingKey(item.listing_key)!.id)).filter(item => item !== undefined);
  const known = (address: string) => assigned.some(item => sourceProblem(data, item, address)?.reason !== 'source_not_recognized');
  if (!known(url)) throw new Refusal('source_not_recognized', 'That site is not already recorded as an assigned provider’s own. Ask a question instead.');
  let html: string | undefined, method = 'direct', reason = '';
  if (input.file) { html = await readFile(input.file, 'utf8'); method = 'saved by the agent from another reader'; }
  else try {
    for (let address = url, hops = 0; ; hops++) {
      if (!known(address) || hops > 5) throw new Error('it redirects to a site that is not recorded');
      const response = await fetch(address, { redirect: 'manual', signal: AbortSignal.timeout(30000), headers: { 'User-Agent': 'Food-Help-hours-check', Accept: 'text/html,text/plain' } });
      const to = response.status >= 300 && response.status < 400 ? response.headers.get('location') : null; if (to) { address = new URL(to, address).href; continue; }
      if (!response.ok) throw new Error(`it answered ${response.status}`);
      if (!/^text\/(?:html|plain)/.test(response.headers.get('content-type') ?? '')) throw new Error('it is not a text page');
      html = await response.text(); if (html.length > pageLimit) throw new Error('it is too large'); break;
    }
  } catch (error) { const { message, cause } = error as Error & { cause?: Error }; reason = `${message}${cause ? `: ${cause.message}` : ''}`; html = undefined; }
  const text = html === undefined ? '' : method === 'direct' ? pageText(html) : html.trim(), entry = { url, observed_at: now.toISOString(), status: text ? 'read' as const : 'unavailable' as const, text, sha256: sha256(html ?? ''), method };
  await save(`${folder}/captures.json`, [...(await savedPages(folder, json)).filter(item => item.url !== url), entry]);
  const page = `${folder}/pages/${sha256(url).slice(0, 12)}.txt`; if (text) await save(page, `${text}\n`);
  print({ url, status: entry.status, observed_at: entry.observed_at, method, ...(text ? { text: path.relative('.', page) } : { reason: reason || 'the page has no text', note: 'Report it as unavailable, unless another reader can show the exact text.' }) });
}, input.print);
