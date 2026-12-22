# Rebuild and update the local Windows installation

This workflow rebuilds this workspace and updates an existing LearnInTree install. The default target is `D:/aitool/灵枝`. It creates a timestamped package, records a build log and status file, verifies package and installed file hashes, backs up the installed program payload, and rolls back if replacement or verification fails. It does not launch the app, publish a release, change shortcuts or registry entries, or copy user data.

## Run

Close the installed application and any build/dev processes first. From the project root, run:

```powershell
npm run desktop:install-local
```

To target another existing installation:

```powershell
npm run desktop:install-local -- --install-dir "D:/aitool/灵枝"
```

The command runs the project build, builds the Electron Windows x64 directory package, and performs the update transaction. It deliberately does not run tests. A preflight error means no installed program files were replaced; inspect the named process or lock before retrying. Do not delete a lock while its owner is running.

## Artifacts and recovery

- `dist/local-install-<runId>/build.log` records build and package output.
- `dist/local-install-<runId>/workflow-status.json` records the active or final phase.
- `D:/aitool/灵枝/.update-backups/<runId>` holds the prior program payload and transaction journal after an update.

The installer verifies the staged payload before touching the existing program, verifies every installed file afterward, and restores the backup if the transaction fails. Keep the backup until the updated app has been opened and checked manually.
