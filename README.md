# Schedule Class Location - AE

SCL uses a private SQLite database for campus accounts, enrollment, teaching assignments, and dated meeting changes. Use Node.js 24.2 or later. The server uses built-in Node modules.

## Start the campus site

From the project directory, run:

```powershell
node server/campus-server.mjs
```

Open **http://127.0.0.1:3000**. On first start, SCL creates a sample student in Section A and prints its initial password. Save that password. Accounts and timetable edits persist across restarts. Set `SCL_STUDENT_ID` and `SCL_PASSWORD` before the first start to choose the initial credentials. For production, set `NODE_ENV=production`, provide the initial password, and serve the campus listener behind HTTPS.

Students and teachers use the same Login page. Students see their own weekly schedule. Teachers see **My classes**, choose an assigned meeting and its original date, and can cancel, move, switch online, or restore it. A save is published immediately. Students see the change on their next page load. Weeks use the Asia/Manila calendar. Logout, session expiry after one hour, and restarting the server require a fresh login.

## Open the database

In **DB Browser for SQLite**, choose **Open Database**, select `data/scl.db`, then choose **Browse Data**. The `student_offerings` view shows the combined section and individual enrollments. Tables include `meetings`, `teaching_assignments` and `meeting_changes`. The Node server creates the schema and example classes automatically. To initialize an empty installation without starting HTTP, run `node server/manage-database.mjs init`. Use `SCL_DB_PATH` to choose another local database file for the campus server, admin server, and setup commands.

Keep the live database on the server. Use the operator commands to manage passwords and the web forms to edit schedules. Serve the project through Node so its private files and account checks stay under server control.

## Try the teacher editor

Run these commands on the host in PowerShell. Enter a password for the teacher when prompted. Offering 1 is Biology in a newly initialized sample database.

```powershell
$env:SCL_SETUP_PASSWORD = [System.Net.NetworkCredential]::new('', (Read-Host 'Teacher password' -AsSecureString)).Password
node server/manage-database.mjs account teacher PROF-LEE
Remove-Item Env:SCL_SETUP_PASSWORD
node server/manage-database.mjs assign PROF-LEE 1
```

Log in to the campus site as `PROF-LEE`. To check the result, open a separate browser profile as the sample student and select the affected week. To reset an existing password, run the same `account` command with its existing role and login and a new `SCL_SETUP_PASSWORD`. The operator can also create an individual student with `account student STUDENT-ID` or assign an initial home section with `--section 1`.

## Private admin setup

The admin process listens on loopback port 3001. Each request must come from the trusted local Serve proxy with a Tailscale user login registered to an SCL admin. Admin pages and writes additionally require a matching signed-in admin session. Use a trusted host and restrict access to the host OS, since its local processes are inside this trust boundary.

1. On the host, provision an admin account. Substitute the actual Tailscale login of the person who will use it.

   ```powershell
   $env:SCL_SETUP_PASSWORD = [System.Net.NetworkCredential]::new('', (Read-Host 'Admin password' -AsSecureString)).Password
   node server/manage-database.mjs account admin SCL-ADMIN --tailscale-login admin@example.org
   Remove-Item Env:SCL_SETUP_PASSWORD
   ```

2. In your tailnet policy, grant your admin group access to TCP port 8443 on the SCL host. Review existing grants or ACLs so other members do not inherit access to that port. Keep the campus service on its own endpoint. The admin backend relies on the HTTPS proxy to set the Tailscale identity header. Configure **private Tailscale Serve**, forwarding only to the admin HTTP listener. [Tailscale Serve documentation](https://tailscale.com/docs/features/tailscale-serve)

   ```powershell
   tailscale serve --bg --https=8443 http://127.0.0.1:3001
   ```

3. Copy the exact HTTPS origin printed by Serve, including the port and excluding any trailing slash. In a separate terminal, start the admin service with that value.

   ```powershell
   $env:SCL_ADMIN_ORIGIN = 'https://YOUR-HOST.YOUR-TAILNET.ts.net:8443'
   node server/campus-server.mjs admin
   ```

4. From the authorized admin's connected device, open the private HTTPS address and log in. Verify that the same URL cannot be used from a disconnected device or by a different Tailscale identity. On the student-facing server, `/admin` should return 404. For a different local listener port, configure `SCL_ADMIN_PORT` and update the Serve target.

The admin dashboard manages student and teacher accounts, section defaults, individual inclusions and exclusions, teaching assignments and recurring meetings. Preview a student's proposed timetable before saving. Use the meeting editor to publish a dated change on a teacher's behalf. Concurrent edits require the second editor to review the current version before saving.

## Verification

Run the regression suite from the project directory:

```powershell
node --test
```

Tests use isolated databases and local HTTP listeners. They cover persistence, access permissions, weekly schedules, enrollment previews, immediate publication and stale edits. Live tailnet availability and network policy require the checks in the admin setup above.

## Cloudflare private administration

The campus Worker uses `cloudflare/wrangler.jsonc`. The separate admin Worker uses `cloudflare/wrangler.admin.jsonc` and the same D1 database. Run commands from the project root. Complete the local tests and bundle check first.

```powershell
node --test
npx.cmd wrangler@4 deploy --dry-run --config cloudflare/wrangler.jsonc
npx.cmd wrangler@4 deploy --dry-run --config cloudflare/wrangler.admin.jsonc
```

### Activate the admin hostname

1. Choose an admin hostname and a verified owner email. Create a Cloudflare Access self-hosted application covering the entire hostname. Configure an Allow policy for approved staff identities with **Require → Gateway**. Restrict device enrollment to approved people. Test access from both an enrolled device and a disconnected device. [Require Gateway](https://developers.cloudflare.com/cloudflare-one/reusable-components/posture-checks/client-checks/require-gateway/)
2. Set the admin Worker's `TEAM_DOMAIN` to the HTTPS origin of your Cloudflare Access team and `POLICY_AUD` to this application's audience. Put them in the admin Wrangler config's `vars` object. Add the protected hostname under `routes` as a custom domain and set `workers_dev` and `preview_urls` to false before deploying. Confirm that the D1 ID matches the current campus database.
3. For a **new, empty D1 database**, initialize the campus schema and sample classes first. Skip this block for an existing campus database.

```powershell
node cloudflare/build-campus-assets.mjs
npx.cmd wrangler@4 d1 execute scl-db --remote --config cloudflare/wrangler.admin.jsonc --file cloudflare/build/migrations/0001_campus.sql
```

   Apply only the outstanding migrations below, in order. Provision the first owner using their verified email. The generated owner SQL contains identity information and belongs outside public assets. A UTF-8 file avoids Windows PowerShell's default UTF-16 output encoding.

```powershell
New-Item -ItemType Directory -Path data -Force | Out-Null
npx.cmd wrangler@4 d1 execute scl-db --remote --config cloudflare/wrangler.admin.jsonc --file cloudflare/0002_sessions.sql
npx.cmd wrangler@4 d1 execute scl-db --remote --config cloudflare/wrangler.admin.jsonc --file cloudflare/0003_admin_access.sql
npx.cmd wrangler@4 d1 execute scl-db --remote --config cloudflare/wrangler.admin.jsonc --file cloudflare/0004_meeting_versions.sql
npx.cmd wrangler@4 d1 execute scl-db --remote --config cloudflare/wrangler.admin.jsonc --file cloudflare/0005_enrollment_previews.sql
npx.cmd wrangler@4 d1 execute scl-db --remote --config cloudflare/wrangler.admin.jsonc --file cloudflare/0006_archive.sql
npx.cmd wrangler@4 d1 execute scl-db --remote --config cloudflare/wrangler.admin.jsonc --file cloudflare/0007_semesters.sql
npx.cmd wrangler@4 d1 execute scl-db --remote --config cloudflare/wrangler.admin.jsonc --file cloudflare/0008_switches.sql
npx.cmd wrangler@4 d1 execute scl-db --remote --config cloudflare/wrangler.admin.jsonc --file cloudflare/0009_schedule_support.sql
npx.cmd wrangler@4 d1 execute scl-db --remote --config cloudflare/wrangler.admin.jsonc --file cloudflare/0010_meeting_periods.sql
npx.cmd wrangler@4 d1 execute scl-db --remote --config cloudflare/wrangler.admin.jsonc --file cloudflare/0011_report_submissions.sql
npx.cmd wrangler@4 d1 execute scl-db --remote --config cloudflare/wrangler.admin.jsonc --file cloudflare/0012_room_directory.sql
node cloudflare/provision-admin-owner.mjs YOUR_VERIFIED_EMAIL | Set-Content -Encoding utf8 data/provision-first-owner.sql
npx.cmd wrangler@4 d1 execute scl-db --remote --config cloudflare/wrangler.admin.jsonc --file data/provision-first-owner.sql
npx.cmd wrangler@4 deploy --config cloudflare/wrangler.jsonc
npx.cmd wrangler@4 deploy --config cloudflare/wrangler.admin.jsonc
```

4. Open the private hostname on your enrolled device and authenticate through Access. The owner manages invitations on **Administrators**. An invited admin needs both an invitation and access under your Cloudflare policy. Use **Accounts** to manage campus logins and enrollment, and **Schedules** to publish class changes. Verify that a changed meeting appears for an enrolled student on the public campus site.

## Pilot a room route

1. Walk from one campus gate to the student entrance and then to each of two doors. Record the campus name and address, gate name and coordinates, building name, entrance name and coordinates, and the landmarks and turns from gate to entrance. For each room record its posted label, signed floor, and steps from that entrance. Check stairs, lifts and opening hours where they affect this route.
2. In the separate administration site, open **Campus rooms**. Add the building, enter the gate coordinates, place the entrance pin and save. Add the two rooms. Open **Preview student directions** for each. Open **Review walking link** to compare the saved Google Maps route with the walk. Confirm it to show the link to students. Moving either pin hides the link until the updated route is checked.
3. In **My classes**, choose a building and room for an assigned recurring meeting. For a single occurrence open its date, select **Rescheduled**, choose the destination, preview and publish. **Makeup sessions** uses the same directory.
4. Have a student unfamiliar with the building start at the named gate, open **Find room** on their own timetable, and reach each door using only those instructions. Record the first point where they hesitate, update the directions and repeat before expanding.

Leaflet 1.9.4 is served by SCL. Opening the pin editor or room guide fetches public OpenStreetMap tiles. The pilot uses no map API key and does not request device location. The tile service is best-effort. See the [OpenStreetMap tile usage policy](https://operations.osmfoundation.org/policies/tiles/) before expanding traffic.
