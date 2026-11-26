const path = require('path');
const Database = require('better-sqlite3');

// Keep the database beside the server code; it is not served as a public file.
const databasePath = path.join(__dirname, 'watchlist.db');
const database = new Database(databasePath);

// WAL mode helps SQLite handle reads and writes reliably in a small app.
database.pragma('journal_mode = WAL');
database.pragma('foreign_keys = ON');

database.exec(`
    CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        login_id TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS watchlist (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        title TEXT NOT NULL,
        type TEXT NOT NULL,
        genre TEXT NOT NULL DEFAULT '',
        rating REAL,
        status TEXT NOT NULL,
        notes TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        user_id INTEGER REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS messages (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        email TEXT NOT NULL,
        message TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS sessions (
        session_id TEXT PRIMARY KEY,
        session_data TEXT NOT NULL,
        expires_at INTEGER NOT NULL
    );
`);

// Older project databases do not have user_id; add it without deleting old titles.
const watchlistColumns = database.prepare('PRAGMA table_info(watchlist)').all();
if (!watchlistColumns.some((column) => column.name === 'user_id')) {
    database.exec('ALTER TABLE watchlist ADD COLUMN user_id INTEGER REFERENCES users(id)');
}

database.exec(`
    CREATE INDEX IF NOT EXISTS watchlist_user_id_index ON watchlist(user_id);
    CREATE INDEX IF NOT EXISTS sessions_expiry_index ON sessions(expires_at);
`);

module.exports = database;
