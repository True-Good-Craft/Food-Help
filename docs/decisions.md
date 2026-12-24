# Decisions

Why Food Help is the way it is, including what was turned down. Add an entry when a choice would otherwise have to be argued again. Pull request numbers refer to this repository. Dates are 2026.

Entries marked † describe a design whose reason was not recorded when it was made. The reason given is a later reading of the design, written on 2026-12-24, and may be corrected by the operator.

## Purpose and shape

**Food first, plainly.** The site exists so someone who needs food can find it quickly, from any phone, without signing up. Kingston was the first community and Brockville the second, added without any change to shared code.

**Static, with no accounts or backend.†** A directory must be cheap to run, work offline, and ask nothing of a person in need. A database and user accounts would add cost, risk and a privacy burden without helping anyone find a meal.

**One source, one folder per community (PR 1, September).** Kingston once had its own branch. Shared improvements existed only there, so its history was brought into `main` and local content moved to `deployments/`. Two tags preserve the Kingston state before and after; the old `kingston` branch itself no longer exists on GitHub.

**Release branches are pointers.** Each site's host follows `release/<name>`. Merging never publishes. On September 29 the operator turned down extra release automation and branch syncing in favour of explicit steps that are hard to get wrong.

**The hub is separate (PR 5).†** food-help.ca only links to directories. It holds no listings, so facts never live in two places. It has its own stylesheet, so design changes to directories do not reach it.

**The host must not alter files (PR 6).** Offline installation checks exact bytes, so host rewriting breaks it.

## Listings

**The repository is authoritative; Airtable is a copy (October).†** Facts need review, history and validation, which Git gives. Airtable is better for planning and approval. A table never edits the live site directly, because that would bypass review.

**Emergency and Affordable come from cost (PR 3).** The two views are derived from each listing's cost. Mixed listings appear in both without being duplicated.

**No known cost, no publication.** Someone may travel on the strength of a listing. Leads turned down on this or related grounds include a church café with no cost source, an agency-facing program with no public food point, and a student food box without confirmed public eligibility.

**One listing per place.** A provider with several venues is one organization with several listings, so addresses and hours never merge.

**"Conditional" and start-only times (PR 11).** Sources often say "ID if you have it" or "from 1 p.m. until it's gone". Forcing these into yes/no or a made-up closing time would mislead.

**Temporary changes are dated exceptions (PR 11, PR 19).** One market's autumn hours and one provider's Christmas closure were recorded as exceptions, leaving regular hours alone. The closure was first a notice only, because the provider had not named the programs. The schedules changed after the operator approved it.

**Brockville started from public sources (PR 13).** It launched the way Kingston first did, with sourced but unconfirmed listings, marked so. Provider replies then corrected them (PRs 18, 19).

**A provider's plain confirmation is enough (September 30).** Asking again for finer detail slows publication and burdens providers. Record what remains unknown.

## What visitors see

**Published times always show (PR 26, November).** The public page used to say a review was overdue. The operator removed it: visitors need the times, and a late review is a message for the maintainer. An asterisk by the checked date is all that remains. No private alert replaced it, which is a known gap.

**Dated markets show only their dates (PR 28).** A season note had been appearing as if it were today's hours. Listed dates now mean only those dates, other days say "No service today", and the card gives the next opening. The phrase "not live availability" was dropped from the page because it cluttered every card without helping. The principle still holds: a schedule is what was published, not proof that a door is open.

**Public holidays show "check hours" (PR 29, December).** Before this, listings with no holiday entry appeared open on Christmas Day. Hiding them, or marking them closed, was rejected: neither is known. The warning keeps the published times visible. It has an end date, after which schedules read as uncertain, so the list must be extended.

**The corrections address is visible text (PRs 7, 9, 27).** A mail link does nothing on a computer with no mail program. The hub also offers webmail links.

**No prices for sponsorship on the site (PR 22).** The operator prefers to discuss them directly. Validation rejects them on the hub.

**One look for every community (PRs 12, 25).** Appearance is shared code, so an improvement reaches every directory at its next release.

## Privacy and measurement

**No visitor identifier (PR 15).** A per-visit token was built, then removed entirely on the operator's decision, with no dormant code left behind. Use is read from broad signals instead: scans of the printed code, then opened listings, directions and installs.

**Counts only, set per community (PRs 14, 16, 17).** Kingston sends a few extra product counts. Brockville sends only six basic ones. Counts are page loads and actions, not people.

**"Did this help?" (PR 20).** Kingston asks one question, takes one answer per page load and never records which listing. The collector had to accept the new event before the site was released.

**Counting iPhone installs (PR 21).** iPhones give no install signal, so the visitor can say they added it. The number is an undercount by design.

## Operations

**Rules live here, scheduling lives in Airtable (December 24).** The operator wanted the application to be maintainable by any person or AI tool from the repository alone. Airtable says whether work is due and allowed. This repository says how it is done and what it will accept. Neither can stand in for the other.

**The first job is a dry run.** SO-001 checks hours and proposes. It cannot open a pull request, publish or run by itself. Its message contract has no live mode, so turning it on takes a deliberate, reviewed change.

**Code decides, the worker reports (December 24).** The operator wants routine corrections published without waiting, and only exceptions brought to a person. So in the design for automatic publishing the AI worker gets no credential and cannot approve anything. Fixed rules decide, the service reads each page again itself, and GitHub works the change out a second time from its record. A smaller share of automatic changes was accepted in return for never guessing. Rejected: letting a worker open pull requests, trusting its quotations, and running unattended under the operator's own GitHub account, which can bypass protections.

**The scheduled agent works directly (December 24).** The operator replaced the planned private service, dispatcher and receiver with what already exists: an agent's own schedule, Airtable and this repository. One dispatcher creates a task, one agent claims it and writes the results, and the task is the record. This is cheaper and has fewer parts to lose. The costs were accepted with it: a claim is a collision check rather than a lock, so only one schedule may run; the agent's own reading of a page is the evidence; and it uses shared accounts, so a credential proves nothing about permission. That is why only private investigation works this way, every step rereads the grant, and anything unclear stops for a person. The service code stays as a simulation.

**Each listing is cleared by name.** Automatic change starts with an empty list, because data rights and the reliability of each provider's page differ.

## Gaps in the record

- Entries marked †.
- The reason for the first September 4 choice of Kingston listings was not recorded.
- The reason Brockville is kept out of search engines after launch was not recorded beyond "until the operator enables it".
- Actual phone installation and offline tests have no recorded results.
