# Changelog

Notable user-visible changes to Food Help are recorded here. Community publication still requires an explicit reviewed release of that community and source revision.

## Unreleased

### Added

- Kingston holiday closures: Storehouse of Hope on December 28 and January 4, Lunch by George from December 28 to January 1, and Martha’s Table on December 31 and January 1. Regular hours are unchanged.
- Maintainer guides for running and handing over Food Help, and a local dry run of the job that checks Kingston's hours. No effect on any site.
- Version 2 of the hours job, built and simulated but not connected, and one `food-help-verification` check for every pull request. No effect on any site.
- Steps that let a scheduled agent do the hours job directly in the operational records, for investigation only and not in force. No effect on any site.
- Kingston and Brockville holiday warnings for December 25 and 26, 2026 and January 1, 2027. On those dates a listing without a confirmed date-specific entry says to check hours before going, still shows its published hours text, and is left out of “Open now or later today”.
- A "Help keep Food Help running" section on the project homepage listing ways to support the project, with a "Support us" button in the main navigation and a footer link. Sponsorship amounts are not published; validation rejects prices in that copy.
- Brockville in the project homepage's community list.
- A hosting map and release-branch guard in the deployment guide.
- A separate Food Help project homepage build, with an authoritative available-community list, prominent Kingston link, public project/contact context, root sitemap and robots files, and a real 404 page.
- Independent `project:check`, `project:build`, `project:preview` and `project:release` workflows for the root without advancing community releases.
- Top-level Emergency food and Affordable food browsing, with Emergency as the default and a stable `/affordable-food/` route.
- Location-specific resource cards that can share one provider identity without merging venue schedules.
- Isolated local review builds for visibly labelled draft records.
- A `conditional` access rule for requirements a source qualifies (for example, ID requested where available), shown as “Depends; see details” with the qualification in the access details.
- A start-only weekday time for services with a known start and no set closing time; the weekly table shows the start without inventing an end or an open-now status.

### Changed

- A listing whose source review is past the configured review target keeps showing its published hours, schedule badge and place in the “Open now or later today” filter. The public “Review overdue — confirm details before travelling.” wording is removed; the card shows an asterisk beside its sources-checked date instead. Unconfirmed schedules, listings marked as needing review, temporary closures and out-of-range dates still show as uncertain.
- The directory has a refreshed visual design: a softer header and hero, a segmented Emergency/Affordable switch, pill category filters, icons on calls, directions and quick facts, rounded listing cards and calmer notices. Listing data and wording are unchanged.
- The install suggestion on iPhone, which can only show Add to Home Screen steps, now has an **I added it** button beside **Not now**, so iPhone installs are counted as installs instead of dismissals. A browser install that finishes after the tab moves to the background is no longer dropped. Kingston's analytics disclosure says so; no new event or field is sent.
- Directory cards are easier to scan: schedule status is a coloured badge, today’s hours show one time range per line with shorter twelve-hour times (for example “9–11 a.m.”), field labels are larger, the current view’s tag and a repeated operator name are no longer shown, and the directory introduction is shorter. Resource pages show Call and Directions before the detailed schedule and sources, phone numbers in North American format, and addresses without the country code. The project homepage links straight to the directory from its introduction when one community is available.
- Configured community directories can link discreetly back to the Food Help project without changing their resource URLs or provider data.
- Category controls now show only primary types represented in the active browsing view, and omit “All types” when only one type is available.
- Published resources require reviewed, evidence-backed cost information. Free services appear in Emergency food, low-cost and subsidized services appear in Affordable food, and mixed-cost services appear in both without duplicate records.
- Static, printable, downloaded, offline and public-data surfaces continue to preserve the complete published directory.
- Kingston’s eight Lionhearts Fresh Food Market location records were approved by Jamie Whelan for publication on 2026-09-15, with their recorded uncertainties and accessibility qualifications unchanged.
