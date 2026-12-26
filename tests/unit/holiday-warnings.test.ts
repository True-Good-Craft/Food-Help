// SPDX-License-Identifier: MPL-2.0
import { describe, it } from 'node:test';
import { expect } from '@playwright/test';
import kingstonSite from '../../deployments/kingston/site.json' with { type: 'json' };
import kingstonData from '../../deployments/kingston/resources.json' with { type: 'json' };
import brockvilleSite from '../../deployments/brockville/site.json' with { type: 'json' };
import brockvilleData from '../../deployments/brockville/resources.json' with { type: 'json' };
import { publishedSchedule, scheduledToday } from '../../src/domain.ts';
import { scheduleSummary } from '../../src/presentation.ts';
import type { Dataset, Site } from '../../src/types.ts';

const communities = [[kingstonSite, kingstonData], [brockvilleSite, brockvilleData]].map(([site, data]) => ({ site: site as unknown as Site, data: data as unknown as Dataset }));
const morning = (date: string) => new Date(`${date}T06:00:00-05:00`);

describe('configured holiday warnings', () => {
  it('never infers a normal opening on a warned holiday, only a confirmed dated one', () => {
    for (const { site, data } of communities) for (const { date } of site.jurisdiction!.warning_dates) for (const resource of data.resources) {
      const confirmed = resource.schedule.exceptions.some(item => item.date === date && item.confirmed && item.intervals.length);
      if (!confirmed) expect(scheduledToday(resource, site, morning(date))).toBe(false);
    }
  });
  it('asks people to check while keeping the published hours text, and keeps a confirmed closure', () => {
    const site = communities[0]!.site, find = (id: string) => communities[0]!.data.resources.find(resource => resource.id === id)!;
    const van = scheduleSummary(find('lunch-by-george'), site, morning('2026-12-25'));
    expect(van.label).toBe('Check hours before going'); expect(van.today).toContain('9–10:30');
    expect(publishedSchedule(find('marthas-table'), site, morning('2026-12-25')).kind).toBe('none');
  });
  it('leaves ordinary days before and after the holidays unchanged', () => {
    // Regular hours only: a provider's own dated closures would otherwise change the answer.
    const { site, data } = communities[0]!, listing = data.resources.find(resource => resource.id === 'lunch-by-george')!;
    const van = { ...listing, schedule: { ...listing.schedule, exceptions: [] } };
    for (const date of ['2026-12-24', '2026-12-28', '2027-01-04']) expect(scheduledToday(van, site, morning(date))).toBe(true);
  });
});
