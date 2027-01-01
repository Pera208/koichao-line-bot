# Chart

Stack: Node.js 22+ ESM LINE Messaging API Flex renderer (`src/operation-cards.mjs`) + plain HTML/CSS/ESM Visual QA preview (`scripts/preview/`)
Platforms: LINE mobile & desktop Flex bubbles (`mega`), Web visual QA preview (320px–1920px, light & dark themes)
Visits: on

## Top tasks
1. Triage today's handovers, returns, overdue alerts, and start a booking from Home (`#เมนู` / `home`)
2. Review today's schedule, camera availability, and booking details (`#วันนี้`, `#เช็กกล้องว่าง`, `#ตารางเช่า`)
3. Record customer payments and check monthly revenue (`#การเงิน`, `#สรุปรายได้`)

## Users and context
Internal Thai camera-rental staff (1–2 people) working inside LINE DMs and staff group chats on mobile phones (often one-handed between pickups/returns) and desktop, using the local Visual QA harness for synthetic UI verification.

## Brand
- Color: White `#FFFFFF` bubble surface, warm neutral `#F7F5F0` accent box, `#EEE5D5` brand tile, `#E4E0D9` border, `#262520` dark text, `#66635E` muted text, `#856C4C` brand brown, `#225E48` primary green, `#16794D` green, `#A35C08` amber, `#B32635` red, `#245B9E` blue (`docs/design-system.md`)
- Type: System Thai stack in native LINE; `"Noto Sans Thai", Tahoma, Arial, sans-serif` in Visual QA preview
- Keep: Compact 2-column Flex action tiles on Home, warm `#F7F5F0` summary surface, explicit Thai status labels paired with semantic colors (never color alone), one clear primary button per screen
- Style: none

## Accepted
- `template-punctuation` (`src/operation-cards.mjs:627`): Compact Thai status count line (`รอรับ X · กำลังเช่า Y · เสร็จสิ้น Z`) inside LINE's narrow 300px Flex bubble saves vertical height and matches `docs/design-system.md`; inline-ignored on that line rather than globally.
- `em-dash` (`src/operation-cards.mjs:760`): Established tested Thai draft title `'สร้างการจอง — ฉบับร่าง'` asserted by `test/booking-flow.test.mjs`; inline-ignored on that default parameter.

## Off limits
- Notion schema, pricing/discount/deposit/refund rules, access control, active-prompt security invariants, and `.github/workflows/ci.yml`
- Never move, remove, or rename frequently used staff commands or postback actions
