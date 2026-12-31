# Koichao v0.8.0 — Second-pass UX and reliability

## Changes and confirmed defects

### P0 — Correctness

- **Camera-specific schedule:** the date shortcut previously rebuilt a calendar query without the selected camera. Calendar, stock and availability actions now carry validated explicit filter state (stable camera IDs, date range, status, payment status, search, sort and page where applicable). Changing one filter resets page only. Active filters are visible; removing them is explicit. Custom date pickers carry their context and a staff/chat-bound nonce for the end date.
- **Payment semantics:** a missing Amount Paid is not zero and a stale Notion select is not accounting evidence. A shared domain function derives unknown, explicit unpaid, partial, paid, overpaid and exceptional states; balances and revenue are based on recorded numbers only. New bookings leave unknown payment metadata null. Existing business records are not migrated or reclassified in place.
- **Selected payment workflow:** show booking/customer/camera, agreed price, prior payment and outstanding; display only valid additional, cumulative or full-payment actions. Confirm the previous/new recorded totals and outstanding. Never infer a first payment, perform a transfer or silently adjust a price.
- **Handover / return:** use staff-facing ส่งมอบกล้อง / รับคืนกล้อง consistently, with old command aliases still working. Ineligible future/invalid bookings lead to detail and correction; eligible handovers and returns lead to reviewed transitions. Final checks use real current custody, stock, dates and booking status.
- **Data integrity:** per-staff/chat sessions and durable one-time tokens are preserved; a single serialized executor uses a fresh authoritative read before commits. Duplicate, stale and uncertain outcomes do not automatically retry writes.

### P1 — Coherent workflows

- Six-section persistent Flex menu, secondary price/store/help navigation, contextual action cards and explicit draft resume. Read contexts are independent of the active booking or mutation; unrelated group chatter and other staff do not complete a draft. Starting a replacement when an existing operation is pending requires deliberate cancellation.
- Direct private-chat operational questions are recognized locally; group invocation is through an explicit command, bot mention, recognized reply to your own bot message or suitable active workflow input. Normal deterministic requests and button actions do not call the model.
- Availability → verified quote → booking retains camera, dates, duration and estimate, and rechecks the latest conflicts. Direct dated quotes also check availability: conflicting quotes offer changing dates/cameras rather than creation.
- Partial booking drafts offer contextual method, calendar, price and camera choices, retain known fields, show optional information distinctly, preserve independently agreed price and invalidate stale choices. Confirmations distinguish calculated estimates from agreed totals.
- Selected booking edits show changed fields, old/new dates and duration, old/new estimated price and unchanged negotiated price unless explicitly edited.

### P2 — Operational visibility

- Work dashboard displays compact counts, overdue/due/upcoming operations, separate broader payment and logistics attention, deduplication and view-all actions. Unknown time and money remain explicit.
- Camera details separate physical inventory status from date-specific availability, show upcoming booking and estimated availability where supported, and provide related operations.
- Flex design shares consistent spacing, status color semantics, localized dates, actionable headings, primary confirm buttons, secondary navigation and compact error/empty/recovery states.

## Workflow acceptance matrix

The following is **mocked end-to-end / deterministic regression** evidence, using fictional records and the same handlers as production. It is not a claim of real LINE device testing.

| Spec test | Implemented | Evidence |
| --- | --- | --- |
| A Availability → quote → booking | Yes | read-workflows availability-to-quote conflict/recheck; operations real postback seeding, correction and duplicate confirmation; booking-flow missing-field choices |
| B Camera-specific schedule | Yes | read-workflows composition test clicks 30 days, page, status, payment, custom range, search, details/back and explicit clear; retains camera filters |
| C Booking edit | Yes | amendment-intent tests; mutation-workflow review and repricing; operations real postback edit, conflict and stale-data checks; unchanged quote preserved |
| D Payments | Yes | rental-domain amount truth tests; mutation-workflows modes, missing/zero/full/partial/overpaid, contextual prompts; operations complete lifecycle, duplicate/cancel and resumed payment confirmations |
| E Handover and return | Yes | mutation/operation-executor eligible and blocked transitions, future and late dates, custody, returned and cancelled records; actual timestamp persistence in mocked Notion |
| F Daily dashboard | Yes | read-workflows task scope, dates, availability, payment attention; operation-cards empty and priority layouts, deduplicated actions and view-all |
| G Multiple staff | Yes | bot concurrent webhooks; scope isolation; operations two simultaneous group drafts and conflicting reservations, unrelated chatter, cross-staff stale choices and explicit resume |
| H Natural-language entry | Yes | business-query local-only exact requests; operations direct private quote/availability, ignored group discussion, verified self-mention and quote handling; explicit mutations still require confirmation |
| I Dates/timezone | Yes | booking-dates/booking-intake dates, Buddhist and Gregorian years, Thai/English abbreviations, cross-month/year, relative weekdays, ambiguous years, Bangkok midnight, handover dates |
| J Failure recovery | Yes | booking intake provider failure, local fallback and partial context; operation-executor definite vs uncertain/reconciled failures, retry guard; durable recovery tests, repeated signed webhook, expired/stale buttons |
| Visual mobile/desktop interaction | Partially verified | 22 fictional Flex schema fixtures; local layout inspection at representative mobile widths, including long fields. Native LINE app rendering and group gesture behavior need a real-device check. |

**Local automated result:** `npm test` passed 245/245. The suite includes mocked signed-HTTP entry points, in-memory and durable state, simulated Notion requests and changes, synthetic model replies, and LINE payload structure. Separate live read-only validation scripts can check the provider interfaces without sending messages or writing customer data: `npm run smoke:read`, `npm run smoke:ai`, `npm run smoke:ux-cards`. The AI smoke records actual model-call counts, not a heuristic based on local fallback.

## Representative UX examples (fictional)

| Before | After |
| --- | --- |
| Wake word → twelve equal quick replies | Six persistent menu groups, primary booking/availability, secondary price/question/help |
| Dashboard repeats empty sections and multiple records | Three summary counts, next actions, exceptions and view-all; no giant empty blocks |
| Instax schedule → 30 days → unrelated Canon records | Header “ตารางเช่า — Instax Mini 12”, date range/status/search/sort preserved until explicit clear |
| Inventory status alone is ambiguous | “พร้อมในคลัง” versus “ไม่ว่าง 8 ม.ค.” and upcoming slot; date availability is authoritative |
| Generic buttons after missing return method | Draft summary: Canon FTb · rental dates · agreed/estimated price · customer, plus คืนเอง / LINE MAN / Grab / EMS, or free-text reply |
| Long confirmation without price provenance | Booking review groups equipment, rental span, handovers, optional contact, estimated price, agreed total and unknown payment status |
| Staff must reconstruct edit effects | Before: 8–10 January, 3 days, estimate ฿450. After: 8–11 January, 4 days, estimate ฿600. Agreed ฿450 unchanged unless explicitly edited. |
| Missing payment shown as unpaid/zero; blindly offer add payment | “ยังไม่ทราบยอดชำระ”; choose checked cumulative/full when possible, or a valid incremental amount with known baseline. |
| Future handover or stale conflicts look like operational failure | Show current booking/time, why action is blocked, and open latest details or edit the date; no confirmation of invalid action. |

## Technical handoff and limitations

- Important modules: `operations.mjs`, `bot.mjs`, `server.mjs` (routing and navigation); `read-workflows.mjs`, `business-query.mjs` (explicit filters and queries); `booking-flow.mjs`, `booking-intake.mjs`, `booking-dates.mjs`, `amendment-intent.mjs` (drafts/extraction); `rental-domain.mjs`, `mutation-workflows.mjs`, `operation-executor.mjs`, `notion-store.mjs` (payment truth and business writes); `operation-cards.mjs` (UI).
- Current process uses one Node service instance on OCI; no distributed coordination or additional infrastructure. Notion itself has no transactional append/uniqueness. Two bot confirmations are serialized locally, but manual Notion edits or multiple independent bot processes can race the final re-read; do not deploy multiple writers using this state file.
- Draft/read/navigation state remains scoped by initiator and conversation; pending state TTL is 15 minutes. Ordinary short filter state is portable read-only metadata, oversized filters use bounded temporary scoped tokens. Quote invocation is tied to reply message IDs returned by LINE and remembered in process; after restart or where quote gestures are unavailable, use explicit commands or bot mentions. Existing draft operation tokens are not migrated or overwritten.
- No migration, changed property names, price/deposit/refund rule, staff access, API key, model/provider or service port changes. Unknown selection clears only when newly creating or explicitly editing an affected booking; historical records are not bulk modified. Category lookup requires actual inventory category metadata, currently unavailable. No invented category or new Notion property.
- Actual LINE client mobile/desktop not attached for this pass. Mocked routing and schema validation do not prove exact native rendering, keyboard, quote gesture or quick-reply behavior. Verify with staff on their own clients. The preview is a local approximation, not a screenshot of LINE.
- Manual Notion edits or real payment verification remain staff responsibilities. No live customer records were changed by these tests. No test or debug menu exposed in production.
