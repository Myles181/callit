import type { FastifyInstance } from "fastify";
import { PublicKey } from "@solana/web3.js";
import { db, UserRow } from "../db.js";
import { verifyRequest } from "../privy.js";
import { fetchMarket, fetchAllMarkets, stateName, outcomeName } from "../solana.js";
import { quotePayout, impliedChance } from "../payout.js";

const byWallet = db.prepare("SELECT username FROM users WHERE wallet = ?");
const byPrivy = db.prepare("SELECT * FROM users WHERE privy_id = ?");
const nameFor = (wallet?: string | null) =>
  wallet ? ((byWallet.get(wallet) as { username: string } | undefined)?.username ?? null) : null;

const upsertMarket = db.prepare(`
  INSERT INTO markets (pubkey, creator_id, question, close_ts, state, yes_total, no_total, created_at)
  VALUES (@pubkey, @creator_id, @question, @close_ts, @state, @yes_total, @no_total, @created_at)
  ON CONFLICT(pubkey) DO UPDATE SET
    state = excluded.state, yes_total = excluded.yes_total, no_total = excluded.no_total
`);

function card(pubkey: string, m: any) {
  const yes = BigInt(m.yesTotal.toString());
  const no = BigInt(m.noTotal.toString());
  return {
    pubkey,
    question: m.question,
    closeTs: Number(m.closeTs),
    state: stateName(m.state),
    finalOutcome: outcomeName(m.finalOutcome),
    yesTotal: Number(yes) / 1e6,
    noTotal: Number(no) / 1e6,
    chanceYes: impliedChance(yes, no),
    feeBps: m.feeBps,
    creator: nameFor(m.creator.toBase58()),
    resolver: nameFor(m.resolver.toBase58()),
    arbiter: m.arbiter ? nameFor(m.arbiter.toBase58()) : null,
  };
}

export default async function marketRoutes(app: FastifyInstance) {
  // Public feed.
  app.get<{ Querystring: { sort?: string } }>("/api/markets", async (req) => {
    const sort = req.query.sort ?? "closing";
    const all = await fetchAllMarkets();
    const cards = all.map((m) => card(m.publicKey.toBase58(), m.account));
    if (sort === "popular") {
      cards.sort((a, b) => b.yesTotal + b.noTotal - (a.yesTotal + a.noTotal));
    } else {
      const open = cards.filter((c) => c.state === "open");
      open.sort((a, b) => a.closeTs - b.closeTs);
      return open.concat(cards.filter((c) => c.state !== "open"));
    }
    return cards;
  });

  // Called after create_market confirms; verify on-chain then index.
  app.post<{ Body: { marketPubkey: string; txSig?: string } }>(
    "/api/markets",
    async (req, reply) => {
      const auth = await verifyRequest(req);
      if (!auth) return reply.code(401).send({ error: "unauthorized" });
      const user = byPrivy.get(auth.privyId) as UserRow | undefined;
      if (!user) return reply.code(404).send({ error: "no session" });

      const pk = new PublicKey(req.body.marketPubkey);
      const m = await fetchMarket(pk); // throws if the account isn't real
      if (m.creator.toBase58() !== user.wallet) {
        return reply.code(403).send({ error: "not the creator of this market" });
      }
      upsertMarket.run({
        pubkey: pk.toBase58(),
        creator_id: auth.privyId,
        question: m.question,
        close_ts: Number(m.closeTs),
        state: stateName(m.state),
        yes_total: Number(m.yesTotal),
        no_total: Number(m.noTotal),
        created_at: Date.now(),
      });
      // First on-chain action locks the username.
      db.prepare("UPDATE users SET username_locked = 1 WHERE privy_id = ?").run(auth.privyId);
      return card(pk.toBase58(), m);
    }
  );

  app.get<{ Params: { pubkey: string } }>("/api/markets/:pubkey", async (req, reply) => {
    try {
      const pk = new PublicKey(req.params.pubkey);
      const m = await fetchMarket(pk);
      return card(pk.toBase58(), m);
    } catch {
      return reply.code(404).send({ error: "not found" });
    }
  });

  app.get<{ Params: { pubkey: string }; Querystring: { side?: string; amount?: string } }>(
    "/api/markets/:pubkey/quote",
    async (req, reply) => {
      const side = req.query.side === "no" ? "no" : "yes";
      const amount = BigInt(Math.round(Number(req.query.amount ?? "0") * 1e6));
      try {
        const m = await fetchMarket(new PublicKey(req.params.pubkey));
        const payout = quotePayout(
          side,
          amount,
          BigInt(m.yesTotal.toString()),
          BigInt(m.noTotal.toString()),
          BigInt(m.feeBps)
        );
        return { side, amount: Number(amount) / 1e6, payout: Number(payout) / 1e6 };
      } catch {
        return reply.code(404).send({ error: "not found" });
      }
    }
  );

  app.post<{ Params: { pubkey: string } }>(
    "/api/markets/:pubkey/refresh",
    async (req, reply) => {
      try {
        const pk = new PublicKey(req.params.pubkey);
        const m = await fetchMarket(pk);
        upsertMarket.run({
          pubkey: pk.toBase58(),
          creator_id: null,
          question: m.question,
          close_ts: Number(m.closeTs),
          state: stateName(m.state),
          yes_total: Number(m.yesTotal),
          no_total: Number(m.noTotal),
          created_at: Date.now(),
        });
        return card(pk.toBase58(), m);
      } catch {
        return reply.code(404).send({ error: "not found" });
      }
    }
  );
}
