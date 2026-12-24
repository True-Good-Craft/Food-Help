// SPDX-License-Identifier: MPL-2.0
import { createHash } from 'node:crypto';
import type { Dataset, Resource } from '../src/types.ts';

const sorted = (value: unknown): unknown => Array.isArray(value) ? value.map(sorted) : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : 1).map(([key, item]) => [key, sorted(item)])) : value;
export const sha256 = (value: string | Uint8Array) => createHash('sha256').update(value).digest('hex');
/** The same text for equal values, whatever order their keys were written in. */
export const canonical = (value: unknown) => JSON.stringify(sorted(value));
/** Identity of one listing's facts: its record plus its organization, with sorted keys and no spacing. */
export function listingHash(data: Dataset, resource: Resource): string {
  return sha256(canonical({ resource, organization: data.organizations.find(item => item.id === resource.organization_id) }));
}
