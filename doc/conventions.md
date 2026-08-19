# JS/TS Conventions

House rules for JavaScript and TypeScript projects. Rules only — one line each.
Why each rule exists and what produced it: [conventions-rationale.md](conventions-rationale.md).

Scoped to this repository for now; intended to be promoted to a shared location once it has
survived a few projects.

**Reading them.** A design document cites a rule by id rather than restating it. A rule that a
project deliberately breaks is recorded as an exception in that project's design, naming the id.

**Changing them.** Points are added, modified, or deleted only on explicit confirmation. Ids are
stable and are never reused after deletion. Every point carries a status:

| Status | Meaning |
| :--- | :--- |
| `active` | Applies by default. |
| `provisional` | Expected to change as its premise changes, or seen too few times to generalize. |
| `retired` | No longer applied; kept with its reason in the rationale file so the id is never reused. |

## Glossary

Terms used in the rules that do not have one obvious reading.

| Term | Meaning |
| :--- | :--- |
| **Binding** | One transport adapter over a shared core API — IPC, MCP, CLI. Same methods, different wire format. |
| **Contract** | A shape another party depends on: a persisted schema, an API envelope, an error vocabulary, an output format. |
| **Freeze point** | The event after which a contract changes only by versioning — first external consumer, first release, whichever comes first. |
| **Runtime role** | A distinct execution context: main process, worker, sandboxed renderer, preload. |
| **Transfer** | Moving an `ArrayBuffer` between contexts by handing over ownership rather than copying it (structured-clone transfer list). |
| **Serialization domain** | The queue or lock that orders operations able to conflict. Two operations in the same domain cannot interleave. |
| **Version counter** | A monotonic revision used for optimistic concurrency — `rev`, `version`, `etag`. |
| **Mangled class name** | A CSS class produced at build or run time by hashing or transforming an input, rather than written literally. |
| **Gate** | A check that must pass before work advances a phase. |
| **Provenance** | The incident or source that produced a rule, recorded in the rationale file. |

## ARCH — boundaries and process roles

| Id | Rule | Status |
| :--- | :--- | :--- |
| ARCH-01 | One directory per runtime role; each role has exactly one legal import set, enforced by lint. | active |
| ARCH-02 | Binary payloads move by transfer or stay on disk — never encoded as text to cross a process boundary. | active |
| ARCH-03 | A public surface is reached through an adapter that declares its own types; internal types never cross it. | active |

## API — service contracts

| Id | Rule | Status |
| :--- | :--- | :--- |
| API-01 | Every method declares which bindings expose it. | active |
| API-02 | A resource a request parameter can select is resolved per request, never bound at construction. | active |
| API-03 | Foreign error taxonomies are translated where the foreign call is made, never in a shared catch-all. | active |
| API-04 | Agent-facing bindings carry metadata and topology, not bulk binaries. | provisional |

## CONTRACT — stability and versioning

| Id | Rule | Status |
| :--- | :--- | :--- |
| CONTRACT-01 | Every contract names its freeze point and the event that triggers it; nothing is labelled frozen before then. | active |
| CONTRACT-02 | Before the freeze point, regeneration from source replaces migration. | active |

## ASYNC — concurrency and state

| Id | Rule | Status |
| :--- | :--- | :--- |
| ASYNC-01 | A state change that advances a version counter publishes its change event in the same step. | active |
| ASYNC-02 | A job's long phase runs outside the lock; the commit that applies its result re-enters the serialization domain and revalidates the precondition it started from. | active |
| ASYNC-03 | A version counter travels with the identity of what it versions. | active |

## DATA — persistence and validation

| Id | Rule | Status |
| :--- | :--- | :--- |
| DATA-01 | Every field a reader later dereferences is checked by the validator that admitted the object. | active |

## WEB — output and rendering

| Id | Rule | Status |
| :--- | :--- | :--- |
| WEB-01 | A stylesheet selector never targets a class produced by a mangling or hashing function. | active |
| WEB-02 | Reference, don't inline: binaries above a stated threshold are emitted as files, and offscreen media is not fetched. | active |

## TEST — gates

| Id | Rule | Status |
| :--- | :--- | :--- |
| TEST-01 | A test depending on external state fails when that state is absent; a gate that can silently skip is not a gate. | active |

## DOC — document discipline

| Id | Rule | Status |
| :--- | :--- | :--- |
| DOC-01 | A named risk mitigation identifies its implementing artifact, or is marked deferred with the phase that delivers it. | active |
