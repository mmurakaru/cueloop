import { DatabaseSync, type SQLInputValue } from "node:sqlite";

export function openDatabase(path: string) {
  const connection = new DatabaseSync(path);

  function query<
    Row = Record<string, SQLInputValue>,
    Parameters extends SQLInputValue[] = SQLInputValue[],
  >(sql: string) {
    const statement = connection.prepare(sql);

    return {
      // SAFETY: Internal SQL projections define Row and SQLite returns undefined for a missing row.
      get: (...parameters: Parameters) => statement.get(...parameters) as Row | undefined,
      // SAFETY: All rows use the same fixed projection as get.
      all: (...parameters: Parameters) => statement.all(...parameters) as Row[],
    };
  }

  function transaction<Parameters extends unknown[], Result>(
    operation: (...parameters: Parameters) => Result,
  ) {
    return (...parameters: Parameters) => {
      connection.exec("BEGIN IMMEDIATE");
      try {
        const result = operation(...parameters);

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
