# Callit — friend-group prediction markets on Solana

Anyone starts a public yes/no bet, shares the link, and friends back a side with
small amounts of USDC. The money is held by a Solana program instead of by a
friend. Sign in with Google, get a Solana wallet and a fun username
automatically — no seed phrase, no app to install.

> Hackathon project · open source (MIT) · **devnet only**. Real-money use would
> need legal review per country — this is not legal or financial advice.

- **Program + API:** this repo.
- **Web app:** [callit-web](https://github.com/Myles181/callit-web).

---

## The problem

Friend groups already bet all the time — "Arsenal beat Chelsea on Sunday?",
"it rains before noon?", "you won't run that 10k?". The bet is easy; the payout
is the hard part. Nobody wants to hold the money, and losers drag their feet.
The fun curdles into chasing people over 5 dollars.

Callit removes the middleman. A Solana program holds every stake and pays
winners automatically the moment a result is final. No one has to trust whoever
"holds the pot," because no one holds it.

## How it works

1. **Sign in.** Tap *Continue with Google*. Privy logs you in and creates a
   Solana embedded wallet behind the scenes; the app hands you a random username
   like `LuckyPangolin42`. Your email is never shown to anyone. A *Get test
   funds* button drops 50 devnet USDC + a little SOL for fees.
2. **Create.** *New bet*: a yes/no question, a close time, and a **resolver**
   (picked by username) who will report the result. An optional backup
   **arbiter** can be named for disputes. The question is stored on-chain (≤200
   chars) so it can't be edited after people bet.
3. **Share.** Drop the link in the group chat. A preview card shows the
   question, the pools, and the close time.
4. **Bet.** Friends open the link, pick YES or NO, enter 1–100 USDC, see their
   projected payout at the current pools, and confirm. You can add to your side
   but can't switch or withdraw.
5. **Close & report.** At the close time betting stops. The resolver reports
   YES / NO / VOID (the resolver **never bets** — that one rule removes the main
   conflict of interest).
6. **Dispute (rare).** A staker who thinks the result is wrong posts a 2 USDC
   bond. With an arbiter, the arbiter decides; without one, the market voids and
   everyone is refunded — so a dishonest resolver gains nothing if even one
   person disputes.
7. **Payout.** When the dispute window ends, a worker finalizes the market and
   pays every winner straight to their wallet. **Nobody has to claim.**

### Market design — parimutuel

No market maker, no starting liquidity, no odds to set. Winners get their stake
back plus a share of the losing pool, proportional to what they staked.

For a winner's stake `s`, winning pool `W`, losing pool `L`, fee rate `f`:

```
payout(s) = s + (s / W) · L · (1 − f)
```

The 2% fee is taken **only from the losing side**, so a winner never gets back
less than their stake. Voided markets pay no fee and refund everyone in full.

**Worked example** (YES wins, 2% fee): Ada bets 10 YES, Ben 30 YES, Chi 20 NO.
The 20 USDC losing pool loses a 0.40 fee; the 19.60 net is split 25/75:

| Who | Side | Stake | Paid out |
|-----|------|-------|----------|
| Ada | YES  | 10    | **14.90** |
| Ben | YES  | 30    | **44.70** |
| Chi | NO   | 20    | **0** |

Payouts (59.60) + fee (0.40) = the 60 USDC staked. On-chain the math is `u128`,
multiply-before-divide, floored; leftover dust is swept to the treasury so the
**vault always empties to exactly 0**.

## Why Solana

Bets of 1–20 USDC only work when a transaction costs a fraction of a cent and
settles in seconds. On most chains the fee would eat the bet. Solana makes
tiny, frequent, automatic payouts economical — which is the whole product.

## Architecture

| Part | Job | Stack |
|------|-----|-------|
| **Anchor program** | Holds funds, enforces every rule | Rust + Anchor, devnet |
| **Web app** | Sign-in, feed, create, bet, report, profile | React + Vite + TS, Privy (Google + Solana embedded wallet) |
| **API + worker** | Privy auth, usernames, market index, feed, faucet, share pages; pays fees for finalize/settle/sweep | Node + Fastify + SQLite |

The server **never holds user funds**. Users sign every money-moving
transaction in the browser; the worker only pays network fees for the
permissionless `finalize`/`settle`/`sweep` instructions.

**On-chain:** 3 account types (`Market`, `Vault`, `Position`) and 9 instructions
(`create_market, place_bet, lock, report, dispute, arbitrate, finalize, settle,
sweep`). `settle` is permissionless but always pays the position's owner, so the
worker can pay everyone without holding anyone's keys.

## How it breaks

The weakest point is a dishonest resolver. Callit limits the damage rather than
claiming to prevent it:

| Risk | Mitigation |
|------|-----------|
| Resolver lies | Resolver can't bet · dispute window · optional arbiter · resolver record on every card · 100 USDC cap |
| Resolver + arbiter collude | Both named *before* anyone bets, so bettors choose whether to trust them |
| Spite dispute | Costs the 2 USDC bond; a void refunds everyone; the dispute counts against the disputer's record |
| Resolver disappears | Auto-void + full refund after the 48h report deadline |
| Late betting on inside info | Close time ≤ event start; resolver can lock early |
| One-sided market | Auto-void with full refunds |
| Server goes down | Funds are safe on-chain; `finalize`/`settle` are permissionless, so anyone can run them |
| Rounding | Floor every payout; sweep dust to treasury; an invariant test asserts the vault ends at 0 |

### Invariants (each has a test)

1. Vault balance = `yes_total + no_total` (+ bond while disputed) before settlement.
2. Σ payouts + fee + dust (+ bond) = vault; the vault ends at exactly 0.
3. Only `settle` and `sweep` can move funds out of the vault.
4. A position is paid at most once.
5. A winner's payout ≥ their stake; a void returns exactly the stake.
6. The resolver and arbiter hold no positions in their own market.

## What was built during the hackathon

**Done and verified in CI** (three jobs green on every push):
- The full Anchor program — all 3 accounts and all 9 instructions, with the
  parimutuel math and every rule above.
- **6 invariant tests** on a local validator, including the exact worked example
  (Ada 14.90 / Ben 44.70 / Chi 0, fee 0.40, vault → 0), one-sided void,
  resolver-timeout void, dispute + arbiter overturn (bond returned), no-arbiter
  dispute void, and betting-rule rejections.
- The API server (16 endpoints) + worker + SQLite. CI deploys the program to a
  throwaway validator, seeds a market, boots the API against it, and confirms
  the public endpoints (feed, market, quote, share, health) all return 200.
- A mobile-first web app (React + Vite + Privy): sign-in, feed, create, bet with
  live payout preview, resolver report, dispute, profile.

**Known gaps / next:** devnet deploy + Privy app wiring for a hosted demo; the
authed endpoints (session, faucet, create) are exercised at runtime with a Privy
login rather than in CI; notifications are stored but not yet generated.

---

## Run it locally

### Program

```bash
anchor test                               # build + run the suite on a local validator
anchor deploy --provider.cluster devnet   # deploy to devnet
```

### API server

```bash
cd server
cp .env.example .env     # Privy, RPC, PROGRAM_ID, USDC_MINT, FEE_TREASURY, WORKER_SECRET_KEY
npm install
npm run sync-idl         # copies ../target/idl + types (run `anchor build` first)
npm run dev
```

Smoke-test every endpoint once it's up (authed routes need a Privy token):

```bash
BASE=http://localhost:8080 TOKEN=<privy token> ./server/scripts/smoke.sh
```

### Devnet setup

1. **USDC test mint + treasury** — `spl-token create-token --decimals 6`, then an ATA for fees.
2. **Privy app** — Google login + Solana embedded wallets on devnet.
3. **Worker/faucet wallet** — a keypair funded with devnet SOL + test USDC.

See [DEMO.md](DEMO.md) for the 2–3 minute demo script.

## License

MIT — see [LICENSE](LICENSE).
