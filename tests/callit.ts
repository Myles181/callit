import * as anchor from "@coral-xyz/anchor";
import { Program, BN } from "@coral-xyz/anchor";
import { Callit } from "../target/types/callit";
import {
  createMint,
  getOrCreateAssociatedTokenAccount,
  mintTo,
  getAccount,
  TOKEN_PROGRAM_ID,
} from "@solana/spl-token";
import {
  Keypair,
  PublicKey,
  LAMPORTS_PER_SOL,
  SystemProgram,
} from "@solana/web3.js";
import { assert } from "chai";

const USDC = 1_000_000; // 6 decimals

describe("callit", () => {
  const provider = anchor.AnchorProvider.env();
  anchor.setProvider(provider);
  const program = anchor.workspace.callit as Program<Callit>;
  const connection = provider.connection;
  const payer = (provider.wallet as anchor.Wallet).payer;
  const pid = program.programId;

  const YES = { yes: {} };
  const NO = { no: {} };

  let mint: PublicKey;
  let treasuryAta: PublicKey;

  // ---- helpers ----
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

  const marketPda = (creator: PublicKey, id: BN) =>
    PublicKey.findProgramAddressSync(
      [Buffer.from("market"), creator.toBuffer(), id.toArrayLike(Buffer, "le", 8)],
      pid
    )[0];
  const vaultPda = (market: PublicKey) =>
    PublicKey.findProgramAddressSync([Buffer.from("vault"), market.toBuffer()], pid)[0];
  const posPda = (market: PublicKey, user: PublicKey) =>
    PublicKey.findProgramAddressSync(
      [Buffer.from("pos"), market.toBuffer(), user.toBuffer()],
      pid
    )[0];

  async function fund(pk: PublicKey, sol = 2) {
    const sig = await connection.requestAirdrop(pk, sol * LAMPORTS_PER_SOL);
    const bh = await connection.getLatestBlockhash();
    await connection.confirmTransaction({ signature: sig, ...bh });
  }

  type User = { kp: Keypair; ata: PublicKey };
  async function makeUser(usdc: number): Promise<User> {
    const kp = Keypair.generate();
    await fund(kp.publicKey, 2);
    const ata = (await getOrCreateAssociatedTokenAccount(connection, payer, mint, kp.publicKey))
      .address;
    if (usdc > 0) await mintTo(connection, payer, mint, ata, payer, usdc);
    return { kp, ata };
  }

  async function bal(ata: PublicKey): Promise<number> {
    const acct = await getAccount(connection, ata);
    return Number(acct.amount);
  }

  async function createMarket(opts: {
    creator: User;
    resolver: User;
    arbiter?: User | null;
    reportSecs?: number;
    disputeSecs?: number;
    feeBps?: number;
    bond?: number;
  }) {
    const { creator, resolver } = opts;
    const id = new BN(1);
    const market = marketPda(creator.kp.publicKey, id);
    const vault = vaultPda(market);
    const now = Math.floor(Date.now() / 1000);
    await program.methods
      .createMarket(
        id,
        "Will Arsenal beat Chelsea on Sunday?",
        new BN(now + 3600),
        new BN(opts.reportSecs ?? 30),
        new BN(opts.disputeSecs ?? 2),
        opts.feeBps ?? 200,
        new BN(opts.bond ?? 2 * USDC),
        resolver.kp.publicKey,
        opts.arbiter ? opts.arbiter.kp.publicKey : null
      )
      .accountsPartial({
        creator: creator.kp.publicKey,
        market,
        vault,
        mint,
        feeTreasury: treasuryAta,
        tokenProgram: TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
        rent: anchor.web3.SYSVAR_RENT_PUBKEY,
      })
      .signers([creator.kp])
      .rpc();
    return { id, market, vault };
  }

  async function bet(user: User, market: PublicKey, vault: PublicKey, side: any, amount: number) {
    await program.methods
      .placeBet(side, new BN(amount))
      .accountsPartial({
        bettor: user.kp.publicKey,
        market,
        vault,
        position: posPda(market, user.kp.publicKey),
        bettorTokenAccount: user.ata,
        tokenProgram: TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .signers([user.kp])
      .rpc();
  }

  async function resolverAction(
    method: "lock" | "report",
    resolver: User,
    market: PublicKey,
    outcome?: any
  ) {
    const builder = method === "lock" ? program.methods.lock() : program.methods.report(outcome);
    await builder
      .accountsPartial({ resolver: resolver.kp.publicKey, market })
      .signers([resolver.kp])
      .rpc();
  }

  async function finalize(market: PublicKey) {
    await program.methods.finalize().accountsPartial({ market }).rpc();
  }

  async function settle(user: User, market: PublicKey, vault: PublicKey) {
    await program.methods
      .settle()
      .accountsPartial({
        market,
        vault,
        position: posPda(market, user.kp.publicKey),
        owner: user.kp.publicKey,
        ownerTokenAccount: user.ata,
        tokenProgram: TOKEN_PROGRAM_ID,
      })
      .rpc();
  }

  async function sweep(
    market: PublicKey,
    vault: PublicKey,
    creator: User,
    disputerAta: PublicKey | null = null
  ) {
    await program.methods
      .sweep()
      .accountsPartial({
        market,
        vault,
        feeTreasury: treasuryAta,
        creator: creator.kp.publicKey,
        disputerTokenAccount: disputerAta,
        tokenProgram: TOKEN_PROGRAM_ID,
      })
      .rpc();
  }

  async function vaultClosed(vault: PublicKey): Promise<boolean> {
    try {
      await getAccount(connection, vault);
      return false;
    } catch {
      return true;
    }
  }

  before(async () => {
    mint = await createMint(connection, payer, payer.publicKey, null, 6);
    const treasuryOwner = Keypair.generate();
    treasuryAta = (
      await getOrCreateAssociatedTokenAccount(connection, payer, mint, treasuryOwner.publicKey)
    ).address;
  });

  it("worked example: Ada 14.90, Ben 44.70, Chi 0; fee 0.40; vault ends at 0", async () => {
    const creator = await makeUser(0);
    const resolver = await makeUser(0);
    const ada = await makeUser(10 * USDC);
    const ben = await makeUser(30 * USDC);
    const chi = await makeUser(20 * USDC);

    const treasuryBefore = await bal(treasuryAta);
    const { market, vault } = await createMarket({ creator, resolver, disputeSecs: 2 });

    await bet(ada, market, vault, YES, 10 * USDC);
    await bet(ben, market, vault, YES, 30 * USDC);
    await bet(chi, market, vault, NO, 20 * USDC);

    // Vault holds the full 60 USDC pool.
    assert.equal(await bal(vault), 60 * USDC);

    await resolverAction("lock", resolver, market);
    await resolverAction("report", resolver, market, YES);

    await sleep(4000); // let the 2s dispute window pass
    await finalize(market);

    await settle(ada, market, vault);
    await settle(ben, market, vault);
    await settle(chi, market, vault);

    assert.equal(await bal(ada.ata), 1490 * 10_000, "Ada paid 14.90");
    assert.equal(await bal(ben.ata), 4470 * 10_000, "Ben paid 44.70");
    assert.equal(await bal(chi.ata), 0, "Chi (loser) paid 0");

    await sweep(market, vault, creator);

    assert.equal((await bal(treasuryAta)) - treasuryBefore, 40 * 10_000, "fee 0.40 to treasury");
    assert.isTrue(await vaultClosed(vault), "vault closed / emptied to 0");
  });

  it("one-sided market voids and refunds in full", async () => {
    const creator = await makeUser(0);
    const resolver = await makeUser(0);
    const ada = await makeUser(10 * USDC);

    const { market, vault } = await createMarket({ creator, resolver });
    await bet(ada, market, vault, YES, 10 * USDC);

    await resolverAction("lock", resolver, market);
    await resolverAction("report", resolver, market, YES); // only one side -> auto-void

    await settle(ada, market, vault);
    assert.equal(await bal(ada.ata), 10 * USDC, "full refund");

    await sweep(market, vault, creator);
    assert.isTrue(await vaultClosed(vault));
  });

  it("resolver timeout voids the market and refunds everyone", async () => {
    const creator = await makeUser(0);
    const resolver = await makeUser(0);
    const ada = await makeUser(10 * USDC);
    const ben = await makeUser(10 * USDC);

    const { market, vault } = await createMarket({ creator, resolver, reportSecs: 2 });
    await bet(ada, market, vault, YES, 10 * USDC);
    await bet(ben, market, vault, NO, 10 * USDC);

    await resolverAction("lock", resolver, market); // report_deadline = now + 2s
    await sleep(4000); // resolver never reports
    await finalize(market); // Open past deadline -> Voided

    await settle(ada, market, vault);
    await settle(ben, market, vault);
    assert.equal(await bal(ada.ata), 10 * USDC);
    assert.equal(await bal(ben.ata), 10 * USDC);

    await sweep(market, vault, creator);
    assert.isTrue(await vaultClosed(vault));
  });

  it("dispute + arbiter overturn: winner switches, bond returned, vault ends at 0", async () => {
    const creator = await makeUser(0);
    const resolver = await makeUser(0);
    const arbiter = await makeUser(0);
    const ada = await makeUser(10 * USDC); // YES
    const ben = await makeUser(12 * USDC); // NO 10 + 2 bond

    const treasuryBefore = await bal(treasuryAta);
    const { market, vault } = await createMarket({
      creator,
      resolver,
      arbiter,
      reportSecs: 30,
      disputeSecs: 60,
    });
    await bet(ada, market, vault, YES, 10 * USDC);
    await bet(ben, market, vault, NO, 10 * USDC);

    await resolverAction("lock", resolver, market);
    await resolverAction("report", resolver, market, YES); // resolver claims YES

    // Ben (a NO staker) disputes, posting a 2 USDC bond.
    await program.methods
      .dispute()
      .accountsPartial({
        disputer: ben.kp.publicKey,
        market,
        vault,
        position: posPda(market, ben.kp.publicKey),
        disputerTokenAccount: ben.ata,
        tokenProgram: TOKEN_PROGRAM_ID,
      })
      .signers([ben.kp])
      .rpc();

    // Arbiter overturns to NO.
    await program.methods
      .arbitrate(NO)
      .accountsPartial({ arbiter: arbiter.kp.publicKey, market })
      .signers([arbiter.kp])
      .rpc();

    await settle(ada, market, vault); // YES, loser -> 0
    await settle(ben, market, vault); // NO winner: 10 + 10*9.8/10 = 19.8

    assert.equal(await bal(ada.ata), 0);
    assert.equal(await bal(ben.ata), 198 * 100_000, "Ben paid 19.80 (bond still out)");

    await sweep(market, vault, creator, ben.ata); // refunds 2 bond, 0.20 fee -> treasury

    assert.equal(await bal(ben.ata), 218 * 100_000, "Ben + 2 USDC bond refunded = 21.80");
    assert.equal((await bal(treasuryAta)) - treasuryBefore, 20 * 10_000, "fee 0.20");
    assert.isTrue(await vaultClosed(vault));
  });

  it("dispute with no arbiter voids and refunds bond", async () => {
    const creator = await makeUser(0);
    const resolver = await makeUser(0);
    const ada = await makeUser(10 * USDC);
    const ben = await makeUser(12 * USDC); // 10 + 2 bond

    const { market, vault } = await createMarket({
      creator,
      resolver,
      arbiter: null,
      disputeSecs: 60,
    });
    await bet(ada, market, vault, YES, 10 * USDC);
    await bet(ben, market, vault, NO, 10 * USDC);

    await resolverAction("lock", resolver, market);
    await resolverAction("report", resolver, market, YES);

    await program.methods
      .dispute()
      .accountsPartial({
        disputer: ben.kp.publicKey,
        market,
        vault,
        position: posPda(market, ben.kp.publicKey),
        disputerTokenAccount: ben.ata,
        tokenProgram: TOKEN_PROGRAM_ID,
      })
      .signers([ben.kp])
      .rpc();

    await finalize(market); // Disputed + no arbiter -> Voided

    await settle(ada, market, vault);
    await settle(ben, market, vault);
    await sweep(market, vault, creator, ben.ata);

    assert.equal(await bal(ada.ata), 10 * USDC, "Ada refunded");
    assert.equal(await bal(ben.ata), 12 * USDC, "Ben refunded stake + bond");
    assert.isTrue(await vaultClosed(vault));
  });

  it("rejects the resolver betting, side switches, and over-cap stakes", async () => {
    const creator = await makeUser(0);
    const resolver = await makeUser(10 * USDC);
    const ada = await makeUser(200 * USDC);

    const { market, vault } = await createMarket({ creator, resolver });

    let threw = false;
    try {
      await bet(resolver, market, vault, YES, 5 * USDC);
    } catch {
      threw = true;
    }
    assert.isTrue(threw, "resolver bet rejected");

    threw = false;
    try {
      await bet(ada, market, vault, YES, 150 * USDC); // over 100 cap
    } catch {
      threw = true;
    }
    assert.isTrue(threw, "over-cap stake rejected");

    await bet(ada, market, vault, YES, 10 * USDC);
    threw = false;
    try {
      await bet(ada, market, vault, NO, 5 * USDC); // switch sides
    } catch {
      threw = true;
    }
    assert.isTrue(threw, "side switch rejected");
  });
});
