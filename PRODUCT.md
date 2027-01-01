# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

- **Primary users:** Staff and owner of **ค่อยเช่า (koichaodigicam)**, a small Thai digital/film camera-rental shop.
- **Situation:** Managing daily bookings, camera handovers, returns, courier logistics, and payments from mobile phones inside LINE group chats and DMs while talking to customers on Instagram/LINE.
- **Primary job:** Check real-time camera availability, quote multi-day tiered rates, turn pasted Thai customer forms into Notion bookings, and execute handovers/returns/payments quickly without opening Notion on mobile.

## Product Purpose

Koichao is an internal LINE bot front end backed by authoritative Notion Inventory and Bookings databases. Success means staff can scan today's urgent tasks, check camera availability, confirm bookings, and record handovers/returns/payments in 1–2 taps with zero double-bookings, zero silent data guesses, and clean legibility on narrow mobile LINE screens in both light and dark chat themes.

## Positioning

Unlike generic SaaS rental portals or open-ended AI chatbots, Koichao operates directly inside the team's daily LINE workflow with deterministic business rules (inclusive Thai rental dates, tiered 3+/5+/7+ day rates, Notion conflict checks, ฿200 deposit and 5-day reschedule terms, and one-time confirmed writes) while using Gemini strictly for parsing messy natural Thai/English input.

## Operating Context

- **Primary surface:** LINE Messaging API Flex Messages (bubble `mega`, 300px target width on 320–430px phones and desktop LINE), rendered in both light and dark LINE chat themes.
- **Secondary surface:** Local Visual QA preview harness (`scripts/preview/`) approximating Flex rendering with synthetic fixtures for rapid UI review.
- **Authoritative data:** Notion Inventory (including `Price / Day`, `Price 3+ Days`, `Price 5+ Days`, `Price 7+ Days`, `Legacy` exclusion) and Notion Bookings.
- **Locale & policy:** Thai UI, `Asia/Bangkok` timezone, Buddhist display years (`พ.ศ.`) over Gregorian ISO dates, THB (`฿`), inclusive rental days, ฿200 refundable deposit, 5-day reschedule window, next-day return due date, and pickup/return methods (`รับเอง`/`คืนเอง`, `Grab / LINE MAN / Flash`, `EMS`).

## Capabilities and Constraints

- **LINE Flex JSON limits:** Strict LINE Flex schema only (no custom CSS, no `paddingLeft`/`paddingRight` — must use logical `paddingStart`/`paddingEnd`, no HTML/SVG inline, max 20-char button labels, max 300-byte postback data, max 13 quick replies).
- **Deterministic-first:** Rates, availability, conflict detection, payment balances, and Notion mutations belong strictly in code; never display unknown payment amounts as zero.
- **Scoped invocation & confirmation:** Every write requires explicit human confirmation with one-time token, fresh authoritative recheck, and per-chat/per-user isolation.
- **Versioning & safety:** Keep versions below `1.0`, never include real customer records/secrets in fixtures or previews, and keep CI secretless.

## Brand Commitments

- **Name:** ค่อยเช่า (`koichaodigicam`).
- **Voice:** Warm, concise, practical Thai shop operations copy — clear action labels, polite and human without fluff or corporate jargon.
- **Assets:** Original Lucide-inspired transparent PNG icons hosted via immutable GitHub commit URLs in `assets/icons/`.
- **Visual identity constraint (inferred from shop Terms stationery & existing mockups):** Warm editorial paper-and-forest-green camera shop aesthetic (must remain legible on both dark and light LINE chat backgrounds without relying on OS auto-recoloring).

## Evidence on Hand

- Production Flex card renderer: `src/operation-cards.mjs`
- Local Visual QA preview harness & synthetic fixtures: `scripts/preview/`
- Product & design specs: `docs/product-spec.md`, `docs/design-system.md`
- Shop Terms reference stationery: `public/assets/aistudio/image_132b7645.png`
- Real LINE screenshot feedback: `public/assets/aistudio/image_d298aff7.png`

## Product Principles

1. **Scan in two seconds, act in one tap:** Staff checking LINE between customer replies should immediately spot what is urgent and have one obvious primary action.
2. **Never fabricate or hide uncertainty:** Unknown payment amounts, missing schedules, and availability conflicts stay visibly distinct and honest.
3. **Calm restraint over box clutter:** LINE Flex bubbles are narrow (300px); every border, tint, badge, and divider must earn its space.
4. **Native LINE reliability first:** Every layout decision must obey strict LINE Flex schema, Thai line wrapping, and comfortable thumb touch targets on 320px–430px screens.
