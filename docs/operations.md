# Running Food Help

Day-to-day procedures. Command details live in [deployment](deployment.md) and [verification](verification.md); this page says what to do, in what order, and what proves it.

## From a correction to a live change

1. **Receive.** Corrections arrive by each site's public correction address, by phone or in person. Anything found by research is a lead of the same kind.
2. **Record.** The operator's working copy is the Updates table in Airtable: one row per field changed, with the current value, proposed value, exact source words and a link to the source. An operator without Airtable can use any private list. Private emails stay there, not here.
3. **Check.** Compare with the provider's own page or dated post. When sources disagree, the provider's current statement wins over the municipality, which wins over referral listings. Keep the disagreement in the evidence notes. An old undated page does not outrank a dated update.
4. **Approve.** Only the operator approves a listing fact.
5. **Change.** Edit `deployments/<community>/resources.json`, the evidence and review dates, and that community's `REVIEW.md`. Put one package of approved changes in one pull request and check each changed field against its approved row.
6. **Merge and release.** Two separate approvals, unless the operator gives both at once.
7. **Confirm.** Check the live site, then let the Airtable copy refresh. A row becomes Applied only when the published data matches.

A direct confirmation from a provider can support a listing without a public link. Describe it generically ("provider email, October 9, 2026") and name no private contact.

### Judgement calls already settled

- "Free, open to anyone, drop-in" from a provider is enough. Do not hold a listing back for finer detail; mark the detail unknown.
- A listing with no known cost stays a draft.
- Office hours are not food service hours.
- A dated list of sessions is published as those dates only. Other days show "No service today".
- A known start with no known end uses a start-only time.
- A temporary change is a dated exception with a start and an end. Regular hours stay as they were.
- A stated closure that names no program is first a notice. It becomes schedule exceptions only when the operator agrees it applies.
- Hours a provider no longer runs are removed, not left with a warning.

## Regular attention

| When | What |
| --- | --- |
| Every 30 days per listing | Review sources. The site shows only an asterisk when a review is late; nobody is alerted. |
| Before each public holiday | Look for stated holiday hours and add dated exceptions. |
| **Before 2027-02-14** | Extend `jurisdiction` in both `site.json` files. After that date nearly every weekly and dated schedule reads as uncertain. |
| January, May, September | A new regional community meal calendar is expected for Brockville. Its church meals have no dates after December 2026 until then. |
| When a dated season ends | Replace the dates, or mark the listing accordingly. |

The current state of each listing is in its community's `REVIEW.md`. What to investigate next in Kingston is decided by the Next Investigation date and the holds in Airtable's Listings table; without Airtable, use `REVIEW.md` and review dates. `npm run job -- select` is a dry run that knows only review dates. Brockville has no job yet; use its `REVIEW.md`.

## Release a community

Merging never publishes. A release moves `release/<community>` to one commit on `main`, and the host builds it. Releasing one site never releases another.

1. Confirm approval names this site and this change.
2. Confirm the commit is on `main` and its GitHub checks passed. Read `git diff <current release>..<commit>`: everything in it goes live, not just the latest change.
3. Check out that commit with no local changes; the command refuses otherwise. Run `npm run release -- --site deployments/<community> --ref <commit>`, read the plan, then repeat with `--publish`.
   For food-help.ca, run `npm run project:check` first, because GitHub's checks do not include its browser tests, then `npm run project:release -- --ref <commit>`, again with `--publish`.
4. Confirm it is live, as below. A build usually takes a few minutes.

**Without Firefox or WebKit.** The release command runs all three browsers and stops if one is missing, which is normal in a cloud container. When the exact commit, or a commit with an identical file tree, has passed all GitHub checks, make the same lease-protected move the command makes:

```sh
git ls-remote origin 'refs/heads/release/*'
git push --force-with-lease=refs/heads/release/<community>:<current commit> origin <new commit>:refs/heads/release/<community>
```

Give the full current commit in the lease. If the push is refused, someone else released: stop and look.

## What counts as proof

| Claim | Proof |
| --- | --- |
| Change prepared | The commit, and the checks that ran on it |
| Merged | GitHub shows the merge commit on `main` |
| Released | `git ls-remote` shows the release branch at that commit |
| Live | The `/about/` page of a community site, or the front page of food-help.ca, links to `/tree/<that commit>`, and a changed listing reads correctly |
| Copied to Airtable | The Listings row's source hash matches the published record |

`npm run verify` is the fuller check of live files, headers and offline use. It needs the report from a local production build of the same commit, which the release command makes. It expects a site open to search engines, so it fails for Brockville while indexing is off. When opening the site by hand, an installed copy can keep showing the previous version: use a private window, or accept the update. If the site cannot be reached from where you are, say it was not confirmed.

## When something is wrong

- **Wrong information is live.** Correct it and release. If the right answer is unknown, mark the schedule unconfirmed or the service temporarily unavailable; do not guess. Copies already downloaded cannot be recalled.
- **A release broke a site.** Reactivate the previous deployment in Cloudflare Pages, then revert the change on `main` and release that. A release branch cannot go back to an older commit. See [rollback](deployment.md#rollback).
- **A release branch is missing.** The site is still up. Recover the live commit from the site's `/about/` page or the host's deployment list before recreating the branch.
- **Airtable or automation is down.** The sites are unaffected. Work from `resources.json` and `REVIEW.md`.
- **The repository or host account is lost.** Any clone has the full source and data. Any static host that can set headers can serve `dist/<community>/`; see [hosting options](deployment.md#hosting-options). The domain, DNS and email routing need the operator's account.
