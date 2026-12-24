// SPDX-License-Identifier: MPL-2.0
// Limits on what an automated pull request may contain, when it may merge and what a release may carry.
import type { Dataset } from '../../src/types.ts';
import { sha256 } from '../identity.ts';
import { policyHash, type ChangeRecord, type Policy } from './contract.ts';
import { replay } from './corrections.ts';

export const requiredCheck = 'food-help-verification';
export const automationBranch = 'automation/';
export type ChangedFile = { status: string; path: string; mode: string };
/** Reads a file as text at one side of the change, or nothing if it is absent. */
export type ReadFile = (path: string) => string | undefined;
export const changesFolder = (folder: string) => `${folder}/changes/`;
export const recordPath = (folder: string, record: Pick<ChangeRecord, 'recorded_on' | 'run_id'>) => `${folder}/changes/${record.recorded_on}-${sha256(record.run_id).slice(0, 12)}.json`;

/** Bots, the automation branches and change records are always held to the automated limits. Nothing can opt out. */
export const isAutomated = (input: { authorType: string; branch: string; files: ChangedFile[] }) => input.authorType !== 'User' || input.branch.startsWith(automationBranch) || input.files.some(file => /^deployments\/[^/]+\/changes\//.test(file.path));

export function scopeProblems(input: { files: ChangedFile[]; base: ReadFile; head: ReadFile; policy: Policy; today: string }): string[] {
  const { files, base, head, policy, today } = input, errors: string[] = [];
  const communities = Object.entries(policy.communities).filter(([, { folder }]) => files.some(file => file.path.startsWith(`${folder}/`)));
  if (communities.length !== 1) return ['An automated change must touch exactly one community in this job.'];
  const [community, { folder }] = communities[0]!, listings = `${folder}/resources.json`, added = files.filter(file => file.path.startsWith(changesFolder(folder)));
  for (const file of files) {
    if (file.mode !== '100644') errors.push(`${file.path} is not an ordinary file.`);
    if (!(file.path === listings && file.status === 'M') && !(added.includes(file) && file.status === 'A')) errors.push(`${file.path} is outside the permitted files (${file.status}).`);
  }
  if (added.length !== 1) errors.push('An automated change needs exactly one new change record.');
  if (!files.some(file => file.path === listings)) errors.push('An automated change must change the listings file.');
  if (errors.length) return errors;
  const baseText = base(listings), headText = head(listings), raw = head(added[0]!.path);
  if (baseText === undefined || headText === undefined || raw === undefined) return ['A changed file could not be read.'];
  let value: unknown; try { value = JSON.parse(raw); } catch { return ['The change record is not valid JSON.']; }
  const result = replay(value, baseText, policy, { checkPolicy: policyHash(policy) });
  if (result.errors.length) return result.errors;
  if (result.record!.community !== community) errors.push('The change record names a different community.');
  if (added[0]!.path !== recordPath(folder, result.record!)) errors.push('The change record has the wrong file name.');
  if (Math.abs(Date.parse(result.record!.recorded_on) - Date.parse(today)) > 2 * 86400000) errors.push('The change record is not recent.');
  if (raw !== JSON.stringify(value, null, 2) + '\n') errors.push('The change record is not in its standard layout.');
  if (result.text !== headText) errors.push('The listings contain a change that the record does not explain.');
  return errors;
}

export type PullRequest = { number: number; branch: string; base: string; head: string; author: string; state: 'open' | 'merged' | 'closed'; merge_commit: string | null; files: ChangedFile[]; checks: { name: string; app: string; head: string; status: string; conclusion: string | null }[] };
export type MergeAnswer = { state: 'ready' | 'waiting' | 'refused'; reasons: string[] };
/** The execution service's own gate, in addition to GitHub's rules. */
export function mergeAnswer(pull: PullRequest, wanted: { number: number; branch: string; head: string; author: string }, scope: string[]): MergeAnswer {
  const reasons = [...scope];
  if (pull.number !== wanted.number || pull.branch !== wanted.branch || pull.head !== wanted.head) reasons.push('The pull request is not the one that was prepared.');
  if (pull.author !== wanted.author) reasons.push('The pull request was opened by someone else.');
  if (pull.base !== 'main' || pull.state !== 'open') reasons.push('The pull request is not open against main.');
  const checks = pull.checks.filter(check => check.name === requiredCheck && check.app === 'github-actions' && check.head === pull.head);
  if (checks.some(check => check.status === 'completed' && check.conclusion !== 'success')) reasons.push(`${requiredCheck} did not pass.`);
  if (reasons.length) return { state: 'refused', reasons };
  return checks.length && checks.every(check => check.status === 'completed') ? { state: 'ready', reasons } : { state: 'waiting', reasons: [`${requiredCheck} has not finished.`] };
}

/** Everything between the live release and the candidate goes live together, so all of it must be harmless or explained. */
export function releaseProblems(input: { community: string; policy: Policy; files: ChangedFile[]; live: ReadFile; candidate: ReadFile }): string[] {
  const { community, policy, files, live, candidate } = input, folder = policy.communities[community]?.folder, errors: string[] = [];
  if (!folder) return [`${community} is not part of this job.`];
  const listings = `${folder}/resources.json`, records: ChangeRecord[] = [];
  for (const { path, status } of files) {
    if (path === listings) continue;
    if (path.startsWith(changesFolder(folder))) {
      if (status !== 'A') { errors.push(`${path} was altered after it was recorded.`); continue; }
      try { records.push(JSON.parse(candidate(path) ?? '') as ChangeRecord); } catch { errors.push(`${path} could not be read.`); }
      continue;
    }
    // None of these are read when the site is built. NOTICE.md and LICENSE are, so they are not listed.
    const inert = /^(?:docs|tests|operations|project-site|\.github)\//.test(path) || (path.startsWith('deployments/') && !path.startsWith(`${folder}/`)) || (path.startsWith(`${folder}/`) && path.endsWith('.md')) || ['AGENTS.md', 'CLAUDE.md', 'README.md', 'CHANGELOG.md', 'CONTRIBUTING.md', 'GOVERNANCE.md', 'SECURITY.md'].includes(path);
    if (!inert) errors.push(`${path} changed since the live release and needs a person to release it.`);
  }
  let text = live(listings); const target = candidate(listings);
  if (text === undefined || target === undefined) return [...errors, 'The listings file could not be read.'];
  while (text !== target) {
    const next = records.findIndex(record => record.base_dataset_sha256 === sha256(text!));
    if (next < 0) { errors.push('The listings contain a change that no change record explains.'); break; }
    const result = replay(records.splice(next, 1)[0], text, policy);
    if (result.errors.length) { errors.push(...result.errors); break; }
    text = result.text!;
  }
  return errors;
}
export type { Dataset };
