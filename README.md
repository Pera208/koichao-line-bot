<div align="center">

# 📷 ค่อยเช่า · Koichao

**The operations companion for Koichao Digicam.**

Manage a camera rental business without leaving the LINE conversation.

![Node.js 22+](https://img.shields.io/badge/Node.js-22%2B-339933?logo=nodedotjs&logoColor=white)
![LINE Messaging API](https://img.shields.io/badge/LINE-Messaging%20API-06C755?logo=line&logoColor=white)
![JavaScript](https://img.shields.io/badge/JavaScript-ES%20modules-F7DF1E?logo=javascript&logoColor=black)
![Status](https://img.shields.io/badge/status-v0.2%20preview-orange)

[Overview](#overview) · [Try the bot](#try-the-bot) · [Command reference](#command-reference) · [Setup](#setup) · [Architecture](#architecture)

</div>

---

## Overview

Koichao is an **internal, staff-only LINE bot** for a camera rental business. It brings booking, stock, scheduling and other operations into the conversation the team already uses.

Start with `ค่อยเช่า` and tap a quick reply. Every button has a neutral monochrome PNG icon and sends a short hashtag command, so the same workflow works from mobile or desktop.

> **Current release: v0.2 preview.** The bot is deployed and its webhook and offline booking preview are tested. Booking drafts are fictional only. Inventory, availability, pricing, payment handling and Notion integration are planned, not live. Google AI Studio model authentication succeeded, but live generation still needs verification after a 503 response.

| Area | Status |
| :--- | :--- |
| LINE webhook, signature verification and staff access | 🟢 Implemented |
| Compact navigation, monochrome icons and message-action quick replies | 🟢 Implemented |
| Five-field booking preview and deterministic validation | 🟢 Implemented |
| Local form parser and offline preview | 🟢 Implemented |
| Live Gemma inference on unstructured Thai messages | 🟡 Awaiting verification |
| Notion-backed inventory, availability and booking writes | ⚪ Planned |
| Pricing, payment and fulfillment workflows | ⚪ Planned |

## Try the bot

In an authorized private staff chat or test group:

1. Send **`ค่อยเช่า`** to show the menu.
2. Tap **จองกล้อง** to open the booking preview menu.
3. Choose a fictional example. The bot returns a draft as a LINE Flex card, with problematic fields highlighted for review.

An example of the offline result:

> **ร่างการจอง · TEST**  
> 📷 กล้อง: DemoCam  
> 📅 วันเริ่มเช่า: 2027-01-05  
> 📅 วันคืน: 2027-01-07  
> 📦 วิธีรับ: นัดรับ/คืน  
> ↩️ วิธีคืน: ส่งพัสดุ  
>
> กรุณาตรวจสอบความถูกต้อง  
> *ยังไม่ตรวจสต็อก ราคา หรือบันทึกใน Notion*

The actual preview does not make or confirm a booking.

### Booking test fixtures

| Command | Purpose |
| :--- | :--- |
| `#จองกล้อง` | Open the booking test menu |
| `#ทดสอบ` | Complete, explicitly labelled Thai form |
| `#ทดสอบสั้น` | Thai digits, abbreviated months and Buddhist years |
| `#ทดสอบขาดข้อมูล` | Missing fields and an ambiguous date |
| `#ทดสอบแชท` | Unstructured Thai message using live model inference |
| `#ทดสอบออฟไลน์` | Local form parsing without any LLM request |

The parser extracts only five fields: **camera, start date, end date, pickup method and return method**. It normalizes accepted date formats and flags invalid ranges, ambiguous choices, missing values and unknown methods. It never assumes that the pickup and return methods are the same.

If the LLM is unavailable or returns malformed output, explicitly labelled forms can still produce a clearly marked local draft. Unstructured chat requires live inference.

An example of a **fictional** structured form:

```text
กล้อง: DemoCam
วันรับ: ๕/๑/๒๕๗๐
วันคืน: ๗ ม.ค. ๒๕๗๐
วิธีรับ: นัดรับ
วิธีคืน: ส่งพัสดุ
```

## Command reference

| Command | Action | Status |
| :--- | :--- | :---: |
| `ค่อยเช่า` / `#เมนู` | Open the main menu | ✅ |
| `#จองกล้อง` | Booking preview menu | ✅ |
| `#ช่วยเหลือ` | Show all commands | ✅ |
| `#เช็กกล้องว่าง` | Check camera availability | Planned |
| `#ตารางเช่า` | Rental calendar | Planned |
| `#คำนวณราคา` | Calculate a quote | Planned |
| `#รับกล้อง` | Record pickup | Planned |
| `#คืนกล้อง` | Record return | Planned |
| `#แก้ไขการจอง` | Edit a booking | Planned |
| `#ชำระเงิน` | Payment workflow | Planned |
| `#สรุปวันนี้` | Daily operations summary | Planned |
| `#สรุปรายได้` | Revenue summary | Planned |
| `#สต็อกกล้อง` | Inventory lookup | Planned |

Planned commands currently show an explicit placeholder. Normal group conversation and unknown hashtags are ignored. The older wake-word-plus-command syntax remains supported.

## Architecture

```mermaid
flowchart TD
    A["LINE staff chat"] --> B["HTTPS webhook"]
    B --> C{"Valid signature + allowed staff?"}
    C -- No --> X["Reject / ignore"]
    C -- Yes --> D["Hashtag command router"]
    D --> E["Menu / help"]
    D --> F["Synthetic booking input"]
    F --> G["Gemma 4 31B"]
    F --> H["Explicit local form parser"]
    G --> I["Deterministic validation"]
    H --> I
    I --> J["Review-only Flex draft"]
    E --> K["LINE reply"]
    J --> K
    I -. Future .-> L["Inventory, pricing, approval & Notion"]
```

The LLM interprets language; deterministic code validates fields. Staff retain control over consequential operations. Notion will be the source of truth once its integration is implemented.

### Project structure

```text
koichao-line-bot/
├── src/
│   ├── server.mjs          # HTTP server, config and signed webhook
│   ├── bot.mjs             # Staff access, routing, menus and Flex previews
│   └── extraction.mjs      # Model extraction, normalization, local fallback
├── assets/icons/           # Original monochrome Quick Reply PNGs
├── scripts/
│   └── generate-icons.py   # Optional design-time Pillow generator
├── test/
│   ├── bot.test.mjs        # Routing, authorization and HTTP tests
│   ├── extraction.test.mjs # Booking parsing and preview tests
│   └── icons.test.mjs      # Icon asset and menu checks
├── .env.example            # Configuration template (no secrets)
├── package.json
└── README.md
```

## Setup

### Prerequisites

- Node.js **22 or newer**, Git and a LINE Official Account with Messaging API enabled.
- Google AI Studio API key for live model tests; offline previews do not require one.
- An HTTPS reverse proxy (e.g. nginx) for LINE webhook delivery.

No third-party runtime package installation is required: the bot uses Node.js standard libraries and native `fetch`.

```bash
git clone https://github.com/Pera208/koichao-line-bot.git
cd koichao-line-bot
cp -n .env.example .env
chmod 600 .env
# Fill in the LINE credentials and authorized staff settings.
npm test
npm start
```

On Windows, copy `.env.example` to `.env` only if it does not already exist. Never overwrite a populated environment file with the example.

The local server listens on `127.0.0.1:3100` by default.

```bash
curl http://127.0.0.1:3100/healthz
# {"ok":true}
```

### Environment configuration

Use [`.env.example`](.env.example) as the complete template.

| Variable | Purpose / default |
| :--- | :--- |
| `LINE_CHANNEL_SECRET` | Incoming webhook signature verification (required) |
| `LINE_CHANNEL_ACCESS_TOKEN` | LINE reply API authentication (required) |
| `LINE_ALLOWED_GROUP_ID` | Authorized private staff group |
| `LINE_ALLOWED_STAFF_IDS` | Comma-separated authorized staff IDs |
| `LINE_ALLOW_STAFF_DM` | Allow existing approved staff to use DMs; `false` |
| `LINE_DISCOVERY_MODE` | Temporary signed group/staff ID discovery; `false` |
| `LLM_API_KEY` | Google AI Studio API key for synthetic model tests |
| `LLM_BASE_URL` | `https://generativelanguage.googleapis.com/v1beta/openai/` |
| `LLM_MODEL` | `gemma-4-31b-it` |
| `LLM_REDACTED_TEST_INPUT` | Explicitly opt in to synthetic/redacted custom inputs; `false` |
| `PORT` | Local HTTP port; `3100` |
| `TZ` | `Asia/Bangkok` |

`LINE_CHANNEL_ID`, `APP_MODE`, `PUBLIC_BASE_URL` and the Notion integration variables are reserved for future use. The Notion token is not required by the current implementation.

### Connect LINE

1. Enable Messaging API and permit the OA to join a private staff group. Disable automatic greetings and auto-replies that would compete with the bot.
2. Forward the exact HTTPS path `/line/webhook` to the local service. Do not publicly expose its raw HTTP port.
3. In LINE Developers Console, configure the public HTTPS webhook URL, verify it and enable the webhook.
4. For initial staff discovery only, enable `LINE_DISCOVERY_MODE=true` with an empty `LINE_ALLOWED_GROUP_ID`, restart the service, and have authorized staff type the exact wake word in the private test group. The service records only the signed discovery IDs and does not reply.
5. Set the observed group/staff allowlists, disable discovery, and restart. Optional staff-only DMs are controlled by `LINE_ALLOW_STAFF_DM`.
6. Test the wake word and the offline booking preview in an authorized chat.

### Existing deployment

For an already-configured OCI/Linux systemd deployment, verify the checkout is clean before pulling, then test before restarting:

```bash
git status --short
git pull --ff-only
npm test
sudo systemctl restart koichao-line-bot.service
systemctl is-active koichao-line-bot.service
curl --fail http://127.0.0.1:3100/healthz
```

Preserve `.env`, the service configuration and existing reverse proxy routes. Documentation-only changes do not require a service restart.

## Testing

```bash
npm test
```

The current suite contains **21 passing tests**, covering the signed webhook, staff-only authorization, command navigation, Thai date/method validation, simulated model failures, privacy guards, icon assets and a draft through the HTTP entry point. Tests use mock credentials and fictional messages, not real LINE, Notion or customer records.

## Security and privacy

- The public repository contains configuration templates, never real keys, session IDs, internal database identifiers or customer information.
- Incoming webhook signatures are checked before processing, and access is fail-closed. Staff DMs are opt-in and use the same staff allowlist.
- Custom input is disabled by default. Do not send real customer data to the current free-tier model. Basic identifier checks are not comprehensive redaction.
- No preview writes to Notion, confirms a booking, verifies payment or sends unsolicited customer messages.
- Before enabling customer data or booking writes, agree on data-handling terms, staff approval, durable idempotency and an audit trail. Restrict future Notion access to the necessary databases.

## Roadmap

- [x] Staff-only LINE navigation, direct hashtag commands and Flex drafts
- [x] Thai booking-field extraction, validation and offline fixture
- [ ] Verify live inference and expand synthetic Thai extraction benchmarks
- [ ] Read-only Notion inventory and date-based availability checks
- [ ] Deterministic quotations and staff-reviewed booking writes
- [ ] Pickup/return checklist, payment status and reporting

## References

- [LINE Messaging API](https://developers.line.biz/en/docs/messaging-api/)
- [LINE Flex Messages](https://developers.line.biz/en/docs/messaging-api/using-flex-messages/)
- [Google Gemini API — OpenAI compatibility](https://ai.google.dev/gemini-api/docs/openai)
- [Notion API](https://developers.notion.com/)

---

<div align="center">

Built for **Koichao Digicam** · ค่อยเช่า

</div>
