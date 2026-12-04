export type QueryResult<T> = T[] | { rows?: T[] };

export function rowsOf<T>(result: QueryResult<T>): T[] {
  if (Array.isArray(result)) return result;
  return result.rows ?? [];
}

export function firstRow<T>(result: QueryResult<T>): T | undefined {
  return rowsOf(result)[0];
}
