# Private administration for aeros

Deploy a dedicated admin Worker connected to the same D1 database as aeros. Require a verified Cloudflare Access token for the admin application and an Access policy requiring the organization's Gateway. Protect every entry point, including previews. Keep student and teacher sign-in on aeros.

Provision the first owner through an operator command that binds an explicitly supplied, verified email to the owner role. Require both the private identity and an active matching application account for privileged operations. Give each administrator a distinct identity. The existing demo admin has a placeholder identity and must receive no owner privileges automatically.

The owner can invite and revoke administrators. An invitation is bound to the intended email and becomes usable only after that identity passes Access. Prevent removal of the last owner. Owners and admins can create student and teacher accounts, assign sections, apply individual enrollment adjustments, and assign teachers to offerings. Enforce role permissions on the server for every write. Revocation invalidates access immediately.

Port the existing schedule administration tools to D1. Support recurring meetings and dated changes, including cancellation, online meetings, and rescheduling. Preview enrollment edits and detect stale updates. Require same-origin authenticated writes and CSRF protection.

Verify the role matrix, signed-out access, device policy, invitation identity matching, revocation, enrollment overrides, stale edits, and publication of a schedule change to the campus timetable. Verify both the public and private entry points before enabling production administration.
