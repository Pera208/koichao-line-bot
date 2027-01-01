<div align="center">

# 📷 ค่อยเช่า · Koichao

**The operations companion for Koichao Digicam.**

Manage camera rentals without leaving the LINE conversation.

![Node.js 22+](https://img.shields.io/badge/Node.js-22%2B-339933?logo=nodedotjs&logoColor=white)
![LINE Messaging API](https://img.shields.io/badge/LINE-Messaging%20API-06C755?logo=line&logoColor=white)
![Notion](https://img.shields.io/badge/Notion-data%20store-000000?logo=notion&logoColor=white)
![Status](https://img.shields.io/badge/status-v0.9.4%20stabilization-blue)

[Overview](#overview) · [Staff guide](#staff-guide) · [Architecture](#architecture) · [Setup](#setup) · [Safety](#security-and-privacy)

</div>

---

## Overview

Koichao is a **staff-only LINE bot** for an operational camera rental business. Notion remains the source of truth; LINE is the front end. Send **ค่อยเช่า** for the unified operational dashboard: live tasks and direct booking, availability, schedule, inventory, quote, custody and finance actions. Essential actions use persistent Flex buttons; quick replies are contextual. Home navigation buttons send visible hashtag commands. Ordinary chat outside an active input step is ignored in both DMs and groups.

| Feature | What staff can do |
| :--- | :--- |
| งานวันนี้ | Compact priority dashboard: today’s handovers/returns, overdue equipment, exceptions and upcoming tasks |
| จองกล้อง | Paste natural booking text; answer only missing fields; revise a draft; confirm |
| เช็กกล้องว่าง | Natural date/model queries, shortcuts, date picker, conflict details and alternative dates |
| ตารางเช่า | Composable camera, date, status, payment, search, sort and pagination filters; explicit reset |
| คลังกล้อง | Physical status vs availability on a selected date, camera schedule, next booking and operational actions |
| คำนวณราคา | Natural shared-duration or date-range quotes and contextual booking |
| ส่งมอบกล้อง / รับคืนกล้อง | Select applicable rentals, review eligibility, confirm handover/return |
| แก้ไขการจอง | From a selected booking, describe a change; review differences and price impact |
| การเงิน | Record verified payment, inspect known/unknown/partial/paid/exceptional balances and revenue |
| สรุปรายได้ | Agreed/estimated booking value, recorded payments, known balance and unknowns |
| ถามร้าน | Natural questions with actual Notion data; explicit mutation requests open reviewed drafts |
| ช่วยเหลือ | Quick usage guidance |

> Production has no demo commands. Reads and staff-confirmed writes are independently gated. Paid Gemini Flash-Lite interprets original free-form staff text. Deterministically understood queries, button actions, context choices, calculations and writes do not need an LLM call.

## Staff guide

### Create and revise a booking

1. Tap **จองกล้อง** and paste the customer's message directly after the prompt (or choose the structured form).
2. If information is missing, use the choices relevant to that field, or send the answer directly. The draft retains extracted fields and flags optional metadata. In DMs and groups, use an explicit command, verified self-mention or reply to the current verified bot text prompt. While the bot is actively asking that staff member for text, plain messages are treated as input; outside the prompt they are ignored.
3. On the review card, confirm or tap Edit and send a correction, such as `เปลี่ยนวันคืนเป็น 10 ม.ค.`. A corrected draft replaces the old confirmation; nothing is written until confirmation.
4. The success card opens the booking, payment workflow or Notion record.

Example (fictional):

> #สร้างการจอง ลูกค้า TEST ขอเช่า Canon FTb วันที่ 8–9 ม.ค. 2570 รับเองคืนเองที่ร้าน

Thai date ranges, Thai/Arabic digits, Buddhist years, and relative dates use Asia/Bangkok. Genuinely ambiguous dates are clarified. The initial prompt is short; a labeled form is available as a secondary option.

### Check stock, availability and prices

- Stock means current physical readiness; date-specific availability is a separate check.
- From a camera detail, choose date availability, camera-specific schedule, pricing or booking. Changing a schedule filter does not clear the selected camera, period, status or other active filters. Availability highlights conflicts first and allows inspecting the conflicting booking.
- Tap **คำนวณราคา**, then send `Instax Mini 12 เช่า 5 วันเท่าไหร่` or an explicit date range. A quote can carry model(s), dates/duration and estimated price into a new booking. A quote from a verified free slot prioritizes creating a booking; a conflict prioritizes alternative dates. The agreed price remains a separate explicit field.
- Availability does not reserve a camera; the bot rechecks conflicts and current rates before a confirmed write.

### Manage a booking

Select a row in the schedule, dashboard or action-specific selector. Persistent buttons carry the selected record; no ID copying required.

- **แก้ไขการจอง**: describe a change or choose the structured form. Single-field changes preserve the rest of the booking. The review shows before/after differences, updated estimate and unchanged agreed price unless you explicitly adjust it.
- **ส่งมอบกล้อง / รับคืนกล้อง**: select an eligible record, review the status transition, confirm. Early pickup and invalid status are rejected before draft confirmation as well as before writing.
- **ชำระเงิน**: intentionally submit `รับเงินเพิ่ม 200 บาท`, `ยอดชำระสะสม 500 บาท` or choose ชำระครบแล้ว. A bare number asks whether it is an additional or cumulative amount. When prior payment is unknown, choose a checked cumulative amount rather than assuming zero. New bookings start with an unknown recorded amount/status; explicit zero, partial, paid and exceptional/inconsistent states are rendered from actual data.
- **สรุปรายได้**: estimates/agreed values, recorded payments and outstanding balances are distinct. Report groups payments by booking start month, not cash transaction month.

ถามร้าน accepts explicit mutation requests too. If the target is ambiguous, select the booking before reviewing the proposed change; questions themselves never write.

Contexts expire after 15 minutes and are scoped to the initiating staff member and chat. Read-navigation context is stored separately from active drafts and mutation confirmations. Opening the menu or checking availability suspends the draft without discarding it; use the resume button to continue, or explicitly cancel before replacing it. Other staff messages cannot complete another person's draft. The exact wake word, recognized hashtags, authorized postbacks and verified self-mention/current text-prompt replies are supported in both DMs and groups. Scoped plain text is accepted only during a currently open text-input prompt; no ambient responses while idle, browsing results, selecting dates, paused, or reviewing a confirmation. A verified reply must be to the latest prompt in the same staff/chat scope; after restarting, use `#ส่งข้อความ`. Use the exact wake word or a recognized hashtag; wake-plus-prose is not an activation.

### Optional command shortcuts

`#จองกล้อง`, `#สร้างการจอง` followed by text, `#เช็กกล้องว่าง`, `#ตารางเช่า`, `#สต็อกกล้อง`, `#คำนวณราคา`, `#ส่งมอบกล้อง`, `#รับคืนกล้อง` (old `#รับกล้อง`, `#คืนกล้อง` also work), `#แก้ไขการจอง`, `#แก้คิว`, `#ชำระเงิน`, `#สรุปรายได้`, `#ถามร้าน`, `#วันนี้`, `#การเงิน`, `#ส่งข้อความ` and `#เมนู`. Legacy booking references remain valid; new references are shorter and checked for collisions.

## Architecture

```mermaid
flowchart LR
    L[LINE webhook] --> H[Signature + group/staff authorization]
    H --> A[Explicit activation]
    A --> O[Scoped workflow router]
    O --> B[Booking intake]
    O --> R[Read workflows]
    O --> M[Mutation workflows]
    B --> G[Paid Gemini interpretation]
    R --> G
    M --> G
    B --> D[Reviewed draft]
    M --> D
    D --> E[One-time mutation executor]
    E --> N[(Notion)]
    R --> N
    O --> F[Flex cards and actions]
```

| Module | Responsibility |
| :--- | :--- |
| `bot.mjs / server.mjs` | LINE webhook, signature, auth, menu and postbacks |
| `operations.mjs` | Independent scoped read navigation and active-operation state; resume/cancel guards |
| `booking-flow.mjs` | Incremental booking drafts, contextual deterministic choices and recovery |
| `booking-intake.mjs / booking-dates.mjs` | Natural booking extraction and Thai date logic |
| `read-workflows.mjs / business-query.mjs` | Composable filters, actionable views, local-first direct questions and natural read/quote plans |
| `mutation-workflows.mjs / amendment-intent.mjs` | Selected booking edits, payments and custody |
| `operation-cards.mjs` | Compact Thai Flex UI, semantic status colors, contextual buttons |
| `rental-domain.mjs / operation-executor.mjs` | Pure calculations and serial, freshly validated writes |
| `notion-store.mjs / staff-state.mjs` | Notion adapter and durable single-process operation/session ledger |

**Business rules remain unchanged:** inclusive rental days, Pending/Renting overlap, physical custody and overdue constraints, current inventory rates, no invented shipping buffers/discount/late/refund policies, explicit recorded payment. A confirmed mutation re-reads authoritative data and checks one-time draft scope/idempotency. No real banking verification or deposit transfer.

## Setup

### Prerequisites

- Node.js **22+** on Linux/POSIX, Git, LINE Official Account with Messaging API.
- A dedicated Notion integration shared with only the Inventory and Bookings data sources; grant read capabilities, and insert/update only if enabling staff-confirmed writes.
- A paid-tier Google AI Studio key for booking extraction, queries and amendments.
- An HTTPS reverse proxy for `/line/webhook`.

```bash
git clone https://github.com/Pera208/koichao-line-bot.git
cd koichao-line-bot
cp -n .env.example .env
chmod 600 .env
npm test
npm start
```

No third-party runtime packages are required. Preserve the environment file on subsequent updates. The default local service binds to `127.0.0.1:3100`.

### Environment

Use [`.env.example`](.env.example) as the complete configuration template.

| Variable | Purpose |
| :--- | :--- |
| `LINE_CHANNEL_SECRET` / `LINE_CHANNEL_ACCESS_TOKEN` | Verify inbound signatures / authorize replies |
| `LINE_ALLOW_GROUP_MEMBERS` | Optional group-only authorization for all members of the configured staff group; false by default |
| `LINE_ALLOWED_GROUP_ID` / `LINE_ALLOWED_STAFF_IDS` | Private group and comma-separated staff allowlist |
| `LINE_ALLOW_STAFF_DM` | Explicitly permit approved staff DMs; false by default |
| `LINE_DISCOVERY_MODE` | Temporary signed allowlist discovery; false by default |
| `NOTION_TOKEN` | Dedicated, restricted integration token |
| `NOTION_INVENTORY_DATA_SOURCE_ID` / `NOTION_BOOKINGS_DATA_SOURCE_ID` | Actual data-source UUIDs, not page links |
| `NOTION_API_VERSION` | `2026-03-11` |
| `NOTION_READ_ENABLED` | Explicit read gate; false by default |
| `NOTION_WRITE_ENABLED` | Explicit write gate; false by default; requires durable state |
| `BOT_STATE_FILE` | Absolute file path inside a private owner-only state directory, outside Git |
| `LLM_API_KEY` / `LLM_BASE_URL` / `LLM_MODEL` | AI intent planner config; default model `gemini-3.5-flash-lite` |
| `LLM_FALLBACK_MODEL` | Leave empty for paid Flash-Lite; no free-tier fallback |
| `PORT` / `TZ` | 3100 / Asia/Bangkok |

### Notion schema

Inventory: `Camera`, `Price / Day`, `Status`, `Condition`; optional `Battery type` and `Owner`.

Bookings: `Customer`, `Cameras`, `Rental Dates`, `Status`, separate `Pickup Method` and `Return Method`, optional `Scheduled Pickup`, `Scheduled Return`, `Return Location`, `Booking Ref`, `Quoted Amount`, `Amount Paid`, `Payment Status`, `Picked Up At`, `Returned At`, historical `Total Revenue`, optional `Customer Contact`, `Address`, `Included Accessories` and `Deposit Status`. Match property names and types to the actual data source. Only staff-confirmed mutations write booking fields. No schema migrations are performed by the bot itself.

### LINE and service deployment

1. Enable Messaging API and allow only the intended private staff group. Enable LINE_ALLOW_GROUP_MEMBERS only when every group member (including future invitees) is authorized for group operations. Individual DMs remain allowlisted. Disable competing automatic greetings/replies.
2. Configure the HTTPS reverse proxy to forward the exact `/line/webhook` path to loopback. Do not publish the raw HTTP port.
3. Configure and verify the webhook in LINE Developers Console. Temporarily enable discovery only with an empty group ID; have trusted staff send `ค่อยเช่า`, then save their signed IDs and immediately disable discovery.
4. Validate read-only credentials and cards with `npm run smoke:read` (queries operational metadata and sends only fictional Flex payloads to LINE's validation endpoint; no message is sent and no Notion write occurs).
5. Enable the read gate; create a dedicated private state directory (mode 0700) and set the durable path before enabling staff-confirmed writes. Run tests before activating the systemd service.

```bash
git status --short                  # expect no local edits
git pull --ff-only
npm test
npm run smoke:read                 # optional live read-only checks
sudo systemctl restart koichao-line-bot.service
curl --retry 5 --retry-connrefused http://127.0.0.1:3100/healthz
```

## Visual development and verification

Run `npm run preview` to open a development-only interactive approximate LINE UI at http://127.0.0.1:4174. It uses the real application handler and fictional in-memory data; no external APIs. `npm run preview:snapshots` writes .preview/snapshots.json, and `npm run preview:render` generates mobile/desktop light/dark screenshots (Python Pillow with Thai fonts). See [preview instructions](scripts/preview/README.md), [product spec](docs/product-spec.md), [design system](docs/design-system.md), and [acceptance matrix](docs/acceptance-tests.md). Linux CI runs the tests and synthetic snapshots/card fixtures without secrets. Windows POSIX owner-only state-directory checks are not portable; do not relax them to pass tests.

## Tests and verification

| Command | Scope |
| :--- | :--- |
| `npm test` | Fictional mocked routing, model/date parsing, partial drafts, contextual navigation, group isolation, domain logic, Notion adapter, stale/duplicate confirmation, failure recovery and Flex payloads |
| `npm run smoke:read` | Actual Notion read and LINE validation, no mutations or messages |
| `npm run smoke:ai` | Actual paid Gemini with fictional booking, compact-date, availability, amendment and quote requests |
| `npm run smoke:ux-cards` | Actual LINE reply-payload validation against fictional Flex cards, no sends |
| `KOICHAO_LIVE_TEST_WRITE=true npm run smoke:ux-live` | Explicitly authorized live acceptance test of one uniquely marked test booking; verifies creation, availability, edits, payment, status transitions and duplicate protection, trashes only its own test record. Never run against real customer bookings. |

The validation endpoint checks LINE's message schema, not the exact on-device renderer. Inspect important flows on actual LINE Desktop/mobile after changes. See [the third-pass verification report](docs/third-pass-verification.md) for exact tested coverage and limitations; the [second pass](docs/second-pass-verification.md) is historical. No visible test controls exist in production.

## Security and privacy

- No secrets, internal data-source IDs, customer records or state files in the public repository.
- Incoming signatures and group/staff authorization are enforced. DM and group plain text outside a current scoped text-input prompt is ignored completely. Explicit confirmations remain mandatory. Unknown hashtags are ignored. Verified replies to a bot text message are tracked in a bounded, in-memory, scope-bound cache; after a restart use explicit invocation or open a new prompt. Only members of the configured group can use group access, and individual DMs require allowlisting.
- Intentionally submitted free-form booking messages may be sent to the configured paid Gemini API when local parsing cannot resolve them. Staff display and edit only the authorized operational records; full Notion booking records are not sent to the model. Logs omit message contents. Do not switch this configuration to a free-tier key. Protect the local state directory; pending drafts expire and are purged, and terminal records contain only safe metadata.
- No automatic customer contact, unsolicited LINE pushes, banking or refund actions, ID-document handling or inferred historical payments.
- Notion is not a transactional database; run one bot process and avoid direct concurrent edits during confirmed operations. If an operation's result is uncertain, inspect Notion before retrying.

## References

[LINE Messaging API](https://developers.line.biz/en/docs/messaging-api/) · [LINE Flex Messages](https://developers.line.biz/en/docs/messaging-api/using-flex-messages/) · [Notion API](https://developers.notion.com/) · [Google AI Studio](https://ai.google.dev/gemini-api/docs/openai)

---

<div align="center">Built for <strong>Koichao Digicam · ค่อยเช่า</strong></div>
