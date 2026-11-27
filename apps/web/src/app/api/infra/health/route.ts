import { redisOptions } from "@ai-marketing-os/domain/server";
import { NextResponse } from "next/server";
import IORedis from "ioredis";
import { prisma } from "@ai-marketing-os/db";
import { isAuthRequired } from "@/server/tenancy/org";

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
    const redis = new IORedis({
      ...redisOptions(process.env.REDIS_URL),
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
  return NextResponse.json(
    {
      ok,
      db,
      redis,
      authRequired: isAuthRequired(),
    },
    { status: ok ? 200 : 503 },
  );
}
