import { PrivyClient } from "@privy-io/server-auth";
import type { FastifyRequest } from "fastify";
import { env } from "./env.js";

export const privy = new PrivyClient(env.privyAppId, env.privyAppSecret);

export interface AuthedUser {
  privyId: string;
}

/**
 * Verify the Privy access token sent as `Authorization: Bearer <token>`.
 * Returns the Privy user id, or null if missing/invalid.
 */
export async function verifyRequest(req: FastifyRequest): Promise<AuthedUser | null> {
  const header = req.headers["authorization"];
  if (!header || !header.startsWith("Bearer ")) return null;
  const token = header.slice("Bearer ".length);
  try {
    const claims = await privy.verifyAuthToken(token);
    return { privyId: claims.userId };
  } catch {
    return null;
  }
}

/** Pull the embedded Solana wallet address for a Privy user. */
export async function solanaWalletFor(privyId: string): Promise<string | null> {
  const user = await privy.getUser(privyId);
  const acct = user.linkedAccounts.find(
    (a: any) => a.type === "wallet" && a.chainType === "solana"
  ) as any;
  return acct?.address ?? null;
}
