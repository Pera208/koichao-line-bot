# koichao-line-bot
Line bot for managing operations for koichao digicam rentals

## v0.2 — test-only booking preview

The signed LINE webhook implements the Thai wake word `ค่อยเช่า`, 12 quick-reply menu actions, help, and a synthetic booking extraction preview with Gemma 4 31B. The extraction uses five validated fields with a conservative local parser for explicitly labelled forms. Other menu actions are explicitly labeled as planned. It does not read or write Notion, calculate prices, check availability, post unsolicited messages or confirm bookings.

### First-time setup (Node.js 22+)

```sh
git clone https://github.com/Pera208/koichao-line-bot.git
cd koichao-line-bot
cp -n .env.example .env
chmod 600 .env
npm test
npm start
```

If already cloned, use `git pull --ff-only`; don't overwrite a populated .env. On Windows PowerShell copy the example only if .env is absent. Keep credentials on the host, not in Git or chat. This repo is public. The bot uses Node's standard libraries and fetch, so there is no npm dependency installation.

### LINE setup

1. Configure LINE channel secret and access token in .env. Channel ID is retained for future use.
2. Start on port 3100, bound to loopback; confirm `curl http://127.0.0.1:3100/healthz`.
3. Configure your existing HTTPS reverse proxy to forward `/line/webhook` to the bot's localhost port. Use a dedicated domain/path; do not expose raw port 3100 to the public internet. Leave PUBLIC_BASE_URL blank; the public HTTPS URL goes into LINE Developers Console, not .env.
4. Paste the HTTPS URL into LINE Developers Console, click Verify, enable Use webhook, and invite the bot to a private staff test group. Disable greeting/auto replies.
5. To discover allowlist values, temporarily set LINE_DISCOVERY_MODE=true and leave LINE_ALLOWED_GROUP_ID blank; restart. Each authorized staff member types the exact wake word. The server logs group/user IDs for these signed discovery events, without replying or processing customer content. Then disable discovery, set LINE_ALLOWED_GROUP_ID and comma-separated LINE_ALLOWED_STAFF_IDS, and restart. The bot is fail-closed by default; only that group and the allowlisted people may trigger it.
6. Type `ค่อยเช่า` to open the compact quick-reply menu. Quick Replies use message actions: tapping จองกล้อง sends `#จองกล้อง`, and tapping ทดสอบด้วยข้อมูลจำลอง sends `#ทดสอบ`. Type `#ช่วยเหลือ` for the full command list; `#เมนู` opens the compact menu. Existing wake-word-plus-command syntax and older postback buttons remain compatible. The result is a draft-only Flex card.
7. To test without disturbing the group, optionally set LINE_ALLOW_STAFF_DM=true and restart. Only existing allowlisted staff can use private chat; group permissions stay unchanged. DMs default to disabled.

### LLM and privacy

Use the Google AI Studio API key in LLM_API_KEY, with the OpenAI-compatible base URL `https://generativelanguage.googleapis.com/v1beta/openai/` and model `gemma-4-31b-it`. The built-in tests use only fictional messages. Custom input is disabled. For explicit synthetic/redacted test inputs only, setting LLM_REDACTED_TEST_INPUT=true enables `#จอง <synthetic or redacted text>` (the existing wake-word command works too). Never paste real customer data into that mode; the regex guard only detects some identifiers. Before production, establish data-use terms, redaction and staff approval. No customer identifiers or business account IDs belong in this public repository.

From a permitted staff DM or test group, open `#จองกล้อง` and choose a fixture:

| Command | What it tests |
| --- | --- |
| `#ทดสอบ` | Complete, explicitly labelled Thai form |
| `#ทดสอบสั้น` | Thai digits, abbreviated month and Buddhist year |
| `#ทดสอบขาดข้อมูล` | Ambiguous date and missing required fields |
| `#ทดสอบแชท` | Unstructured Thai message requiring live LLM inference |
| `#ทดสอบออฟไลน์` | Complete local form parser without any LLM request |

Preview fields: camera, start/end date, pickup method, return method. Local validation accepts Gregorian or Buddhist four-digit years, Thai digits, explicit Thai months and DD/MM/YYYY. It does not guess a two-digit/missing year, relative date, ambiguous alternative, unknown method, or missing field. A reverse rental range is flagged for staff correction. A model failure or invalid response triggers a clearly labelled local fallback only when explicit field labels exist, for example `กล้อง: DemoCam`, `วันรับ: 5/1/2570`, `วันคืน: 7/1/2570`, `วิธีรับ: นัดรับ`, `วิธีคืน: ส่งพัสดุ` on separate lines. Unstructured chat needs the LLM. No preview confirms a booking.

### Notion

The internal integration token, inventory and booking data source IDs remain placeholders in the environment. Grant the dedicated integration only the required databases. Nothing writes or reads Notion in v0.1. We will define a complete schema and confirmation flow before enabling changes.

### Architecture

LINE staff group → signature-verified HTTPS webhook → staff/group allowlist → command routing → (synthetic preview only) LLM extraction → deterministic field validation → draft Flex card. Quick replies for navigation, typed command fallback for desktop. The future backend will enforce inventory, date overlaps, pricing and staff review before Notion writes.

### Testing and next steps

`npm test` runs the local test suite including signature verification, authorization, menu routing, explicit date normalization, input validation, simulated model outage/malformed output, structured fallback, mocked LLM responses and signed HTTP requests. The live LINE and Gemma inference paths still require testing with your own credentials. Configure process supervision, HTTPS and deployment before production.

1. Bring up the test group and verify the menu and synthetic previews.
2. Agree on booking fields and test Thai extraction with redacted fixtures.
3. Implement read-only inventory and availability.
4. Implement staff-reviewed booking writes, quotes and operations dashboard.
