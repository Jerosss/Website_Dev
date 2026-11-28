import { DurableObject } from 'cloudflare:workers';
import { httpServerHandler } from 'cloudflare:node';
import { createServer } from 'node:http';
import { ipKeyGenerator } from 'express-rate-limit';
import createApp from './app.js';
import initializeDatabase from './schema.js';

function durableDatabase(storage) {
    const { sql } = storage;
    return {
        exec: (query) => sql.exec(query).toArray(),
        prepare(query) {
            const all = (...parameters) => sql.exec(query, ...parameters).toArray();
            return {
                all,
                get: (...parameters) => all(...parameters)[0],
                run(...parameters) {
                    const cursor = sql.exec(query, ...parameters);
                    cursor.toArray();
                    return { changes: cursor.rowsWritten };
                }
            };
        },
        transaction: (operation) => (...parameters) => storage.transactionSync(() => operation(...parameters))
    };
}

class RateLimitStore {
    constructor(sql, route) {
        this.sql = sql;
        this.route = route;
    }

    init(options) {
        this.windowMs = options.windowMs;
    }

    increment(key) {
        const now = Date.now();
        this.sql.exec('DELETE FROM rate_limits WHERE expires_at <= ?', now);
        const { hits, expires_at: expiresAt } = this.sql.exec(`
            INSERT INTO rate_limits (route, client, hits, expires_at) VALUES (?, ?, 1, ?)
            ON CONFLICT(route, client) DO UPDATE SET hits = hits + 1
            RETURNING hits, expires_at
        `, this.route, key, now + this.windowMs).one();
        return { totalHits: hits, resetTime: new Date(expiresAt) };
    }

    decrement(key) {
        this.sql.exec('UPDATE rate_limits SET hits = MAX(hits - 1, 0) WHERE route = ? AND client = ?', this.route, key);
    }

    resetKey(key) {
        this.sql.exec('DELETE FROM rate_limits WHERE route = ? AND client = ?', this.route, key);
    }
}

export class WatchlistStorage extends DurableObject {
    constructor(ctx, env) {
        super(ctx, env);
        const { storage } = ctx;
        const database = durableDatabase(storage);
        initializeDatabase(database);
        database.exec(`
            CREATE TABLE IF NOT EXISTS rate_limits (
                route TEXT NOT NULL,
                client TEXT NOT NULL,
                hits INTEGER NOT NULL,
                expires_at INTEGER NOT NULL,
                PRIMARY KEY (route, client)
            );
            CREATE INDEX IF NOT EXISTS rate_limits_expiry_index ON rate_limits (expires_at);
        `);
        const app = createApp({
            database,
            sessionSecret: env.SESSION_SECRET,
            secureCookies: true,
            rateLimitOptions: (route) => ({
                store: new RateLimitStore(storage.sql, route),
                keyGenerator: (request) => ipKeyGenerator(request.ip)
            })
        });
        this.handler = httpServerHandler(createServer(app));
    }

    fetch(request) {
        return this.handler.fetch(request);
    }
}

export default {
    fetch(request, env) {
        const url = new URL(request.url);
        if (url.pathname !== '/api' && !url.pathname.startsWith('/api/')) {
            if (url.pathname === '/') {
                url.pathname = '/index.html';
                return env.ASSETS.fetch(new Request(url, request));
            }
            return env.ASSETS.fetch(request);
        }

        // The app trusts one proxy, so forward only Cloudflare's verified address and protocol.
        const headers = new Headers(request.headers);
        headers.set('X-Forwarded-For', headers.get('CF-Connecting-IP') || '127.0.0.1');
        headers.set('X-Forwarded-Proto', url.protocol.slice(0, -1));
        headers.delete('Forwarded');
        return env.WATCHLIST.getByName('primary').fetch(new Request(request, { headers }));
    }
};
