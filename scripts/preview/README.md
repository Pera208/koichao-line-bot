# Development-only visual/interaction harness

No credentials, live LINE/Notion/model calls, or customer records. The local server binds to 127.0.0.1; its writes live only in the synthetic in-memory fixture. Do not expose this service publicly. The fixture is based on 5 Jan 2027, 12:00 Bangkok time. Choose another fixture to reset the conversation. Staff A and B can operate separately in the same group; DM is also available. Every control invokes its actual production action payload against createHandler and createOperations, including message/quick replies, date pickers and postbacks. Links to external sites are deliberately disabled in preview. When a provider is needed, an instrumented fake provider returns unavailable; this is deterministic and never calls AI.

    node scripts/preview/server.mjs
    # Open http://127.0.0.1:4174
    node --test test/preview.test.mjs
    node scripts/preview/server.mjs --json .preview/snapshots.json
    # Offline screenshot approximation (Pillow with RAQM and Noto Sans/Thai fonts)
    python scripts/preview/render.py .preview/snapshots.json
    # Optional more faithful browser CSS approximation, only with preinstalled Playwright + Chromium
    python scripts/preview/render-browser.py

Outputs: .preview/png/<screen>-<width>-<theme>.png and layout-report.json (CSS pixel heights, potential overflowing text). Browser script outputs .preview/browser/... and checks clipped labels and small tappable areas. Widths 320, 360, 390, 430, 640; surrounding themes dark and light. Optional --screens home,review,availability or --widths 320,390 / --themes dark reduce a render. Snapshots use the actual handler response at generation time, not a hard-coded copy of the design. The renderer covers the project's current Flex boxes, text, images, buttons and separators; it is not a full LINE renderer. The snapshot renderer approximates fonts, flex, padding, and Thai wrapping. Its quick replies wrap into rows for inspection, whereas native LINE scrolls horizontally. Browser CSS preview scrolls horizontally. Icon assets are served from the repository; preview does not validate externally hosted URLs. **Neither approximation establishes actual LINE typography or native action handling**.

Interaction check:
1. Fixture home, click availability (calendar-search), choose start and end (e.g. 8 and 12 Jan); click next page if necessary; open a price action on a free camera. Tap create booking.
2. Enter #ส่งข้อความ ลูกค้า: คุณนที (สมมติ) and missing fields using explicit submissions, or all of customer/methods/contact in one multi-line message. The date/price/camera context stays with the draft. Ordinary group chat should produce no reply and no call counter change. Switch to B; B's own read should not touch A's draft; switch back.
3. Confirm the synthetic booking, then repeat its confirmation: one write total. Check it in schedule; open edit and cancel without writing, then send handover/payment/return commands on eligible fixtures.
4. Review unknown payments vs paid/partial payments, mixed overdue home, no-overdue and empty home, error, long multi-camera booking and conflicts. Open rows and navigate back. Test light and dark at 320/390 first, then other widths.

Native acceptance remains separate: on authorized LINE test setup, verify the same flow in a narrow phone and desktop chat. Do not use actual customer bookings for synthetic testing. Confirm the camera icons, exact Thai labels, buttons' tappable areas, all dates and status count, all back destinations, and whether the warm white card remains readable against both surroundings. Confirm actual icon URL availability and use the opt-in LINE schema smoke script separately if credentials/authorization are present.
