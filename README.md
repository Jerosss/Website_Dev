# Schedule Class Location - AE

SCL uses a private SQLite database for campus accounts, enrollment, teaching assignments, and dated meeting changes. Use Node.js 24.2 or later. The server uses built-in Node modules.

## Start the campus site

From the project directory, run:

```powershell
node server/server.mjs
```

Open **http://127.0.0.1:3000**. On first start, SCL creates a sample student in Section A and prints its initial password. Save that password. Accounts and timetable edits persist across restarts. Set `SCL_STUDENT_ID` and `SCL_PASSWORD` before the first start to choose the initial credentials. For production, set `NODE_ENV=production`, provide the initial password, and serve the campus listener behind HTTPS.

Students and teachers use the same Login page. Students see their own weekly schedule. Teachers see **My classes**, choose an assigned meeting and its original date, and can cancel, move, switch online, or restore it. A save is published immediately. Students see the change on their next page load. Weeks use the Asia/Manila calendar. Logout, session expiry after one hour, and restarting the server require a fresh login.

## Open the database

In **DB Browser for SQLite**, choose **Open Database**, select `data/scl.db`, then choose **Browse Data**. The `student_offerings` view shows the combined section and individual enrollments. Tables include `meetings`, `teaching_assignments` and `meeting_changes`. The Node server creates the schema and example classes automatically. To initialize an empty installation without starting HTTP, run `node server/setup.mjs init`. Use `SCL_DB_PATH` to choose another local database file for the campus server, admin server, and setup commands.

Keep the live database on the server. Use the operator commands to manage passwords and the web forms to edit schedules. Serve the project through Node so its private files and account checks stay under server control.

## Try the teacher editor

Run these commands on the host in PowerShell. Enter a password for the teacher when prompted. Offering 1 is Biology in a newly initialized sample database.

```powershell
$env:SCL_SETUP_PASSWORD = [System.Net.NetworkCredential]::new('', (Read-Host 'Teacher password' -AsSecureString)).Password
node server/setup.mjs account teacher PROF-LEE
Remove-Item Env:SCL_SETUP_PASSWORD
node server/setup.mjs assign PROF-LEE 1
```

Log in to the campus site as `PROF-LEE`. To check the result, open a separate browser profile as the sample student and select the affected week. To reset an existing password, run the same `account` command with its existing role and login and a new `SCL_SETUP_PASSWORD`. The operator can also create an individual student with `account student STUDENT-ID` or assign an initial home section with `--section 1`.

## Private admin setup

The admin process listens on loopback port 3001. Each request must come from the trusted local Serve proxy with a Tailscale user login registered to an SCL admin. Admin pages and writes additionally require a matching signed-in admin session. Use a trusted host and restrict access to the host OS, since its local processes are inside this trust boundary.

1. On the host, provision an admin account. Substitute the actual Tailscale login of the person who will use it.

   ```powershell
   $env:SCL_SETUP_PASSWORD = [System.Net.NetworkCredential]::new('', (Read-Host 'Admin password' -AsSecureString)).Password
   node server/setup.mjs account admin SCL-ADMIN --tailscale-login admin@example.org
   Remove-Item Env:SCL_SETUP_PASSWORD
   ```

2. In your tailnet policy, grant your admin group access to TCP port 8443 on the SCL host. Review existing grants or ACLs so other members do not inherit access to that port. Keep the campus service on its own endpoint. The admin backend relies on the HTTPS proxy to set the Tailscale identity header. Configure **private Tailscale Serve**, forwarding only to the admin HTTP listener. [Tailscale Serve documentation](https://tailscale.com/docs/features/tailscale-serve)

   ```powershell
   tailscale serve --bg --https=8443 http://127.0.0.1:3001
   ```

3. Copy the exact HTTPS origin printed by Serve, including the port and excluding any trailing slash. In a separate terminal, start the admin service with that value.

   ```powershell
   $env:SCL_ADMIN_ORIGIN = 'https://YOUR-HOST.YOUR-TAILNET.ts.net:8443'
   node server/server.mjs admin
   ```

4. From the authorized admin's connected device, open the private HTTPS address and log in. Verify that the same URL cannot be used from a disconnected device or by a different Tailscale identity. On the student-facing server, `/admin` should return 404. For a different local listener port, configure `SCL_ADMIN_PORT` and update the Serve target.

The admin dashboard manages student and teacher accounts, section defaults, individual inclusions and exclusions, teaching assignments and recurring meetings. Preview a student's proposed timetable before saving. Use the meeting editor to publish a dated change on a teacher's behalf. Concurrent edits require the second editor to review the current version before saving.

## Verification

Run the regression suite from the project directory:

```powershell
node --test
```

Tests use isolated databases and local HTTP listeners. They cover persistence, access permissions, weekly schedules, enrollment previews, immediate publication and stale edits. Live tailnet availability and network policy require the checks in the admin setup above.
