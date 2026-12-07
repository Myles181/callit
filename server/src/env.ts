import "dotenv/config";

function req(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Missing env var: ${name}`);
  return v;
}

export const env = {
  port: Number(process.env.PORT ?? 8080),
  publicWebUrl: process.env.PUBLIC_WEB_URL ?? "http://localhost:5173",

  privyAppId: req("PRIVY_APP_ID"),
  privyAppSecret: req("PRIVY_APP_SECRET"),

  rpcUrl: req("SOLANA_RPC_URL"),
  programId: process.env.PROGRAM_ID ?? "8haqYX2fsG1eRKw4zj3AB5x2Z6BZnEzHnYXZuUsGbVTo",
  usdcMint: req("USDC_MINT"),
  feeTreasury: req("FEE_TREASURY"),
  workerSecretKey: req("WORKER_SECRET_KEY"),

  workerIntervalMs: Number(process.env.WORKER_INTERVAL_MS ?? 15000),
  dbPath: process.env.DB_PATH ?? "./callit.db",
};
