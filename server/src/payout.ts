// Mirror of the on-chain parimutuel math (programs/callit/src/lib.rs).
// All amounts are USDC base units (6 decimals) as bigint. Multiply before
// divide; floor by integer division — identical to the Rust u128 path.

export function winnerPayout(stake: bigint, w: bigint, l: bigint, feeBps: bigint): bigint {
  if (w === 0n) return stake;
  const fee = (l * feeBps) / 10_000n;
  const lNet = l - fee;
  const bonus = (stake * lNet) / w;
  return stake + bonus;
}

/** Implied chance of YES shown on the card: yes / (yes + no). */
export function impliedChance(yes: bigint, no: bigint): number {
  const total = yes + no;
  if (total === 0n) return 0.5;
  return Number(yes) / Number(total);
}

/**
 * Preview payout for a prospective bet of `amount` on `side`, using current
 * pools (the bettor's own stake is included in the winning pool).
 */
export function quotePayout(
  side: "yes" | "no",
  amount: bigint,
  yesTotal: bigint,
  noTotal: bigint,
  feeBps: bigint
): bigint {
  const w = side === "yes" ? yesTotal + amount : noTotal + amount;
  const l = side === "yes" ? noTotal : yesTotal;
  return winnerPayout(amount, w, l, feeBps);
}
