# Contact Email Provider Implementation Plan

> **For agentic workers:** Follow this plan task by task.

**Goal:** Let visitors choose Gmail, Outlook, Yahoo, or their default email app to compose a message to `j4meseros@gmail.com`.

**Architecture:** Keep the existing static form and vanilla JavaScript. Submit opens a provider compose URL with recipient, visitor email, and message prefilled; default email uses `mailto:`.

**Tech Stack:** HTML, CSS, browser JavaScript, Cloudflare Wrangler.

**Spec:** `docs/superpowers/specs/2026-11-26-contact-email-provider-design.md`

## Global Constraints
- No email service, credentials, backend, or database changes.
- Preserve the current site's form style and accessible labels.
- The visitor completes sending through their selected account.

## Review Focus
- URL-encode message contents, including line breaks and punctuation.
- Keep the draft visible if the provider window is blocked or closed.
- Recipient must remain `j4meseros@gmail.com` for every provider.

## Files
- Modify `contact.html` for provider selection, explanatory copy, and accessible status.
- Modify `js/contact.js` to assemble provider compose URLs and open the selected destination.
- Modify `CSS-File/contact.css` only if new status styling is needed.

## Task 1: Add provider-based compose flow
- Add a required, labelled selector for Gmail, Outlook, Yahoo, and Default email app.
- Change form copy to explain the visitor sends the message through their account.
- On valid submission, open the chosen provider's compose page with recipient, sender email, and message prefilled; use a `mailto:` URL for the default app.
- Keep the draft and provide a clear status if the compose window cannot open.
- Inspect the final diff and confirm the deployment asset build includes the changed contact page, script, and stylesheet.

## Task 2: Deploy
- Build the Cloudflare campus assets and deploy with `cloudflare/wrangler.jsonc`.
- Confirm the deploy command completes successfully and the public contact page serves the updated provider selector and script.
