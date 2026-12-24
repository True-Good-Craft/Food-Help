// SPDX-License-Identifier: MPL-2.0
// Version 2 messages: their types, strict parsing and the adopted settings.
import { validateChangeRecord, validateJobResult, validateObservation, validatePacket, validateReference } from '../../.generated/operations-validators.js';
import type { Resource } from '../../src/types.ts';
import { canonical, sha256 } from '../identity.ts';

export type Mode = 'simulation' | 'investigation' | 'proposal' | 'execution';
export const modes: Mode[] = ['simulation', 'investigation', 'proposal', 'execution'];
export type Reference = { version: 2; mode: Mode; project_key: 'food-help'; order_id: string; operation: string; task_key: string; occurrence_id: string; run_id: string };
export type Base = { source_revision: string; dataset_sha256: string };
export type PacketListing = { listing_key: string; listing_sha256: string; priority: 1 | 2 | 3; reasons: string[]; organization: string; record: Resource };
export type Packet = { version: 2; reference: Reference; job_id: string; community: string; base: Base; policy_sha256: string; issued_at: string; expires_at: string; today: string; listings: PacketListing[] };
export type Source = { id: string; url: string; observed_at: string; access: 'read' | 'unavailable'; scope: 'recurring' | 'dated' | 'silent'; excerpt?: string };
export type WorkerRule = 'dated_exception' | 'past_exception_removed' | 'regular_hours' | 'season_dates';
export type Rule = WorkerRule | 'review_refreshed';
export type Correction = { rule: WorkerRule; path: string; current: unknown; proposed: unknown; affected_from: string; affected_to: string | null; source_ids: string[] };
export type Conclusion = 'confirmed_unchanged' | 'correction_suggested' | 'needs_confirmation' | 'sources_conflict' | 'source_unavailable';
export type Finding = { listing_key: string; listing_sha256: string; conclusion: Conclusion; sources: Source[]; corrections: Correction[]; open_questions: string[] };
export type JobResult = { version: 2; event_id: string; job_id: string; reference: Reference; base: Base; policy_sha256: string; worker: string; started_at: string; finished_at: string; status: 'completed' | 'blocked' | 'failed'; findings: Finding[]; problems: string[] };
export type ChangeSource = { url: string; excerpt: string; observed_at: string; capture_sha256: string };
export type Change = { listing_key: string; listing_sha256: string; rule: Rule; path: string; current: unknown; proposed: unknown; affected_from: string; affected_to: string | null; validation: 'passed'; sources: ChangeSource[] };
export type ChangeRecord = { version: 2; run_id: string; job_id: string; community: string; recorded_on: string; policy_sha256: string; base_dataset_sha256: string; result_dataset_sha256: string; changes: Change[] };
export type Observation = { version: 1; observation_id: string; observer: string; project_key: 'food-help'; community: string; observed_revision: string | null; observed_data_sha256: string | null; observed_at: string; status: 'observed' | 'partial' | 'unavailable' };

export type Policy = {
  version: 2; job_id: string; order_id: string; operation: string; project_key: string; time_zone: string; run_at: string;
  max_listings: number; automatic_retries: number; holiday_lookahead_days: number; seasonal_lookahead_days: number; confirmed_recheck_days: number; unresolved_followup_days: number;
  run_minutes: number; capture_max_age_minutes: number; observation_max_age_minutes: number; observation_wait_minutes: number; grant_max_days: number;
  /** autonomous_listings: IDs the operator has cleared, including data rights, for changes without a person. Empty means none. */
  communities: Record<string, { folder: string; autonomous_listings: string[] }>;
};
export const policyHash = (policy: Policy) => sha256(canonical(policy));

export class Refusal extends Error {
  readonly code: string;
  constructor(code: string, message: string) { super(message); this.name = 'Refusal'; this.code = code; }
}
export const maxMessageBytes = { reference: 2048, result: 262144, observation: 2048 };

/** Parse JSON, refusing a repeated key anywhere. JSON.parse would silently keep the last one. */
export function parseStrict(raw: string, limit: number): unknown {
  if (Buffer.byteLength(raw) > limit) throw new Refusal('too_large', `The message is over ${limit} bytes.`);
  let value: unknown;
  try { value = JSON.parse(raw); } catch { throw new Refusal('not_json', 'The message is not valid JSON.'); }
  const open: (Set<string> | null)[] = [];
  for (const [token, text, colon] of raw.matchAll(/("(?:[^"\\]|\\.)*")(\s*:)?|[{}[\]]/g)) {
    if (token === '{') open.push(new Set());
    else if (token === '[') open.push(null);
    else if (token === '}' || token === ']') open.pop();
    else if (colon) {
      const key = JSON.parse(text!) as string, seen = open.at(-1)!;
      if (seen.has(key)) throw new Refusal('duplicate_key', `The key ${key.slice(0, 40)} appears more than once.`);
      if (key === '__proto__') throw new Refusal('invalid_shape', 'That key is not allowed.');
      seen.add(key);
    }
  }
  return value;
}
type Check = ((value: unknown) => boolean) & { errors?: { instancePath: string; message?: string }[] | null };
function shaped<T>(check: Check, value: unknown, name: string): T {
  if (check(value)) return value as T;
  throw new Refusal('invalid_shape', [...new Set((check.errors ?? []).map(error => `${name}${error.instancePath} ${error.message}`))].slice(0, 8).join('; '));
}
export function parseReference(raw: string, policy: Policy): Reference {
  const value = parseStrict(raw, maxMessageBytes.reference) as Record<string, unknown> | null;
  if (value && typeof value === 'object') {
    if (value.version !== 2) throw new Refusal('unsupported_version', 'Only contract version 2 is supported here.');
    if (value.project_key !== policy.project_key) throw new Refusal('wrong_project', 'The reference is not for this project.');
  }
  const reference = shaped<Reference>(validateReference, value, 'reference');
  if (reference.order_id !== policy.order_id) throw new Refusal('unknown_order', `${reference.order_id} has no job in this repository.`);
  if (reference.operation !== policy.operation) throw new Refusal('operation_mismatch', `${reference.order_id} only permits ${policy.operation}.`);
  return reference;
}
export const asPacket = (value: unknown) => shaped<Packet>(validatePacket, value, 'packet');
export const parseResult = (raw: string) => shaped<JobResult>(validateJobResult, parseStrict(raw, maxMessageBytes.result), 'result');
export const asChangeRecord = (value: unknown) => shaped<ChangeRecord>(validateChangeRecord, value, 'record');
export const asObservation = (value: unknown) => shaped<Observation>(validateObservation, value, 'observation');

export const listingKey = (community: string, id: string) => `v1:${JSON.stringify([community, id])}`;
export function readListingKey(key: string): { community: string; id: string } | undefined {
  const match = /^v1:\["([a-z0-9-]+)","([a-z0-9-]+)"\]$/.exec(key);
  return match ? { community: match[1]!, id: match[2]! } : undefined;
}
export const addDays = (date: string, days: number) => new Date(Date.parse(`${date}T12:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
export const weekday = (date: string) => new Date(`${date}T12:00:00Z`).getUTCDay() || 7;
/** The instant of a local wall-clock time, such as 06:00 in Toronto, on either side of a daylight saving change. */
export function localInstant(date: string, time: string, zone: string): string {
  const wanted = Date.parse(`${date}T${time}:00Z`), shown = (at: number) => { const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(at).map(part => [part.type, part.value])); return Date.parse(`${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:00Z`); };
  let at = wanted; for (let turn = 0; turn < 3; turn++) at += wanted - shown(at);
  return new Date(at).toISOString();
}
