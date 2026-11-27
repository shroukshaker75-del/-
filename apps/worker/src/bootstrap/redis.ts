import IORedis from "ioredis";

export function createRedisConnection(): IORedis {
  const connection = new IORedis(process.env.REDIS_URL ?? "redis://localhost:6379", {
    maxRetriesPerRequest: null,
  });

  connection.on("error", (err) => {
    console.error("[redis] connection error:", err.message);
  });

  return connection;
}
