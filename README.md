# Anime / Movie Watchlist Manager

A beginner-friendly watchlist with private user accounts. The browser uses plain HTML, CSS, and JavaScript. Express provides the API, and SQLite stores accounts, watchlist titles, contact messages, and server-side sessions.

## What you need

- Node.js (the current LTS version is recommended)
- npm (included with Node.js)

## First-time setup

1. Open a terminal in this project folder (`Website_Dev`).
2. Copy the example environment file:

   ```powershell
   Copy-Item .env.example .env
   ```

3. Generate a strong session secret:

   ```powershell
   node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
   ```

   Copy the printed value into `.env` after `SESSION_SECRET=`. Keep `.env private; it is ignored by Git.
4. Install the project packages:

   ```bash
   npm install
   ```

5. Start the website and API:

   ```bash
   npm start
   ```

6. Open [http://localhost:3000](http://localhost:3000), choose **Create account**, then add watchlist titles.

The server creates `server/watchlist.db` automatically. The first account created adopts any old watchlist entries from before login was added. Keep the terminal open while using the app; press `Ctrl+C` to stop the server.

## Cloudflare deployment

The hosted app uses Cloudflare Workers and a SQLite-backed Durable Object for accounts, sessions, watchlists, and contact messages. The hosted database is separate from the local `server/watchlist.db`.

From an authenticated Wrangler session, run these commands in PowerShell:

```powershell
npm ci
$env:WRANGLER_BUILD_PLATFORM = 'node'
npx wrangler@4.168.0 deploy
```

If you create a separate Worker, set its `SESSION_SECRET` to a new random value of at least 32 characters with `npx wrangler@4.168.0 secret put SESSION_SECRET`. Keep the existing secret for routine redeploys so active session cookies remain valid.

## Project structure

```text
Website_Dev/
  index.html                Login and private watchlist
  about.html                Project information
  contact.html              Contact form
  .env.example              Safe template for the local session secret
  Images/                   Site icon and supplied logo
  CSS-File/
    base.css                Shared colors, navigation, and controls
    index.css               Watchlist and login styles
    about.css               About page styles
    contact.css             Contact page styles
  JavaScript/
    theme.js                Applies saved theme before page paint
    script.js               Shared interactions and API requests
  server/
    database.js             SQLite tables and safe schema migration
    server.js               Express app, sessions, and REST API
  package.json
```

## API routes

- `GET /api/session` — check whether the browser is signed in
- `POST /api/register` — create an account and sign in
- `POST /api/login` — sign in
- `POST /api/logout` — destroy the current server-side session
- `GET /api/watchlist` — get the signed-in user's titles
- `POST /api/watchlist` — add a title to the signed-in user's list
- `PUT /api/watchlist/:id` — update one of the signed-in user's titles
- `DELETE /api/watchlist/:id` — delete one of the signed-in user's titles
- `POST /api/messages` — save a contact message

There is deliberately no API route for reading contact messages.

## Security features in plain language

- **Password hashing:** `bcryptjs` stores a one-way password hash, never the original password. A login checks the password against that hash. Registration requires at least 8 characters.
- **Private server-side sessions:** after login, the server stores the account ID in a SQLite session. The browser only gets an opaque session cookie; it does not get to choose a user ID.
- **Safer cookies:** the session cookie is `httpOnly` (page scripts cannot read it), `sameSite: lax` (helps limit cross-site requests), and `secure` when `NODE_ENV=production` (HTTPS only).
- **Session fixation protection and logout:** the session ID is regenerated after login, and logout deletes the server-side session and clears its cookie.
- **Secret kept out of code:** `.env` supplies the session signing secret. `.gitignore` excludes `.env` and the database so they are not accidentally committed. Do not share your `.env` file.
- **Per-account watchlist queries:** every list, create, update, and delete uses the user ID from the session. Update and delete also check ownership in their SQL query, returning 404 for another user's entry. A `user_id` sent by a browser is ignored.
- **Input validation and SQL parameters:** the server checks identifiers, password lengths, watchlist values, and contact form fields. Prepared SQLite statements keep user text from becoming SQL commands.
- **Safer text display:** watchlist text is added with DOM `textContent` and created elements, not inserted as HTML. This prevents a title or note from becoming executable page markup.
- **Abuse limits and headers:** `express-rate-limit` slows repeated login, registration, and contact attempts. Helmet adds protective HTTP headers.
- **Contact message privacy:** messages can be submitted, but there is no public route to list or read them.

These are good learning protections for a local class project. For a public production website, also use HTTPS, carefully manage backups and secrets, and consider a dedicated, maintained session-store package.

## Manual test checklist

- [ ] Create account A and add a uniquely named title, for example `Private title for A`.
- [ ] Open a separate browser profile or private window, create account B, and confirm its watchlist is empty.
- [ ] In account B, try to update or delete account A's title using its ID (for example through the browser Developer Tools Network/Console). The API should return 404, and A's title should remain unchanged.
- [ ] Log out of B and log in as A. Confirm A can see and edit its own title.
- [ ] Enter a wrong password for an existing account and an unknown username. Both should show `Invalid email or password`.
- [ ] Try to register with a password shorter than 8 characters and confirm it is rejected.
- [ ] Log out, reload the page, and confirm the private list is hidden until you log in again.
- [ ] Submit a contact message, then confirm `GET /api/messages` does not provide a public message list.
- [ ] Try more than 10 login attempts or more than 5 contact submissions in 15 minutes; the API should respond with HTTP 429.

## How the frontend and backend connect

`script.js` calls `fetch()` for the login, session, and watchlist endpoints. Express reads the session cookie and uses its server-side user ID to decide which titles can be returned or changed. SQLite stores the data using prepared queries. The browser displays the returned JSON, while user-provided title and note text is inserted as plain text.

## Author

JE_Aether — the author introduction in `about.html` is placeholder text for you to personalize.
