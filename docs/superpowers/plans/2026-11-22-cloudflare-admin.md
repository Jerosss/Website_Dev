# Cloudflare private administration implementation plan

**Goal** Give verified staff private administration of the live campus timetable. Use a separate Worker and the existing D1 database. Implement against the approved [design](../specs/2026-11-22-cloudflare-admin.md).

## Access and identity

- [ ] In `cloudflare/admin-access.test.mjs`, exercise expired tokens, wrong issuer or audience, unsigned requests, a revoked admin with a valid Access token, and the demo account's placeholder identity. Each must be denied.
- [ ] Add `cloudflare/0003_admin_access.sql` for unique normalized staff identities, owner/admin permissions, invitation state and revocation. Keep public campus roles compatible. Provide a one-time operator bootstrap requiring an explicit owner email. Test simultaneous bootstrap attempts and last-owner protection.
- [ ] Implement `authorizeAdmin(request, env)` in `cloudflare/admin-access.mjs`. Verify the Access JWT signature against the configured team's keys, issuer, audience and expiry. Resolve the verified email in D1 on every request. Bind CSRF protection to the authenticated session and require same-origin writes.

## Accounts and enrollment

- [ ] Implement the accounts page and actions in `cloudflare/admin-worker.mjs`. Only owners can invite or revoke administrators. Invitation acceptance must match the invited email. Check current privileges at write time. Test duplicate invites, replay, and attempted role escalation from a crafted form.
- [ ] Port student and teacher creation from `server/admin-dashboard.mjs`, with password hashes compatible with campus login. Support teacher assignments, default sections and individual enrollment adjustments. Preview the effective timetable before saving. Reject a stale preview without partial writes.

## Scheduling

- [ ] Port recurring meeting management and the dated meeting editor using `server/timetable-view.mjs`. Admins can edit any offering. Use conditional writes to reject stale versions. Exercise cancellation, restoration, online meetings and moves between weeks. Read the resulting timetable through the campus Worker.

## Deployment and verification

- [ ] Add a dedicated `cloudflare/wrangler.admin.jsonc` with the campus D1 binding. Protect every production route with Access and Require Gateway, disable alternate routes and previews, then provision the verified owner.
- [ ] Run `node --test` and a Wrangler dry run. Verify that disconnected devices are denied, an enrolled owner can grant and revoke admin access, a regular admin can manage students and teachers, and public campus login still rejects admins. Verify live schedule publication with a demo class.
