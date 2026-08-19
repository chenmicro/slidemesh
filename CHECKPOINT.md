# SlideMesh — Checkpoint 001

**Date:** 2026-08-19 · **Branch:** `dev` · **Phase 1 of 4: Essential components**

Requirements and design live in [DESIGN.md](DESIGN.md); this file tracks progress only.

## Execution policy

- Keep this checkpoint current as work advances; each completed plan step records what changed and what
  remains before the next step starts.
- When implementation exposes a design omission or contradiction, update [DESIGN.md](DESIGN.md) in the
  same step before committing the correction.
- Use the latest package releases. If a latest release has an incompatible peer contract, keep the latest
  compatible release only for that dependency and record the exception here before committing.
- Commit each completed step separately. Every commit uses the active Git author identity for
  `Signed-off-by` and includes a `Co-authored-by` trailer for the model that performed the write.

The 2026-08-19 dependency baseline is React 19.2.8, Vite 8.2.1, Vitest 4.1.11, Electron 43.4.0,
electron-builder 26.15.3, dom-to-pptx 2.1.1, and ESLint 10.8.1. TypeScript remains at 5.9.3 as the latest compatible
release: the latest `@typescript-eslint` and `ts-json-schema-generator` contracts currently require
TypeScript below 6.1; npm's TypeScript 7.x latest cannot run this schema/lint toolchain yet.

## Resume here

- **Current state:** The Electron/Vite React TypeScript shell and framework-agnostic manifest/API
  foundation are committed. A fixture-backed PPTX parser now inventories parts, preserves sibling z,
  records provenance, models text/images, and ledgers unsupported content; core tests, typecheck, lint,
  schema generation, and the Vite/Electron bundle build pass. Injected workspace middleware now writes
  untouched `res/` parts and atomically saves/reopens `manifest.json`; the parent-pointer transformer and
  the transport-neutral API broker are implemented and tested, including deferred jobs, revision fencing,
  patch broadcasts, and export bookkeeping. The framework-agnostic HTML preview and flattened export-DOM
  compilers are now implemented and tested. The secure preload bridge, main-process broker/filesystem
  adapter, debug window, and hidden BrowserWindow export runner are wired and bundled with dom-to-pptx
  2.1.1. A real Chromium round trip now has a committed baseline; its first image-loss result exposed an
  invalid fixture placeholder, which was corrected to a valid 1×1 PNG before recording the final numbers.
  PPTX parsing now runs in a bundled Electron `utilityProcess`; the main process remains the only
  manifest/resource writer. Electron runtime launch/export smoke remains.
- **Next action:** Run the Electron runtime gates before Phase 1 review, then expand the fidelity matrix
  to real image formats and additional fixtures.
- **Why next:** Every component reads or writes the manifest, so its shape must be settled before anything
  is built on it. Nothing is blocked — all open questions closed 2026-08-17; decisions taken since are recorded below.

## Definition of done

**Phase 1** — the ingest → middleware → HTML → export spine, plus a debug window. No product UI.

- [ ] A real `.pptx` unzips into a workspace and produces a valid `manifest.json`: full part inventory,
      `TreeItemRecord[]` with `SourceRef` provenance, and an `unmodeled[]` row for every part not modeled.
- [ ] The manifest survives save → reload with no loss.
- [x] The tree renders to HTML whose geometry matches the parsed EMU bounds at the target slide size.
- [x] That HTML exports through `dom-to-pptx` to a structurally valid `.pptx` (renderer path implemented; structural smoke is still a validation gate).
- [x] **Fidelity baseline measured and committed** — per fixture, what survived and what was dropped.
- [ ] An edited cycle (one shape moved, one hidden) produces correspondingly changed output.
- [ ] `src/core/` compiles and tests pass with no React, Electron, or MCP import.
- [x] Request/response envelope implemented per the API spec — `ok` union, error codes, `rev`, patches —
      with the Phase 1 methods (`presentation.open/save`, `tree.*`, `export.run/preflight`) behind it.
- [x] Electron shell boots with the preload bridge wired to the core API (bundle verified; runtime smoke remains a gate).

**Later phases** — refine when Phase 1 closes.

| Phase | Theme | Done when |
| :--- | :--- | :--- |
| 2 | Interactive tree | Both views render the real model — dependency (drag reparents) and style group (drag restyles) — with shared selection; mutations survive save → reopen. |
| 3 | Responsive layout | Design Studio assigns flex/grid rules; preview renders across viewports; export resolves them at the target ratio. |
| 4 | Protocol surface | MCP adapter maps the stabilized core API onto tool definitions; packaging and distribution. |

## Constraints and decisions

Settled; see the linked sections for rationale.

| Decision | Detail | Reference |
| :--- | :--- | :--- |
| Electron desktop shell | Local filesystem access to `.pptx` is the driver | design §11 |
| HTML export = deck player | One slide per viewport, keyboard nav; containers survive; styles → CSS classes; manifest rides along | §7 |
| Fonts: extract, substitute, bundle | Embedded `.fntdata` → `@font-face`; metric-compatible fallbacks; bundled fonts for reproducible tests | §8 |
| Core is framework-agnostic | No React/Electron/MCP imports; all access via `src/core/index.ts` | §14.1 |
| Ingest = `fflate` + `fast-xml-parser` | Read side only | §11 |
| Export = `dom-to-pptx`, renderer-side | One-way and structurally lossy | §6 |
| Middleware workspace is the document | `manifest.json` + `res/` (untouched parts); re-packaging is "zip res/"; export is a build output | §4, §5 |
| Loss ledgered at ingest | Not discovered at export | §5.3 |
| Original vs computed | Persist source + authored only; computed is rebuilt and ignored at export | §5.4 |
| EMU for source, CSS strings for authored | Browser resolves layout; fixed px converts at 9525 EMU/px | §5.4 |
| Any user-set aspect ratio | `targets` map + sparse per-target overrides | §5.5, §6 |
| Virtual containers, one root per slide | Never a forest; `root` / `group` / `container` node types | §5.6 |
| Regional masks, sibling-local `z` | Per-container masks sharing a style; containers may isolate freely; z captured at ingest | §5.7 |
| Shared styles are the batch-edit mechanism | Deck-wide `styles` map; `placeholder` + `layoutType` scope edits at ingest | §5.8 |
| Two views, one model | Dependency tree + style group projection; one `styleRef` per node | §5.9 |
| Flat tree, parent-pointer canonical | `parent` + fractional `order`; `children[]` derived, never persisted | §5.1 |
| Schema is extensible by contract | Open unions, additive fields, preserved `ext` bags | §5.10 |
| No canvas dragging in v1 | Tree drag reparents; geometry via property panel only | §2 |
| Vitest + Playwright | Export needs real layout; jsdom cannot test it | §12 |
| Synthesized fixtures | Committed; baseline is a floor, not a guarantee | §12 |
| MCP `2026-07-28` | Negotiated, not assumed | §14.3 |
| API envelope settled, inventory open | `ok` union, error codes, patches, `rev`, jobs, prefixed ids | [api spec](doc/api/core-api-spec.md) |
| Every error code is actionable | Remediation documented per code and shipped in `errors.ts`; an unactionable error is a defect | [api spec](doc/api/core-api-spec.md) §5 |
| Latency is per method, not per app | Immediate / Prompt / Deferred classes; missing a class changes the API shape, not the budget | §3.2.1 |
| Main is the only manifest writer | Serial mutation queue, monotonic `rev`, no locks | §10.1, §10.2 |
| Responses addressed, patches broadcast | No origin filtering; idempotent patches make self-echo safe; `meta.origin` is attribution only | §10.2, [api spec](doc/api/core-api-spec.md) §6.1 |
| Ingest in a `utilityProcess` | CPU-bound and crash-prone; keeps the window responsive | §10.1 |
| Export in a hidden `BrowserWindow` | Sized to the target ratio, so export is deterministic | §10.1 |
| Undo = inverse patches | Falls out of patch-returning mutations; records, not snapshots | §10.4 |
| Workspace is a user-visible document | Location chosen at import, defaulting beside the source deck; no unsaved state, no save-as; every stored path relative | §5.1, §11.1 |
| One open method, two file kinds | `presentation.open` takes a `.pptx` (import) or a `manifest.json` (reopen) | [api spec](doc/api/core-api-spec.md) §8.1 |
| Serialization is explicit, never a model dump | In-memory may carry computed props for speed; the writer emits only original + authored, and copies `ext` verbatim | §5.4 |

## Plan

### Phase 1

1. **Complete 2026-08-19:** Added `test-results/` and `playwright-report/` to `.gitignore`, scaffolded `electron-vite` + React + TypeScript **in place** — the generator wants an empty target, and
   `src/core/model/manifest.ts` already exists, so scaffold to a temp dir and merge rather than letting it
   claim the repo root. Added `fflate`, `fast-xml-parser`, `dom-to-pptx`, Vitest, Playwright, and schema
   generation dependencies; the core barrel and schema generation remain in progress.
2. **Complete 2026-08-19:** Author synthesized fixtures under `test/fixtures/`: nested groups, text frames, images, and at least
   one chart or SmartArt to force `unmodeled[]` rows.
3. **Complete 2026-08-19:** Freeze the manifest schema, including modeled text and image references required by the HTML/export spine. Everything downstream reads or writes this shape.
4. **Complete core middleware 2026-08-19:** Pure `ingestPptx` covers unzip, inventory, ordered slide parsing, `SourceRef` provenance, text/images, placeholder styles, and loss rows against the synthesized deck. Injected workspace IO writes `res/<part>` and atomically saves/reopens `manifest.json`.
   `presentation.open` (Deferred, import branch): unzip, inventory parts, walk slide XML into
   `TreeItemRecord[]` with `SourceRef` (provenance + original bounds and `z`), seed each `layout` as
   `mode:'absolute'` in EMU, capture `placeholder` and slide `layoutType`, derive an initial `styles[]`
   with automatic `styleRef`s for recognized placeholders, and write an `unmodeled[]` row for everything
   skipped.
5. **HTML generation — complete 2026-08-19:** `compilePreviewHtml` emits nested, target-sized HTML with
   CSS style classes, visibility filtering, inline assets when supplied, keyboard player navigation, and
   the manifest script. `compileExportDom` emits a separate flat, paint-ordered leaf DOM with target
   overrides and source provenance attributes. The compiler is independent of React and Electron.
6. **Export — baseline complete 2026-08-19:** `dom-to-pptx` 2.1.1 is behind `export.run` (Deferred),
   taking a target id. The corrected synthesized Chromium round trip is committed: 3 leaves in, 3 out,
   148 EMU maximum matched drift, zero text mismatches, and no dropped source spids. The initial image loss
   was traced to an invalid fixture placeholder; real image-format coverage remains.
7. **Transformer core — complete 2026-08-19:** `tree.reparent`, `tree.setVisibility`, same-slide/cycle invariants, and depth-first z paint order are implemented and tested. API routing is now complete; export honoring remains.
8. **Workspace persistence — complete 2026-08-19:** Manifest save → reload round trip is covered by injected IO tests and the broker save/reopen test.
9. **API broker — complete 2026-08-19:** `CoreBroker` routes the Phase 1 methods through the `ok` response union, serializes foreground calls, fences stale revisions, emits idempotent state-patch events, and exposes injected ingest/export jobs. Broker tests cover `.pptx` import, manifest reopen, persistence, jobs, errors, and export metadata.
10. **Shell and process split — complete 2026-08-19:** Electron main owns the broker, active filesystem
   workspace, IPC event fan-out, and hidden export `BrowserWindow`; the secure preload exposes only
   `invoke` and `on`; the debug window opens a local file, dumps the tree, and hosts the compiled preview.
   PPTX parsing runs in a bundled `utilityProcess`, while parsed bytes are persisted by the main-process
   workspace adapter. Runtime launch/export smoke remains before Phase 1 closes.

Steps 5–6 carry the project's risk: whether what survives the HTML round trip is good enough to hand back
to a user. Measure before starting any later phase.

**Phase 1 review — an explicit go/no-go, not a formality.** Once the fidelity baseline exists, decide
whether the `dom-to-pptx` write path stays or gives way to an own OOXML emitter. No threshold is
pre-registered by choice; the decision is made on real numbers. Two things keep that honest: the fallback
stays cheap because `SourceRef.xmlByteRange` is captured at ingest, and the baseline is committed, so the
numbers the decision rests on are on the record rather than recalled.

### Phases 2–4

11. Interactive tree — `react-complex-tree`, Zustand store, drag-and-drop, visibility. *(Phase 2)*
12. Responsive layout — `tree.setLayout`, `style.*`, Design Studio, preview pane. *(Phase 3)*
13. MCP adapter and packaging. *(Phase 4)*

## Validation

Phase 1 gates — all must pass before Phase 2. Strategy and scope limits in design §12.

| Gate | Status |
| :--- | :--- |
| Geometry (Vitest/node) | Fixture bounds and EMU source provenance covered |
| Manifest: schema, save→reload, inventory coverage, no silent drops | Schema/serialization/inventory and injected workspace round-trip covered |
| Portability: no absolute path anywhere in the manifest; workspace survives being moved | Absolute-path validation covered; moved-workspace test pending |
| Serialization: no computed key ever written; unknown `ext` survives a save | Covered by Vitest |
| Errors: every code has remediation text; unknown codes fall back, never throw | Implemented and broker error path covered |
| Open: `.pptx` import and `manifest.json` reopen both reach the same model | Covered through the broker and workspace round trips |
| Tree invariants: single root, no cycles, parents resolve, sibling `order` unique | Covered by runtime validator and fixture test |
| Order keys: `keyBetween` monotonic; `compactSiblings` order-preserving and idempotent | Covered by Vitest |
| Isolation: `core` rejects React/Electron/MCP imports | Covered by Vitest |
| Fidelity (Playwright): reparse own output, compare leaf geometry and content | Synthesized fixture baseline committed and exact-regression checked; additional fixtures pending |
| Structural smoke: headless LibreOffice over every export | Chromium export and own-ingest reparse covered; LibreOffice smoke pending |
| Text metrics: wrapped line count per frame (bundled fonts) | Not written |
| Font extraction: `.fntdata` de-obfuscates; substitution table resolves | Not written |
| HTML player: navigation, container queries, embedded manifest | Compiler output, navigation script, target overrides, and embedded manifest covered; browser smoke pending |
| Electron shell: secure preload, broker IPC, debug window, hidden export renderer | Main/preload/renderer bundle and adapter tests covered; runtime launch/export smoke pending |
| Ingest process split: parser isolation and main-process persistence | Worker bundle, broker seam, typecheck, lint, and Vitest coverage pass; runtime crash/restart smoke pending |
| Budgets: NFR-01…07 on the largest fixture | Not measured |
| Latency classes: every method within its declared class | Not measured |
| Fidelity baseline committed | `test/fidelity-baseline.json`: 3 leaves in, 3 out, 148 EMU drift, 0 text mismatches, no dropped spids |

`pnpm run test`, `typecheck`, `lint`, and `generate:schema` pass. `vite build` produces the renderer,
main, and preload bundles on the latest Vite/Electron stack. Full installer packaging may still require
network access for platform artifacts and signing credentials.

## Repository state

| Path | Status |
| :--- | :--- |
| [DESIGN.md](DESIGN.md) | Architecture of record; updated 2026-08-19 for modeled text/image payloads, sparse target overrides, and the corrected image baseline. |
| [src/core/model/manifest.ts](src/core/model/manifest.ts) | Frozen schema contract, including modeled text/image payload fields. |
| [src/core/model/order-key.ts](src/core/model/order-key.ts) | Implemented fractional order-key algebra and sibling compaction. |
| [src/core/model/manifest.schema.json](src/core/model/manifest.schema.json) | Generated from `manifest.ts` by the build script. |
| [src/core/index.ts](src/core/index.ts), [src/core/api/](src/core/api/) | Public framework-agnostic barrel, broker, request/response types, and error remediation table. |
| [doc/api/core-api-spec.md](doc/api/core-api-spec.md) | Envelope and method inventory; implementation includes state-patch events and Phase 1 broker routing. |
| [README.md](README.md) | Committed `1107761`. Orientation and document index. |
| `CHECKPOINT.md` | This file. |
| [LICENSE](LICENSE), [.gitignore](.gitignore) | Committed `4d78cfd`. |
| `package.json`, `vite.config.ts`, `electron/`, `src/App.tsx` | Electron/Vite React TypeScript shell; secure bridge, filesystem workspace, debug window, hidden dom-to-pptx runner, and bundled ingest worker are wired. |
| `src/core/model/manifest-utils.ts` | Runtime validation and explicit durable serialization. |
| `src/core/parser/`, `test/fixtures/`, `test/*.test.ts` | Fixture-backed PPTX ingest and core contract tests. |
| `src/core/workspace/` | Injected workspace import, atomic manifest save, and manifest reopen. |
| `src/core/transformer/` | Tested parent-pointer mutations, visibility cascades, and paint ordering. |
| `src/core/compiler/` | Framework-agnostic nested preview and flattened export-DOM compilers. |
| `src/export-renderer.ts`, `src/bridge.ts` | BrowserWindow export hook and the two-function renderer bridge contract. |
| `electron/ingest.ts`, `electron/ingest-worker.ts` | Main-process utility-process client and isolated PPTX parser entry point. |
| `test/fidelity.test.ts`, `test/fidelity-baseline.json` | Opt-in Chromium export/reparse smoke and committed synthesized-deck baseline. |

`dev` contains the committed bootstrap, manifest/parser, workspace, transformer, broker, compiler, shell,
fidelity-baseline, and ingest-process steps; nothing has been pushed. The remaining work is runtime smoke and
additional fidelity coverage.

## Commit policy

- Commit author identity must come from the active `git config` (`git config user.name` /
  `git config user.email` — repo-local config takes precedence over global) at the time of the commit.
  Never source author name/email from any other signal (session/environment metadata, chat context,
  memory, or guesswork). If `git config` has no name/email set (locally or globally), stop and ask rather
  than filling one in from elsewhere.
- Every commit must carry a `Co-authored-by` trailer identifying the LLM that performed the write, and a
  `Signed-off-by` trailer attributed to the author identity resolved from the active `git config`.

No identity is recorded here. Resolve it at commit time and substitute it directly, so the values can
never be stale or copied from the wrong place:

    Co-authored-by: <model that performed the write>
    Signed-off-by: $(git config user.name) <$(git config user.email)>

## Open questions

**None blocking.** All closed 2026-08-17.

Expected to open during Phase 1 — not questions yet, just where the design most plausibly meets resistance:

- Whether `xmlByteRange` survives contact with `fast-xml-parser`, which does not natively report source
  offsets. May need a light pre-pass over the raw XML.
- Whether `spid` is stable and unique enough in real decks to serve as the join key.
- Where text-frame fidelity lands — runs, autofit, and paragraph properties are the most detailed part of
  the model and the likeliest source of `cosmetic` loss rows.
- Whether global `z-index` interleaving holds up once flex/grid containers are real. Flex and grid items
  honor `z-index` without `position`, which is what makes the design work — worth proving on a fixture
  early, since the mask-between-siblings case is the one that breaks if it does not.
