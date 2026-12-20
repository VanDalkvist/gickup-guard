# Native local backup transfer

Intent: existing PM2 `varc backup` mirrors GitHub to GitLab on a Mac with no Docker or new global software. Cloud Actions stays pinned and on its established container transport. Base e269d28def7fded7ebf07773655a0606fb8afdc6; Arch Loop baseline 7442afa2cb6089484e17038d51ab322115fa855e.

Context / scope: review existing provider trust boundary, exact plan item, transfer adapter, worker composition, and postflight/canonical receipts. Existing Gickup upstream Darwin ARM executable is available but its bare short-name include can bypass org selection; current Guard has a duplicate-name preflight guard but cannot turn it into an immutable qualified transfer. Use OS Git with direct HTTPS repository paths derived from each vetted plan item. Do not create a second planner, revise cloud, alter schedule, edit stale lock/queue, migrate or run on any real account.

- [x] Define native transfer input from existing verified plan items and use async-capable injection; preserve separate cloud function and SHA/postflight logic.
- [x] Test safe GitLab project get/create for exact validated private path and named namespace; reject host/path/visibility mismatch. Do not configure pull mirrors or store a provider credential in a repo URL.
- [x] Stage exact heads/tags in an owner-only ephemeral bare repository; fail if fetched refs changed since planning, including annotated tag raw SHA and peeled commit. Continue only after verified provider identity, then atomic push without force, deletion or pruning. Disable user/system Git configuration, hooks, prompts and redirects. Tokens scoped to HTTPS origin using current Git env auth scheme only; no raw argv credentials or stderr propagation.
- [x] Preserve old behavior that only Git refs are in scope. LFS objects, wikis, issues and GitLab settings are out of scope (inform users); leave provider default-branch metadata untouched. Avoid presenting any proof beyond verified Git refs.
- [x] Run isolated bare-repo fixtures for non-force divergent destination, annotated tags, planned snapshot mismatch, failed temporary work tree cleanup, and synthetic GitLab privacy/namespace behavior. Cloud code/config must not change behavior.
- [x] Conduct source/product review and re-test the corrections. No Mac or real remote run by assistant.
- [ ] Verify `v0.3.1` points at the reviewed main commit after publication. Then do targeted lifecycle update and operator's Mac validation; stale lock recovery remains a separate action.

## Evidence and boundaries

- Independent architecture and product reviews on `c5f6bc5` and `7a355af`: local API scope rejects redirects; exact GitLab project preparation/playback uses a shared native monotonic deadline. Architecture recheck identified shorter backoff swallowing exhausted `Retry-After`; dedicated typed budget error is now terminal and the 429 fixture verifies one API call.
- TypeScript typecheck and full public/synthetic suite: 29/29 PASS. Real local Git bare fixtures cover annotated tags, immutable source snapshot, atomic divergence without a partial push, and private ephemeral cleanup. Mocked GitLab checks exact private project, redirect disabled, expired budget, and Retry-After.
- Existing PM2 scheduler source exercised as an isolated fixture: 02:00 UTC / 05:00 Moscow slot, one catch-up after three days slept (no burst), restarted interrupted run not immediately replayed, no simultaneous timer/manual start, and `busy` not retried. Existing scheduler and Hammerspoon controls unchanged. Mac PM2 wake/LaunchAgent plus first actual automatic run: NOT_VERIFIED.
- No installed software, live repositories, credentials, legacy writer, checkpoint files or lock changed. No automatic gap-to-full promotion; older than the activity window remains explicit reconcile under single writer. A verified on-Mac recovery and next scheduled receipt are distinct acceptance gates.


## Diagnostics follow-up

A local failure before baseline persistence exposed a diagnostic gap: the receipt had a generic outcome and omitted the failing stage. The follow-up changes receipt reporting, not the retry, mirror or scheduling behavior.

Follow-up diagnostic slice: preserve only enum stage/code and optional numeric provider HTTP status from first local preflight failure. Distinguish auth, inventory/account mismatch, repository visibility, group and state failure without publishing identities or raw messages. New synthetic test verifies GitLab HTTP 403, reconciliation inventory HTTP 401, no baseline movement, lock release, and rejection of unknown diagnostics; 30/30 PASS including the native Git transfer fixtures and old regression tests.
