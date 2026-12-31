# Acceptance tests — 0.9.x

Run `npm test` on Linux Node 22+ (production state directory enforces POSIX ownership/mode); no secrets or customer data. Live read/model/LINE validation are separately opt-in; never use live customer mutations as tests.

| Given | When | Then / evidence |
|---|---|---|
| Fresh authorized DM/group, or any active booking/read/payment/edit/selector | ordinary operational-looking text, dates, money, bare cancel, unknown hashtag, another person's reply | **0 replies, 0 reads, 0 provider, 0 state changes, 0 writes**. Explicit wake and known commands work. `bot.test.mjs`, `operations.test.mjs` |
| Staff A/B or two chats | B submits or replays A's token, expired old button | no cross-staff advance/write; clear recovery; one confirmation at most. `operations.test.mjs`, `staff-state.test.mjs`, `preview.test.mjs` |
| Old read or suspended draft | explicit new command; then resume; cancel stale/current | no interception, retain prior values/context. Stale cancel cannot target current replacement; no unsupported no-write claim. `operations.test.mjs`, `mutation-workflows.test.mjs` |
| Known camera and exact duration/date | explicit quote or ask, structured actions | zero model, exact deterministic rate/date result; ambiguity may invoke bounded extraction, no writes. `business-query.test.mjs`, `read-workflows.test.mjs`, `booking-intake.test.mjs`, `amendment-intent.test.mjs` |
| Late pickup only, late return only, both, neither, unknown payments | home/today | counts/labels correct, real next task, no fake zero; payment tasks active vs historical separated. `read-workflows.test.mjs`, `operation-cards.test.mjs`, preview home scenarios |
| Available/blocked/multiple conflict, multi-camera | filter date/camera/status; inspect conflict and go back | exact scope counts, no invented free date, original context, compact row/actions. `read-workflows.test.mjs` |
| Filtered or paginated stock/calendar | open camera/booking and return | camera/date/status/search/sort/page kept, accurate counts/empty. `read-workflows.test.mjs` |
| Quote / availability seed | create then supply missing fields and corrections | preserves camera, dates or duration, price estimate separate; confirms once after fresh rate/overlap check. `booking-flow.test.mjs`, `booking-dates.test.mjs`, `operation-executor.test.mjs` |
| Eligible custody, early/invalid status | review, confirmed pickup, return then replay | correct transition/time, one write, current record revalidation and next action. `mutation-workflows.test.mjs`, `operation-executor.test.mjs` |
| Unknown vs 0, partial, full, overpaid, changed price | finance and incremental/cumulative payment | honest balances, reviewed explicit mutation, fresh checks, duplicate protected. `rental-domain.test.mjs`, `operation-executor.test.mjs` |
| Provider/Notion failure, changed rate, conflict, uncertain write | retry, cancel, stale action | preserve recoverable valid fields; no guessing or false success; no blind repeat. `booking-flow.test.mjs`, `operations.test.mjs`, `notion-store.test.mjs` |
| Full synthetic staff journey | home → availability/date → quote → booking/missing info → confirm → schedule → edit/cancel → handover → partial payment → return, concurrent B and chatter | correct in-memory records and context, safe replay/expiry, no ambient side effects. `preview.test.mjs` |

## Visual and manual acceptance

Use `npm run preview`, `npm run preview:snapshots`, `npm run preview:render` (Pillow + Noto fonts); see [preview README](../scripts/preview/README.md). Inspect representative outputs at 320, 360, 390, 430, 640 px in light/dark. Check Thai wrapping, icon concept, clear primary action, compact rows, no repeating labels, exact context, color plus textual meaning, empty/error/long fields. `node scripts/smoke-ux-cards.mjs --json` is synthetic; `npm run smoke:ux-cards` uses LINE validation only, not actual sending or native rendering.

**Manual LINE QA (authorized test context only):** Open on narrow phone in dark and light, then desktop. Send ordinary date, cancellation and camera text before and after opening availability: no reply. Send `ค่อยเช่า`: one combined home and correct icons. Click availability, choose camera/date, show free & unavailable, open a conflict, back with same filters. Quote same range, start draft, use `#ส่งข้อความ` with fictional fields (in a separate mock/test setting), compare dates and price, navigate away/resume, cancel without saving; stale cancellation must not affect new draft. Open actual read-only schedule and detail if authorized, verify payment unknown vs zero and return context. Inspect exact layout, tap targets and icon loading; no production confirmation for synthetic record. For full end-to-end writes use the mocked harness, not production. 
