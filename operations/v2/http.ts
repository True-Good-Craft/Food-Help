// SPDX-License-Identifier: MPL-2.0
// The job interface over HTTP, bound to this computer only. A real host implements the same routes behind HTTPS.
import { createServer, type IncomingMessage, type Server } from 'node:http';
import { createHash, timingSafeEqual } from 'node:crypto';
import { maxMessageBytes, Refusal } from './contract.ts';
import type { ExecutionService } from './service.ts';

/** Each caller has its own secret, and each secret opens only its own routes. Run tokens come from the service itself. */
export type Secrets = { scheduler: string; operator: string };
const digest = (value: string) => createHash('sha256').update(value).digest();
const status: Record<string, number> = { unauthorized: 401, not_authorized: 403, emergency_stop: 503, too_large: 413, run_conflict: 409, occurrence_conflict: 409, event_conflict: 409, run_closed: 409, step_conflict: 409, writes_pending: 409, stale_source: 409, run_expired: 410, not_found: 404, unknown_publication: 404 };

async function body(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = []; let size = 0;
  for await (const chunk of request) { size += (chunk as Buffer).length; if (size > maxMessageBytes.result) throw new Refusal('too_large', 'The message is too large.'); chunks.push(chunk as Buffer); }
  return Buffer.concat(chunks).toString('utf8');
}
export function jobServer(service: ExecutionService, secrets: Secrets): Server {
  if (Object.values(secrets).some(value => value.length < 32) || secrets.scheduler === secrets.operator) throw new Error('Each caller needs its own secret of at least 32 characters');
  return createServer((request, response) => {
    const reply = (code: number, value: unknown) => { response.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); response.end(JSON.stringify(value) + '\n'); };
    void (async () => {
      const bearer = /^Bearer (\S{16,512})$/.exec(request.headers.authorization ?? '')?.[1] ?? '', route = `${request.method} ${request.url}`;
      const only = (role: keyof Secrets) => { if (!timingSafeEqual(digest(bearer), digest(secrets[role]))) throw new Refusal('unauthorized', 'That credential does not open this route.'); };
      const [, run, step] = /^\/v2\/runs\/([A-Za-z0-9._:-]{1,120})\/(packet|result|advance|reconcile)$/.exec(request.url ?? '') ?? [];
      if (route === 'POST /v2/runs') { only('scheduler'); return reply(202, await service.start(await body(request))); }
      if (run && step === 'packet' && request.method === 'GET') return reply(200, service.packet(run, bearer));
      if (run && step === 'result' && request.method === 'POST') { const raw = await body(request); return reply(200, await service.submit(raw, bearer)); }
      if (run && step === 'advance' && request.method === 'POST') { only('scheduler'); const { stage, reason } = await service.advance(run); return reply(200, { run_id: run, stage, reason }); }
      if (run && step === 'reconcile' && request.method === 'POST') { only('operator'); const { stage, reason } = await service.reconcile(run); return reply(200, { run_id: run, stage, reason }); }
      if (route === 'POST /v2/stop') { only('operator'); service.stop((await body(request)).slice(0, 500)); return reply(200, { stopped: true }); }
      if (route === 'POST /v2/resume') { only('operator'); service.resume(); return reply(200, { stopped: false }); }
      const [, community] = /^POST \/v2\/communities\/([a-z0-9-]{1,80})\/unfreeze$/.exec(route) ?? [];
      if (community) { only('operator'); service.clearFreeze(community); return reply(200, { community, frozen: false }); }
      if (route === 'POST /v2/tick') { only('scheduler'); return reply(200, await service.tick()); }
      if (route === 'GET /v2/status') { only('operator'); return reply(200, service.status()); }
      throw new Refusal('not_found', 'There is no such route.');
    })().catch((error: unknown) => {
      if (error instanceof Refusal) reply(status[error.code] ?? 422, { error: error.code, message: error.message });
      else { console.error('Job interface error:', error instanceof Error ? error.message : 'unknown'); reply(500, { error: 'internal', message: 'The request failed.' }); }
    });
  });
}
