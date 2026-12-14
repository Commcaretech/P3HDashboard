# ActivityHub programme sync in Windows Local Edition

Open **Programmes** to see the saved catalogue, centre filters, interest tags, last successful sync and recent history. Administrators and Managers see **Sync Now**. A sync runs only when they press the button. Managers can update mapped centres they already have permission to manage. Staff can use programme suggestions for the selected caregiver or care recipient from their recorded interests. Registration still requires the existing suitability, schedule and independently verified registration checks.

Downloaded programmes stay in `%LOCALAPPDATA%\P3HDashboard\data\p3h.db`. Staff can browse and use interest matching offline. When a sync fails, earlier programmes and local edits remain intact. Only a complete validated catalogue can mark a programme as missing, and its local ID and participation history stay in SQLite.

## Provisioning for IT

P3H Desktop 1.2 uses the [public ActivityHub catalogue](https://ooikvirrjdmtfhdltamd.supabase.co/functions/v1/public-programme-catalogue?limit=1) by default. Install, sign in to the local P3H app as an authorised user, and choose **Programmes → Sync Now**. Staff need an internet connection for updates, and can keep using the saved catalogue offline.

The public catalogue shares upcoming, scheduled weekday sessions eligible for ActivityHub's public timetable. It excludes private bookings, hidden sessions, cancellations and undated templates. It shares published titles, dates, times and venues. Interest suggestions can use those titles and local staff corrections. The app tracks the public and protected catalogues separately so an absence in one catalogue does not change records imported from the other.

## Optional authenticated integration

Organisations using the separate protected programme feed can override the public catalogue with their existing approved integration. That integration supplies its own managed service and scoped access tokens.

The approved service must:

- Accept a short-lived, revocable bearer token scoped to programme catalogue read access, validate its expiry, audience and scope, and return 401 or 403 when access fails.
- Hold the ActivityHub source credential on its server. Call the existing Edge Function with `x-p3h-sync-token` and forward only the programme feed's `limit` and opaque `cursor`.
- Serve the unchanged versioned [programme feed format](programme-sync-setup.md#shared-feed-contract-version-1) as JSON over HTTPS on port 443, with the complete catalogue and pagination for all four mapped centres. P3H applies staff centre permissions locally. Avoid filtering, dropping fragments, or converting upstream failures to an empty success. Forward upstream snapshot conflicts as 409.
- Use a DNS name and certificate trusted by the bundled Node runtime. Use the exact approved HTTPS URL without query parameters or redirects. The managed override does not accept direct Supabase feed URLs.
- Keep logs free of bearer tokens and source credentials. The desktop sends only the token, limit and cursor. User identities, local centre permissions, member records, interests, registration and health information stay local.

Verify the service against the protected upstream with the ActivityHub owner before provisioning a desktop. Start P3H from your managed per-user launcher with these variables in its process environment:

| Variable | Managed value |
| --- | --- |
| `P3H_DESKTOP_PROGRAMME_SYNC` | `true` after verification |
| `P3H_DESKTOP_PROGRAMME_BROKER_URL` | Exact approved HTTPS catalogue URL |
| `P3H_DESKTOP_PROGRAMME_ACCESS_TOKEN` | Short-lived bearer token issued by the approved service |
| `P3H_DESKTOP_PROGRAMME_TOKEN_EXPIRES_AT` | Issuer expiry in UTC ISO 8601 format |

Have the managed launcher retrieve the token through the organisation's approved credential mechanism and inject it at launch. Keep it out of installer files, shell history, screenshots, shared environment files and the renderer. The desktop reads the provisioned credential at startup. Restart it through the managed launcher to refresh the token. Remove the override variables to use the public catalogue, or set `P3H_DESKTOP_PROGRAMME_SYNC=false` to turn off new syncs while keeping the SQLite catalogue. The hosted `P3H_SYNC_ENABLED`, `P3H_PROGRAMME_FEED_URL` and `P3H_SYNC_SHARED_SECRET` settings apply to the hosted dashboard.

For acceptance, use a test catalogue and an authorised desktop. Confirm the first sync and repeat counts, the centre permissions for a Manager, registration safeguards, and an offline restart with the saved catalogue. Test revoked access, a network interruption, and a source snapshot conflict. The desktop should report a failure and retain the last successful catalogue in each case.
