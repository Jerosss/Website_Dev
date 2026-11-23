// Keep each SQLite batch synchronous within its transaction, including rollback.
export function localDb(sqlite) {
    function prepare(sql, values = []) {
        const statement = sqlite.prepare(sql);
        const query = {
            bind: (...args) => prepare(sql,args),
            first(column) {
                const row = statement.get(...values);
                return column ? row?.[column] ?? null : row ?? null;
            },
            all: () => ({results:statement.all(...values)}),
            run() {
                const result = statement.run(...values);
                return {results:[],meta:{changes:result.changes,last_row_id:result.lastInsertRowid}};
            },
            execute: () => statement.columns().length ? query.all() : query.run()
        };
        return query;
    }
    return { prepare, batch(statements) {
        sqlite.exec("SAVEPOINT schedule_batch");
        try {
            const results = statements.map(statement => statement.execute());
            sqlite.exec("RELEASE schedule_batch");
            return results;
        } catch (error) {
            sqlite.exec("ROLLBACK TO schedule_batch; RELEASE schedule_batch");
            throw error;
        }
    }};
}
