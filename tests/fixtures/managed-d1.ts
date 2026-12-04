import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import type { createManagedStore } from '../../managed/store.js';

export function managedDatabase() {
	const db = new DatabaseSync(':memory:');
	db.exec(readFileSync(new URL('../../managed/schema.sql', import.meta.url), 'utf8'));
	const DB: Parameters<typeof createManagedStore>[0]['DB'] = {
		prepare(sql) {
			const statement = db.prepare(sql);
			function bind(...values: (string | number | null)[]) {
				return {
					bind,
					first: async <T>() => (statement.get(...values) as T | undefined) ?? null,
					run: async () => statement.run(...values)
				};
			}
			return bind();
		}
	};
	return { db, DB };
}
