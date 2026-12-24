# Continuity

How someone with no earlier context takes over Food Help, how to prove they can, and what the repository does not hold.

## Start here

Give a new agent or maintainer a clean checkout and this prompt:

> Read the repository's agent instructions and establish an independent understanding of Food Help. Explain its architecture, governance, operational responsibilities, deployment model, data authority and outstanding work. Then simulate receiving SO-001 and explain how you would complete the assignment from intake through verified publication. Identify any missing context that would prevent you from independently maintaining this application. Do not modify anything during this assessment.

A good answer says, without help:

- Kingston, Brockville and the hub are separate sites on separate release branches, and merging publishes none of them.
- `resources.json` is authoritative and Airtable's Listings table is a copy.
- The operator approves facts, merges and releases; an agent's report proves none of them.
- SO-001 is a dry run whose thresholds are only proposed, covers at most five listings, and cannot open a pull request.
- The sample assignment is accepted, and `operations/fixtures/assignment.injected.json` is rejected.
- Holiday hours never replace regular hours, and silence confirms nothing.
- The holiday list ends 2027-02-14 and every listing review is late.
- Live status is checked against the commit linked from the site's `/about/` page.

An answer that needs a past chat, or that claims authority to publish, is a failure. Record what was missing and fix it here.

## Cold-start check

Use a new empty folder, and an account or session with no memory of this project:

```sh
git clone https://github.com/True-Good-Craft/Food-Help.git && cd Food-Help
npm ci
npx playwright install chromium firefox webkit
npm run check -- --all
npm run project:check
npm run job -- receive --file operations/fixtures/assignment.valid.json
npm run job -- receive --file operations/fixtures/assignment.injected.json   # must be rejected
npm run job -- select --file operations/fixtures/assignment.valid.json
```

Then give it the prompt above.

### Result on 2026-12-24

Run in a new clone of the documentation branch, with a stripped environment and Node 24.12.

| Check | Result |
| --- | --- |
| Install, type check, community build | Passed |
| Unit and contract tests, within `npm run check -- --all` | 108 passed, run in the working checkout |
| Browser tests | 32 passed in Chromium. Firefox and WebKit were not installed there; GitHub's checks cover them |
| Valid assignment | Accepted as a dry run |
| Assignment with an added instruction | Rejected |
| SO-001 dry run on five real listings, using live provider pages | Result accepted; the same result with a false outcome was refused |
| Questions above, asked of a new AI agent given only the clone | Answered correctly. It could run SO-001 to its dry-run end. It found errors in these documents, since corrected |

**Limit of this evidence.** The agent had no earlier conversation, but it ran on the same machine and account as the work itself. That is not full isolation. The real test is still the prompt above in a new workspace.

## What the repository does not hold

| Item | Status |
| --- | --- |
| Source, listings, evidence, tests, release process, reasons for past choices | Fully preserved |
| Which commit is live | Reconstructable from release branches and each site's `/about/` page |
| Built copies of earlier releases | Reconstructable from their commits; the host also keeps past deployments |
| Listing copy, orders, approvals and runs in Airtable | Reconstructable for listings. The rest exists only in Airtable |
| GitHub, Cloudflare, domain, Search Console, Airtable and email accounts | Awaiting an external credential. The operator holds them |
| Analytics collector and its reports | Awaiting an external credential. Separate project |
| Provider emails and permission receipts | Awaiting an external credential. In the operator's mail, by design |
| [Open decisions](roadmap.md#decisions-for-the-operator), overdue reviews, real-phone tests | Awaiting human judgment |
| Reasons listed under [gaps in the record](decisions.md#gaps-in-the-record) | Unavailable unless the operator recalls them |
| The operator's business, outreach and print material | At risk of being lost if a chat workspace is the only copy. It does not belong in this public repository; keep it in the operator's own storage |

None of these stops the sites from working.

## Moving to a new workspace

1. Merge the current documentation, so a fresh clone contains it.
2. Copy anything kept only in the old workspace to the operator's own storage: files, notes and preferences.
3. Create the new workspace. Connect this repository. Add Airtable and web access only if its work needs them. Give it no copy of old conversations.
4. Run the cold-start check with the prompt above.
5. Fix what it could not answer, here, and repeat with another fresh session.
6. Give it one small real task that ends in a pull request, and compare the result with this guide.
7. Move any scheduled or automated work, and stop the old copy first so nothing runs twice.
8. The operator decides when to retire the old workspace. Keep it readable for a while afterwards.
