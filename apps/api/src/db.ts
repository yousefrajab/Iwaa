import { PrismaMariaDb } from '@prisma/adapter-mariadb';
import { PrismaClient } from './generated/prisma/client.ts';

// The MariaDB driver expects a mariadb:// URL; Prisma CLI uses the same database as mysql://.
const url = new URL((process.env.DATABASE_URL ?? '').replace(/^mysql:/, 'mariadb:'));
if (!url.searchParams.has('sessionVariables')) {
  url.searchParams.set('sessionVariables', JSON.stringify({ sql_mode: 'STRICT_TRANS_TABLES,NO_ZERO_DATE,NO_ENGINE_SUBSTITUTION' }));
}
const base = new PrismaClient({ adapter: new PrismaMariaDb(url.toString()) });

/**
 * Families in the trash (deletedAt set) are hidden from every read of households and their members,
 * so no list, count, map, report or export can show them. A query that names `deletedAt` itself — the
 * trash page, restoring — sees them. Nothing is ever erased.
 */
const READS = new Set(['findMany', 'findFirst', 'findFirstOrThrow', 'count', 'aggregate', 'groupBy', 'updateMany']);
const mentionsDeleted = (w: unknown): boolean => !!w && typeof w === 'object' && JSON.stringify(w).includes('"deletedAt"');
const live = (where: unknown, scope: object) => (mentionsDeleted(where) ? where : where ? { AND: [where, scope] } : scope);

export const prisma = base.$extends({
  query: {
    household: {
      async $allOperations({ operation, args, query }) {
        if (READS.has(operation)) (args as { where?: unknown }).where = live((args as { where?: unknown }).where, { deletedAt: null });
        return query(args);
      },
    },
    person: {
      async $allOperations({ operation, args, query }) {
        if (READS.has(operation)) (args as { where?: unknown }).where = live((args as { where?: unknown }).where, { household: { deletedAt: null } });
        return query(args);
      },
    },
  },
});
export type Db = typeof prisma;
