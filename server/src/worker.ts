import { PublicKey } from "@solana/web3.js";
import { db } from "./db.js";
import { env } from "./env.js";
import {
  fetchAllMarkets,
  fetchPositionsFor,
  runFinalize,
  runSettle,
  runSweep,
  stateName,
} from "./solana.js";

const upsertMarket = db.prepare(`
  INSERT INTO markets (pubkey, question, close_ts, state, yes_total, no_total, created_at)
  VALUES (@pubkey, @question, @close_ts, @state, @yes_total, @no_total, @created_at)
  ON CONFLICT(pubkey) DO UPDATE SET
    state = excluded.state,
    yes_total = excluded.yes_total,
    no_total = excluded.no_total
`);

const now = () => Math.floor(Date.now() / 1000);

async function syncOnce(): Promise<void> {
  const markets = await fetchAllMarkets();
  for (const { publicKey, account: m } of markets) {
    const pubkey = publicKey.toBase58();
    const state = stateName(m.state);
    try {
      upsertMarket.run({
        pubkey,
        question: m.question,
        close_ts: Number(m.closeTs),
        state,
        yes_total: Number(m.yesTotal),
        no_total: Number(m.noTotal),
        created_at: now(),
      });
      await drive(publicKey, m, state);
    } catch (e) {
      console.error(`[worker] ${pubkey} (${state}):`, (e as Error).message);
    }
  }
}

/** Advance a market through finalize -> settle -> sweep as it becomes eligible. */
async function drive(market: PublicKey, m: any, state: string): Promise<void> {
  const t = now();

  if (state === "open" && t > Number(m.reportDeadline)) {
    console.log(`[worker] finalize (timeout void) ${market.toBase58()}`);
    await runFinalize(market);
    return;
  }
  if (state === "proposed" && t > Number(m.proposedAt) + Number(m.disputeSecs)) {
    console.log(`[worker] finalize (dispute window over) ${market.toBase58()}`);
    await runFinalize(market);
    return;
  }
  if (state === "disputed" && m.arbiter === null) {
    console.log(`[worker] finalize (no-arbiter void) ${market.toBase58()}`);
    await runFinalize(market);
    return;
  }

  if (state === "resolved" || state === "voided") {
    const positions = await fetchPositionsFor(market);
    const unpaid = positions.filter((p) => !p.account.paid);
    for (const p of unpaid) {
      console.log(`[worker] settle ${p.account.user.toBase58()} on ${market.toBase58()}`);
      await runSettle(market, p.account.user);
    }
    // Everything paid -> sweep fees/dust and close accounts.
    if (Number(m.paidCount) + unpaid.length >= Number(m.positionCount)) {
      try {
        console.log(`[worker] sweep ${market.toBase58()}`);
        await runSweep(market, m.creator, m.disputer ?? null);
      } catch (e) {
        // Likely already swept / closed on a prior tick.
        console.log(`[worker] sweep skipped: ${(e as Error).message}`);
      }
    }
  }
}

export function startWorker(): void {
  console.log(`[worker] starting, interval ${env.workerIntervalMs}ms`);
  const tick = () => {
    syncOnce().catch((e) => console.error("[worker] sync error:", e));
  };
  tick();
  setInterval(tick, env.workerIntervalMs);
}
