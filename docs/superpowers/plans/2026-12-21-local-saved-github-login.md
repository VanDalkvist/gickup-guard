# Local Backup: opt in to an existing GitHub CLI login

Goal: let the existing local PM2 backup use the same stored GitHub login as local GitHub tooling, without copying a token to disk, loosening source coverage floors, rotating credentials, changing schedule, or changing cloud Actions. Guard baseline `f330617b41596c0f81d66e273be3b23a1bccc9e7`; Arch Loop 7442afa2cb6089484e17038d51ab322115fa855e.

- [ ] Keep PAT default unchanged. Add local-only `BACKUP_GITHUB_AUTH=gh` opt-in. The local resolver maps only the named Backup selector; the GitLab keys and shared source PAT used by other bricks are unaffected.
- [ ] Resolve stored credential with a no-refresh GitHub CLI, pinned GitHub hostname, clean native PATH/HOME, no prompt or inherited token overrides, bounded command time/output. Capture a credential solely in process memory; fail closed if missing, unsupported or stalled. Never report raw CLI output, login, config path, or credential.
- [ ] Preserve GitHub owner identity, owner floors, isolated source checks, sources, destinations, native Git push and pending/checkpoint. Keep one PM2 owner and the existing 02:00 UTC slot.
- [ ] Verify explicit and default routes separately, saved credential absent/timeout/invalid output, auth subprocess environment, lock before auth, identity guard, and scope of host/PM2 env. Publish only validated releases and provide one local opt-in value; actual unattended Keychain/auth and scheduled run require an operator receipt.

## Fixture evidence

Full package typecheck and 33/33 synthetic tests PASS. New tests cover no saved login/timeout, no parent environment or token fallback, no credential refresh, unchanged PAT mode, busy lock refusal, and identity/roster fails closed. Source checks confirm the macOS scheduler behavior is unchanged. An unattended Mac Keychain read and live scheduled receipt are still required.
