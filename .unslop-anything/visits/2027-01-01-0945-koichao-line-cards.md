# Koichao LINE Flex Cards & Workflows — Follow-up Visit (v0.9.4)

## Before diagnosis
Focus: Real LINE Flex card UI and staff operational workflows (`src/operation-cards.mjs`, `src/booking-flow.mjs`, `src/mutation-workflows.mjs`, `src/read-workflows.mjs`) inspected live across `booking_start`, `availability`, `conflict`, `handover`, `return`, `payment`, `finance`, `detail`, and `quote` at 390px dark theme.

Issues found
- `src/operation-cards.mjs` `flexButton()`: `style: 'secondary'` previously accepted dark `PALETTE.primary` (`#225E48`), which renders as dark background behind dark text (`#111111`) on native LINE mobile clients.
- `src/operation-cards.mjs` `contextualFooter()` & `availabilityCard()`: positive secondary footer actions and side-by-side `ราคา` buttons rendered as bare floating blue links instead of bordered secondary buttons, and `'cancel-workflow'` did not render as a quiet red link.
- `src/booking-flow.mjs` `start()`: `#จองกล้อง` replied with plain text rather than an interactive Flex draft starter card.
- `src/read-workflows.mjs` & `src/operation-cards.mjs`: unavailable camera rows lacked a direct 1-tap `วันว่างถัดไป` recovery button.
- `src/mutation-workflows.mjs`: handover/return cards showed combined `รับเอง / คืนเอง` labels regardless of direction and omitted unpaid/unknown balance warnings before custody confirmation.

## After treatment
Changed by workflow & card module
- `src/operation-cards.mjs`: Restricted `secondary` Flex buttons to soft `SURFACES` tints (`#E7F4EC`), added bordered secondary styling on `contextualFooter` and `availabilityCard` action pairs (`จอง` + `ราคา`), added `วันว่างถัดไป` on unavailable camera rows, marked `'cancel-workflow'` as destructive red link, and added a separator before confirmation diffs on non-edit confirmation cards.
- `src/booking-flow.mjs`: Upgraded `#จองกล้อง` to an amber `draftCard` with paste guidance, one-tap `แบบฟอร์มจอง`, and red `ยกเลิกร่าง` link plus quick replies (`เช็กกล้องว่าง`, `กลับเมนู`).
- `src/mutation-workflows.mjs`: Separated direction-specific method labels (`รับเอง` / `คืนเอง` / `LINE MAN / Grab`) and added color-coded unpaid/unknown/overpaid balance status plus collection warnings on handover/return review and result cards.
- `src/read-workflows.mjs`: Always attaches `วันว่างถัดไป` alongside `ดูคิว` and `รายละเอียด` for unavailable cameras.
- `scripts/preview/preview.js`: Matched native LINE Flex `secondary` button background semantics for faithful local preview inspection.
- `docs/design-system.md`, `docs/product-spec.md`, `docs/acceptance-tests.md`, `docs/fourth-pass-verification.md`: Updated to reflect all v0.9.4 LINE workflow and Flex card behaviors.

Checks
- `npm test`: 305/305 tests passing.
- `npm run preview:snapshots`: generated with 0 issues.
- `detect.js src --platform web --json`: 0 findings across 17 source files; `record.js --check`: 22/22 files kept.
- Interactive live verification at 390px dark theme confirmed clean card hierarchy, 0 wrapping/clipping defects, `conflict` -> `วันว่างถัดไป` recovery flow, and `#จองกล้อง` -> `แบบฟอร์มจอง` transition.
- Remaining boundary: Native LINE iOS/Android/Desktop client appearance requires manual QA in an authorized test LINE chat (`npm run smoke:ux-cards` validates schema only).
