// SPDX-License-Identifier: MPL-2.0
// Whether an action is allowed right now. The answer comes from live records, never from the message that asks.
import { modes, policyHash, type Mode, type Policy, type Reference } from './contract.ts';

export type Action = 'research' | 'propose' | 'open_pull_request' | 'merge' | 'release';
export type Grant = { authorization_id: string; status: string; project_key: string; order_id: string; job_id: string; community: string; mode: Mode; actions: Action[]; approved_revision: string; granted_by_operator: boolean; granted_at: string; expires_at: string; revoked: boolean };
export type Authority = {
  project: { project_key: string; automation_enabled: boolean; emergency_stop: boolean; mode_limit: Mode };
  order: { order_id: string; status: string; emergency_stop: boolean; mode: Mode; community: string; next_due: string | null; standing_authorization: boolean };
  job: { job_id: string; status: string; enabled: boolean; emergency_stop: boolean; mode_limit: Mode; contract_version: string };
  grants: Grant[];
};
export const actionsFor: Record<Mode, Action[]> = { simulation: [], investigation: ['research'], proposal: ['research', 'propose'], execution: ['research', 'propose', 'open_pull_request', 'merge', 'release'] };
const within = (mode: Mode, limit: Mode) => modes.includes(limit) && modes.indexOf(mode) <= modes.indexOf(limit);

/** Every reason this action is not allowed. An empty list is the only yes. */
export function refusals(action: Action, reference: Reference, authority: Authority, policy: Policy, now: Date, options: { starting?: boolean } = {}): string[] {
  const { project, order, job, grants } = authority, { mode } = reference, no: string[] = [], need = (condition: unknown, code: string) => { if (!condition) no.push(code); };
  need(!project.emergency_stop && !order.emergency_stop && !job.emergency_stop, 'emergency_stop');
  need(actionsFor[mode].includes(action), 'action_not_in_mode');
  need(project.project_key === reference.project_key && project.automation_enabled, 'project_not_enabled');
  need(order.order_id === reference.order_id && order.status === 'Active', 'order_not_active');
  need(order.mode === mode, 'mode_differs_from_order');
  need(job.job_id === policy.job_id && job.enabled && job.status === 'Ready' && job.contract_version === 'v2', 'job_not_ready');
  need(within(mode, project.mode_limit) && within(mode, job.mode_limit), 'mode_above_limit');
  need(Object.hasOwn(policy.communities, order.community), 'community_not_in_job');
  need(mode !== 'execution' || order.standing_authorization, 'standing_authorization_missing');
  if (options.starting) need(order.next_due && Date.parse(order.next_due) <= now.getTime(), 'not_due');
  need(grants.some(grant => {
    const granted = Date.parse(grant.granted_at), expires = Date.parse(grant.expires_at);
    return grant.status === 'Approved' && !grant.revoked && grant.granted_by_operator && grant.project_key === reference.project_key && grant.order_id === reference.order_id && grant.job_id === policy.job_id && grant.community === order.community
      && within(mode, grant.mode) && grant.actions.includes(action) && grant.approved_revision === policyHash(policy) && granted <= now.getTime() && now.getTime() < expires && expires - granted <= policy.grant_max_days * 86400000;
  }), 'no_valid_grant');
  return no;
}
