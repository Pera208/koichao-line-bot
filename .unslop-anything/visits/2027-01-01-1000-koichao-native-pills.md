# Koichao LINE Flex Cards & Workflows — Native iOS LINE & Home Follow-up (v0.9.4)

## Issues observed on real iOS LINE & Home card
- Home card (`mainMenuCard`): used brown/beige `#856C4C` / `#EEE5D5` and boxy `brand-camera.png` while every other card used forest green `#225E48` / `#E7F4EC`, plus 10 heavy bordered tiles.
- Native iOS LINE `เช็กกล้องว่าง` screenshot: `style: "secondary"` buttons rendered as borderless thick grey/mint slabs stacked below every camera (`จอง` | `ราคา`), capping a screen at only 4 cameras; `ไม่ว่าง 0` also glowed false amber.

## Fixes applied & verified
- `src/operation-cards.mjs` `mainMenuCard()` & `tile()`: replaced brown `brand-camera.png` tile with a native `📷` badge on `#E7F4EC`, unified `สร้างการจอง` to `#225E48`, converted the 6 workflow tiles to flat warm `#F7F5F0` surfaces, and lightened `ถามร้าน`/`ช่วยเหลือ` into borderless utility actions.
- `src/operation-cards.mjs` `pill()` & `availabilityCard()`: replaced native-LINE `secondary` grey slabs with crisp `1px` bordered Flex `box` pills (`#FFFFFF`/`#E4E0D9` and `#E7F4EC`/`#C2DEC9`), redesigned `เช็กกล้องว่าง` rows into compact 1-row horizontal layouts (daily rate + inline multi-day total on the left, compact `จอง` + `ราคา` pills on the right, `วันว่างถัดไป` on unavailable rows), and changed `ไม่ว่าง: 0` from amber to neutral gray.
- `src/read-workflows.mjs`: raised `AVAIL_PAGE` from `4` to `6`.
- `scripts/preview/preview.js`: added `span` bold weight rendering for Flex `text.contents`.
- `docs/design-system.md`, `docs/product-spec.md`, `docs/fourth-pass-verification.md`: updated to match.

## Checks
- `npm test`: 305/305 tests passing.
- `npm run preview:snapshots` & `node scripts/smoke-ux-cards.mjs --json`: 0 errors.
- `detect.js src --platform web --json`: 0 findings; `record.js --check`: 22/22 files kept.
- Playwright visual checks on Home, Availability (`390px` & `320px`), Conflict, and Finance confirmed clean pill sizing, readable contrast, and zero clipping.
