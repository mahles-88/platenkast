import { createClient } from "@libsql/client";

/** Dunne laag over libSQL: prepare(sql).bind(...).first() / all() / run(), en batch() als transactie. */
export function openDb(url, authToken) {
  const client = createClient({ url, authToken: authToken || undefined });
  const prepare = (sql, args = []) => ({
    sql,
    args,
    bind: (...values) => prepare(sql, values.map((v) => v ?? null)),
    first: async () => (await client.execute({ sql, args })).rows[0] ?? null,
    all: async () => ({ results: (await client.execute({ sql, args })).rows }),
    run: async () => ({ changes: (await client.execute({ sql, args })).rowsAffected }),
  });
  return {
    client,
    prepare,
    batch: (statements) => client.batch(statements.map(({ sql, args }) => ({ sql, args })), "write"),
  };
}
