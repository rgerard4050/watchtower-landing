# Repository State — 2026-11-22

## Verified recovery baseline

- **VERIFIED:** Canonical repository is `C:\Users\rdg83\watchtower-landing`.
- **VERIFIED:** Recovery snapshot is `C:\Users\rdg83\watchtower-recovery\2026-11-22_084956`.
- **VERIFIED:** The snapshot contains the root tracked patch, complete Git bundle, 500 copied project/config/artifact files, four separately protected local-secret files, and inventories for 64,685 untracked/ignored files.
- **VERIFIED:** SHA-256 checks matched for copied project files and protected local-secret files. Secret values were not printed.
- **VERIFIED:** Clean validation clones accepted the root patch. Independent recovery evidence remains in the [original record](https://github.com/rgerard4050/watchtower-landing/blob/1aa2b84c14d11810522a2fa274567f5969ee10a6/docs/recovery/2026-11-22/REPOSITORY_STATE.md).
- **VERIFIED:** `C:\Users\rdg83\watchtower-recovery\2026-11-22_084956\RESTORE.md` contains the restore procedure. `SNAPSHOT_SUMMARY.md` contains scope and exclusion details.
- **VERIFIED:** The protected local backup branch `backup/watchtower-2026-11-22` remains at `65ff4e7ba895d80c1bbb2f62c47c1ca92625a1f9`.

## Git state

- **VERIFIED:** Local integration branch `integration/watchtower-capability-expansion` was created from `65ff4e7ba895d80c1bbb2f62c47c1ca92625a1f9` and is currently checked out.
- **VERIFIED:** Branch exists locally only. It was not pushed and has no upstream.
- **VERIFIED:** The branch switch preserved 46 tracked modifications and all visible untracked content. The working tree remains intentionally dirty.
- **VERIFIED:** No merge, rebase, reset, clean, stash, force operation, commit, or remote write was performed.
- **VERIFIED:** Free disk space immediately before branch creation was 16.51 GiB.
- **DOCUMENTED:** Audit documents in this directory were created after the branch switch and therefore postdate the recovery snapshot. The snapshot covered the working tree present at the safety gate.

## Divergence inspected

The independent recovery branch was two commits ahead and three commits behind its upstream. The verified merge base is `9057c0101f2094dba2492eeb1bfa7ab85d0f24ce`.

Local-only commits:

1. `65ff4e7` — `fix(scanner): preserve capture recovery and resident API safeguards`
2. `acd3081` — `historical independent wallet source`

Remote-only commits:

1. `c5d69e9` — `preview: install independent product runtime deps`
2. `af26d1c` — `preview: route independent product on recovery branch`
3. `200b8bf` — `preview: expose independent product routes`

**VERIFIED:** Committed local and remote histories do not modify the same files. Current uncommitted work overlaps the remote-only history in `package.json` and `vercel.json`, so automatically merging would create avoidable reconciliation risk.

## Restore outline

1. Clone `repository-history.bundle` into a clean directory.
2. Check out the recorded root commit/branch.
3. Apply `tracked-modifications.patch`.
4. Restore copied project files and, only when needed, the protected local-secret files.
5. Recover independently scoped repositories only through their recorded bundle and patch instructions.
6. Reinstall dependency/build caches rather than restoring excluded reproducible content.
7. Verify the recorded SHA-256 manifests before using the restored tree.

The exact commands and file mappings are in the external `RESTORE.md`; it is authoritative for disaster recovery.
