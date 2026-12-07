import fs from "node:fs";
import path from "node:path";
import {
  Connection,
  Keypair,
  PublicKey,
  SystemProgram,
  Transaction,
} from "@solana/web3.js";
import * as anchor from "@coral-xyz/anchor";
import {
  getAssociatedTokenAddressSync,
  getOrCreateAssociatedTokenAccount,
  transfer,
  TOKEN_PROGRAM_ID,
} from "@solana/spl-token";
import bs58 from "bs58";
import BN from "bn.js";
import { env } from "./env.js";
import { vaultPda, positionPda } from "./pda.js";

export const connection = new Connection(env.rpcUrl, "confirmed");
export const programId = new PublicKey(env.programId);
export const usdcMint = new PublicKey(env.usdcMint);
export const feeTreasury = new PublicKey(env.feeTreasury);

export const worker = loadKeypair(env.workerSecretKey);

function loadKeypair(raw: string): Keypair {
  const s = raw.trim();
  if (s.startsWith("[")) return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(s)));
  return Keypair.fromSecretKey(bs58.decode(s));
}

// Load the IDL produced by `anchor build` (run `npm run sync-idl`).
const idlPath = path.resolve(process.cwd(), "src/idl.json");
let idl: anchor.Idl | null = null;
export function getIdl(): anchor.Idl {
  if (!idl) {
    if (!fs.existsSync(idlPath)) {
      throw new Error(`IDL not found at ${idlPath}. Run: npm run sync-idl`);
    }
    idl = JSON.parse(fs.readFileSync(idlPath, "utf8"));
  }
  return idl!;
}

const workerWallet = new anchor.Wallet(worker);
export const provider = new anchor.AnchorProvider(connection, workerWallet, {
  commitment: "confirmed",
});

export function getProgram(): anchor.Program {
  return new anchor.Program(getIdl(), provider);
}

// ---- Reads ----

// The IDL is loaded at runtime, so the program isn't statically typed — read
// its account namespaces through `any`.
function accounts(): any {
  return getProgram().account;
}

export async function fetchMarket(pubkey: PublicKey): Promise<any> {
  return accounts().market.fetch(pubkey);
}

export async function fetchAllMarkets(): Promise<{ publicKey: PublicKey; account: any }[]> {
  return accounts().market.all();
}

export async function fetchPositionsFor(
  market: PublicKey
): Promise<{ publicKey: PublicKey; account: any }[]> {
  return accounts().position.all([{ memcmp: { offset: 8, bytes: market.toBase58() } }]);
}

export function stateName(state: any): string {
  return Object.keys(state ?? {})[0] ?? "unknown";
}

export function outcomeName(o: any): string {
  return Object.keys(o ?? {})[0] ?? "unset";
}

// ---- Worker writes (permissionless instructions, worker pays fees) ----

export async function runFinalize(market: PublicKey): Promise<string> {
  return getProgram().methods.finalize().accountsPartial({ market }).rpc();
}

export async function runSettle(
  market: PublicKey,
  owner: PublicKey
): Promise<string> {
  const program = getProgram();
  const vault = vaultPda(programId, market);
  const position = positionPda(programId, market, owner);
  const ownerTokenAccount = getAssociatedTokenAddressSync(usdcMint, owner, true);
  return program.methods
    .settle()
    .accountsPartial({
      market,
      vault,
      position,
      owner,
      ownerTokenAccount,
      tokenProgram: TOKEN_PROGRAM_ID,
    })
    .rpc();
}

export async function runSweep(
  market: PublicKey,
  creator: PublicKey,
  disputer: PublicKey | null
): Promise<string> {
  const program = getProgram();
  const vault = vaultPda(programId, market);
  const disputerTokenAccount = disputer
    ? getAssociatedTokenAddressSync(usdcMint, disputer, true)
    : undefined; // Anchor treats an omitted optional account as None
  return program.methods
    .sweep()
    .accountsPartial({
      market,
      vault,
      feeTreasury,
      creator,
      disputerTokenAccount,
      tokenProgram: TOKEN_PROGRAM_ID,
    })
    .rpc();
}

// ---- Faucet ----

const FAUCET_USDC = 50n * 1_000_000n; // 50 test USDC
const FAUCET_SOL = 0.02 * anchor.web3.LAMPORTS_PER_SOL;

export async function fundUser(wallet: PublicKey): Promise<void> {
  // Top up a little SOL for network fees.
  const solTx = new Transaction().add(
    SystemProgram.transfer({
      fromPubkey: worker.publicKey,
      toPubkey: wallet,
      lamports: FAUCET_SOL,
    })
  );
  await anchor.web3.sendAndConfirmTransaction(connection, solTx, [worker]);

  // Send test USDC (creates the recipient ATA if needed).
  const dest = await getOrCreateAssociatedTokenAccount(connection, worker, usdcMint, wallet);
  const src = await getOrCreateAssociatedTokenAccount(connection, worker, usdcMint, worker.publicKey);
  await transfer(connection, worker, src.address, dest.address, worker, FAUCET_USDC);
}

export { BN, PublicKey };
