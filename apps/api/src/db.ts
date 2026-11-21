import { PrismaMariaDb } from '@prisma/adapter-mariadb';
import { PrismaClient } from './generated/prisma/client.ts';

// The MariaDB driver expects a mariadb:// URL; Prisma CLI uses the same database as mysql://.
const url = new URL((process.env.DATABASE_URL ?? '').replace(/^mysql:/, 'mariadb:'));
if (!url.searchParams.has('sessionVariables')) {
  url.searchParams.set('sessionVariables', JSON.stringify({ sql_mode: 'STRICT_TRANS_TABLES,NO_ZERO_DATE,NO_ENGINE_SUBSTITUTION' }));
}
export const prisma = new PrismaClient({ adapter: new PrismaMariaDb(url.toString()) });
