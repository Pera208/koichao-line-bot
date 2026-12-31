<div align="center">

# 📷 ค่อยเช่า · Koichao

**The operations companion for Koichao Digicam.**

Manage camera rentals without leaving the LINE conversation.

![Node.js 22+](https://img.shields.io/badge/Node.js-22%2B-339933?logo=nodedotjs&logoColor=white)
![LINE Messaging API](https://img.shields.io/badge/LINE-Messaging%20API-06C755?logo=line&logoColor=white)
![Notion](https://img.shields.io/badge/Notion-data%20store-000000?logo=notion&logoColor=white)
![Status](https://img.shields.io/badge/status-v0.6.2%20production-blue)

[Overview](#overview) · [Staff guide](#staff-guide) · [Architecture](#architecture) · [Setup](#setup) · [Safety](#security-and-privacy)

</div>

---

## Overview

Koichao is a **staff-only LINE bot** for a camera rental business. Send `ค่อยเช่า` to open the compact, monochrome Quick Reply menu. Each button sends a short hashtag command. Typed commands also work on desktop.

| Feature | v0.3 behavior |
| :--- | :--- |
| จองกล้อง | Staff-group and DM natural-language booking intake, editable draft, availability and price review, explicit confirmation |
| เช็กกล้องว่าง | Date-based availability, native mobile date picker, conflict detection |
| ตารางเช่า | Active rental calendar, date picker, full booking history and booking references |
| สต็อกกล้อง | Inventory status, condition, price and pagination |
| คำนวณราคา | Inclusive calendar-day quote with current daily rates |
| รับกล้อง / คืนกล้อง | Confirmed booking lifecycle transitions with real handover timestamps |
| แก้ไขการจอง | Confirmed date, camera, method and agreed-price changes; pending cancellation |
| ชำระเงิน | Staff-recorded cumulative payment amount and derived payment status |
| สรุปรายได้ | Monthly/all-time rental estimates vs recorded payments, unknown history explicitly indicated |
| ช่วยเหลือ | Command reference |

> **Mode matters.** The default write gate is disabled until the service is configured. `NOTION_READ_ENABLED` enables data-backed read operations; `NOTION_WRITE_ENABLED` enables staff-confirmed writes and requires a durable private state file. The LINE bot has no synthetic or demo commands; tests run only from the developer CLI. Paid Gemini Flash-Lite interprets complete staff-submitted booking messages. Confirm the extracted customer details and rental terms before saving.

## Staff guide

### Navigation and lookup

Open the menu with `ค่อยเช่า` or `#เมนู`. The menu prioritizes booking, availability, calendar and inventory. Results are compact Flex cards with relevant follow-up buttons.

| Command | Example or result |
| :--- | :--- |
| `#จองกล้อง` | Open the real booking form |
| `#เช็กกล้องว่าง` | Check today's availability; tap the date picker for another range |
| `#เช็กกล้องว่าง 5/1/2570 \| 7/1/2570` | Check an inclusive date range for all cameras |
| `#เช็กกล้องว่าง 2027-01-05 \| 2027-01-07 \| DemoCam` | Check one camera |
| `#ตารางเช่า` | Active bookings overlapping the next 30 days |
| `#ตารางเช่า ทั้งหมด` / `#ดูบิลทั้งหมด` | Booking history, including completed and cancelled |
| `#ดูการจอง KC-EXAMPLE` | Booking details without customer identity/contact fields |
| `#สต็อกกล้อง` / `#สต็อกกล้อง Available` | Inventory, optionally filtered |
| `#คำนวณราคา DemoCam \| 3` | Estimate for three days; use `+` between camera names |
| `#คำนวณราคา DemoCam \| 5/1/2570 \| 7/1/2570` | Estimate for the inclusive date range |
| `#สรุปรายได้` / `#สรุปรายได้ 2027-01` / `#สรุปรายได้ ทั้งหมด` | Current month, specified month or all-time |
| `#ช่วยเหลือ` | List the main menu commands |

Use the next/previous buttons to view more result rows. Where supported, select a booking reference from the calendar to open its actions.

### Booking intake and confirmation

The booking form is available in the **configured staff group and authorized staff DMs**. When LINE_ALLOW_GROUP_MEMBERS=true, anyone in that exact group can use group commands, but only individually allowlisted staff can use DMs. Do not use unrelated or customer-facing chats. Tap จองกล้อง or use `#แบบฟอร์มจอง` to receive a ready-to-copy template. Paste the existing customer message directly as your next message (no hashtag required); paid Flash-Lite reads the entire message, including names, contacts and locations. The standard form and explicit #สร้างการจอง command are also supported. The waiting session is scoped to the same staff member and chat, expires after 15 minutes, and closes when a different bot command is used.

Fictional example, assuming write mode, inventory and availability are configured:

```text
ลูกค้า: Example customer
กล้อง: DemoCam
วันรับ: 5/1/2570
วันคืน: 7/1/2570
วิธีรับ: นัดรับ
วิธีคืน: EMS
ราคา: 300
ติดต่อ:
ที่อยู่:
```

`#จอง` followed by the same labelled form also works in live mode. `ราคา` is optional: the bot proposes the current daily-rate estimate. Staff may enter the explicitly agreed amount instead. Contact, pickup/return locations and scheduled times are optional; the confirmation card includes the customer fields so staff can verify them.

The draft shows the reference, camera, date range, pickup/return method, estimated price and agreed price. Tap **แก้ร่าง** to make a field-level revision, or **ยืนยัน** to create the booking after a fresh availability/rate check. The previous confirmation becomes unusable when a draft is revised. New bookings are Pending; the bot does not infer payment from a message.

### Fulfillment, edits and recorded payment

Select a booking from the calendar or use the reference shown on its card.

| Command | Operation |
| :--- | :--- |
| `#รับกล้อง KC-EXAMPLE` | Pending → Renting; record the actual handover timestamp |
| `#คืนกล้อง KC-EXAMPLE` | Renting → Completed; record actual return timestamp |
| `#แก้ไขการจอง KC-EXAMPLE` | Show editable operational fields and a copyable template |
| `#ยกเลิกการจอง KC-EXAMPLE` | Cancel a Pending booking, after confirmation |
| `#ชำระเงิน KC-EXAMPLE \| 300` | Record **total paid to date**, not an additional payment |
| `#ชำระเงิน B-EXAMPLE \| 300 \| 350` | Record payment and agreed quote for historical booking with no explicit quote |
| `#ยืนยัน <token>` | Confirm exactly the staged operation |
| `#ยกเลิกร่าง <token>` | Discard the pending draft, without writing to Notion |

Edits support camera selection (before pickup), both dates, pickup/return methods and the agreed quote. Sensitive contact/identity edits remain manual in Notion. Deposit handling and refund transfers are separate manual workflows. Payment status is explicitly staff-recorded, not independently verified against a bank account. A cancellation does not issue a refund. Booking intake reports multiple missing, invalid, conflicting and unavailable fields together, and includes the extracted customer fields in the review card. It does not offer confirmation until all required checks pass. `#จองคิว` is also a booking menu/structured form alias.

### Ask the shop and amend bookings with natural language

Use `#ถามร้าน` (or `#ถาม`) in an authorized staff chat to interpret read-only business questions. Examples:

- `#ถามร้าน กล้องว่างพรุ่งนี้`
- `#ถามร้าน รายได้เดือนก่อน`
- `#ถามร้าน เดือนนี้กล้องตัวไหนทำรายได้เยอะสุด`
- `#ถามร้าน อันดับกล้องจำนวนวันเช่าเดือนนี้`
- `#ถามร้าน which camera has highest paid revenue this month`

Ranking uses actual local Notion records; an estimate is not cash received. Multi-camera bookings count toward each camera's rental count and days, but joint booking totals cannot reliably be attributed to individual cameras. Missing payment information stays unknown. The model only interprets the request, never sees the underlying totals or calculates the result.

For natural-language amendments, start with a known booking reference in a staff DM:

- `#แก้คิว KC-EXAMPLE เลื่อนวันคืนเป็น 8 มกราคม 2570`
- `#แก้คิว KC-EXAMPLE เปลี่ยนวิธีคืนเป็น EMS`
- `#แก้คิว KC-EXAMPLE ปรับราคาเป็น 350 บาท`

A valid request generates the same staff-confirmed edit draft, with fresh availability and payment checks. No change occurs until confirmation. Changing dates or camera preserves the previously agreed quote unless an explicit new quote is entered. Unsupported, ambiguous or unrecognized text prompts for a standard form; there is no unrestricted chatbot. Camera names must uniquely match inventory; use explicit full dates for unusual expressions. No customer name or contact details are needed.

Gemini receives complete booking messages, including customer name, contact and handover locations, and natural staff query/amendment wording. No masking or keyword gate precedes inference. The bot does not send entire Notion records. The model result is validated against the message, current inventory, dates and prices. Clearly supported queries and ordinary customer templates have a local fallback when Gemini is unavailable. Report calculations and actual mutations remain in deterministic code.

### Operational verification (developer CLI only)

There are no demo or synthetic commands in LINE. Run `npm test`, `npm run smoke:read` and optionally `npm run smoke:ai` on the server separately. The AI smoke checks use fictional examples only. Flash-Lite uses the native Google API with minimal thinking and JSON output, without a free-tier model fallback. A clear labeled form can still be read locally if the provider is unavailable.

## Business rules

- **Availability:** Pending and Renting reserve overlapping days, including both boundary dates. Completed and Cancelled bookings do not. Overdue unreturned rentals, incomplete active records, maintenance/broken/testing conditions and unknown inventory status fail closed. Staff must include custody and shipping buffers in the booked range; no buffer policy is invented.
- **Price:** The current `Price / Day` × inclusive number of rental days. This matches the existing Notion revenue estimate formula. Shipping, deposit and negotiated discounts are excluded unless staff enters the agreed total. Rates and conflicts are rechecked immediately before a booking write.
- **Pickup/return:** Early or late handoff outside the recorded dates requires correcting the dates first. The bot updates the booking lifecycle and shows derived stock usage from Renting records. Manual maintenance/condition status is not overwritten in inventory.
- **Revenue:** Quoted Amount for new/explicit quotes, otherwise the current historical Notion formula as an estimate. Recorded Amount Paid is separate and unknown historical payments stay unknown. Reports are grouped by rental start month, not actual bank receipt date.
- **Confirmation:** A token is same-staff, same-chat scoped and only valid once. Drafts expire after 15 minutes. Write execution is serialized in a single process and rechecks current records. Unknown write outcomes are reconciled where possible; there is no blind retry. Notion is not a transactional booking engine: staff should avoid concurrent direct edits during confirmation.

## Architecture

```mermaid
flowchart TD
    A[LINE staff chat] --> B[Signed HTTPS webhook]
    B --> C{Allowed staff and chat?}
    C -- No --> X[Ignore or reject]
    C -- Yes --> D[Hashtag + date-picker router]
    D --> E[Read-only operations]
    E --> N[(Notion inventory and bookings)]
    D --> F[Staff local form / operation draft]
    F --> G[Validate dates, stock and price]
    G --> H[Persistent scoped confirmation]
    H --> I{Staff confirms?}
    I -- No --> J[Expire or cancel]
    I -- Yes --> K[Recheck and serialize mutation]
    K --> N
    D --> S[Natural-language AI planning]
    S --> M[Gemini Flash-Lite / validated plan]
    E --> R[Thai Flex cards]
    K --> R
    M --> R
    R --> A
```

```text
src/
  server.mjs                 HTTP, signature verification, config, graceful shutdown
  bot.mjs                    Main menu, authorization and command routing
  extraction.mjs             Synthetic language-model extraction and local parser
  notion-store.mjs            Restricted Notion API adapter
  rental-domain.mjs           Date overlap, camera lookup, pricing and revenue
  operations.mjs              Staff workflows, fields, paged reads and confirmations
  operation-executor.mjs     Serialized, rechecked booking mutations
  amendment-intent.mjs      Natural-language amendment planning with local validation
  business-query.mjs        Safe reporting intent and local calculations
  booking-intake.mjs        Full customer message extraction
  operation-cards.mjs        Compact Thai LINE Flex cards and date pickers
  staff-state.mjs            Durable scoped confirmation/session state
assets/icons/                Original monochrome PNGs, immutable asset URLs
scripts/                     Icon generator, read-only smoke and fictional AI checks
test/                        Mocked adapter, domain, routing, state and HTTP tests
```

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

Inventory: `Camera`, `Price / Day`, `Status`, `Condition`.

Bookings: `Customer`, `Cameras`, `Rental Dates`, `Status`, separate `Pickup Method` and `Return Method`, optional `Scheduled Pickup`, `Scheduled Return`, `Return Location`, `Booking Ref`, `Quoted Amount`, `Amount Paid`, `Payment Status`, `Picked Up At`, `Returned At`, historical `Total Revenue`, optional `Customer Contact` and `Address`. Match property names and types to the actual data source. Only staff-confirmed mutations write booking fields. No schema migrations are performed by the bot itself.

### LINE and service deployment

1. Enable Messaging API and allow only the intended private staff group. Disable competing automatic greetings/replies.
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

`npm test` exercises signed HTTP routing, staff authorization, menu/icon and Flex payloads, Thai dates including Buddhist years, model failures, paged Notion query mocks, date pickers, overlap/overdue handling, quotes/revenue, booking creation/edit/pickup/return/cancellation/payment, stale drafts and one-time confirmation, crash recovery, unknown write outcomes and a mocked full HTTP booking workflow. The tests use only fictional data and mock credentials.

`npm run smoke:ai` runs three fictional model checks (booking, amendment, ranking) without Notion access or LINE messages.

The live smoke check validates read access and LINE payload schema without mutating the business database. Actual writes always require a staff confirmation; the integration never tests writes against real bookings automatically.

## Security and privacy

- No secrets, internal data-source IDs, customer records or state files in the public repository.
- Incoming signatures and staff/chat allowlists are enforced; unrelated group text and unknown hashtags are ignored.
- Complete customer booking messages are sent to the paid Gemini API. Authorized staff review cards display extracted customer details for verification; logs omit message contents. Do not switch this configuration to a free-tier key. Protect the local state directory; pending drafts expire and are purged, and terminal records contain only safe metadata.
- No automatic customer contact, unsolicited LINE pushes, banking or refund actions, ID-document handling or inferred historical payments.
- Notion is not a transactional database; run one bot process and avoid direct concurrent edits during confirmed operations. If an operation's result is uncertain, inspect Notion before retrying.

## References

[LINE Messaging API](https://developers.line.biz/en/docs/messaging-api/) · [LINE Flex Messages](https://developers.line.biz/en/docs/messaging-api/using-flex-messages/) · [Notion API](https://developers.notion.com/) · [Google AI Studio](https://ai.google.dev/gemini-api/docs/openai)

---

<div align="center">Built for <strong>Koichao Digicam · ค่อยเช่า</strong></div>
