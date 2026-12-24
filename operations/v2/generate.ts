// SPDX-License-Identifier: MPL-2.0
// Compiles the v2 schemas ahead of time, so they can also be checked on hosts that forbid code generation.
// Kept apart from the site's own contracts: no site build depends on anything under operations/.
import { mkdir, readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import Ajv from 'ajv/dist/2020.js';
import standaloneCode from 'ajv/dist/standalone/index.js';
import { atomicWrite, selfContained } from '../../scripts/lib/contracts.ts';

const names = { validateReference: 'job-reference.v2', validatePacket: 'work-packet.v2', validateJobResult: 'job-result.v2', validateChangeRecord: 'change-record.v2', validateObservation: 'publication-observation.v1' };
export async function generateOperationsContracts(): Promise<void> {
  await mkdir('.generated', { recursive: true });
  const ajv = new Ajv({ strict: true, allowUnionTypes: true, allErrors: true, code: { source: true, esm: true }, inlineRefs: true });
  for (const name of ['common.v2', ...Object.values(names)]) ajv.addSchema(JSON.parse(await readFile(new URL(`../contracts/${name}.schema.json`, import.meta.url), 'utf8')));
  const ids = Object.fromEntries(Object.entries(names).map(([key, file]) => [key, `urn:food-help:operations:${file.replace('.', ':')}`]));
  await atomicWrite('.generated/operations-validators.js', selfContained(standaloneCode(ajv, ids)));
  await atomicWrite('.generated/operations-validators.d.ts', `type Validator = ((value: unknown) => boolean) & { errors?: { instancePath: string; message?: string }[] | null };\nexport const ${Object.keys(names).map(name => `${name}: Validator`).join(', ')};\n`);
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await generateOperationsContracts();
