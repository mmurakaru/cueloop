import { DatabaseSync, type SQLInputValue } from "node:sqlite";

export function openDatabase(path: string) {
  const connection = new DatabaseSync(path);

  function query<
    Row = Record<string, SQLInputValue>,
    Args extends SQLInputValue[] = SQLInputValue[],
  >(sql: string) {
    const statement = connection.prepare(sql);

    return {
      // SAFETY: Internal SQL projections define Row and SQLite returns undefined for a missing row.
      get: (...args: Args) => statement.get(...args) as Row | undefined,
      // SAFETY: All rows use the same fixed projection as get.
      all: (...args: Args) => statement.all(...args) as Row[],
    };
  }

  function transaction<Args extends unknown[], Result>(operation: (...args: Args) => Result) {
    return (...args: Args) => {
      connection.exec("BEGIN IMMEDIATE");
      try {
        const result = operation(...args);

        connection.exec("COMMIT");

        return result;
      } catch (error) {
        connection.exec("ROLLBACK");
        throw error;
      }
    };
  }

  return {
    query,
    transaction,
    run: (sql: string, values: SQLInputValue[]) => connection.prepare(sql).run(...values),
    exec: (sql: string) => connection.exec(sql),
    close: () => connection.close(),
  };
}
