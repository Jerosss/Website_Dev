const path = require('node:path');
const Database = require('better-sqlite3');
const initializeDatabase = require('./schema');

const database = new Database(path.join(__dirname, 'watchlist.db'));
database.pragma('journal_mode = WAL');
database.pragma('foreign_keys = ON');
initializeDatabase(database);

module.exports = database;
