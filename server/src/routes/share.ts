import type { FastifyInstance } from "fastify";
import { PublicKey } from "@solana/web3.js";
import { env } from "../env.js";
import { fetchMarket, stateName } from "../solana.js";
import { impliedChance } from "../payout.js";

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/**
 * Server-rendered share page with Open Graph tags so WhatsApp / Telegram / X
 * render a preview card (their crawlers don't run JavaScript), then it bounces
 * the human to the React app's market page.
 */
export default async function shareRoutes(app: FastifyInstance) {
  app.get<{ Params: { pubkey: string } }>("/m/:pubkey", async (req, reply) => {
    let title = "Callit — a friendly bet";
    let desc = "Open the link to back YES or NO.";
    try {
      const pk = new PublicKey(req.params.pubkey);
      const m = await fetchMarket(pk);
      const yes = BigInt(m.yesTotal.toString());
      const no = BigInt(m.noTotal.toString());
      const pool = Number(yes + no) / 1e6;
      const chance = Math.round(impliedChance(yes, no) * 100);
      title = esc(m.question);
      desc = `${chance}% YES · ${pool} USDC in the pool · ${stateName(m.state)} · closes ${new Date(
        Number(m.closeTs) * 1000
      ).toUTCString()}`;
    } catch {
      /* fall through to defaults */
    }

    const appUrl = `${env.publicWebUrl}/m/${encodeURIComponent(req.params.pubkey)}`;
    reply.type("text/html").send(`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${title}</title>
  <meta property="og:type" content="website" />
  <meta property="og:title" content="${title}" />
  <meta property="og:description" content="${desc}" />
  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:title" content="${title}" />
  <meta name="twitter:description" content="${desc}" />
  <meta http-equiv="refresh" content="0; url=${appUrl}" />
</head>
<body>
  <p>Opening the bet… <a href="${appUrl}">tap here if it doesn't</a>.</p>
</body>
</html>`);
  });
}
