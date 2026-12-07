import Database from "better-sqlite3";
import { env } from "./env.js";

export const db = new Database(env.dbPath);
db.pragma("journal_mode = WAL");

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  privy_id        TEXT PRIMARY KEY,
  wallet          TEXT UNIQUE NOT NULL,
  username        TEXT UNIQUE NOT NULL,
  username_lc     TEXT UNIQUE NOT NULL,
  username_locked INTEGER NOT NULL DEFAULT 0,
  created_at      INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS markets (
  pubkey      TEXT PRIMARY KEY,
  creator_id  TEXT,
  question    TEXT NOT NULL,
  close_ts    INTEGER NOT NULL,
  state       TEXT NOT NULL DEFAULT 'Open',
  yes_total   INTEGER NOT NULL DEFAULT 0,
  no_total    INTEGER NOT NULL DEFAULT 0,
  created_at  INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS notifications (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id       TEXT NOT NULL,
  kind          TEXT NOT NULL,
  market_pubkey TEXT,
  body          TEXT,
  read          INTEGER NOT NULL DEFAULT 0,
  created_at    INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS faucet_claims (
  wallet        TEXT PRIMARY KEY,
  last_claim_ts INTEGER NOT NULL
);
`);

export interface UserRow {
  privy_id: string;
  wallet: string;
  username: string;
  username_lc: string;
  username_locked: number;
  created_at: number;
}

export interface MarketRow {
  pubkey: string;
  creator_id: string | null;
  question: string;
  close_ts: number;
  state: string;
  yes_total: number;
  no_total: number;
  created_at: number;
}
