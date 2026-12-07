# Callit — friend-group prediction markets on Solana

Anyone starts a public yes/no bet, shares the link, and friends back a side with
small amounts of USDC. The money is held by a Solana program — not by whoever's
collecting. Parimutuel payout, a named resolver who can't bet, a dispute window,
and automatic payouts.

> Hackathon project, open source (MIT). **Devnet only** — real-money use would
> need legal review per country. This is not legal or financial advice.

This repo holds the **on-chain program** and the **API server + worker**. The
web frontend lives in a separate repo: **[callit-web](https://github.com/Myles181/callit-web)**.

```
callit/
├── programs/callit/   Anchor program (Rust) — holds funds, enforces every rule
├── tests/             Invariant tests (run in CI on every push)
└── server/            Fastify API + worker + SQLite (never holds user funds)
```

## The program

Money rules live in `programs/callit/src/lib.rs`. Accounts: `Market`, `Vault`
(a PDA-owned USDC token account), `Position`. Instructions: `create_market,
place_bet, lock, report, dispute, arbitrate, finalize, settle, sweep`.

Payout is parimutuel in `u128` (multiply-before-divide, floored); the fee comes
only from the losing pool, so a winner never gets back less than their stake;
fee + rounding dust are swept to the treasury so the vault always ends at
exactly 0. `settle` is permissionless but always pays the position's owner, so a
worker can pay everyone without holding anyone's keys.

### Tests (CI on every push)

`tests/callit.ts` covers: the worked example (Ada 14.90 / Ben 44.70 / Chi 0, fee
0.40, vault→0), one-sided void, resolver-timeout void, dispute + arbiter
overturn (bond returned), no-arbiter dispute void, and betting-rule rejections.

```bash
anchor test                               # build + run on a local validator
anchor deploy --provider.cluster devnet
```

## The server

`server/` verifies Privy access tokens, generates usernames, indexes markets,
serves the feed and the OG share page (`/m/:pubkey`), runs the faucet, and a
worker that syncs on-chain state every 15s and runs `finalize → settle → sweep`
permissionlessly (paying only network fees). It never custodies user funds.

```bash
cd server
cp .env.example .env         # fill in Privy, RPC, PROGRAM_ID, USDC_MINT, FEE_TREASURY, WORKER_SECRET_KEY
npm install
npm run sync-idl             # copies ../target/idl + types (run `anchor build` first)
npm run dev
```

Smoke-test every endpoint once it's up (authed routes need a Privy token):

```bash
BASE=http://localhost:8080 TOKEN=<privy token> ./server/scripts/smoke.sh
```

## Devnet setup

1. **USDC test mint + treasury** — `spl-token create-token --decimals 6`, then an ATA for fees.
2. **Privy app** — Google login + Solana embedded wallets on devnet.
3. **Worker/faucet wallet** — a keypair funded with devnet SOL + test USDC.

## License

MIT — see [LICENSE](LICENSE).
