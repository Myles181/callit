import type { FastifyInstance } from "fastify";
import { PublicKey } from "@solana/web3.js";
import { getAccount, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { db, UserRow } from "../db.js";
import { verifyRequest, solanaWalletFor } from "../privy.js";
import { uniqueUsername } from "../usernames.js";
import { connection, usdcMint, getProgram } from "../solana.js";

const getUser = db.prepare("SELECT * FROM users WHERE privy_id = ?");
const insertUser = db.prepare(`
  INSERT INTO users (privy_id, wallet, username, username_lc, username_locked, created_at)
  VALUES (?, ?, ?, ?, 0, ?)
`);
const setUsername = db.prepare(
  "UPDATE users SET username = ?, username_lc = ? WHERE privy_id = ?"
);
const lockUsername = db.prepare("UPDATE users SET username_locked = 1 WHERE privy_id = ?");

async function balances(wallet: string) {
  const pk = new PublicKey(wallet);
  const sol = (await connection.getBalance(pk)) / 1e9;
  let usdc = 0;
  try {
    const ata = getAssociatedTokenAddressSync(usdcMint, pk, true);
    usdc = Number((await getAccount(connection, ata)).amount) / 1e6;
  } catch {
    usdc = 0;
  }
  return { sol, usdc };
}

export default async function accountRoutes(app: FastifyInstance) {
  // First call after login: create the user if new, return the profile.
  app.post("/api/session", async (req, reply) => {
    const auth = await verifyRequest(req);
    if (!auth) return reply.code(401).send({ error: "unauthorized" });

    let user = getUser.get(auth.privyId) as UserRow | undefined;
    if (!user) {
      const wallet = await solanaWalletFor(auth.privyId);
      if (!wallet) return reply.code(400).send({ error: "no solana wallet on account" });
      const username = uniqueUsername();
      insertUser.run(auth.privyId, wallet, username, username.toLowerCase(), Date.now());
      user = getUser.get(auth.privyId) as UserRow;
    }
    return { username: user.username, wallet: user.wallet, usernameLocked: !!user.username_locked };
  });

  app.get("/api/me", async (req, reply) => {
    const auth = await verifyRequest(req);
    if (!auth) return reply.code(401).send({ error: "unauthorized" });
    const user = getUser.get(auth.privyId) as UserRow | undefined;
    if (!user) return reply.code(404).send({ error: "no session" });
    return {
      username: user.username,
      wallet: user.wallet,
      usernameLocked: !!user.username_locked,
      balances: await balances(user.wallet),
    };
  });

  // New random username, allowed until the user's first bet or market.
  app.post("/api/me/username/reroll", async (req, reply) => {
    const auth = await verifyRequest(req);
    if (!auth) return reply.code(401).send({ error: "unauthorized" });
    const user = getUser.get(auth.privyId) as UserRow | undefined;
    if (!user) return reply.code(404).send({ error: "no session" });
    if (user.username_locked) return reply.code(409).send({ error: "username locked" });
    const name = uniqueUsername();
    setUsername.run(name, name.toLowerCase(), auth.privyId);
    return { username: name };
  });

  app.get("/api/me/positions", async (req, reply) => {
    const auth = await verifyRequest(req);
    if (!auth) return reply.code(401).send({ error: "unauthorized" });
    const user = getUser.get(auth.privyId) as UserRow | undefined;
    if (!user) return reply.code(404).send({ error: "no session" });
    const positions = await (getProgram().account as any).position.all([
      { memcmp: { offset: 40, bytes: user.wallet } }, // 8 disc + 32 market
    ]);
    return positions.map((p: any) => ({
      market: p.account.market.toBase58(),
      side: Object.keys(p.account.side)[0],
      amount: Number(p.account.amount) / 1e6,
      paid: p.account.paid,
    }));
  });

  app.get("/api/me/notifications", async (req, reply) => {
    const auth = await verifyRequest(req);
    if (!auth) return reply.code(401).send({ error: "unauthorized" });
    return db
      .prepare("SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 50")
      .all(auth.privyId);
  });

  app.post("/api/me/notifications/read", async (req, reply) => {
    const auth = await verifyRequest(req);
    if (!auth) return reply.code(401).send({ error: "unauthorized" });
    db.prepare("UPDATE notifications SET read = 1 WHERE user_id = ?").run(auth.privyId);
    return { ok: true };
  });

  // Exported so markets/bets can lock the username on first on-chain action.
  app.decorate("lockUsername", (privyId: string) => lockUsername.run(privyId));
}
