# Status and open work

As of 2026-12-24. Update this when an item closes; move the reasoning to [decisions](decisions.md).

## Live

| Site | Release branch | Search engines | Analytics |
| --- | --- | --- | --- |
| kingston.food-help.ca | `release/kingston` | Allowed | On, extra product counts |
| brockville.food-help.ca | `release/brockville` | Blocked | On, six basic counts |
| food-help.ca | `release/project` | Allowed | None |

On 2026-12-24 both communities were released at `058e9ed` (PR 29, holiday warnings) and their live pages showed that commit. The hub was at `c6be062`. See the current commits with `git ls-remote origin 'refs/heads/release/*'`.

## Needs attention

- **Holiday list ends 2027-02-14.** Family Day is February 15. Without an update, nearly every weekly and dated schedule on both sites reads as uncertain from that day. Start-only times, such as one Kingston food stall, do not: they would still show as later today.
- **Every listing is past its 30-day review.** The oldest were last reviewed on September 4.
- **Ended seasons.** Two Kingston markets (St. Lawrence College, December 3; W.J. Henderson, December 11) and Brockville's dated meals (the last is December 27) have no dates for 2027. Ended ones read as "check hours". Two Brockville programs need 2027 dates from their provider.
- **Unresolved listing questions** are in each community's `REVIEW.md`.

## Known limits

- Nobody is told when a review is late or the holiday list is about to end.
- GitHub requires a pull request and a passing, up-to-date `food-help-verification` on `main`.
- Release branches cannot be deleted or moved backwards, and only the operator can move them. See [rollback](deployment.md#rollback).
- Real-phone installation has not been recorded as tested.
- The hub's browser tests are not part of the GitHub checks, which run community checks only.
- The [data rights review](licensing.md#real-community-data) covers only the first eight Kingston listings. Later Kingston listings and Brockville have source attribution but no recorded rights review.
- `npm run verify` cannot pass for a site closed to search engines, which is Brockville today.
- Some Kingston facts, including the Lionhearts phone number, are repeated in `tests/unit/`. An approved change to one needs the test changed too.
- `npm test` alone fails in a fresh checkout because it reads files that only `npm run check` builds. Use `check`, or the quick unit tests.
- English only.
- The HSDS mapping is documented, not built.

## Decisions for the operator

1. **Holidays.** Add the rest of 2027's Ontario public holidays to both sites?
2. **Scheduled hours checks.** SO-001 can be worked directly by [a scheduled agent](../operations/scheduled-agent.md), for investigation only. It waits for a supervised first run and the operator's grant. Before anything automatic may publish: amend the Airtable rules that require separate approval of each fact, merge and release; decide what the site says, since its methodology page says resources are published only after operator review; and finish the data rights review for each cleared listing.
3. **Brockville in search engines:** allow it?
4. **A stand-in.** Nobody is named to approve or release if the operator is unavailable.

Settled on 2026-12-24, but not yet in effect because nothing here runs SO-001:

- Five listings a day at 06:00 Toronto time. Look 14 days ahead for holidays and ending seasons. Recheck confirmed listings after 30 days and follow up unsettled ones within 7.
- Airtable keeps each listing's last investigation and next date, so an unsettled listing no longer stays first in line. Listings that are held, assigned or awaiting a proposal are left out.

## Later, if wanted

To let more hours checks settle without a person, smallest first: give each location its own provider page as evidence where one exists; stop repeating hours in listing descriptions; turn schedules written only as text into structured ones; record a rights decision per listing. Each is an ordinary listing change with its own approval. None loosens a rule.

Not started, and not commitments: a private reminder for late reviews; another community; other directory types on the same software.
