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
    startWorker();
  })
  .catch((err) => {
    app.log.error(err);
    process.exit(1);
  });
