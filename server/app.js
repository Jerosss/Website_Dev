const bcrypt = require('bcryptjs');
const express = require('express');
const { rateLimit } = require('express-rate-limit');
const helmet = require('helmet');
const session = require('express-session');
const allowedTypes = ['Anime', 'Movie', 'Series'];
const allowedStatuses = ['Plan to Watch', 'Watching', 'Completed'];
const sessionCookieName = 'watchlist.sid';
const sessionLifetime = 7 * 24 * 60 * 60 * 1000;

// Store sessions in SQLite instead of Express's development-only memory store.
class SQLiteSessionStore extends session.Store {
    constructor(sqliteDatabase) {
        super();
        this.database = sqliteDatabase;
        this.getSession = sqliteDatabase.prepare(`
            SELECT session_data, expires_at FROM sessions WHERE session_id = ?
        `);
        this.saveSession = sqliteDatabase.prepare(`
            INSERT INTO sessions (session_id, session_data, expires_at)
            VALUES (?, ?, ?)
            ON CONFLICT(session_id) DO UPDATE SET
                session_data = excluded.session_data,
                expires_at = excluded.expires_at
        `);
        this.deleteSession = sqliteDatabase.prepare('DELETE FROM sessions WHERE session_id = ?');
        this.updateExpiry = sqliteDatabase.prepare('UPDATE sessions SET expires_at = ? WHERE session_id = ?');
        this.removeExpiredSessions = sqliteDatabase.prepare('DELETE FROM sessions WHERE expires_at <= ?');
        this.removeExpiredSessions.run(Date.now());
    }

    get(sessionId, callback) {
        try {
            const row = this.getSession.get(sessionId);
            if (!row || row.expires_at <= Date.now()) {
                if (row) this.deleteSession.run(sessionId);
                return callback(null, null);
            }
            callback(null, JSON.parse(row.session_data));
        } catch (error) {
            callback(error);
        }
    }

    set(sessionId, sessionData, callback = () => {}) {
        try {
            const expiresAt = this.getExpiry(sessionData);
            this.saveSession.run(sessionId, JSON.stringify(sessionData), expiresAt);
            this.removeExpiredSessions.run(Date.now());
            callback(null);
        } catch (error) {
            callback(error);
        }
    }

    destroy(sessionId, callback = () => {}) {
        try {
            this.deleteSession.run(sessionId);
            callback(null);
        } catch (error) {
            callback(error);
        }
    }

    touch(sessionId, sessionData, callback = () => {}) {
        try {
            this.updateExpiry.run(this.getExpiry(sessionData), sessionId);
            callback(null);
        } catch (error) {
            callback(error);
        }
    }

    getExpiry(sessionData) {
        const cookieExpiry = sessionData.cookie && sessionData.cookie.expires;
        return cookieExpiry ? new Date(cookieExpiry).getTime() : Date.now() + sessionLifetime;
    }
}

function createApp({ database, sessionSecret, secureCookies, staticMiddleware, rateLimitOptions }) {
    const app = express();
    if (!sessionSecret || Buffer.byteLength(sessionSecret) < 32) {
        throw new Error('Set SESSION_SECRET to a random value of at least 32 characters.');
    }
    if (secureCookies) app.set('trust proxy', 1);

    app.disable('x-powered-by');
    app.use(helmet());
    app.use('/api', (request, response, next) => {
        response.set('Cache-Control', 'no-store');
        next();
    });
    app.use(express.json({ limit: '20kb' }));
    app.use(session({
        name: sessionCookieName,
        secret: sessionSecret,
        store: new SQLiteSessionStore(database),
        resave: false,
        saveUninitialized: false,
        cookie: {
            httpOnly: true,
            sameSite: 'lax',
            secure: secureCookies,
            maxAge: sessionLifetime
        }
    }));

    function createRateLimiter(name, maximumRequests, message) {
        return rateLimit({
            windowMs: 15 * 60 * 1000,
            limit: maximumRequests,
            standardHeaders: true,
            legacyHeaders: false,
            handler: (request, response) => response.status(429).json({ error: message }),
            ...rateLimitOptions?.(name)
        });
    }

    const loginRateLimit = createRateLimiter('login', 10, 'Too many login attempts. Please wait 15 minutes and try again.');
    const registerRateLimit = createRateLimiter('register', 5, 'Too many accounts were created from this connection. Please wait 15 minutes.');
    const contactRateLimit = createRateLimiter('contact', 5, 'Too many messages were sent. Please wait 15 minutes and try again.');

    function isValidText(value, maximumLength) {
        return typeof value === 'string'
            && value.trim().length > 0
            && value.trim().length <= maximumLength;
    }

    function normalizeLoginId(value) {
        if (typeof value !== 'string') return null;
        const loginId = value.trim().toLowerCase();
        const looksLikeEmail = loginId.length <= 254
            && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(loginId);
        const looksLikeUsername = /^[a-z0-9._-]{3,30}$/.test(loginId);
        return looksLikeEmail || looksLikeUsername ? loginId : null;
    }

    function validateNewPassword(password) {
        return typeof password === 'string'
            && password.trim().length > 0
            && password.length >= 8
            && Buffer.byteLength(password, 'utf8') <= 72;
    }

    function validateWatchlistItem(item) {
        if (!item || !isValidText(item.title, 120)) {
            return 'Title is required and must be 120 characters or fewer.';
        }
        if (!allowedTypes.includes(item.type)) {
            return 'Type must be Anime, Movie, or Series.';
        }
        if (typeof item.genre !== 'string' || item.genre.trim().length > 80) {
            return 'Genre must be 80 characters or fewer.';
        }
        if (item.rating !== null && item.rating !== undefined && item.rating !== '') {
            const rating = Number(item.rating);
            if (!Number.isFinite(rating) || rating < 1 || rating > 10) {
                return 'Rating must be a number from 1 to 10.';
            }
        }
        if (!allowedStatuses.includes(item.status)) {
            return 'Status must be Plan to Watch, Watching, or Completed.';
        }
        if (typeof item.notes !== 'string' || item.notes.trim().length > 500) {
            return 'Notes must be 500 characters or fewer.';
        }
        return null;
    }

    function cleanWatchlistItem(item) {
        return {
            title: item.title.trim(),
            type: item.type,
            genre: item.genre.trim(),
            rating: item.rating === null || item.rating === undefined || item.rating === ''
                ? null
                : Number(item.rating),
            status: item.status,
            notes: item.notes.trim()
        };
    }

    function sendDatabaseError(response, error) {
        console.error('Database operation failed:', error);
        response.status(500).json({ error: 'The request could not be completed. Please try again.' });
    }

    function requireLogin(request, response, next) {
        if (!request.session.userId) {
            return response.status(401).json({ error: 'Please log in to continue.' });
        }
        next();
    }

    function startUserSession(request, user) {
        return new Promise((resolve, reject) => {
            request.session.regenerate((regenerateError) => {
                if (regenerateError) return reject(regenerateError);
                request.session.userId = user.id;
                request.session.loginId = user.login_id;
                request.session.save((saveError) => {
                    if (saveError) return reject(saveError);
                    resolve();
                });
            });
        });
    }

    const createAccount = database.transaction((loginId, passwordHash) => {
        const user = database.prepare(`
            INSERT INTO users (login_id, password_hash) VALUES (?, ?)
            ON CONFLICT(login_id) DO NOTHING
            RETURNING id, login_id
        `).get(loginId, passwordHash);
        if (!user) return null;
        const userCount = database.prepare('SELECT COUNT(*) AS count FROM users').get().count;

        // The first account adopts old, unowned rows so an upgrade does not lose watchlist data.
        if (userCount === 1) {
            database.prepare('UPDATE watchlist SET user_id = ? WHERE user_id IS NULL').run(user.id);
        }

        return user;
    });

    app.get('/api/session', (request, response) => {
        if (!request.session.userId) {
            return response.json({ authenticated: false });
        }
        response.json({
            authenticated: true,
            loginId: request.session.loginId
        });
    });

    app.post('/api/register', registerRateLimit, async (request, response) => {
        const body = request.body || {};
        const loginId = normalizeLoginId(body.loginId);
        if (!loginId) {
            return response.status(400).json({
                error: 'Enter a valid email address or a username of 3–30 letters, numbers, dots, underscores, or hyphens.'
            });
        }
        if (!validateNewPassword(body.password)) {
            return response.status(400).json({
                error: 'Password must be at least 8 characters and no more than 72 bytes.'
            });
        }

        try {
            const passwordHash = await bcrypt.hash(body.password, 12);
            const user = createAccount(loginId, passwordHash);
            if (!user) {
                return response.status(409).json({ error: 'An account with that email or username already exists.' });
            }
            await startUserSession(request, user);
            response.status(201).json({ authenticated: true, loginId: user.login_id });
        } catch (error) {
            console.error('Account registration failed:', error);
            response.status(500).json({ error: 'Account creation failed. Please try again.' });
        }
    });

    // One dummy hash makes unknown-account login attempts do a bcrypt check too.
    const dummyPasswordHash = '$2b$12$LO5hsCS7IqP5Lg/dj/DvWO3auI9NpwuHYyLAIjGqbu1CAJfGB75JK';

    app.post('/api/login', loginRateLimit, async (request, response) => {
        const body = request.body || {};
        const loginId = normalizeLoginId(body.loginId);
        const passwordIsUsable = typeof body.password === 'string'
            && body.password.trim().length > 0
            && Buffer.byteLength(body.password, 'utf8') <= 72;

        if (!loginId || !passwordIsUsable) {
            return response.status(401).json({ error: 'Invalid email or password.' });
        }

        try {
            const user = database.prepare(`
                SELECT id, login_id, password_hash FROM users WHERE login_id = ?
            `).get(loginId);
            const passwordMatches = await bcrypt.compare(body.password, user ? user.password_hash : dummyPasswordHash);
            if (!user || !passwordMatches) {
                return response.status(401).json({ error: 'Invalid email or password.' });
            }

            await startUserSession(request, user);
            response.json({ authenticated: true, loginId: user.login_id });
        } catch (error) {
            console.error('Login failed:', error);
            response.status(500).json({ error: 'Login could not be completed. Please try again.' });
        }
    });

    app.post('/api/logout', (request, response) => {
        request.session.destroy((error) => {
            if (error) {
                console.error('Session logout failed:', error);
                return response.status(500).json({ error: 'Logout could not be completed. Please try again.' });
            }
            response.clearCookie(sessionCookieName, {
                httpOnly: true,
                sameSite: 'lax',
                secure: secureCookies,
                path: '/'
            });
            response.json({ message: 'You have been logged out.' });
        });
    });

    // Every watchlist route uses the user ID from the server-side session.
    app.get('/api/watchlist', requireLogin, (request, response) => {
        try {
            const titles = database.prepare(`
                SELECT id, title, type, genre, rating, status, notes, created_at
                FROM watchlist
                WHERE user_id = ?
                ORDER BY id DESC
            `).all(request.session.userId);
            response.json(titles);
        } catch (error) {
            sendDatabaseError(response, error);
        }
    });

    app.post('/api/watchlist', requireLogin, (request, response) => {
        const validationError = validateWatchlistItem(request.body);
        if (validationError) {
            return response.status(400).json({ error: validationError });
        }

        try {
            const item = cleanWatchlistItem(request.body);
            const savedItem = database.prepare(`
                INSERT INTO watchlist (title, type, genre, rating, status, notes, user_id)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                RETURNING id, title, type, genre, rating, status, notes, created_at
            `).get(item.title, item.type, item.genre, item.rating, item.status, item.notes, request.session.userId);
            response.status(201).json(savedItem);
        } catch (error) {
            sendDatabaseError(response, error);
        }
    });

    app.put('/api/watchlist/:id', requireLogin, (request, response) => {
        const id = Number(request.params.id);
        if (!Number.isInteger(id) || id < 1) {
            return response.status(400).json({ error: 'A valid title ID is required.' });
        }

        const validationError = validateWatchlistItem(request.body);
        if (validationError) {
            return response.status(400).json({ error: validationError });
        }

        try {
            const item = cleanWatchlistItem(request.body);
            const updatedItem = database.prepare(`
                UPDATE watchlist
                SET title = ?, type = ?, genre = ?, rating = ?, status = ?, notes = ?
                WHERE id = ? AND user_id = ?
                RETURNING id, title, type, genre, rating, status, notes, created_at
            `).get(item.title, item.type, item.genre, item.rating, item.status, item.notes, id, request.session.userId);
            if (!updatedItem) {
                return response.status(404).json({ error: 'That watchlist title was not found.' });
            }

            response.json(updatedItem);
        } catch (error) {
            sendDatabaseError(response, error);
        }
    });

    app.delete('/api/watchlist/:id', requireLogin, (request, response) => {
        const id = Number(request.params.id);
        if (!Number.isInteger(id) || id < 1) {
            return response.status(400).json({ error: 'A valid title ID is required.' });
        }

        try {
            const result = database.prepare(`
                DELETE FROM watchlist WHERE id = ? AND user_id = ?
            `).run(id, request.session.userId);
            if (result.changes === 0) {
                return response.status(404).json({ error: 'That watchlist title was not found.' });
            }
            response.json({ message: 'Title deleted.' });
        } catch (error) {
            sendDatabaseError(response, error);
        }
    });

    // Contact messages can be submitted, but there is intentionally no public read route.
    app.post('/api/messages', contactRateLimit, (request, response) => {
        const { name, email, message } = request.body || {};
        const emailIsValid = typeof email === 'string'
            && email.length <= 254
            && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());

        if (!isValidText(name, 100)) {
            return response.status(400).json({ error: 'Name is required and must be 100 characters or fewer.' });
        }
        if (!emailIsValid) {
            return response.status(400).json({ error: 'Please enter a valid email address.' });
        }
        if (!isValidText(message, 2000)) {
            return response.status(400).json({ error: 'Message is required and must be 2000 characters or fewer.' });
        }

        try {
            database.prepare(`
                INSERT INTO messages (name, email, message)
                VALUES (?, ?, ?)
            `).run(name.trim(), email.trim(), message.trim());
            response.status(201).json({ message: 'Your message has been saved.' });
        } catch (error) {
            sendDatabaseError(response, error);
        }
    });

    if (staticMiddleware) app.use(staticMiddleware);

    app.use('/api', (request, response) => {
        response.status(404).json({ error: 'API route not found.' });
    });

    // Give JSON clients useful errors for malformed or oversized request bodies.
    app.use((error, request, response, next) => {
        if (response.headersSent) return next(error);

        if (error instanceof SyntaxError && error.status === 400 && Object.prototype.hasOwnProperty.call(error, 'body')) {
            return response.status(400).json({ error: 'Request body must contain valid JSON.' });
        }
        if (error.type === 'entity.too.large') {
            return response.status(413).json({ error: 'Request body is too large.' });
        }

        console.error('Unexpected request error:', error);
        response.status(500).json({ error: 'An unexpected server error occurred.' });
    });

    return app;
}

module.exports = createApp;
