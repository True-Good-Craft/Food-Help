# Execution service (simulation only)

**Not needed to run the hours job.** On 2026-12-24 the operator chose direct execution by [a scheduled agent](scheduled-agent.md), with no separate service, host or endpoint. This page describes the earlier design. Its code stays because the simulation tests authority, corrections, publication and recovery together, and because Proposal and Execution modes exist only here. Do not build a host from it without a new decision.

**State.** The rules are written and tested in `operations/v2/service.ts` against a fictional community in memory. No host, connection, credential or schedule exists. A real host reuses this code and supplies storage and the connections named in `Ports`. Keep the host's own code, addresses and secrets in a private repository.

```sh
npm run job -- simulate    # four days, from selection to verified publication
npm run job -- serve       # practise as a worker, on this computer only
npm run job                # all commands
```

## Who does what

| Part | Does | Never |
| --- | --- | --- |
| Airtable | Schedule, authorization, holds, records | Decides facts |
| Execution service | Checks authority, selects, claims, reads pages itself, applies the rules, opens and merges its own pull requests, releases | Changes its own rules or settings |
| Worker, any AI tool or person | Reads pages, reports findings | Holds a GitHub, Airtable or hosting credential |
| GitHub | Tests, and enforces what an automated change may contain | |
| Lighthouse | Reports what is live | Publishes or approves |
| Operator | Grants, clears listings, settles exceptions, stops | |

## Interface

JSON over HTTPS, with `Authorization: Bearer`. Each caller's secret opens only its own routes.

| Route | Caller | Purpose |
| --- | --- | --- |
| `POST /v2/runs` | Scheduler | Start one occurrence. Body: the eight-key [reference](contracts/job-reference.v2.schema.json) |
| `POST /v2/tick` | Scheduler | Every few minutes: close late runs, deliver waiting writes, move publications one step |
| `GET /v2/runs/<run>/packet` | Worker, run token | The [work packet](contracts/work-packet.v2.schema.json) |
| `POST /v2/runs/<run>/result` | Worker, run token | The [result](contracts/job-result.v2.schema.json); returns a receipt |
| `POST /v2/runs/<run>/advance` | Scheduler | One publication step |
| `POST /v2/runs/<run>/reconcile` | Operator | After a hold, look up what really happened |
| `GET /v2/status` | Operator | Runs, claims, holds and freezes |
| `POST /v2/stop`, `POST /v2/resume` | Operator | Emergency stop |
| `POST /v2/communities/<id>/unfreeze` | Operator | Allow releases again |

A reference names work. It carries no instructions, limits or approval, and extra keys are refused. Sending it again returns the first answer. The same ID with other content is refused.

## Modes

| Mode | Does | Needs |
| --- | --- | --- |
| `simulation` | Everything, on stand-ins only. Refuses a live connection | Nothing |
| `investigation` | Research; updates investigation records | Active order, enabled project and job, current grant |
| `proposal` | Also files proposed corrections for a person | The same, for `propose` |
| `execution` | Also publishes qualifying changes | The same, for every action, plus a standing authorization and cleared listings |

A mode is a ceiling, not a permission. Authority is read from Airtable again before research, acceptance, pull request, merge and release. A grant lasts at most 30 days and names the fingerprint of the settings it approves (`npm run job -- settings`), so changing a setting or clearing a listing ends it.

## What a host must provide

- **Storage** that runs each update alone and keeps all or none of it. Claims, receipts, the stop switch and unsent writes live here and survive restarts.
- **Page reading** by the service: HTTPS only, public addresses only, a size and time limit, and every redirect checked to stay on the same recorded site.
- **Prebuilt validators.** `npm run contracts` writes them to `.generated/`; some hosts forbid generating code while running.
- **Notices** to the operator for exceptions and completed publications.

## Airtable

| Service reads | From |
| --- | --- |
| Queue | Listings: Listing Key, Published State, Source Hash, Last Investigation, Investigation Outcome, Next Investigation, whether Pending Resolution, Active Assignment or Pending Proposal is filled, Consecutive Failures |
| Order | Standing Orders: Status, Emergency Stop, Execution Mode, Community, Next Due, Approval Policy |
| Ceilings | Projects: Automation Enabled, Emergency Stop, Maximum Authority. Job Registry: Status, Enabled, Emergency Stop, Mode Limit, Contract Version |
| Grant | Authorizations: one row per action. Research, Prepare proposal, Stage pull request, Merge pull request, Publish listing |

It writes only to Listings (investigation fields), Tasks, Communications, Updates, Operations Runs, Operation Events, and the run fields of Standing Orders. It never writes authority, scope, rules or grants. The text of a hold is not read into a packet. Each write has a fixed ID, so repeating a delivery changes nothing; the host must keep that promise when it creates records. New work waits until earlier writes arrive.

Investigation dates move when a result is accepted, whatever happens to publication.

## GitHub

| Need | Setting |
| --- | --- |
| Identity | A GitHub App installed on this repository only. Contents: write. Pull requests: write. Checks and Actions: read. No Workflows, Administration or Secrets permission |
| Merge rule on `main` | Require a pull request and the up-to-date check `food-help-verification` from GitHub Actions. Nobody bypasses these |
| Who may update | The App may update `main` and only the release branches of communities in this job. It must not be able to move any other release branch |
| Release branches | No deletion and no backward movement, for anyone |

`food-help-verification` passes only if the community, contract and scope checks all ran and succeeded. For a bot, an `automation/` branch or a change record, the scope check allows one modified `resources.json` and one new file in that community's `changes/`. It replays the record with the base branch's code and requires the same bytes. The record holds each value, quotation, source, time and rule.

A release is refused if anything else that affects the site has reached `main` since the last one. The operator then releases by hand first.

## Lighthouse

The service asks for the latest [observation](contracts/publication-observation.v1.schema.json) of one community:

```json
{"version":1,"observation_id":"obs-1","observer":"lighthouse","project_key":"food-help","community":"kingston","observed_revision":"<40-character commit>","observed_data_sha256":"<64 characters>","observed_at":"2026-12-25T12:05:00Z","status":"observed"}
```

- `observed_revision`: the commit in the `/tree/<commit>` link on the live `/about/` page.
- `observed_data_sha256`: SHA-256 of the exact bytes of `/data/v1/resources.json`.
- Read both fresh, without a cache, from the public address. If either is missing, send `null` and `partial` or `unavailable`. Never copy the expected value.

`npm run job -- expected --site deployments/<community>` prints what a commit should show. A match made after the release completes the publication. The old release is waited for up to an hour. Anything else, or silence, freezes that community's releases.

## Stop

Any one of these is enough:

1. `POST /v2/stop`. It stops new runs, results and publication steps at once.
2. Emergency Stop on the project, order or job in Airtable. It is read before each action.
3. Revoke the grant.
4. Suspend the App's installation in GitHub. This works even if the service misbehaves.

A step already sent to GitHub or the host can still finish. Investigations and the sites need nothing from the service, so stopping it is always safe.

## Recover

| Situation | Do |
| --- | --- |
| Live site is wrong | Stop. Reactivate the previous deployment on the host. Revert on `main` and release forward by hand. See [rollback](../docs/deployment.md#rollback) |
| Publication does not match, or no observation | Releases are already frozen and investigation continues. Compare the live site with `expected`. Fix, unfreeze, then `reconcile` |
| "It is not known whether…" | `reconcile`. It looks at GitHub and never repeats a step blindly |
| Any other hold | Remove the stated cause, then `reconcile` |
| Worker never answered | The run expires after 90 minutes. Clear Consecutive Failures on its listings to let them be chosen again |
| Listings changed during a run | The result is refused as `stale_source`. The next day starts fresh |
| Storage lost | Stop. Close any open `automation/` pull request, compare release branches with the live sites, clear unfinished runs in Airtable, then start again with a new occurrence |

## Turning it on

In order, each with its own approval. Go back a step whenever something surprises you.

1. Merge the documentation and this code. Confirm `food-help-verification` appears and passes on a pull request, then require it.
2. Release Kingston by hand once, so the live release contains no unreleased shared change.
3. Build the private host with stand-in connections. Run the simulation there.
4. Connect Airtable read-only, then its controlled writes, in `investigation` mode. Supervise four daily runs: three batches, then no work.
5. Use `proposal` mode until the operator agrees with a full rotation of its suggestions.
6. Create the App. Test it on a scratch branch: it must fail to push to `main`, change a workflow, or move another community's release branch.
7. Connect Lighthouse and compare it with one release made by hand.
8. Settle the public wording and [data rights](../docs/licensing.md#real-community-data), then clear a few listings in the settings file by a reviewed pull request.
9. Grant `execution` for 30 days. Watch the first publication from start to finish, and test a stop.
10. Review every published change at 30 days before renewing the grant.
