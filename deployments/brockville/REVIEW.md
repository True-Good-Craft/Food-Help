# Brockville editorial maintenance

This is an operator checklist, not a replacement dataset. Authoritative provider facts, evidence and verification dates remain in `resources.json`; site policy remains in `site.json`.

**Review owner:** Jamie Whelan, for True Good Craft. The public correction address is the address in `site.json`. Review sources sooner when a correction, closure or changed schedule is reported. Automation can flag a due review; it cannot approve a provider fact.

All records were first reviewed on **2026-10-08** as a scraped MVP from public sources, and a record stays `partially_confirmed` until its provider confirms directly. On 2026-10-13 the Brockville and Area Food Bank and The Salvation Army Brockville confirmations (both by email on 2026-10-09) were applied, and on 2026-10-15 the Salvation Army's October 13 dates for Messy Church and the Good Food Box. The next 30-day review target is **2026-11-07** for records last reviewed on 2026-10-08, **2026-11-12** for those reviewed on 2026-10-13, and **2026-11-14** for those reviewed on 2026-10-15. The church meal dates come from the FoodcoreLGL September–December 2026 Brockville calendar; when the January–April 2027 edition appears, replace the dated schedules and re-check.

| Resource ID | Current review state | Next review by |
| --- | --- | --- |
| `brockville-and-area-food-bank` | Confirmed by the provider 2026-10-09: Mon–Fri 10 a.m.–2:45 p.m., no appointments, ID for the whole family plus mail showing the address, no proof of income. Home delivery and the once-a-month supply limit still rest on the provider site and southeasthealthline | 2026-11-12 |
| `salvation-army-food-bank` | Provider confirmed the listing is correct on 2026-10-09 (Mon–Fri 9 a.m.–4 p.m. by appointment) | 2026-11-12 |
| `salvation-army-sandwich-program` | Provider confirmed the listing is correct on 2026-10-09 | 2026-11-12 |
| `salvation-army-kids-club` | Closed: the provider said on 2026-10-09 the Kids Club program no longer runs | — |
| `salvation-army-messy-church` | Confirmed by the provider (emails 2026-10-09 and 2026-10-13): free monthly family evening with a hot meal, registration through the Facebook page, at 175 First Avenue 5–7 p.m. on November 20 and December 11, 2026. Ask for the 2027 dates before December 11 | 2026-11-14 |
| `salvation-army-good-food-box` | Provider emails 2026-10-09 and 2026-10-13: monthly box, $15, ordering and pickup locations; November and December order deadlines and pickup dates. Pickup times unknown; ask for the 2027 dates before December 8 | 2026-11-14 |
| `loaves-and-fishes` | Three agreeing sources for 11:30 a.m.–1 p.m.; Wall Street page's 1–3 p.m. treated as outdated | 2026-11-07 |
| `wall-street-friday-breakfast` | Provider page plus FoodcoreLGL calendar agree | 2026-11-07 |
| `wall-street-sunday-supper` | Provider page plus FoodcoreLGL calendar agree; dates listed through December 13, 2026 | 2026-11-07 |
| `brockville-wesleyan-sunday-supper` | Calendar controls dine-in-or-pick-up and 613-342-4566; Wall Street page's take-out-only wording and 613-498-7729 (The Pier Church's number) recorded as conflicts | 2026-11-07 |
| `st-lawrence-sunday-dinner` | Calendar and Wall Street page agree on 3:30–5:30 p.m.; an EEC page's 3–5 p.m. unresolved | 2026-11-07 |
| `first-presbyterian-sunday-supper` | Calendar controls phone 613-345-5014; Wall Street page prints the Salvation Army's number by mistake | 2026-11-07 |
| `bread-and-blessing` | Calendar plus provider Facebook page; summer pause (July–August) from local event listings | 2026-11-07 |

## Known conflicts kept visible in the data

- **Loaves and Fishes hours:** 11:30 a.m.–1 p.m. (FoodcoreLGL Sept–Dec 2026 calendar, southeasthealthline updated 2026-09-09, Brockville Daily) vs 1–3 p.m. (Wall Street United page). Published as 11:30–1:00.
- **Brockville Wesleyan supper:** dine in or pick up with delivery by prior arrangement and phone 613-342-4566 (calendar) vs take-out only and 613-498-7729 (Wall Street page; that number belongs to The Pier Church). Published per the calendar.
- **First Presbyterian phone:** 613-345-5014 (calendar, matches tourism listings) vs 613-342-5211 on the Wall Street page (the Salvation Army's number). Published as 613-345-5014.
- **Food bank service area:** referral listings name Brockville, Front of Yonge, Elizabethtown and Augusta; a March 2026 report names Brockville, Lyn, Mallorytown and North Augusta. Kept general.
- **Food bank hours fragment:** southeasthealthline shows "Open the 2nd & 4th Monday of the Month" alongside weekday hours; the provider's own site controls.

## Leads not yet listed (do not publish without reviewed evidence)

- **Brockville Wesleyan community breakfast** (southeasthealthline community meals list) and **St. John's United monthly breakfast** (EEC page, "call for dates"): not in the current FoodcoreLGL calendar; confirm before listing.
- **The Pier Church / 3M Harvest Lunch** at 806 Chelsea St: an after-school program for RNJ students (grades 7–12), not a public meal; an older EEC listing describes a weekday public lunch that could not be confirmed.
- **School nutrition programs** (Upper Canada DSB, CDSBEO): no reviewed public contacts yet.
- **Mona's Meals** (Loaves and Fishes take-home meals, per a 2024 community foundation post): current status unknown.
- **Brockville Cooperative Care Centre** (1804 County Road 2): closed in late 2025 despite older resource pages; do not list.

## Source notes

- The FoodcoreLGL Brockville calendar (`https://www.foodcorelgl.ca/_resources/calendars/Food_Calendar_Brockville.pdf`) was the September–December 2026 edition when checked on 2026-10-08. It is the backbone source for the church meals and Bread and Blessing; FoodcoreLGL has since handed the calendar's production to Food Banks United, which agreed by email on 2026-10-14 to be credited as a source (credit line in `site.json` `data_rights`). Food Banks United collects program changes through its own changes form and releases calendars three times a year (January, May and September), so expect the next edition in January 2027.
- The first 11 listings have coordinates for their eight venues, matched by exact civic address to the City of Brockville GIS public [Brockville Civic Address layer](https://brockgis.brockville.com/arcgis/rest/services/PublicOnly/Addresses/FeatureServer/0). Each resource includes a record-specific source URL and a 2026-10-08 check date. The layer metadata lists its last update as July 13, 2017; the live records were checked against the reviewed service addresses. These are approximate civic-address points for straight-line distance sorting, not verified service entrances, unit entrances or the school cafeteria entrance. Re-check the address point whenever a venue changes; provider-confirmation states remain unchanged.
- Analytics sends the six basic counts only. No search indexing until the operator enables it.
- Private correspondence and permission receipts belong outside this public repository. Public evidence notes should describe the finding without exposing private contact details. See [maintenance](../../docs/maintenance.md) for edit/check/release steps.

## Holiday warnings

`site.json` `jurisdiction` lists the Ontario public holidays reviewed through **2027-02-14** (December 25 and 26, 2026 and January 1, 2027). The next one is Family Day, February 15, 2027. After the coverage date nearly every weekly and dated schedule shows as uncertain, so review and extend the list **before 2027-02-14**. A warning is not a closure: add a confirmed date exception when a provider states its holiday hours.
