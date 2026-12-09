/**
 * Sequential replacement for Promise.all. Inside a transaction every query shares ONE connection;
 * issuing them concurrently triggers pg's "client already executing a query" deprecation. Drizzle query
 * builders are lazy, so awaiting them one by one is all that's needed.
 */
export async function seq<T extends readonly unknown[]>(items: readonly [...{ [K in keyof T]: PromiseLike<T[K]> }]): Promise<T> {
  const out: unknown[] = [];
  for (const it of items) out.push(await it);
  return out as unknown as T;
}
