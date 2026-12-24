# Outside services

The directories need only a static host and a domain. Everything else here supports the people running them. No secret belongs in this repository, and nothing in it reads one.

| Service | Used for | If it is unavailable | Access |
| --- | --- | --- | --- |
| GitHub | Source, review, checks | Work from any clone | Repository owner |
| Cloudflare Pages and DNS | Hosting, domain, email routing | Existing builds normally stay up; any suitable static host can replace it | Operator account. See the [hosting map](deployment.md#hosting-map) |
| Analytics collector | Anonymous event counts, where a site enables it | Nothing visible; events are dropped, never queued | Separate project; endpoints are in each `site.json` |
| Airtable, "Lighthouse Operations" | Organizational planning, approvals, corrections, a copy of listings | Sites unaffected | Operator account |
| Search Console | Search indexing reports | Sites unaffected | Operator account |

No AI provider is a dependency. `AGENTS.md` holds the instructions; `CLAUDE.md` only points to it, and any other tool's file should do the same.

**Lighthouse** names two things. *Lighthouse* is True Good Craft's separate monitoring project: it runs the analytics collector and is the intended independent observer of live sites. No observer verdict reaches this repository, so a person checks each release. *Lighthouse Operations* is the Airtable base below.

## Environment variables

None is needed for development. There is no `.env.example` because the tools do not load `.env` files.

| Variable | Set by | Purpose |
| --- | --- | --- |
| `CF_PAGES_COMMIT_SHA` | Cloudflare Pages | Source revision for a production build |
| `FOOD_HELP_SOURCE_REVISION` | Operator, on another host | The same |
| `FOOD_HELP_VERIFY_ALIASES` | Operator, optional | Host aliases to check in `npm run verify` |
| `FOOD_HELP_CHECK_BASE`, `FOOD_HELP_CHECK_HEAD` | GitHub workflow | Which communities to check |
| `FOOD_HELP_TEST_*`, `FOOD_HELP_PORT`, `FOOD_HELP_PREVIEW_ROOT` | Test scripts | Internal; do not set by hand |

## Airtable

True Good Craft plans and governs its projects in an Airtable base named **Lighthouse Operations**. Find it by name through an authorized account; its ID, record links and people are deliberately not published here. Another operator does not need it.

| Question | Authority |
| --- | --- |
| What does a listing say? | `resources.json` here |
| Is work scheduled, assigned or authorized? | Airtable |
| How is a Food Help job done, and what is accepted? | `operations/` here |
| Is a change merged? | GitHub |
| Is it live? | The site itself |

| Table | Meaning for Food Help |
| --- | --- |
| Projects | Food Help's entry and current authority |
| Standing Orders | Recurring work, such as SO-001 |
| Authorizations | Permission to run a standing order. A requested one grants nothing |
| Tasks | Assigned work. For SO-001 the task is also the execution record |
| Operations Runs | Not used for ordinary scheduled work |
| Agent Rules, Agents | Organization-wide rules and who may act |
| Listings | Read-only copy of published listings |
| Updates | Proposed listing corrections and their approval |
| Communities, Communications, Agent Activity, Agent Log | Supporting records |

### The listings copy

A scheduled job in the operator's private repository reads each site's `/data/v1/resources.json` and refreshes Listings, one way. Each row is keyed by community and resource ID. It carries a SHA-256 fingerprint of the listing and its organization, written as JSON with sorted keys and no spaces. `listingHash` in `operations/lib.ts` produces the same value, so a proposal can be tied to the exact version it was based on. The job refuses a feed that would drop more than a quarter of the listings. Never correct a listing in this table; the next refresh overwrites it.

### Updates

One row per field. Status moves New → Ready → Approved → In PR → Applied, or to Rejected. Only the operator sets Approved. Each row holds the field path, current and proposed values, exact source words, the source and the listing fingerprint at the time. If the fingerprint no longer matches, check the proposal again. Rows released together share a package ID, `<community>-<date>`.

### Differences seen on 2026-12-24

Recorded from a read-only check. Nothing in Airtable was changed.

- SO-001 is paused in Investigation mode, with no due date. One grant is requested and none is in force. No run exists.
- The job expects some values it does not find yet: [what a grant and order must hold](../operations/scheduled-agent.md#what-the-steps-enforce).
- The rules for delegated dispatch, execution, authorization checks and publication boundaries are active. They still require the operator's separate approval of facts, merging and release.
- Listings now carry Last Investigation, Investigation Outcome and Next Investigation, set by whoever investigates. The daily refresh does not touch them. Review dates in `resources.json` record something else: when the public listing was last reviewed.
- Some Kingston listings are held for an answer or already assigned. The reasons stay in Airtable.
- One table description names a planning file that no longer exists. The Updates description above replaces it for Food Help.
- Some organization documents still use the base's former name and an older account of how the project homepage is published. [Deployment](deployment.md#hosting-map) is current.
