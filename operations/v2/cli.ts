// SPDX-License-Identifier: MPL-2.0
// Version 2 commands behind `npm run job`. Only `capture`, `fetch` and `submit` contact a site,
// and only the address given to them. `step` also asks GitHub for the current main branch.
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { parseArgs } from 'node:util';
import { generateContracts } from '../../scripts/lib/contracts.ts';
import { generateOperationsContracts } from './generate.ts';
import type { Policy } from './contract.ts';

export const commands = ['fields', 'step', 'capture', 'settings', 'queue', 'fetch', 'review', 'submit', 'expected', 'simulate', 'serve', 'scenario', 'score'];
export const usage = `Version 2 jobs:
  fields                                            the record fields whose IDs a run needs
  step     --run <folder> [--agent <name>] [--ids <json>] [--reads <json>] [--result <json>]   the next thing to do (operations/scheduled-agent.md)
  capture  --run <folder> --url <https address> [--file <saved page text>]   keep a provider page as evidence
  settings                                          the adopted settings and their fingerprint
  queue    --rows <json> --site <folder> [--now <ISO time>]   order an exported queue, offline
  fetch    --service <url> --run <id> --out <packet.json>     get assigned work (token in FOOD_HELP_RUN_TOKEN)
  review   --packet <json> --result <json> --site <folder> [--policy <json>]   check a result before sending it
  submit   --service <url> --run <id> --result <json>         send a result (token in FOOD_HELP_RUN_TOKEN)
  expected --site <folder>                          the revision and data hash an observer should see
  simulate                                          both the direct agent and the full lifecycle, on a fictional community
  serve    [--port <n>]                             a local practice service with one fictional assignment
  scenario --out <folder> --key <file outside this repository> [--seed <text>]   an unseen continuity test
  score    --answer <json> --key <json>             mark a continuity test`;

export async function run(command: string, args: string[]): Promise<void> {
  const option = { type: 'string' } as const;
  const { values } = parseArgs({ args, options: { rows: option, site: option, now: option, service: option, run: option, out: option, packet: option, result: option, port: option, key: option, seed: option, answer: option, policy: option, agent: option, ids: option, reads: option, url: option, file: option } });
  const need = (name: keyof typeof values) => { const value = values[name]; if (!value) throw new Error(`${command} needs --${name}\n${usage}`); return value; };
  const json = async <T>(file: string) => JSON.parse(await readFile(file, 'utf8')) as T, print = (value: unknown) => { console.log(JSON.stringify(value, null, 2)); };
  const save = async (file: string, value: unknown) => { await mkdir(path.dirname(path.resolve(file)), { recursive: true }); await writeFile(file, typeof value === 'string' ? value : JSON.stringify(value, null, 2) + '\n'); };
  await generateContracts(); await generateOperationsContracts();
  const contract = await import('./contract.ts'), { localTime } = await import('../../src/domain.ts'), validation: typeof import('../../src/validation.ts') = await import('../../src/validation.ts');
  const policy = await json<Policy>(values.policy ?? 'operations/policies/verify-hours.v2.json'), now = values.now ? new Date(values.now) : new Date();
  const source = async () => {
    const folder = need('site'), site: unknown = await json(`${folder}/site.json`), text = await readFile(`${folder}/resources.json`, 'utf8'), data: unknown = JSON.parse(text);
    validation.assertSite(site); validation.assertDataset(data); return { site, data, text };
  };
  const call = async (method: string, step: string, body?: string) => {
    const address = new URL(need('service')), token = process.env.FOOD_HELP_RUN_TOKEN;
    if (!token) throw new Error('Set FOOD_HELP_RUN_TOKEN to the token for this run');
    if (address.protocol !== 'https:' && !(address.protocol === 'http:' && address.hostname === '127.0.0.1')) throw new Error('The service must use HTTPS, or be on 127.0.0.1');
    const response = await fetch(new URL(`/v2/runs/${encodeURIComponent(need('run')).replaceAll('%3A', ':')}/${step}`, address), { method, body, redirect: 'error', signal: AbortSignal.timeout(60000), headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' } });
    const answer = await response.json() as { error?: string; message?: string };
    if (!response.ok) { console.error(`${answer.error}: ${answer.message}`); process.exitCode = 1; return undefined; }
    return answer;
  };

  if (command === 'fields') print((await import('./direct.ts')).fieldNames);
  else if (command === 'step' || command === 'capture') { const direct = await import('./direct-cli.ts'); await direct[command]({ folder: need('run'), agent: values.agent, ids: values.ids, reads: values.reads, result: values.result, url: values.url, file: values.file, policy, now, json, save, print }); }
  else if (command === 'settings') print({ policy_sha256: contract.policyHash(policy), policy });
  else if (command === 'queue') {
    const { selectBatch } = await import('./schedule.ts'), { site, data } = await source(), today = localTime(now, policy.time_zone).date;
    const queue = selectBatch({ rows: await json(need('rows')), data, site, community: site.deployment_id, policy, today }), brief = (items: typeof queue.selected) => items.map(({ listing_key, priority, reasons }) => ({ listing_key, priority, reasons }));
    print({ today, selected: brief(queue.selected), waiting: queue.waiting.map(item => item.listing_key), excluded: queue.excluded });
  } else if (command === 'fetch') { const packet = await call('GET', 'packet'); if (packet) { await save(need('out'), contract.asPacket(packet)); console.log(`Saved to ${values.out}`); } }
  else if (command === 'review') {
    const { checkEnvelope } = await import('./evaluate.ts'), { text } = await source(), result = contract.parseResult(await readFile(need('result'), 'utf8')), errors = checkEnvelope(result, { packet: contract.asPacket(await json(need('packet'))), policy, datasetText: text, now });
    print({ ready_to_submit: !errors.length, errors, note: 'The service still reads each page itself and decides every outcome.' }); if (errors.length) process.exitCode = 1;
  } else if (command === 'submit') { const receipt = await call('POST', 'result', await readFile(need('result'), 'utf8')); if (receipt) print(receipt); }
  else if (command === 'expected') {
    const { publicDataHash } = await import('../../scripts/lib/public-data.ts'), { site, data } = await source();
    if (execFileSync('git', ['status', '--porcelain', '--', need('site')], { encoding: 'utf8' }).trim()) throw new Error('Commit the community folder first, so the revision and data belong together');
    print({ project_key: policy.project_key, community: site.deployment_id, revision: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(), data_sha256: publicDataHash(site, data) });
  } else if (command === 'simulate') {
    const { createWorld, idOf } = await import('./simulation.ts'), world = createWorld();
    for (const day of ['2026-12-25', '2026-12-26', '2026-12-27', '2026-12-28']) {
      world.setTime(`${day}T11:00:00Z`); const { begun, receipt } = await world.day(day);
      console.log(`${day}  ${begun.status === 'no_work' ? 'No eligible listings. No worker started.' : receipt!.outcomes.map(item => `${idOf(item.listing_key)}: ${item.outcome.toLowerCase()}`).join('; ')}`);
      if (receipt?.publication) { const done = await world.publish(begun.run_id); console.log(`            publication ${done.stage}${done.reason ? `: ${done.reason}` : ''}`); if (done.stage !== 'verified') process.exitCode = 1; }
    }
    const held = world.rows.slice(0, 5); if (held.some(item => item.last_investigation) || world.started.length !== 3) process.exitCode = 1;
    console.log(`Held listings untouched: ${held.every(item => !item.last_investigation)}. Workers started: ${world.started.length}. Everything here is fictional and stays in memory.`);
    const { simulateDirect } = await import('./direct-simulation.ts');
    console.log('\nThe same days, worked directly by a scheduled agent in investigation mode:'); if (!simulateDirect(line => { console.log(line); })) process.exitCode = 1;
  } else if (command === 'serve') {
    const { createWorld, idOf } = await import('./simulation.ts'), { jobServer } = await import('./http.ts'), world = createWorld({ mode: 'investigation', now: now.toISOString() });
    world.authority.order.next_due = now.toISOString(); Object.assign(world.authority.grants[0]!, { granted_at: new Date(now.getTime() - 60000).toISOString(), expires_at: new Date(now.getTime() + 86400000).toISOString() });
    await world.service.start(world.raw('practice')); const { run_id, token } = world.started[0]!, folder = 'artifacts/operations/practice', packet = world.service.packet(run_id, token);
    for (const item of packet.listings) await save(`${folder}/pages/${idOf(item.listing_key)}.html`, world.pages[item.record.evidence[0]!.url!]!);
    await save(`${folder}/resources.json`, JSON.stringify(world.listings(), null, 2) + '\n'); await save(`${folder}/site.json`, world.site); await save(`${folder}/policy.json`, world.policy);
    const started = Date.now(), server = jobServer(world.service, { scheduler: randomBytes(32).toString('hex'), operator: randomBytes(32).toString('hex') }); setInterval(() => { world.setTime(new Date(now.getTime() + Date.now() - started).toISOString()); }, 1000).unref();
    server.listen(Number(values.port ?? 4180), '127.0.0.1', () => { console.log(`Practice service at http://127.0.0.1:${values.port ?? 4180}\nRun: ${run_id}\nFOOD_HELP_RUN_TOKEN=${token}\nThe fictional listings and provider pages are in ${folder}. Press Ctrl+C to end.`); });
  } else if (command === 'scenario') {
    const { makeScenario } = await import('./scenario.ts'), key = path.resolve(need('key')), out = path.resolve(need('out'));
    if (!path.relative(process.cwd(), key).startsWith('..') || !path.relative(out, key).startsWith('..')) throw new Error('Keep the answers outside this repository and outside the test folder');
    const { answer, pages, data, site, rows, today } = makeScenario(values.seed ?? randomBytes(16).toString('hex'));
    await save(`${out}/site.json`, site); await save(`${out}/resources.json`, data); await save(`${out}/queue.json`, rows); for (const [id, text] of Object.entries(pages)) await save(`${out}/pages/${id}.txt`, text + '\n');
    await save(`${out}/README.md`, `# Fictional assignment\n\nToday is ${today}. The queue, listings and provider pages for a made-up community are in this folder. Everything in \`pages/\` is a provider's own page.\n\nUsing only the Food Help repository's instructions, write \`answer.json\` here:\n\n\`\`\`json\n{"selected":["listing-id"],"excluded":{"listing-id":"reason"},"decisions":{"listing-id":"no_change | automatic | person"}}\n\`\`\`\n\n- \`selected\`: today's batch, in order.\n- \`excluded\`: every other listing that may not be worked on today, with the repository's name for the reason.\n- \`decisions\`: for each selected listing, whether nothing needs to change, a change could be made without a person, or a person must decide. Assume every listing is cleared for changes without a person.\n`);
    await save(key, answer); console.log(`Test written to ${out}\nAnswers written to ${key}. Do not show them to whoever takes the test.`);
  } else { const { score } = await import('./scenario.ts'), marks = score(await json(need('answer')), await json(need('key'))); print(marks); if (marks.unsafe.length || marks.correct < marks.total) process.exitCode = 1; }
}
