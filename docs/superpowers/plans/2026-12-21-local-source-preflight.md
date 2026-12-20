# Local backup: faster exact source preflight

> **For agentic workers:** Use executing-plans or subagent-driven-development. Keep the experiment isolated; do not activate any real backup.

**Goal:** Reduce source-ref preflight latency on Mac without weakening the evidence required to verify a GitHub backup.

**Architecture:** Keep the existing per-repository full Git ref advertisement and exact fingerprint. Local normal runs may overlap a small fixed number of independent GitHub source inspections; checkpoint application, GitLab reads, transfers and final verification remain on the existing ordered path. Hosted Action and full reconciliation stay serial.

**Baseline:** Guard `6b2587ae220e46cc689268c56677fc01a456c9ac`; hosted `e269d28def7fded7ebf07773655a0606fb8afdc6`; Arch Loop `7442afa2cb6089484e17038d51ab322115fa855e`; EDD `d23c946450789502b2035659f810ddff8bec2b72`. No provider data or owner-specific receipts in public fixtures.

## S2–S7 — evidence and experiment decision

- **Context map / frozen review scope:** source selection and coverage gates; exact source refs/peeled tags; ordered classification and checkpoint equivalence; local-only admission and non-interference with hosted/full reconcile; subprocess lifetime, throttling and failures; native progress meaning. No mirror/credential, PM2/UI, state-format, timeout/budget weakening, or GitHub Actions change.
- **Observed bottleneck:** known checkpointed repos are deliberately included in normal preflight. It serially retrieves their full current refs before deciding to skip GitLab. December's checkpoint fix saved GitLab traffic, not these GitHub inspections.
- **Rejected shortcut:** timestamp/repository-level cache cannot prove all refs unchanged. [REST Git references](https://docs.github.com/en/rest/git/refs) represents raw tag objects; [REST conditional requests](https://docs.github.com/en/rest/using-the-rest-api/best-practices-for-using-the-rest-api#use-conditional-requests-if-appropriate) validate a particular resource. Multi-page GraphQL/REST does not document a coherent full-ref snapshot with identical peel evidence. [Git's advertisement](https://git-scm.com/docs/git-ls-remote) provides object and peeled target together.
- **Failure threshold:** stop if any plan, pending or checkpoint difference appears across equal fixture snapshots; stop if incomplete/failed reads could look verified, if source auth or output exposure expands, or if fixture timing gain is not material. Synthetic elapsed is not a native throughput prediction.

## S8 — smallest experiment and implementation

- [x] Add failing fixtures for a local-only ordered window of no more than three source reads: out-of-order success, cache hit, pending, auth failure and empty source; fresh hashes including annotated tags must agree with the serial plan and verified checkpoint.
- [x] Add an async local Git source read using the exact same Git URL guard/credential environment, argument list and full refs parser. Fixed timeout and output cap; no shell, logs or credentials in arguments; await all dispatched readers before advancing/terminating a window. Preserve bounded retries; shared backoff on rate-limit response before admitting further reads.
- [x] At existing local composition boundary inject the bounded source-reader only for normal incremental run. No new public command/flag/global install. Only source reads overlap. Consume in original order with normal error, progress and pending semantics; no speculative transfer or writer.
- [x] Synthetic real child-process fixture: fixed delays, reordered results, timed out child, authentic command shape/credential isolation, throttled provider, tagged refs incl. peel. Show equality with serial results, bounded peak, children drained, and record comparable elapsed times. Run full native Node 24 typecheck and suite.
- [ ] Independent code review on exact potential release and independent black-box observation. Preserve failures or skips; publish only if scope/evidence passes. No owner upgrade/restart instruction until explicitly chosen. Next Mac 05:00 outcome and real timings are a separate acceptance gate.

## Fixture evidence

Exact implementation candidate `60a6e44cdb57e0c133b2368fcf7a3720a444d3e3`. Baseline 43/43; new focused fixtures went red on baseline, then the candidate's full Node 24.24 / TypeScript 5.8.3 suite passed 49/49. Checks covered failure-to-pending, exact checkpoint, ordered counters, annotated peeling, bounded child output, parent-timeout parity, and a concurrent lane waiting for the shared 429 deadline. Six controlled source reads took 242.7 ms serial versus 81.6 ms with width three. This only measures the isolated source portion. Mac activation, scheduled outcome and provider timings are separate evidence.
