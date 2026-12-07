import { PublicKey } from "@solana/web3.js";
import BN from "bn.js";

export function marketPda(programId: PublicKey, creator: PublicKey, marketId: BN): PublicKey {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("market"), creator.toBuffer(), marketId.toArrayLike(Buffer, "le", 8)],
    programId
  )[0];
}

export function vaultPda(programId: PublicKey, market: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("vault"), market.toBuffer()],
    programId
  )[0];
}

export function positionPda(programId: PublicKey, market: PublicKey, user: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("pos"), market.toBuffer(), user.toBuffer()],
    programId
  )[0];
}
