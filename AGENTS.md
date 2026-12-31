# Koichao engineering instructions

Koichao is the internal LINE front end for a small Thai camera-rental business. Notion is authoritative. Follow the owner's latest approved decisions and the business team's private operating guide; this public file deliberately omits private links, records and credentials.

## Before implementation

- Inspect latest branch, README, [product spec](docs/product-spec.md), [design system](docs/design-system.md), [acceptance tests](docs/acceptance-tests.md), and latest [verification report](docs/third-pass-verification.md). Establish the current baseline and list intended changes. Design-first requests do not authorize implementation.
- Keep the small Node.js architecture, Thai interface, Asia/Bangkok dates and THB. Do not introduce new data stores, pricing/discount/deposit/refund policies, access rules, schema or deployment changes without approval. Keep versions below 1.0 until the owner explicitly decides otherwise.
- Honor exact invocation: no ambient replies, provider calls, reads, session changes or writes in DM or groups. An active session never authorizes bare chat. Explicit commands, authorized postbacks and reliably verified intentional prompt replies/mentions only.
- Deterministic-first: structured actions, validated date ranges, inventory, rates, calculations, conflicts, eligibility and permissions belong in code. AI helps interpret ambiguous, intentional language. Never give the model write authority or accept guessed values. Limit provider context; synthetic data only for tests. Production paid-provider use is already configured, not a permission for new providers.
- Scope all drafts, selection tokens, read contexts and fingerprints to the correct actor/chat. Preserve suspended work, selected filters/paging and exact return origin. Preserve one-time confirmation, fresh authoritative checks, durable POSIX private state, serialized writes and uncertain-outcome reconciliation. Never assume unknown payment is zero.
- Never expose secrets, private records or state in source, screenshots, fixtures or logs. No unapproved live test writes/customer messages/deployment. Retain existing webhook and access controls.

## Definition of done

Run Node 22+ Linux `npm test`, `npm run preview:snapshots`, synthetic card checks; inspect actual rendered outputs on narrow/typical/desktop sizes in light/dark surroundings. Compare to design references, exercise real postbacks and workflow transitions, fix issues, rerender, rerun. Tests alone are not visual evidence. Prefer one obvious primary CTA, compact rows, short Thai labels and stable context. Native LINE checks or separately documented manual QA are required; schema validation and preview approximations do not establish native appearance. Keep CI secretless and opt-in external smokes separate. Review every requirement, report blockers and remaining risks honestly, and update permanent docs plus private project timeline/snapshot after substantive work. Code in the repository; deployment runner should only pull, validate and deploy authorized commits.
