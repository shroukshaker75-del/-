import { NextResponse } from "next/server";
import IORedis from "ioredis";
import { prisma } from "@ai-marketing-os/db";
import { isAuthRequired } from "@/lib/org";

// GET /api/infra/health — infrastructure health for monitors and the QA
// harness. Deliberately NOT tenant-scoped and NOT authenticated: it reports
// booleans only (no versions, counts, or connection strings), so there is
// nothing here an attacker can use. Do not confuse with /api/health, which
// is the marketing-health-score feature route and requires an org.

export const runtime = "nodejs";

async function checkDb(): Promise<boolean> {
  try {
    await prisma.$queryRaw`SELECT 1`;
    return true;
  } catch {
    return false;
  }
}

async function checkRedis(): Promise<boolean> {
  if (!process.env.REDIS_URL?.trim()) return false;
  try {
    const url = new URL(process.env.REDIS_URL);
    const redis = new IORedis({
      host: url.hostname || "127.0.0.1",
      port: url.port ? Number(url.port) : 6379,
      password: url.password ? decodeURIComponent(url.password) : undefined,
      maxRetriesPerRequest: 1,
      connectTimeout: 1_500,
      retryStrategy: () => null,
    });
    let pong: unknown = null;
    try {
      pong = await Promise.race([
        redis.ping(),
        new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), 2_000)),
      ]);
    } finally {
      redis.disconnect();
    }
    return pong === "PONG";
  } catch {
    return false;
  }
}

export async function GET() {
  const [db, redis] = await Promise.all([checkDb(), checkRedis()]);
  const ok = db && redis;
  // Booleans/hostname only, safe to expose: monitors alert when a deployment
  // that should be login-first boots with the gate off, and the host + flag
  // presence diagnoses "which database am I even talking to" without ever
  // printing credentials or secret values.
  let dbHost = "";
  try {
    dbHost = new URL(process.env.DATABASE_URL ?? "").host;
  } catch {
    dbHost = "";
  }
  return NextResponse.json(
    {
      ok,
      db,
      redis,
      authRequired: isAuthRequired(),
      dbHost,
      hasSecret: Boolean(process.env.NEXTAUTH_SECRET?.trim()),
      hasDbUrl: Boolean(process.env.DATABASE_URL?.trim()),
    },
    { status: ok ? 200 : 503 },
  );
}
