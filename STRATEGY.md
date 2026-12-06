# BTC Ledger — Strategy

## The game in one paragraph

Every asset (ETH, SOL, RAY) is quoted in BTC, so the only game is relative strength
against BTC. The bot holds BTC by default and rotates into an asset only when that
asset is beating BTC on a slow, broad trend — and rotates back to BTC the moment the
trend turns. The final window is recorded *after* entries close, so nothing here is
fitted to a future it has seen: every parameter was chosen by worst-sub-window
robustness, not by the best single-window score.

## Signals

- **Trend (per asset):** fast EMA (8 steps = 2h) minus slow EMA (48 steps = 12h) on
  the BTC-quoted log closes. EMAs start at the first close seen; no lookahead.
- **Enter** when all of these hold:
  - trend spread > 0.008 (0.8% in log terms),
  - the signal has held for 2 steps running (persistence),
  - close is above the fast EMA (confirmation),
  - at least one *other* asset's trend spread is above 0.004 (breadth: broad alt
    strength, not a lone blip),
  - not in the drawdown brake, not in the post-sell cooldown (8 steps), and not in
    the last 12 steps of the window.
- **Exit** when the trend spread falls under 0.0, or when the drawdown brake fires.
  Exits always sell 100% of the position.
- **Size:** buys are 33% of total holdings; at most three positions, so total
  exposure never exceeds ~99% and a buy is never rejected for insufficient BTC.
  Sells are always the whole position.

## Risk controls

- **Drawdown brake:** equity is tracked against its running peak (exact integers).
  Under peak × 97/100 the bot sells every position and makes no new buys for 24
  steps. The score is final BTC × (1 − worst drawdown), so a 3% brake directly
  protects the score.
- **Fee discipline:** 0.3% per trade and a 20% minimum size mean churn is suicide —
  the 1-candle momentum baseline makes 440 trades and scores 0.621 BTC. This bot
  made 3 trades on the whole practice window.
- **Mirror ledger:** the bot tracks its own BTC balance, quantities and pending
  orders exactly as the replay does, so the size it asks for is a size the replay
  accepts (0 rejected orders on the practice window). It never decides a new order
  while an earlier order is still waiting to fill, which keeps the mirror in sync
  with the engine at every decision — fills land at the next candle's open, and the
  mirror settles them when that candle's line arrives.
- **No-entry tail:** no new buys in the last 12 steps — a position opened that late
  pays two fees for a few steps of exposure and is force-closed at the end anyway.

## Why breadth (the one non-obvious choice)

The practice window is flat for its first half (~0% alt returns) and a strong
alt rally for its second half (+8–9%). Without the breadth rule the bot takes one
false entry in the flat half and loses ~1% there. With it, the bot makes *no* trade
in the flat half (score exactly 1.0000) while keeping the full rally capture —
because real alt rallies vs BTC are broad (all three assets moved together) while
flat-market blips are asset-specific. The rule also helped on synthetic stress
windows: in a synthetic 10% alt-downtrend it scores 1.0097, in a synthetic
choppy market exactly 1.0000.

## Tuning (anti-overfit discipline)

- 27 variants in the first grid (fast 8/12/24 × slow 32/48/96 × entry 0.003/0.008/
  0.015): full-window scores mean 1.0138, stdev 0.0262, range 0.9361–1.0418.
- Every candidate was then scored on the full window, on each half, per asset, and
  on synthetic down (−10% alts vs BTC), chop (flat half repeated) and rally (+10%)
  windows built from the same candles. The chosen config is the one whose *worst*
  sub-window was highest — not the one with the best full-window score.
- The chosen config sits in the middle of a flat robust plateau: its neighbours
  (threshold 0.006–0.010, slow 32–48, persistence 1–3) all score worst-case 1.0000
  and full-window 1.0318–1.0475. Nothing here is a knife-edge peak.

## Practice-window results (288 steps, 2026-12-01..04)

| bot | score (BTC) | final BTC | worst drawdown | trades |
| --- | --- | --- | --- | --- |
| this bot | **1.044115** | 1.064873 | 1.95% | 3 |
| hold (null entry) | 1.000000 | 1.000000 | 0.00% | 0 |
| momentum baseline | 0.620892 | 0.787967 | 21.20% | 440 |

Trades: buy ETH step 232, buy RAY step 233, buy SOL step 235 (all 33% of holdings),
held to the end and closed by the final sale. First half: no trades, score 1.0000.
Second half: score 1.044115. Synthetic: down 1.0097, chop 1.0000, rally 1.0649.

## Limits

- The bot never sees BTC's own price — only the three assets quoted in BTC. It
  cannot tell a BTC crash from an alt rally; it only knows relative strength.
- A single-asset rally (one asset up, the others flat) is deliberately missed: the
  breadth rule trades that upside for protection against false entries.
- Per-move time is ~0.25 ms (mean) on this machine, total run ~0.24 s — far inside
  the 300 s wall budget.
