# SlideMesh — Checkpoint 002

**Date:** 2026-08-19 · **Branch:** `dev` · **Phase 1 of 4: Essential components**

Supersedes checkpoint 001, rewritten after the 2026-08-19 design and code review.

Requirements and design are in [DESIGN.md](DESIGN.md); house rules are in
[doc/conventions.md](doc/conventions.md). **This file holds progress only, and depends on those two —
never the reverse.** Design decisions are made there and cited here; measurements, statuses, and
corrections are made here and never restated there.

## Execution policy

- Keep this checkpoint current as work advances; each completed step records what changed and what
  remains before the next step starts.
- When implementation exposes a design omission or contradiction, update [DESIGN.md](DESIGN.md) in the
  same step before committing the correction. When it exposes a general rule, propose it for
  [doc/conventions.md](doc/conventions.md); points there are added, modified, or deleted only on
  explicit confirmation.
- Use the latest package releases. If a latest release has an incompatible peer contract, keep the
  latest compatible release only for that dependency and record the exception here before committing.
- Commit each completed step separately. Every commit uses the active Git author identity for
  `Signed-off-by` and includes a `Co-authored-by` trailer for the model that performed the write.

The 2026-08-19 dependency baseline is React 19.2.8, Vite 8.2.1, Vitest 4.1.11, Electron 43.4.0,
electron-builder 26.15.3, dom-to-pptx 2.1.1, and ESLint 10.8.1. TypeScript remains at 5.9.3 as the
latest compatible release: the latest `@typescript-eslint` and `ts-json-schema-generator` contracts
currently require TypeScript below 6.1; npm's TypeScript 7.x latest cannot run this schema/lint
toolchain yet.

## Stability window

Per design §5.10 and CONTRACT-01: **the manifest schema, the API envelope, the error vocabulary, and
the exported HTML are provisional through Phase 4.** There is no partial release, so nothing outside
this repository consumes them, and nothing may be labelled frozen before v1.

- `schemaVersion` stays `1` and is not bumped for breaking changes before v1.
- **No migration code is written.** A workspace on an outdated shape is rebuilt by re-importing its
  source deck (CONTRACT-02). Dogfooding workspaces are disposable by policy.
- Provisional means current and changed with cause, not undecided. A change still gets recorded here.
- The cost of a pre-freeze change is not zero — it scales with the code already built on the old
  shape. Contract-shaped decisions are therefore still sequenced early, for internal rework rather
  than external breakage.

## Resume here

**Current state.** The Electron/Vite React TypeScript shell, the framework-agnostic core (manifest,
order keys, parser, transformer, compiler, broker, workspace), the secure preload bridge, the
main-process adapter, the hidden export `BrowserWindow`, and the `utilityProcess` ingest split are all
committed. `pnpm run test` passes 19 tests with 1 skipped; typecheck, lint, schema generation, and the
Vite/Electron bundle build pass.

A design and code review on 2026-08-19 read the whole implementation against DESIGN.md and produced
the findings below. **Several claims in checkpoint 001 were wrong and are corrected here** — most
importantly, the Electron bridge has never run, the HTML player has never worked, and the fidelity
gate does not run in a normal test invocation.

**Next action.** Work the corrections in the order given under *Corrections to existing
implementation* — silent gates first, then contracts, then correctness, then internals. Do not begin
Phase 2 on top of the current broker: the session restructure (C-04) changes the shape every later
phase builds on. **Ask the user for a real `.pptx`** when work resumes — the Phase 1 exercise below
needs one, and nothing else answers the open `spid` question.

## Review 2026-08-19 — findings

Ranked by severity. Every row is a defect in the implementation, not in the design, unless noted.
Verification column records how the finding was established.

| # | Finding | Verification |
| :--- | :--- | :--- |
| R-01 | The base stylesheet targets `.sm-slide`, `.sm-text`, `.sm-image`; the emitter produces hashed names (`sm-root_95igqt`). The player script finds zero slides, no slide is ever hidden, and `white-space: pre-wrap` never applies to text in preview or export. | Compiled the fixture and inspected emitted classes |
| R-02 | Deferred jobs run outside the queue: a completing ingest overwrites a manifest mutated meanwhile and resets `rev` to 0; `export.run` bumps `rev` with no patch broadcast; two opens race. | Read `CoreBroker.invoke`/`enqueueJob` |
| R-03 | `rev` resets per document while `RequestMeta.workspaceId` is declared, documented, and never read — a token from the previous deck can validate against the current one. | Read broker + `grep workspaceId` |
| R-04 | `placeholderOf` searches descendants, so a `p:grpSp` inherits its child's `p:ph` and gets a placeholder plus a `styleRef`. Corrupts the scoping that batch editing depends on (design §5.8). | Emitted classes show the style on the group |
| R-05 | Group child coordinate spaces (`a:chOff`/`a:chExt`) are ignored and unledgered. Design §5.2 now states bounds are slide-absolute; ingest does not resolve the nesting. | Read `sourceBounds`; fixture omits `chOff`, so nothing catches it |
| R-06 | `validateManifest` never checks `unmodeled`, which the serializer maps over: a manifest missing the key validates clean and throws at save. | Read validator + serializer |
| R-07 | The parser throws bare `Error`, so corrupt/encrypted decks surface as `IO_ERROR` or `INTERNAL` rather than `PARSE_ERROR` (design §3.5). | Read `ingestPptx` + `errorCodeFor` |
| R-08 | The preload is emitted as `preload.mjs` with CommonJS content and loaded into a `sandbox: true` renderer. `window.slidemesh` will be undefined; the bridge has never run. | Inspected `dist-electron/preload.mjs` |
| R-09 | The fidelity gate is `it.skipIf(!process.env.SLIDEMESH_FIDELITY_SERVER)` with a hardcoded Chrome path, so it skips in every normal run; its baseline asserts exact equality on a drift value. | Test run reports 1 skipped |
| R-10 | Export returns the `.pptx` as base64 from `executeJavaScript`, and the ingest worker structured-clones the whole archive back to main. | Read `runBrowserExport`, `IngestWorker` |
| R-11 | `presentation.open`'s `workspacePath` is ignored; the host mutates `activeWorkspace.setRoot()` outside the queue instead. No other binding can open anything. | Read broker + `configureWorkspace` |
| R-12 | Compile is roughly O(slides² × nodes): `geometryFor`, `visibleIndex`, and `paintRankIndex` are rebuilt per slide over the whole tree, and `childrenOf` filters the full tree per call. Reasoned, not measured. | Read compiler |
| R-13 | Ingest is superlinear per slide: `elementByteRange` rescans and re-encodes the slide XML per shape, each slide is parsed twice, part hashing is serial. Reasoned, not measured. | Read parser |
| R-14 | `res/` is never cleaned on re-import, so a reused workspace directory keeps orphaned parts from the previous deck. | Read `persistPptxToWorkspace` |
| R-15 | Every `.rels` part is marked `modeled` so it stops needing a ledger row — the assertion was moved rather than satisfied (design §5.3). | Read `ingestPptx` tail |
| R-16 | `textFromBody` appends all `a:br` newlines after the runs instead of in place, so multi-line frames come out with breaks bunched at the end. | Read parser |
| R-17 | `ExportRecord.fidelity` is never written. Design §13 now defers this to Phase 4 with the CI gate as the interim control — no longer a defect, tracked as scope. | Read `runBrowserExport` |
| R-18 | The repository layout does not match design §11's role table; `src/` mixes core with renderer code, so the isolation gate can only be a text regex. | Read tree |
| R-19 | `presentationSlides` contains a dead ternary whose branches are identical. | Read parser |
| R-20 | `SourceRef.z` records declared order across all shapes, but authored `data.z` is set to the index among *modeled* shapes only — design §5.4 says authored `z` is seeded from `source`. Sibling order is preserved today; it bites when an unmodeled shape sits between two modeled ones and anything compares the two, such as reset-to-original or a fidelity check. | Read `parseShapeTree` |

**Not defects, recorded for completeness.** The API returns model records directly, so the manifest
schema is part of the wire contract; design §9 records this as a deliberate ARCH-03 exception with the
trigger for revisiting it. Cancellation, coalescing, and queue backpressure are designed (§10.2) and
unimplemented — they are Phase 2 work, listed there rather than as findings.

## Corrections to existing implementation

The order is the work order. Each correction names the rule or design section it satisfies. **Nothing
in Phase 2 starts before C-04 lands**, because the session shape is what every later phase builds on.

### Stage 0 — make the gates loud (do first)

| Id | Change | Satisfies |
| :--- | :--- | :--- |
| C-01 | Fidelity test provisions its own browser through Playwright and the bundled font set; delete the `skipIf` guard and the hardcoded Chrome path. A missing browser fails the run. | TEST-01, R-09 |
| C-02 | Baseline assertions become bounds (`toBeLessThanOrEqual`) for drift and mismatch counts; exact equality only for counts that are themselves the contract, such as dropped `spid`s being empty. | TEST-01, R-09 |
| C-03 | Add a player gate that asserts rendered behaviour rather than markup: exactly one slide visible, navigation advances it, a multi-line frame wraps. This is the test that would have caught R-01. | §12, R-01 |
| C-23 | Provision LibreOffice in CI and write the structural smoke over every export. Decided 2026-08-19 in preference to dropping the gate: a permanent "not written" row is the decay TEST-01 exists to prevent. | TEST-01, §12 |
| C-24 | Minimal budget harness: synthesize a 60-slide deck by repetition, time ingest and compile, record the numbers here. Needed before C-20 and C-21, which are otherwise speculative restructures. | NFR-02, NFR-05, R-12, R-13 |

### Stage 1 — contracts (cheap now, expensive after v1)

| Id | Change | Satisfies |
| :--- | :--- | :--- |
| C-04 | Model an open document as a value: `Session { id, manifest, rev, io }`. One commit path for every mutation; `rev` monotonic for the process lifetime and never reset on open; `workspaceId` minted at open, returned in `job.done`, stamped on every response and event, and rejected on mismatch. | ASYNC-01, ASYNC-03, R-02, R-03 |
| C-05 | A job's long phase runs off the queue; its commit re-enters the queue and revalidates the revision it began from. Applies to ingest and export alike. | ASYNC-02, R-02 |
| C-06 | Every `rev` advance publishes its patch in the same step, including `lastExport`. | ASYNC-01, R-02 |
| C-07 | Broker takes a `WorkspaceIO` **factory** and resolves it from `workspacePath` per `presentation.open`; the host stops calling `setRoot()` beside `invoke`. | API-02, R-11 |
| C-08 | Parser raises a typed parse failure; the broker maps it to `PARSE_ERROR` with remediation. Corrupt, truncated, and encrypted archives all land there. | API-03, R-07 |
| C-09 | Ingest resolves `a:chOff`/`a:chExt` once and stores slide-absolute EMU, retaining the declared child-space values. Add a fixture whose group actually uses a child space — the current one does not. | §5.2, R-05 |
| C-10 | Declare the binding matrix in the API spec: which methods each of Electron IPC, MCP, and CLI exposes. | API-01, API-04 |

### Stage 2 — correctness

| Id | Change | Satisfies |
| :--- | :--- | :--- |
| C-11 | One class vocabulary shared by emitter and stylesheet: structural classes are literal constants imported by both; only style-entry classes are derived, through a single exported function. | WEB-01, R-01 |
| C-12 | Preload is emitted as CommonJS (`.cjs` or a CJS-format `.js`) and the main process points at it. Then run the GUI smoke that has never run. | §10.5, R-08 |
| C-13 | `placeholderOf` reads the direct `p:nvSpPr/p:nvPr/p:ph` path instead of searching descendants. | §5.8, R-04 |
| C-14 | Generate the manifest validator from `manifest.schema.json` rather than hand-writing a second copy; `unmodeled` and every other persisted array are covered by construction. | DATA-01, R-06 |
| C-15 | Import clears `res/` before writing, or writes into a fresh directory. | §5.1, R-14 |
| C-16 | Part roles describe what actually happened; `.rels` parts are not relabelled to silence the ledger, and `kind` is specific where the content type says so. | §5.3, R-15 |
| C-17 | `textFromBody` emits `a:br` in document order. Fix the dead ternary in `presentationSlides` while there. | R-16, R-19 |
| C-25 | Seed authored `z` from `source.z` rather than from the modeled-item index, so the two agree on a slide containing unmodeled shapes. | §5.4, R-20 |

### Stage 3 — output shape and internals

| Id | Change | Satisfies |
| :--- | :--- | :--- |
| C-18 | HTML export writes a folder by default (`deck.html` + `assets/`), inlines only assets under threshold, always inlines subset `woff2` fonts, emits `loading="lazy"` with intrinsic dimensions, and attaches media only for the current slide and its neighbours. Single-file mode becomes an explicit option that reports estimated size. | WEB-02, §7 |
| C-19 | Ingest worker writes `res/` itself and returns only the manifest; the export renderer returns an `ArrayBuffer` over a port instead of base64 through `executeJavaScript`. | ARCH-02, R-10 |
| C-20 | Introduce a prepared document view built once per load — children index, visibility, paint order, slide index — and pass it to the compiler instead of rebuilding per slide. **Measure before and after**; a restructure justified by performance needs a number. | §5.4, R-12 |
| C-21 | Ingest: single ordered parse per slide, byte ranges computed in one pass, part hashing concurrent. Measure against NFR-02 first. | R-13 |
| C-22 | Move the tree to design §11's role layout and add the lint rule enforcing each directory's import set. Mechanical, no external contract, do it at a quiet moment. | ARCH-01, R-18 |

## Definition of done

**Phase 1** — the ingest → middleware → HTML → export spine, plus a debug window. No product UI.

- [ ] A real `.pptx` unzips into a workspace and produces a valid `manifest.json`: full part inventory,
      `TreeItemRecord[]` with `SourceRef` provenance, and an `unmodeled[]` row for every part not
      modeled. **This is an exercise, not a CI gate** (decided 2026-08-19): the deck is supplied by the
      user, stays out of the repository, and the run asserts only that nothing crashes, the ledger
      accounts for every part, and every `spid` is unique within its slide. Synthesized fixtures remain
      the committed gates, so TEST-01 is not bent. *Ask the user for the deck when work resumes.*
- [x] The manifest survives save → reload with no loss. *(Injected-IO round trip plus broker
      save/reopen.)*
- [x] The tree renders to HTML whose geometry matches the parsed EMU bounds at the target slide size.
- [ ] The HTML player works: one slide visible at a time, navigation advances it, text wraps.
      *(Blocked by R-01; gate C-03 does not exist yet.)*
- [x] That HTML exports through `dom-to-pptx` to a structurally valid `.pptx`. *(Renderer path
      implemented; LibreOffice structural smoke still pending.)*
- [x] **Fidelity baseline measured and committed** — per fixture, what survived and what was dropped.
      *(Numbers below; the gate that reproduces them still skips — C-01.)*
- [ ] An edited cycle (one shape moved, one hidden) produces correspondingly changed output.
- [x] `src/core/` compiles and tests pass with no React, Electron, or MCP import. *(Text-based check;
      upgrade to the path-based rule in C-22.)*
- [x] Request/response envelope implemented per the API spec — `ok` union, error codes, `rev`, patches
      — with the Phase 1 methods behind it.
- [ ] Electron shell boots with the preload bridge wired to the core API. *(Bundle builds, but the
      bridge has never run: R-08. Checkpoint 001 recorded this as done; that was wrong.)*

**Fidelity baseline, 2026-08-19** — `test/fidelity-baseline.json`, synthesized fixture, target
`tg_source`, writer `dom-to-pptx` 2.1.1: 3 modeled leaves in, 3 out, 148 EMU maximum matched-geometry
drift, 0 text mismatches, no dropped source `spid`s. The first run of this measurement failed on an
invalid 20-byte PNG placeholder in the fixture, which Chromium could not decode and the writer
therefore dropped; the fixture now carries a valid 1×1 PNG. Read the number against the three
qualifications in design §6 — the drift metric is biased optimistic, the fixture covers one slide with
no rotation, multi-paragraph text, nested coordinate space, or embedded font, and the gate can
currently skip.

## Future phases

Each phase lists the steps expected to be needed and what completion looks like. Steps are
predictions, not commitments; a phase closes on its expectations, not on its step list.

### Phase 2 — interactive tree

*Starts only after C-04.* Both views render the real model with shared selection, and mutations
survive save → reopen.

| Step | Expectation |
| :--- | :--- |
| Zustand store applying patches | Renderer holds a projection; a patch from any origin repaints it, with no self-echo filtering |
| `react-complex-tree` dependency view | Drag reparents; `children[]` derived at load, never persisted |
| Style view as a projection | Nodes grouped by `styleRef`; drag reassigns; "Unstyled" pseudo-group; selection shared with the dependency view |
| Queue completion | Coalescing of identical-target commands, `AbortSignal` cancellation, bounded queue with retryable rejection (design §10.2, currently unimplemented) |
| Undo stack | Inverse patches, a few records per step; undo of a reparent restores one record |
| Visibility | Toggle and cascade, reflected in preview and omitted from export |

**Done when** a deck can be reorganized entirely through the tree, the change is visible in preview
within NFR-05, and reopening the workspace reproduces it exactly.

### Phase 3 — responsive layout

Design Studio assigns flex/grid rules; preview renders across viewports; export resolves them at the
target ratio.

| Step | Expectation |
| :--- | :--- |
| `tree.setLayout` through the property panel | Authored `LayoutSpec` only — no free-form canvas dragging (design §3.3) |
| Per-target overrides | Sparse `overrides[targetId]`; a target absent from the map inherits unchanged |
| Multi-viewport preview | Same compiler as export, different target; reflow within NFR-05 |
| Container queries in HTML output | `@container` blocks per target where targets differ by aspect ratio; ledger a row where two targets collide on ratio or an override is not ratio-driven (design §7) |
| `z`-interleaving proof | A fixture where a mask must paint between flex/grid siblings, confirming §5.7 holds with real containers |

**Done when** one authored deck exports at two ratios with layouts that differ only where an override
says so.

### Phase 4 — protocol surface and packaging

| Step | Expectation |
| :--- | :--- |
| MCP adapter over the stabilized core API | Exposes only the methods the binding matrix declares (C-10); protocol churn confined to `src/adapters/mcp/` |
| `ExportRecord.fidelity` written per export (R-17) | Reparse-and-compare moved out of the test into the export path; drift across Electron upgrades becomes visible as a regression (design §13) |
| Freeze | Schema, envelope, error vocabulary, and HTML output shape freeze at v1; `schemaVersion` discipline and `ext` preservation take effect from that point (design §5.10) |
| **`dom-to-pptx` go/no-go**, deferred here 2026-08-19 | Decided on numbers measured with fonts in place and more than one fixture. A decision taken on one synthesized slide without font handling is a coin flip, and the HTML path never depended on it |
| Packaging and distribution | electron-builder installers; signing credentials and platform artifacts need network access |

**Done when** an agent can reorganize a deck through MCP and the result is indistinguishable from the
same edits made by hand.

## Parked, with triggers

Considered and deliberately not built. Each names the condition that would revive it, so the decision
does not have to be re-derived.

| Parked | Trigger |
| :--- | :--- |
| WebSocket or other network binding | A remote or multi-machine binding becomes a requirement. Until then it adds a listening socket to an app that promises no network at runtime (NFR-11), and every existing binding is already duplex. |
| Multi-session broker | "One workspace open at a time" (design §3.4) stops holding. |
| DTOs between core and the API surface | An external consumer needs stability across a manifest schema change. Until then the ARCH-03 exception in design §9 stands. |
| Emitting one slide copy per target instead of container queries | Never, unless `@container` proves unusable in practice; it multiplies the file and still needs a selection mechanism. |
| Re-embedding fonts into exported `.pptx` | Out of scope for v1; carries licensing questions (design §8). |
| Reading the manifest back out of exported HTML | The round trip is wanted by a user; emitting it already costs nothing. |
| Own OOXML emitter / hybrid surgical writer | The Phase 4 go/no-go on `dom-to-pptx` comes out against it. `SourceRef.xmlByteRange` is captured at ingest to keep this reachable. |

## Validation gates

Phase 1 gates. Strategy and scope limits in design §12.

| Gate | Status |
| :--- | :--- |
| Geometry (Vitest/node) | Fixture bounds and EMU source provenance covered |
| Manifest: schema, save→reload, inventory coverage, no silent drops | Covered, **except** `unmodeled` is unvalidated (R-06) and part roles are relabelled to avoid ledger rows (R-15) — C-14, C-16 |
| Portability: no absolute path in the manifest; workspace survives being moved | Absolute-path validation covered; moved-workspace test not written |
| Serialization: no computed key ever written; unknown `ext` survives a save | Covered |
| Errors: every code has remediation; unknown codes fall back | Covered, **except** parse failures never reach `PARSE_ERROR` (R-07) — C-08 |
| Open: `.pptx` import and `manifest.json` reopen reach the same model | Covered |
| Tree invariants: single root, no cycles, parents resolve, sibling `order` unique | Covered |
| Order keys: `keyBetween` monotonic; `compactSiblings` order-preserving and idempotent | Covered |
| Isolation: every directory's imports match design §11 | Partial — text regex over `src/core` only; path rule pending C-22 |
| Session: `rev` monotonic across opens, `workspaceId` enforced | **Not written** — C-04 |
| Fidelity (Playwright): reparse own output, compare leaf geometry and content | Baseline committed, **but the gate skips without an env var and a local Chrome** (R-09) — C-01, C-02 |
| HTML player: one slide visible, navigation advances, text wraps | **Failing in reality, untested** (R-01) — C-03, C-11 |
| Structural smoke: headless LibreOffice over every export | Not written |
| Text metrics: wrapped line count per frame (bundled fonts) | Not written |
| Font extraction: `.fntdata` de-obfuscates; substitution table resolves | Not written — FR-18 unimplemented |
| Electron shell: preload bridge reaches the core API | **Never run** (R-08) — C-12 |
| Ingest process split: parser isolation, crash restart | Bundle and seam covered by Vitest; runtime crash/restart smoke not written |
| Budgets: NFR-01…07 on the largest fixture | Not measured. R-12 and R-13 are reasoned, not observed — measure before restructuring |
| Latency classes: every method within its declared class | Not measured |

`pnpm run test`, `typecheck`, `lint`, and `generate:schema` pass — 19 tests, 1 skipped. `vite build`
produces renderer, main, preload, and worker bundles. Full installer packaging still needs network
access for platform artifacts and signing credentials.

## Repository state

| Path | Status |
| :--- | :--- |
| [DESIGN.md](DESIGN.md) | Architecture of record. Revised 2026-08-19 against the conventions: freeze point, coordinate spaces, folder HTML output, binding matrix, queue ordering, role layout, deferred fidelity mitigation. Carries no progress or measurements. |
| [doc/conventions.md](doc/conventions.md), [doc/conventions-rationale.md](doc/conventions-rationale.md) | 17 house rules across nine categories, with why and provenance split out. Committed 2026-08-19. |
| [doc/api/core-api-spec.md](doc/api/core-api-spec.md) | Envelope and method inventory. Needs the binding matrix (C-10) and the per-request workspace contract (C-07). |
| [src/core/model/](src/core/model/) | Manifest schema, order-key algebra, generated JSON Schema, runtime validation and durable serialization. Validator needs generating (C-14); file header still says "DRAFT, not yet implemented". |
| [src/core/api/](src/core/api/) | Broker, envelope types, error codes with remediation. Session restructure pending (C-04…C-08). |
| [src/core/parser/](src/core/parser/) | Fixture-backed PPTX ingest. Corrections C-09, C-13, C-16, C-17, C-21. |
| [src/core/transformer/](src/core/transformer/) | Parent-pointer mutations, visibility cascade, paint order. Sound. |
| [src/core/compiler/](src/core/compiler/) | Preview and flattened export DOM. Corrections C-11, C-18, C-20. |
| [src/core/workspace/](src/core/workspace/) | Injected import, atomic save, reopen. Correction C-15. |
| [electron/](electron/), [src/App.tsx](src/App.tsx), [src/bridge.ts](src/bridge.ts) | Main process, preload, ingest worker client, export runner, debug window. Corrections C-12, C-19; layout move C-22. Uncommitted ESM `createRequire` work is in the worktree. |
| [test/](test/) | Synthesized fixture, core contract tests, opt-in fidelity smoke and committed baseline. Corrections C-01…C-03; fixtures need a real child coordinate space (C-09). |

`dev` carries the bootstrap, manifest/parser, workspace, transformer, broker, compiler, shell,
fidelity-baseline, ingest-process, and conventions steps. Nothing has been pushed. The ESM
`createRequire` correction and the DESIGN revision are uncommitted in the worktree.

## Commit policy

- Commit author identity must come from the active `git config` (`git config user.name` /
  `git config user.email` — repo-local config takes precedence over global) at the time of the commit.
  Never source author name/email from any other signal (session/environment metadata, chat context,
  memory, or guesswork). If `git config` has no name/email set (locally or globally), stop and ask
  rather than filling one in from elsewhere.
- Every commit must carry a `Co-authored-by` trailer identifying the LLM that performed the write, and
  a `Signed-off-by` trailer attributed to the author identity resolved from the active `git config`.

No identity is recorded here. Resolve it at commit time and substitute it directly, so the values can
never be stale or copied from the wrong place:

    Co-authored-by: <model that performed the write>
    Signed-off-by: $(git config user.name) <$(git config user.email)>

## Open questions

**None blocking.**

Closed by the review:

- *Whether `xmlByteRange` survives contact with `fast-xml-parser`.* It does, via a regex pre-pass over
  the raw XML — at O(n²) cost per slide, which C-21 addresses.
- *Whether global `z-index` interleaving holds up with real flex/grid containers.* Still unproven, now
  scheduled as a Phase 3 step rather than an open question.

Still open:

- Whether `spid` is stable and unique enough in real decks to serve as the join key. Nothing but a
  real deck answers this.
- Where text-frame fidelity lands — runs, autofit, and paragraph properties are the most detailed part
  of the model and the likeliest source of `cosmetic` loss rows.
- Whether the `dom-to-pptx` write path survives the go/no-go, now deferred to Phase 4. The HTML path
  does not depend on it (design §7), so the decision blocks nothing before then.
- **Where FR-18 (fonts) is scheduled.** It is Must-priority and the largest stated fidelity risk, and
  it currently sits in no phase. Scheduling waits on the two questions below, raised 2026-08-19.
- **What happens when a deck's font is absent from the environment.** Design §8 specifies
  embedded → installed → metric-compatible substitute → browser fallback, but nothing ships the
  substitutes: without Carlito, Caladea, and Liberation on the machine, deliberate substitution
  degrades to browser fallback, which is what the table exists to prevent. The open decision is
  whether to bundle those faces with the application rather than only with the tests — all three are
  redistributable under OFL or GPL with font exception.
- **What happens when an embedded font is not in a web format.** TTF and OTF load directly through
  `@font-face`, so no conversion is needed for preview or export, and `woff2` matters only for the
  size of the HTML output (C-18). Undecodable and legacy formats fall through to substitution and a
  `cosmetic` ledger row. Two details to settle with it: embedded fonts are usually subsetted to the
  glyphs in use, which is harmless only while v1 has no text editing; and the OS/2 `fsType` bit can
  mark a font print-or-preview-only, which bears on re-embedding rather than rendering.
