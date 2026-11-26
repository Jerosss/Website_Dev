# Contact Email Provider Design

## Intent
Let visitors choose an email provider from the contact form and compose a message to `j4meseros@gmail.com`.

## Goals and constraints
- Provide Gmail, Outlook, Yahoo, and the device's default email app as choices.
- Prefill the recipient, visitor email, and message in the selected compose window.
- Keep the site's existing form styling and vanilla JavaScript approach.
- The visitor sends the email in their own account; this static contact page does not deliver email itself.

## Approaches
- Provider compose links: open provider-specific compose pages, or a `mailto:` link for the default app. Selected because it fits the existing static form and requested provider choices without introducing a delivery service.
- Server email delivery: add a backend and email service. This can send without opening a compose window but requires service credentials and operational setup beyond the existing contact page.

## Scope
Update `contact.html`, `js/contact.js`, and `CSS-File/contact.css` as needed. Keep a clear on-page status and preserve the draft if compose cannot be opened. No backend, credentials, or database changes.
