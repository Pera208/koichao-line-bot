<div align="center">

# 📷 ค่อยเช่า · Koichao

**The operations companion for Koichao Digicam.**

Manage camera rentals without leaving the LINE conversation.

![Node.js 22+](https://img.shields.io/badge/Node.js-22%2B-339933?logo=nodedotjs&logoColor=white)
![LINE Messaging API](https://img.shields.io/badge/LINE-Messaging%20API-06C755?logo=line&logoColor=white)
![Notion](https://img.shields.io/badge/Notion-data%20store-000000?logo=notion&logoColor=white)
![Status](https://img.shields.io/badge/status-v0.7.0%20production-blue)

[Overview](#overview) · [Staff guide](#staff-guide) · [Architecture](#architecture) · [Setup](#setup) · [Safety](#security-and-privacy)

</div>

---

## Overview

Koichao is a **staff-only LINE bot** for an operational camera rental business. Notion remains the source of truth; LINE is the front end. Send **ค่อยเช่า** to open the operational menu. Important record actions use persistent Flex buttons; typed hashtags remain optional shortcuts.

| Feature | What staff can do |
| :--- | :--- |
| วันนี้ | Upcoming handovers, returns, overdue rentals and payment attention |
| จองกล้อง | Paste natural booking text; answer only missing fields; revise a draft; confirm |
| เช็กกล้องว่าง | Natural date/model queries, shortcuts, date picker, conflict details and alternative dates |
| ตารางเช่า | Date- and status-based schedule, customer/camera lookup, booking selection |
| สต็อกกล้อง | Compact physical inventory, status/condition filters and camera actions |
| คำนวณราคา | Natural shared-duration or date-range quotes and contextual booking |
| รับกล้อง / คืนกล้อง | Select applicable rentals, review eligibility, confirm handover/return |
| แก้ไขการจอง | From a selected booking, describe a change; review differences and price impact |
| ชำระเงิน | Select booking; explicitly record additional, cumulative or full payment |
| สรุปรายได้ | Agreed/estimated booking value, recorded payments, known balance and unknowns |
| ถามร้าน | Natural questions with actual Notion data; explicit mutation requests open reviewed drafts |
| ช่วยเหลือ | Quick usage guidance |

> Production has no demo commands. Reads and staff-confirmed writes are independently gated. Paid Gemini Flash-Lite interprets original staff text; calculations and writes remain deterministic.

## Staff guide

### Create and revise a booking

1. Tap **จองกล้อง** and paste the customer's message directly (or choose **แบบฟอร์มจอง**).
2. If information is missing, send only the requested field. The bot retains the extracted data.
3. On the review card, confirm or send a simple correction, such as เปลี่ยนวันคืนเป็น 10 ม.ค. A corrected draft replaces the old confirmation; nothing is written until confirmation.
4. The success card opens the booking, payment workflow or Notion record.

Example (fictional):

> ลูกค้า TEST ขอเช่า Canon FTb วันที่ 8–9 ม.ค. 2570 รับเองคืนเองที่ร้าน

Thai date ranges, Thai/Arabic digits, Buddhist years, and relative dates use Asia/Bangkok. Genuinely ambiguous dates are clarified. The initial prompt is short; a labeled form is available as a secondary option.

### Check stock, availability and prices

- Stock means current physical readiness; date-specific availability is a separate check.
- From a camera detail, choose date availability, pricing or booking. Availability highlights conflicts first and allows inspecting the conflicting booking.
- Tap **คำนวณราคา**, then send Instax Mini 12 เช่า 5 วันเท่าไหร่ or a date range. A quote can carry model(s), dates/duration and estimated price into a new booking. The agreed price remains a separate explicit field.
- Availability does not reserve a camera; the bot rechecks conflicts and current rates before a confirmed write.

### Manage a booking

Select a row in the schedule, dashboard or action-specific selector. Persistent buttons carry the selected record; no ID copying required.

- **แก้ไขการจอง**: describe a change or choose the structured form. Single-field changes preserve the rest of the booking. The review shows before/after differences, updated estimate and unchanged agreed price unless you explicitly adjust it.
- **รับกล้อง / คืนกล้อง**: select an eligible record, review the status transition, confirm. Early pickup and invalid status are rejected before draft confirmation as well as before writing.
- **ชำระเงิน**: say รับเงินเพิ่ม 200 บาท, ยอดชำระสะสม 500 บาท or ชำระครบแล้ว. A bare number asks whether it is an additional or cumulative amount. When prior payment is unknown, choose a checked cumulative amount rather than assuming zero.
- **สรุปรายได้**: estimates/agreed values, recorded payments and outstanding balances are distinct. Report groups payments by booking start month, not cash transaction month.

ถามร้าน accepts explicit mutation requests too. If the target is ambiguous, select the booking before reviewing the proposed change; questions themselves never write.

Contexts expire after 15 minutes and are scoped to the initiating staff member and chat. Use ยกเลิก or ค่อยเช่า to stop waiting. Other staff messages cannot complete another person's draft.

### Optional command shortcuts

`#จองกล้อง`, `#สร้างการจอง` followed by text, `#เช็กกล้องว่าง`, `#ตารางเช่า`, `#สต็อกกล้อง`, `#คำนวณราคา`, `#รับกล้อง`, `#คืนกล้อง`, `#แก้ไขการจอง`, `#แก้คิว`, `#ชำระเงิน`, `#สรุปรายได้`, `#ถามร้าน`, `#วันนี้` and `#เมนู`. Legacy booking references remain valid; new references are shorter and checked for collisions.

## Architecture

```mermaid
flowchart LR
    L[LINE webhook] --> H[Signature + group/staff authorization]
    H --> O[Scoped workflow router]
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
| `operations.mjs` | Shared staff/chat workflow composition |
| `booking-flow.mjs` | Incremental booking drafts and scoped state |
| `booking-intake.mjs / booking-dates.mjs` | Natural booking extraction and Thai date logic |
| `read-workflows.mjs / business-query.mjs` | Operational views and natural read/quote plans |
| `mutation-workflows.mjs / amendment-intent.mjs` | Selected booking edits, payments and custody |
| `operation-cards.mjs` | Compact Thai Flex UI, semantic status colors, contextual buttons |
| `rental-domain.mjs / operation-executor.mjs` | Pure calculations and serial, freshly validated writes |
| `notion-store.mjs / staff-state.mjs` | Notion adapter and durable single-process operation/session ledger |

**Business rules remain unchanged:** inclusive rental days, Pending/Renting overlap, physical custody and overdue constraints, current inventory rates, no invented shipping buffers/discount/late/refund policies, explicit recorded payment. A confirmed mutation re-reads authoritative data and checks one-time draft scope/idempotency. No real banking verification or deposit transfer.

## Setup

### Prerequisites

- Node.js **22+**, Git, LINE Official Account with Messaging API.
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

## Tests and verification

| Command | Scope |
| :--- | :--- |
| `npm test` | Fictional mocked routing, model/date parsing, partial drafts, contextual navigation, group isolation, domain logic, Notion adapter, stale/duplicate confirmation, failure recovery and Flex payloads |
| `npm run smoke:read` | Actual Notion read and LINE validation, no mutations or messages |
| `npm run smoke:ai` | Actual paid Gemini with fictional booking, compact-date, availability, amendment and quote requests |
| `npm run smoke:ux-cards` | Actual LINE reply-payload validation against fictional Flex cards, no sends |
| `KOICHAO_LIVE_TEST_WRITE=true npm run smoke:ux-live` | Explicitly authorized live acceptance test of one uniquely marked test booking; verifies creation, availability, edits, payment, status transitions and duplicate protection, trashes only its own test record. Never run against real customer bookings. |

The validation endpoint checks LINE's message schema, not the exact on-device renderer. Inspect important flows on actual LINE Desktop/mobile after changes. No visible test controls exist in production.

## Security and privacy

- No secrets, internal data-source IDs, customer records or state files in the public repository.
- Incoming signatures and group/staff authorization are enforced. Unrelated group text is ignored outside an explicitly opened staff-and-chat session; unknown hashtags are ignored. Only members of the configured group can use group access, and individual DMs require allowlisting.
- Complete customer booking messages are sent to the paid Gemini API. Staff display and edit only the authorized operational records; full Notion booking records are not sent to the model. Logs omit message contents. Do not switch this configuration to a free-tier key. Protect the local state directory; pending drafts expire and are purged, and terminal records contain only safe metadata.
- No automatic customer contact, unsolicited LINE pushes, banking or refund actions, ID-document handling or inferred historical payments.
- Notion is not a transactional database; run one bot process and avoid direct concurrent edits during confirmed operations. If an operation's result is uncertain, inspect Notion before retrying.

## References

[LINE Messaging API](https://developers.line.biz/en/docs/messaging-api/) · [LINE Flex Messages](https://developers.line.biz/en/docs/messaging-api/using-flex-messages/) · [Notion API](https://developers.notion.com/) · [Google AI Studio](https://ai.google.dev/gemini-api/docs/openai)

---

<div align="center">Built for <strong>Koichao Digicam · ค่อยเช่า</strong></div>
