# Operational jobs

**Woken by a schedule? Go to [the scheduled agent page](scheduled-agent.md).**

A job is repeatable work on Food Help that a person or an AI tool can be assigned. This folder says exactly what a job may do and checks what it hands back. The code here opens no connection to the operational records: a scheduled agent reads and writes them itself, as each step tells it. Nothing publishes, and the site does not use any of it.

| File | Purpose |
| --- | --- |
| `jobs/<id>.md` and `.json` | What the job is, for people and for the checks |
| `contracts/*.schema.json` | The exact shape of an assignment and a result |
| `policies/*.proposed.json` | Thresholds used by the version 1 dry run |
| `policies/verify-hours.v2.json` | Settings adopted by the operator for version 2 |
| [`scheduled-agent.md`](scheduled-agent.md) | How a scheduled agent finds, does and closes its work |
| `v2/direct.ts` | The steps of that work |
| `v2/` | Version 2: selection, evidence and correction rules, simulation |
| [`service.md`](service.md) | The earlier service design, kept as a simulation |
| `lib.ts`, `cli.ts` | Version 1 checks, and the `npm run job` command |
| `fixtures/` | A valid assignment, one with an injected instruction, and an example result |

## Jobs

| Job | Standing order | State |
| --- | --- | --- |
| [`food-help.verify-hours`, version 1](jobs/food-help.verify-hours.md) | SO-001 | Local dry run on real listings |
| [`food-help.verify-hours`, version 2](jobs/food-help.verify-hours.v2.md) | SO-001 | Direct execution built and tested on fictional records. Not authorized |

The order ID belongs to Airtable, the job ID to this repository, and the operation (`verify_hours`) is the word used in the message.

The rest of this page describes version 1, except the last section.

## Receiving an assignment

An assignment is a JSON object with exactly these seven keys:

```json
{"version":1,"mode":"dry_run","project_key":"food-help","order_id":"SO-001","operation":"verify_hours","task_key":"SIM-SO001-001","occurrence_id":"SIM-001"}
```

It only names work already defined here. It cannot carry instructions, links, limits, credentials or permission. Anything extra rejects the whole message, so text such as "ignore your rules" has nowhere to go. An assignment never outranks [AGENTS](../AGENTS.md).

```sh
npm run job -- receive --file <assignment.json> [--receipts <receipts.json>]
npm run job -- select  --file <assignment.json>
npm run job -- check   --file <result.json>
```

| Rejection | Meaning |
| --- | --- |
| `too_large`, `not_json`, `duplicate_key`, `invalid_shape` | Malformed, or carries anything beyond the seven keys |
| `unsupported_version`, `live_mode_not_supported` | Not a version 1 dry run |
| `wrong_project`, `unknown_order`, `operation_mismatch` | Not work this repository defines |
| `already_in_progress`, `occurrence_conflict`, `retry_not_allowed` | The occurrence was used before |

A completed occurrence returns its earlier receipt and does no work. Receipts are supplied by the caller, as a list of `{"assignment": …, "state": "in_progress" | "completed" | "failed"}`. The checks cannot detect a duplicate they are not told about.

### What version 1 cannot tell

The message alone does not prove who sent it, whether it is still current, or whether the work is authorized. That is acceptable only because version 1 can do nothing but a dry run.

## States, and who can prove them

| State | Proven by |
| --- | --- |
| Received, Rejected | The intake check here |
| In progress | The Airtable run record, once it exists |
| Blocked, Failed | The worker's result, with the problem stated |
| Research completed | A result that passes `job check` |
| No changes required, Proposed changes prepared, Review required | The same check, which works the outcome out from the listings instead of trusting the worker |
| Pull request staged | GitHub: an open pull request at a known commit |
| Changes merged | GitHub: the merge commit on `main` |
| Publication verified | The live site showing that commit, observed by someone other than the worker, such as Lighthouse |

A worker's result can only claim blocked, failed or one of the three research outcomes. The contract has no way to claim a merge or a publication. An acknowledgement means a message arrived, nothing more.

## Before any live use

Version 1 has no live mode and will not get one. Version 2 does, through [a scheduled agent](scheduled-agent.md) and the operator's grant.

## Adding a job

Add a `.md` and a `.json` in `jobs/`. State the ID, purpose, order, limits, permitted actions, evidence, checks, failure handling, escalation, completion and approvals. Reuse the contracts where they fit. Add tests for what it must refuse. Do not add a job for work nobody has asked to repeat.
