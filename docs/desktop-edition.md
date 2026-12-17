# P3H Dashboard Local Edition

The installer bundles Electron, Node.js 24, the production dashboard, and the Windows SQLite Prisma client and migration engine. Staff use a desktop shortcut without installing development tools.

## Build and release from Codespaces

Open a Codespace on `desktop-edition` and use Node.js 24. Use fictional records only.

```sh
git fetch origin desktop-edition
git switch desktop-edition
npm ci
npm run db:generate
npm run typecheck
npm run lint
npm test
```

For browser development, export `DATABASE_URL=file:../data/desktop-development.db`, then run `npm run db:migrate` and `npm run dev`. Keep the forwarded port private. Use the Windows build to verify the desktop shell.

Commit the intended source changes and push to `desktop-edition` to trigger **Build P3H Desktop**. For an update, run `npm version patch --no-git-tag-version` and commit both package files with the release. Keep the application ID and data directory stable. Use branch pushes initially because GitHub requires the workflow on the default branch for manual dispatch. [GitHub workflow documentation](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#workflow_dispatch)

Open **Actions → Build P3H Desktop** and select the successful run for your commit. Download **P3H-Windows-Installer**, extract the ZIP, and give IT the versioned `P3H-Dashboard-Setup-<version>.exe`. **P3H-Windows-Portable** is optional and uses the current Windows profile’s local data folder. Keep approved releases in your organisation’s distribution location.

## Staff installation and updates

1. Get organisational IT approval for the device, encrypted storage and executable. Windows or organisational policy may block an unsigned installer. Follow IT’s approval and signing process.
2. Run the approved installer as the Windows user who will use P3H. Open **P3H Dashboard** from the desktop or Start Menu.
3. Create the first local administrator account with a password of at least 12 characters, then sign in.
4. In **Import Data**, map **Name** and **Member ID**. In **Surveys & Outcomes**, review uncertain matches against a verified Member ID in the relevant centre. Staff can confirm mappings for later use.
5. Before an update, create and verify a backup. Close P3H, install the new approved release, reopen it and check the version and expected records.

Windows profiles have independent databases. Updates use the same local data directory. There is no automatic updater or record synchronization across Windows accounts, devices or the hosted system. The optional ActivityHub catalogue uses a separate, read-only integration. [Configure desktop programme sync](desktop-programme-sync.md)

## Local data and recovery

While signed in, open **Settings → Password recovery** and create a one-time code with your current password. Store the code somewhere you can reach while signed out. Use **Forgot password?** on the sign-in screen to enter the code and set a new password. Create a new code after using one or after changing your password. Another administrator in the same workspace can reset a staff account when no code is available.

- Database: `%LOCALAPPDATA%\P3HDashboard\data\p3h.db`
- Backups: `%LOCALAPPDATA%\P3HDashboard\backups`

Administrators can create and verify a backup under **Settings → Local Data Management**. To restore from an independently stored copy, copy its `.db` file into the backup folder, reopen Settings, select the file, verify it, and schedule restoration. Close and reopen P3H to apply it. P3H first saves a verified copy of the active database. Restores include staff accounts and passwords as of the backup. A backup from a newer schema requires a compatible release.

Verified backups also run before member import batches, NCSS survey imports, survey mapping confirmation and upgrades with pending migrations. SQLite files and backups are unencrypted by default. Store local data and independently recoverable copies on IT-approved encrypted storage and manage retention with IT.

If startup fails, close P3H and keep the data folder, any journal files, and all backups. IT should work on copies. If a queued restore is blocking startup, IT can move `restore-pending.db` out of the data directory and retry. If the active database is missing or corrupt, IT can verify a backup in an isolated Windows profile using a compatible app, preserve the original files and journal files, then place a copy of the verified database at the documented path while P3H is closed.

## Verification and rollout

The Windows workflow runs automated app, staged-backend and unpacked Electron window tests using fictional records. The backend binds to IPv4 loopback, starts without inherited cloud credentials, and restricts Node socket connections to loopback except for manual programme catalogue reads through a configured ActivityHub integration service. The Electron renderer restricts web requests and navigation to its local origin. Email, telemetry, remote crash reporting and remote font requests remain disabled in desktop mode.

Before staff rollout, test the IT-approved installer on a representative Windows x64 device with no separate Node.js installation. Verify shortcuts, first launch, disconnected imports and exports, reboot, an in-place upgrade, restore from approved storage, and isolation between two Windows accounts. Have IT verify network traffic on the finished application. Keep operational databases, backups, real survey files and credentials out of source control and CI. Obtain technical verification and organisational approval before handling personal data.
