# Callit — demo script (2–3 minutes)

Goal: show the whole loop — create → bet from two phones → report → automatic
payout — in under 3 minutes. Use the **2-minute dispute window** (demo config)
so the payout lands on camera.

## Before you hit record

- [ ] Program deployed to devnet; server + web running and reachable (phones on
      the same network, or a tunnel / hosted URL).
- [ ] Market defaults set for the demo: `disputeSecs = 120`, report window short.
- [ ] **Three** signed-in accounts ready, each with test funds (tap *Get test
      funds*): **Tunde** (creator + resolver), **Ada**, **Ben** (bettors).
- [ ] Two phones (Ada, Ben) + your screen (Tunde) visible in frame or screen-share.
- [ ] Pre-write the question so you're not typing on camera.

## Run of show

**0:00 — The hook (say it over the home feed)**
> "Friends bet all the time. The hard part is the payout — nobody wants to hold
> the money, and losers don't pay up. Callit lets a Solana program hold the pot
> and pay winners automatically."

**0:15 — Sign in (one tap)**
Show *Continue with Google* → you're in with a wallet and a username like
`LuckyPangolin42`. Note: no seed phrase, no install.
> "One Google tap. It made me a Solana wallet and a username behind the scenes."

**0:30 — Create a bet (Tunde)**
*New bet* → question *"Will it rain in Lagos before noon?"*, close in ~1 min,
resolver = Tunde. Confirm (wallet signs). Copy the share link.
> "I set the question, the close time, and who reports the result. I'm the
> resolver here — and resolvers can't bet, so there's no conflict of interest."

**0:50 — Share + bet from two phones**
Paste the link; show the preview card. On the phones: Ada taps **YES**, 10 USDC,
sees her projected payout; Ben taps **NO**, 20 USDC. Show the pools and the
YES% move as they bet.
> "I drop the link in the group chat. Ada backs YES, Ben backs NO. Each sees
> what they'd win at the current pools — it's parimutuel, so the odds come from
> the bets themselves."

**1:30 — Close + report (Tunde)**
Market flips to *Betting closed*. Tunde reports **YES**. Card shows
*"Tunde says YES — 2 minutes to dispute."*
> "Betting's closed. I report the result. Now there's a short dispute window —
> normally 24 hours, 2 minutes for the demo."

**1:45 — Dispute window ticks (talk over it)**
Mention the safety net while you wait:
> "If Ben thought I was lying, he could dispute with a small bond. With no
> arbiter, a dispute just voids the market and refunds everyone — so a dishonest
> resolver gains nothing."

**2:15 — Automatic payout**
Window ends → the worker finalizes and settles. Show **Ada's balance jump** (she
gets her 10 back plus a cut of Ben's 20, minus the 2% fee on the losing side);
Ben gets nothing. Nobody tapped "claim."
> "Window's up. The program pays the winner automatically — straight to her
> wallet. No chasing anyone for 5 dollars."

**2:40 — Close**
> "That's Callit: start a bet, share a link, and let the chain settle it.
> Everything's open source and the money rules are all on-chain."

## If something stalls

- Payout not showing? The worker runs every ~15s — give it a beat, or refresh.
- Phone can't reach the server? Fall back to a second browser profile on your
  screen for the "second bettor."
- Keep a backup clip of a full run you recorded earlier, just in case.
