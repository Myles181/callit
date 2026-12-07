import type { FastifyInstance } from "fastify";
import { db, UserRow } from "../db.js";
import { verifyRequest } from "../privy.js";
import { getProgram, fetchAllMarkets, stateName, outcomeName } from "../solana.js";

const byUsername = db.prepare("SELECT * FROM users WHERE username_lc = ?");

export default async function userRoutes(app: FastifyInstance) {
  // Public profile: open bets, past results, resolver record.
  app.get<{ Params: { username: string } }>("/api/users/:username", async (req, reply) => {
    const user = byUsername.get(req.params.username.toLowerCase()) as UserRow | undefined;
    if (!user) return reply.code(404).send({ error: "not found" });

    const positions = await (getProgram().account as any).position.all([
      { memcmp: { offset: 40, bytes: user.wallet } },
    ]);
    const markets = await fetchAllMarkets();

    // Resolver record: markets where this wallet is the resolver.
    const resolved = markets.filter((m) => m.account.resolver.toBase58() === user.wallet);

    return {
      username: user.username,
      wallet: user.wallet,
      openBets: positions
        .filter((p: any) => !p.account.paid)
        .map((p: any) => ({
          market: p.account.market.toBase58(),
          side: Object.keys(p.account.side)[0],
          amount: Number(p.account.amount) / 1e6,
        })),
      resolverRecord: {
        markets: resolved.length,
        resolved: resolved.filter((m) => stateName(m.account.state) === "resolved").length,
        voided: resolved.filter((m) => stateName(m.account.state) === "voided").length,
      },
      disputesLost: 0, // TODO: track via notifications/events
    };
  });

  // Username lookup for picking a resolver or arbiter.
  app.get<{ Querystring: { q?: string } }>("/api/users/search", async (req, reply) => {
    const auth = await verifyRequest(req);
    if (!auth) return reply.code(401).send({ error: "unauthorized" });
    const q = (req.query.q ?? "").toLowerCase();
    if (q.length < 2) return [];
    const rows = db
      .prepare("SELECT username, wallet FROM users WHERE username_lc LIKE ? LIMIT 10")
      .all(`%${q}%`) as { username: string; wallet: string }[];
    return rows;
  });
}

export { outcomeName };
