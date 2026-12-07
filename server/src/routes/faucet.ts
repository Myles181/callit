import type { FastifyInstance } from "fastify";
import { PublicKey } from "@solana/web3.js";
import { db, UserRow } from "../db.js";
import { verifyRequest } from "../privy.js";
import { fundUser } from "../solana.js";

const ONE_HOUR = 60 * 60 * 1000;
const getClaim = db.prepare("SELECT last_claim_ts FROM faucet_claims WHERE wallet = ?");
const setClaim = db.prepare(`
  INSERT INTO faucet_claims (wallet, last_claim_ts) VALUES (?, ?)
  ON CONFLICT(wallet) DO UPDATE SET last_claim_ts = excluded.last_claim_ts
`);
const getUser = db.prepare("SELECT * FROM users WHERE privy_id = ?");

export default async function faucetRoutes(app: FastifyInstance) {
  // Sends 50 test USDC + 0.02 devnet SOL, at most once per hour.
  app.post("/api/faucet", async (req, reply) => {
    const auth = await verifyRequest(req);
    if (!auth) return reply.code(401).send({ error: "unauthorized" });
    const user = getUser.get(auth.privyId) as UserRow | undefined;
    if (!user) return reply.code(404).send({ error: "no session" });

    const prev = getClaim.get(user.wallet) as { last_claim_ts: number } | undefined;
    if (prev && Date.now() - prev.last_claim_ts < ONE_HOUR) {
      const mins = Math.ceil((ONE_HOUR - (Date.now() - prev.last_claim_ts)) / 60000);
      return reply.code(429).send({ error: `try again in ${mins} min` });
    }

    try {
      await fundUser(new PublicKey(user.wallet));
      setClaim.run(user.wallet, Date.now());
      return { ok: true, usdc: 50, sol: 0.02 };
    } catch (e) {
      req.log.error(e);
      return reply.code(500).send({ error: "faucet failed", detail: (e as Error).message });
    }
  });
}
