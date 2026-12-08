// Seed one on-chain market so the read routes (feed, market, quote, share) have
// something to return. Used by CI integration; also handy locally.
//
// Reads the provider from ANCHOR_PROVIDER_URL + ANCHOR_WALLET and the mint +
// treasury from USDC_MINT + FEE_TREASURY. Creator == resolver (no betting here).
import fs from "node:fs";
import * as anchor from "@coral-xyz/anchor";
import { PublicKey, SystemProgram, SYSVAR_RENT_PUBKEY } from "@solana/web3.js";
import { TOKEN_PROGRAM_ID } from "@solana/spl-token";
import BN from "bn.js";

const idl = JSON.parse(fs.readFileSync("src/idl.json", "utf8"));
const provider = anchor.AnchorProvider.env();
anchor.setProvider(provider);
const program = new anchor.Program(idl as anchor.Idl, provider);
const pid = program.programId;

const creator = provider.wallet.publicKey;
const mint = new PublicKey(process.env.USDC_MINT!);
const feeTreasury = new PublicKey(process.env.FEE_TREASURY!);

const id = new BN(1);
const [market] = PublicKey.findProgramAddressSync(
  [Buffer.from("market"), creator.toBuffer(), id.toArrayLike(Buffer, "le", 8)],
  pid
);
const [vault] = PublicKey.findProgramAddressSync(
  [Buffer.from("vault"), market.toBuffer()],
  pid
);

const now = Math.floor(Date.now() / 1000);
const sig = await program.methods
  .createMarket(
    id,
    "CI seed: will the smoke test pass?",
    new BN(now + 3600),
    new BN(172800),
    new BN(120),
    200,
    new BN(2_000_000),
    creator,
    null
  )
  .accountsPartial({
    creator,
    market,
    vault,
    mint,
    feeTreasury,
    tokenProgram: TOKEN_PROGRAM_ID,
    systemProgram: SystemProgram.programId,
    rent: SYSVAR_RENT_PUBKEY,
  })
  .rpc();

console.log(`seeded market ${market.toBase58()} (tx ${sig})`);
