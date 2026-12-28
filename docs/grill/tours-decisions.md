# Grill-with-docs · tours · decisions log

Rules of the session: one clickable question at a time; every recommended answer recorded here when confirmed.
Glossary terms live in `CONTEXT.md` (Tours section). ADRs (only if hard to reverse + surprising + real trade-off) go to `docs/adr/`.

## Status

| # | Question | Answer |
|---|----------|--------|
| Q1 | Scope: display both + book/quote only | **YES** — display both (rentals + tours) on the shop page with a book/quote action; NOT a booking engine, NOT a tour-only marketplace, NOT inventory management |
| Q2 | Vocabulary: Tour / Tour Price / Tour Lead / Shop Type | **YES** — written into `CONTEXT.md` (Tours section) |
| Q3 | Shop Type: derived in code vs stored column | **DERIVED IN CODE** — no stored column; computed on read from fleet + active Tours
| Q4 | Inactive shops visibility | **KEEP ACTIVE-ONLY** — only active shops are public; reactivating the 7 tour shops stays a separate data task
| Q5 | Default Tour Booking Mode | **REQUEST FORM DEFAULT** — outbound link when the shop has its own tour page; contact-only fallback
| Q6 | Where a Tour Lead goes in v1 | **ADMIN INBOX FIRST** — stored in `tour_leads`, admin notified, Mick forwards to the shop; no shop email field yet
| Q7 | Tour price display | **YES — verbatim, like Rental Offers (ADR 0010)**; card shows lowest rental-included price + unit; ladder on detail page; no currency conversion
| Q8 | Display gate for incomplete tours | **HIDE INCOMPLETE** — only complete tours (name + duration + price or explicit price-on-request) render; backfill is a separate task
| Q9 | Schema: new tours tables vs extend flat table | **NEW TABLES** — `tours` + `tour_prices` + `tour_extras`, migrate the 315 rows
| Q10 | Where you see Tour Leads | **ADMIN PAGE + DISCORD PING**
| Q11 | Shop page layout | **TAB SWITCHER** — `Motorcycles 52 | Tours 9`, state in URL; default tab = Motorcycles when fleet > 0, else Tours
| Q12 | v1 write path: admin only vs agent proposals | **ADMIN EDITOR + AGENT PROPOSALS BOTH IN v1** — tours added to change proposals (`entity_type='tour'`) and the admin editor
| Q13 | Tour Lead form fields | **DATE + RIDERS + NAME + EMAIL REQUIRED**; phone/message optional
| Q14 | Record an ADR for Tour as a separate entity | **YES** — `docs/adr/0023-tours-separate-entity-verbatim-tour-prices.md`

Frontier empty as of Q14. Session closed; aligned with Mick at synthesis.
