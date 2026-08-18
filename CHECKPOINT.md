# SlideMesh — Checkpoint 001

**Date:** 2026-08-19 · **Branch:** `dev` · **Phase 1 of 4: Essential components**

Requirements and design live in [DESIGN.md](DESIGN.md); this file tracks progress only.

## Resume here

- **Current state:** The Electron/Vite React TypeScript shell and dependency/test command surface are
  scaffolded. The manifest schema, core API contracts, tree mutations, and PPTX parser are now being
  implemented; no real deck has been validated yet.
- **Next action:** Complete the framework-agnostic core barrel, generated JSON Schema, and tests, then
  validate the PPTX ingest path against synthesized fixtures.
- **Why next:** Every component reads or writes the manifest, so its shape must be settled before anything
  is built on it. Nothing is blocked — all open questions closed 2026-08-17; decisions taken since are recorded below.

## Definition of done

**Phase 1** — the ingest → middleware → HTML → export spine, plus a debug window. No product UI.

- [ ] A real `.pptx` unzips into a workspace and produces a valid `manifest.json`: full part inventory,
      `TreeItemRecord[]` with `SourceRef` provenance, and an `unmodeled[]` row for every part not modeled.
- [ ] The manifest survives save → reload with no loss.
- [ ] The tree renders to HTML whose geometry matches the parsed EMU bounds at the target slide size.
- [ ] That HTML exports through `dom-to-pptx` to a structurally valid `.pptx`.
- [ ] **Fidelity baseline measured and committed** — per fixture, what survived and what was dropped.
- [ ] An edited cycle (one shape moved, one hidden) produces correspondingly changed output.
- [ ] `src/core/` compiles and tests pass with no React, Electron, or MCP import.
- [ ] Request/response envelope implemented per the API spec — `ok` union, error codes, `rev`, patches —
      with the Phase 1 methods (`presentation.open/save`, `tree.*`, `export.run/preflight`) behind it.
- [ ] Electron shell boots with the preload bridge wired to the core API.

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
2. Author synthesized fixtures under `test/fixtures/`: nested groups, text frames, images, and at least
   one chart or SmartArt to force `unmodeled[]` rows.
3. **Freeze the manifest schema.** Everything downstream reads or writes this shape.
4. **Ingest → middleware** — `presentation.open` (Deferred, import branch): unzip, inventory parts, walk slide XML into
   `TreeItemRecord[]` with `SourceRef` (provenance + original bounds and `z`), seed each `layout` as
   `mode:'absolute'` in EMU, capture `placeholder` and slide `layoutType`, derive an initial `styles[]`
   with automatic `styleRef`s for recognized placeholders, and write an `unmodeled[]` row for everything
   skipped.
5. **HTML generation** — tree → absolutely-positioned HTML matching the parsed bounds, with sibling `z`
   applied as `z-index`. Plus the flattened, z-sorted export DOM (design §6), a separate render path
   from the preview.
6. **Export** — `dom-to-pptx` behind `export.run` (Deferred), taking a target id;
   **measure the fidelity baseline across every fixture before building anything on top of it.**
7. **Transformer core** — `tree.reparent`, `tree.setVisibility` (both Immediate), with export honoring both.
8. **Workspace persistence** — manifest save → reload round trip.
9. **Shell and process split** — Electron main hosting broker + job queue, the ingest `utilityProcess`,
   the hidden export `BrowserWindow`, and a preload bridge exposing only `invoke` and `on`. A debug window
   that opens a file and dumps the tree is enough UI for Phase 1.

Steps 5–6 carry the project's risk: whether what survives the HTML round trip is good enough to hand back
to a user. Measure before starting any later phase.

**Phase 1 review — an explicit go/no-go, not a formality.** Once the fidelity baseline exists, decide
whether the `dom-to-pptx` write path stays or gives way to an own OOXML emitter. No threshold is
pre-registered by choice; the decision is made on real numbers. Two things keep that honest: the fallback
stays cheap because `SourceRef.xmlByteRange` is captured at ingest, and the baseline is committed, so the
numbers the decision rests on are on the record rather than recalled.

### Phases 2–4

10. Interactive tree — `react-complex-tree`, Zustand store, drag-and-drop, visibility. *(Phase 2)*
11. Responsive layout — `tree.setLayout`, `style.*`, Design Studio, preview pane. *(Phase 3)*
12. MCP adapter and packaging. *(Phase 4)*

## Validation

Phase 1 gates — all must pass before Phase 2. Strategy and scope limits in design §12.

| Gate | Status |
| :--- | :--- |
| Geometry (Vitest/node) | Not written |
| Manifest: schema, save→reload, inventory coverage, no silent drops | Not written |
| Portability: no absolute path anywhere in the manifest; workspace survives being moved | Not written |
| Serialization: no computed key ever written; unknown `ext` survives a save | Not written |
| Errors: every code has remediation text; unknown codes fall back, never throw | Not written |
| Open: `.pptx` import and `manifest.json` reopen both reach the same model | Not written |
| Tree invariants: single root, no cycles, parents resolve, sibling `order` unique | Not written |
| Order keys: `keyBetween` monotonic; `compactSiblings` order-preserving and idempotent | Not written |
| Isolation: `core` rejects React/Electron/MCP imports | Not written |
| Fidelity (Playwright): reparse own output, compare leaf geometry and content | Not written |
| Structural smoke: headless LibreOffice over every export | Not written |
| Text metrics: wrapped line count per frame (bundled fonts) | Not written |
| Font extraction: `.fntdata` de-obfuscates; substitution table resolves | Not written |
| HTML player: navigation, container queries, embedded manifest | Not written |
| Budgets: NFR-01…07 on the largest fixture | Not measured |
| Latency classes: every method within its declared class | Not measured |
| Fidelity baseline committed | Not measured |

Nothing has been run — no test infrastructure exists yet.

## Repository state

| Path | Status |
| :--- | :--- |
| [DESIGN.md](DESIGN.md) | Committed `1107761`. Requirements & design; the architecture of record. |
| [src/core/model/manifest.ts](src/core/model/manifest.ts) | Schema contract plus modeled text/image payload fields; runtime implementation in progress. |
| [src/core/model/order-key.ts](src/core/model/order-key.ts) | Fractional order-key implementation in progress. |
| [doc/api/core-api-spec.md](doc/api/core-api-spec.md) | Committed `1107761`. Envelope fixed, method inventory open. Its types will live in `src/core/api/types.ts`. |
| [README.md](README.md) | Committed `1107761`. Orientation and document index. |
| `CHECKPOINT.md` | This file. |
| [LICENSE](LICENSE), [.gitignore](.gitignore) | Committed `4d78cfd`. |
| `package.json`, `vite.config.ts`, `electron/`, `src/App.tsx` | Electron/Vite React TypeScript bootstrap; dependency and test scripts are present. |
| `src/core/api/`, `src/core/model/manifest-utils.ts`, `src/core/parser/`, `src/core/transformer/` | Initial framework-agnostic implementation in progress; not yet committed as a completed step. |

Two commits on `main`: `4d78cfd` (initial, already on `origin/main`) and `1107761` (design set). `dev`
branches from `1107761` and carries this file. Nothing beyond the initial commit has been pushed.
Working tree contains the bootstrap plus the uncommitted core implementation for the next step.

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
