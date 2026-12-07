import Fastify from "fastify";
import cors from "@fastify/cors";
import { env } from "./env.js";
import accountRoutes from "./routes/account.js";
import userRoutes from "./routes/users.js";
import marketRoutes from "./routes/markets.js";
import faucetRoutes from "./routes/faucet.js";
import shareRoutes from "./routes/share.js";
import { startWorker } from "./worker.js";

const app = Fastify({ logger: true });

await app.register(cors, { origin: true });

app.get("/health", async () => ({ ok: true, ts: Date.now() }));

await app.register(accountRoutes);
await app.register(userRoutes);
await app.register(marketRoutes);
await app.register(faucetRoutes);
await app.register(shareRoutes);

app
  .listen({ port: env.port, host: "0.0.0.0" })
  .then(() => {
    // Set DISABLE_WORKER=1 to run API-only (e.g. CI boot checks, or a split
    // deployment where the worker runs as its own process).
    if (process.env.DISABLE_WORKER !== "1") startWorker();
  })
  .catch((err) => {
    app.log.error(err);
    process.exit(1);
  });
