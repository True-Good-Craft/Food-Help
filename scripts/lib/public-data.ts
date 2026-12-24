// SPDX-License-Identifier: MPL-2.0
// The one place that turns a community's reviewed source into the data its site publishes.
import { createHash } from 'node:crypto';
import type { Dataset, PublicDataset, Site } from '../../src/types.ts';
import { isPublished } from '../../src/validation.ts';

const digest = (input: string) => createHash('sha256').update(input).digest('hex');
export const publicDataPath = '/data/v1/resources.json';
export const compatibilityFor = (site: Site, source: Dataset, review = false) => digest(JSON.stringify({ deployment_id: site.deployment_id, dataset_id: source.dataset_id, contract: 1, taxonomy: 1, browse_views: 1, resolved_costs: 1, review_drafts: review, language: site.language, time_zone: site.time_zone, review: site.review, jurisdiction: site.jurisdiction ?? null }));
export function datasetFor(site: Site, source: Dataset, resources: Dataset['resources'], compatibility: string): PublicDataset {
  const value: PublicDataset = { ...source, organizations: source.organizations.filter(org => resources.some(r => r.organization_id === org.id)), resources, deployment_id: site.deployment_id, compatibility_id: compatibility, dataset_version: '', data_updated_on: resources.map(r => r.updated_on).sort().at(-1) ?? null };
  value.dataset_version = digest(JSON.stringify(value));
  return value;
}
export const publicDataFor = (site: Site, source: Dataset) => datasetFor(site, source, source.resources.filter(isPublished), compatibilityFor(site, source));
/** Exact bytes served at /data/v1/resources.json. */
export const serializePublicData = (data: PublicDataset) => JSON.stringify(data, null, 2) + '\n';
export const publicDataHash = (site: Site, source: Dataset) => digest(serializePublicData(publicDataFor(site, source)));
