import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';

if (existsSync('.env')) process.loadEnvFile('.env');
const url = new URL(process.env.DATABASE_URL ?? '');
const permitted = url.hostname === '127.0.0.1' && (
  url.port === '25432' && url.pathname === '/ai_marketing' ||
  url.port === '55439' && url.pathname === '/team_ready_fresh_install');
if (!permitted || process.env.CONFIRM_EMPTY_LOCAL_DATABASE !== 'yes') throw new Error('Refusing initialization: explicitly confirm a project-local empty database. See docs/DATABASE.md.');
const require = createRequire(import.meta.url);
const { PrismaClient } = require('../packages/db/node_modules/@prisma/client');
const client = new PrismaClient();
try {
  const rows = await client.$queryRaw`SELECT count(*)::int AS count FROM information_schema.tables WHERE table_schema = 'public'`;
  if (rows[0].count !== 0) throw new Error('Database is not empty; refusing to change it.');
} finally { await client.$disconnect(); }
const result = spawnSync(process.execPath, ['packages/db/node_modules/prisma/build/index.js','db','execute','--file','packages/db/prisma/baseline/schema.sql','--schema','packages/db/prisma/schema.prisma'], { stdio: 'inherit' });
process.exitCode = result.status ?? 1;
