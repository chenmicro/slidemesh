# Conventions — Rationale and Provenance

Companion to [conventions.md](conventions.md), which holds the rules alone. One entry per id, in
the same order. **Why** is the argument; **Provenance** is the incident that produced the rule —
a point with no incident behind it is taste, and taste belongs in a linter config.

Entries are kept after a rule is retired, so an id is never reused and the reasoning survives.

## ARCH

### ARCH-01 — one directory per runtime role
**Why:** When the path encodes which context a file runs in, the import boundary becomes a lint
rule instead of a convention people remember. A layout that mixes contexts can only be checked by
grepping text, which passes on transitive violations.
**Provenance:** slidemesh review 2026-08-19 — `src/` held `core/`, `App.tsx`, and
`export-renderer.ts` side by side, so the framework-isolation gate could only be a regex over one
directory.

### ARCH-02 — binaries by transfer or on disk, never as text
**Why:** Text encoding a binary costs ~33% size plus copies at both ends, and turns a payload that
could change ownership for free into work proportional to its size. The best case is usually that
the bytes never move at all.
**Provenance:** slidemesh review 2026-08-19 — export returned the generated `.pptx` as a base64
string out of `executeJavaScript`, and the ingest worker structured-cloned the entire unzipped
archive back to the main process.

### ARCH-03 — a public surface declares its own types
**Why:** An adapter only decouples if it owns its types. A layer that forwards internal types adds a
hop and no protection — the internal shape is still the contract, changing it still breaks every
consumer, and the extra layer persuades people otherwise. Declaring the boundary's own types is what
lets the two sides freeze on different schedules, which is the whole reason the adapter exists. The
cost is a mapping someone maintains, so it is worth paying at a versioned or public boundary and not
at an internal seam.
**Provenance:** slidemesh review 2026-08-19 — the core API returns model records directly
(`tree.list` yields `TreeItemRecord[]`, patches carry `TreeItemRecord` and `Style`), so the manifest
schema is part of the wire contract and no adapter could hold a stable surface across a schema
change.

## API

### API-01 — every method declares which bindings expose it
**Why:** Without a declared matrix, "should this binding get this method?" is re-litigated per
method and answered inconsistently. The matrix is constant even when the answers in it change.
**Provenance:** slidemesh review 2026-08-19 — no stated position on whether the MCP binding should
expose `export.run`, with the API spec implying every method reaches every binding.

### API-02 — request-selectable resources resolve per request
**Why:** A resource bound at construction cannot honor the parameter that is supposed to select it,
so hosts compensate by mutating shared state next to the call — outside the queue, invisible to the
API, and racy against in-flight work.
**Provenance:** slidemesh review 2026-08-19 — `presentation.open`'s `workspacePath` was ignored
because `WorkspaceIO` was a constructor dependency; Electron main worked around it with
`setRoot()` immediately before `invoke`, which no other binding could do.

### API-03 — translate foreign error taxonomies at the call site
**Why:** Only the call site knows what a foreign failure means. A shared catch-all sees an
`Error` and must guess, so specific, actionable codes decay into generic ones.
**Provenance:** slidemesh review 2026-08-19 — the parser threw plain `Error`, so corrupt and
encrypted decks surfaced as `IO_ERROR` or `INTERNAL` rather than the documented `PARSE_ERROR` with
its remediation text.

### API-04 — agent-facing bindings carry metadata and topology
**Why:** Agents reason over structure, not bytes; routing generated binaries or source media
through an agent binding costs context and buys nothing. Marked `provisional` deliberately — the
premise is current agent capability, and the rule should be revisited when that changes, not
treated as a permanent boundary.
**Provenance:** slidemesh 2026-08-19, design decision rather than a review finding — taken while
scoping the MCP surface: an agent needs the deck's tree and manifest, not the exported `.pptx` or
embedded video. Image adjustment was considered and left out of v1 rather than designed for
speculatively.

## CONTRACT

### CONTRACT-01 — name the freeze point
**Why:** A shape costs nothing to change until something outside the project depends on it, and
costs a versioned migration path afterwards. Naming the triggering event turns that boundary from a
feeling into a condition anyone can check. Freeze points are per boundary, not per project: an
adapter's public surface can be frozen while the internal API beneath it still moves (ARCH-03). The
premature label is the real hazard: "frozen" reads as a prohibition long before the prohibition
applies, and it suppresses exactly the changes that are still free.
**Provenance:** slidemesh review 2026-08-19 — the checkpoint recorded "Freeze the manifest schema"
as a completed step and called `manifest.ts` a frozen contract, while no workspace existed outside
the repository and no binding consumed the API. With no partial release planned, the shapes are
provisional through the final phase.

### CONTRACT-02 — regenerate rather than migrate, before the freeze
**Why:** Migration code written before anyone holds old data is speculative and expensive to keep
correct against every later shape. While the source outside the artifact still exists, rebuilding is
cheaper and always right. It does impose a design requirement worth paying on its own terms: the
source must be retained and identifiable. The cost of a pre-freeze change is not zero, though — it
scales with internal dependents built on the old shape, so contract-shaped decisions are still
sequenced early, for internal rework rather than external breakage.
**Provenance:** slidemesh 2026-08-19 — dogfooding produces workspaces before v1; what makes them
safe to discard is re-import from the source `.pptx`, which the design already supports through
`source.sha256` and the untouched `res/` tree.

## ASYNC

### ASYNC-01 — bump and broadcast in the same step
**Why:** Subscribers that hold a version counter go stale the moment it advances without an event.
They then fail optimistic-concurrency checks with no way to learn the current value, which reads to
a user as the app refusing their edit for no reason.
**Provenance:** slidemesh review 2026-08-19 — `export.run` advanced `rev` from inside its job to
record `lastExport`, emitting no patch; the next mutation from any client would be rejected as
stale.

### ASYNC-02 — long phase outside the lock, commit inside it
**Why:** Handing back a job id is not the end of the operation. The long phase is deferred precisely
so that it does not hold the lock, but the commit that applies its result is an ordinary mutation
and must be ordered like one — otherwise it overwrites state changed while it ran, and two jobs of
the same kind race instead of the second cancelling the first. This is an ordering property of the
process that owns the state, never a transport property: a duplex channel changes how clients hear
about a result (ASYNC-01), not whether the result is safe to apply.
**Provenance:** slidemesh review 2026-08-19 — jobs ran after `handle()` returned, so a completing
ingest could overwrite a manifest mutated meanwhile and reset the revision to zero. Reworded
2026-08-19: the first phrasing, "returning a job id does not exit the queue", was read as requiring
the job to hold the queue for its duration, which is the opposite of the intent.

### ASYNC-03 — a counter travels with what it versions
**Why:** A revision number is a position within one thing's history, not a value with meaning on
its own. If the counter can restart for a different thing, a token held from the previous one
validates against the new one and optimistic concurrency silently protects nothing. Carrying the
identity makes the mismatch detectable; never resetting the counter only papers over it for as long
as there is a single client.
**Provenance:** slidemesh review 2026-08-19 — `presentation.open` reset `rev` to 0 for a newly
opened deck while `RequestMeta.workspaceId` was declared in the envelope, documented in the API
spec, and never read; a client holding `rev: 0` from the previous deck would pass the staleness
fence against the new one.

## DATA

### DATA-01 — validate what readers dereference
**Why:** Validation coverage is defined by what later code assumes, not by how important a field
feels. An unchecked field that something downstream dereferences converts a clear validation error
into a crash far from the cause.
**Provenance:** slidemesh review 2026-08-19 — `validateManifest` checked every top-level array
except `unmodeled`, which the serializer maps over; a manifest missing that key validated clean and
threw a `TypeError` at save.

## WEB

### WEB-01 — no selector against a mangled class
**Why:** The failure is silent. Nothing errors, the rule simply never matches, so the symptom shows
up as missing behavior rather than as a broken selector — and tests that assert on markup rather
than on rendered effect pass throughout.
**Provenance:** slidemesh review 2026-08-19 — the base stylesheet targeted `.sm-slide`, `.sm-text`,
and `.sm-image` while the emitter produced hashed names like `sm-root_95igqt`; the deck player's
keyboard navigation found zero slides and did nothing, and text wrapping never applied.

### WEB-02 — reference and lazy-load
**Why:** Inlining costs ~33% in size, blocks first paint because the bytes are parsed as part of
the document, defeats caching, and cannot carry large media at all. Fetching what is offscreen
spends bandwidth on content the viewer may never reach. Both are standard practice; the rule exists
because "self-contained single file" is a tempting default that quietly assumes small assets.
**Provenance:** slidemesh review 2026-08-19 — §7 specified data-URI inlining for every asset, with
the design itself noting the output could reach hundreds of MB at target scale.

## TEST

### TEST-01 — a gate that can skip is not a gate
**Why:** A test guarded on external state reports success when that state is missing, so the gate
decays to nothing without a failing build to announce it. The same reasoning applies to what a gate
asserts: a baseline should assert a bound rather than an exact value, or unrelated noise fails the
suite and the assertion gets loosened under pressure.
**Provenance:** slidemesh review 2026-08-19 — the fidelity gate was `it.skipIf(!process.env…)` with
a hardcoded browser path, so the project's stated go/no-go measurement skipped in every normal run;
its committed baseline also asserted exact equality on a drift value in EMU.

## DOC

### DOC-01 — a mitigation names its artifact or its phase
**Why:** A risk table that credits controls which do not exist overstates coverage in exactly the
place where the reader is deciding how much to worry. Naming the artifact makes the claim checkable;
naming the phase makes the gap deliberate.
**Provenance:** slidemesh review 2026-08-19 — §13 credited "fidelity numbers recorded per export"
as the mitigation for Chromium layout drift, while `ExportRecord.fidelity` is never written and no
document listed it as pending.
