// SPDX-License-Identifier: MPL-2.0
// Compares what an independent observer saw on the live site with the exact release that was meant to be there.
import type { Observation, Policy } from './contract.ts';

export type Expected = { community: string; revision: string; data_sha256: string; previous_revision: string; released_at: string };
export type Comparison = { state: 'verified' | 'waiting' | 'mismatch' | 'unavailable'; reason: string };
export function comparePublication(expected: Expected, observation: Observation | undefined, policy: Policy, now: Date): Comparison {
  const late = now.getTime() - Date.parse(expected.released_at) > policy.observation_wait_minutes * 60000;
  const pending = (reason: string): Comparison => ({ state: late ? 'unavailable' : 'waiting', reason });
  if (!observation) return pending('No observation was available.');
  if (observation.community !== expected.community) return { state: 'mismatch', reason: 'The observation is for a different community.' };
  const seen = Date.parse(observation.observed_at), age = now.getTime() - seen;
  if (age < -60000) return { state: 'mismatch', reason: 'The observation is dated in the future.' };
  if (seen < Date.parse(expected.released_at) || age > policy.observation_max_age_minutes * 60000) return pending('The observation is too old.');
  if (observation.status !== 'observed' || !observation.observed_revision || !observation.observed_data_sha256) return pending('The observer could not read the site.');
  const revision = observation.observed_revision === expected.revision, data = observation.observed_data_sha256 === expected.data_sha256;
  if (revision && data) return { state: 'verified', reason: 'The live revision and data match the release.' };
  if (!revision && observation.observed_revision === expected.previous_revision && !late) return { state: 'waiting', reason: 'The previous release is still being served.' };
  return { state: 'mismatch', reason: revision ? 'The live data does not match the release.' : 'The live revision is not the release.' };
}
