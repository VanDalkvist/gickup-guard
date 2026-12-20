# Local Backup progress and previous outcome

Authorized: improve vArc Runtime Activity only. Guard baseline `cd2adf771cb5eba3175694792bb73643dd4594b7`, Runtime baseline 334b783, workspace policies 2149900a7aa72c2033736930191e50473e4b51a2, Arch Loop 7442afa2cb6089484e17038d51ab322115fa855e.

- [ ] Existing local receipt: additive bounded telemetry only. Inventory/ownership scope remains unchanged. Reveal `checked/total` only after eligible source list is fixed; count after each actual ref inspection, including planned errors. Show sending separately without an interpolated progress value. Count postflight targets actually inspected; keep confirmations and retry-pass boundaries explicit.
- [ ] Preserve the previous terminal outcome summary inside the active receipt; from either most recent terminal receipt or its retained previous summary after an interrupted run. No private names/IDs/errors in progress or summary; no side journal, no additional queue or writer. Old receipts remain readable, baseline/verified hashes/pending transactions unchanged. Atomically update owner receipt, rate-limit progress within a phase; telemetry write failure cannot stop backup.
- [ ] Runtime Activity: show current phase/count + separate latest terminal facts; only live verified worker may show active counters. Use real measured work only, handle zero/not-yet-known; keep plain/queue history, Hammerspoon, Actions and scheduling unchanged.
- [ ] Compile/test measurement boundaries, conservative retries/checkpoints, malformed and stale input, exactly one previous summary, handoff after interruption and loss of progress write. Verify exact tags; no Mac changes or claims while current backup is active.

## Fixture evidence

Full typecheck and public/synthetic suite 43/43 PASS. Focused cases prove the real repo-checked boundary, sending with no fabricated progress, postflight SHA confirmations, truthful zero work, bounded progress writes independent of canonical receipt/queue, and previous-outcome retention after interruption. No live data or owner-specific receipts are used. Runtime projection and Mac acceptance are separate.
