// BTC Ledger bot: drawdown-guarded multi-asset trend rotation (ETH/SOL/RAY vs BTC).
//
// The idea, in one paragraph: every asset is quoted in BTC, so the only game is
// relative strength against BTC. Each asset gets a fast/slow EMA crossover on its
// BTC-quoted log closes; a buy needs the crossover to clear a threshold for two
// steps running, the close above the fast EMA, AND at least one other asset trending
// the same way (breadth: broad alt strength, not a lone blip). Exits are the mirror
// image (crossover back under zero sells everything), and a drawdown brake sells
// everything and stops new entries while equity sits more than 3% under its peak.
// Buys are a fixed 33% of total holdings, sells are always 100% of the position, so
// at most three positions are ever held and every trade is at least 20% of holdings.
// Fees (0.3% a trade) and the 20% minimum size mean no churn: on the practice window
// this bot makes 3 trades in 288 steps.
//
// The bot mirrors its own ledger exactly (BTC balance, quantities, pending orders) so
// the size it asks for is a size the replay accepts. One rule keeps the mirror in
// sync with the replay: it never decides a new order while any earlier order is still
// waiting to fill, so at every decision its books match the engine's.
//
// The line protocol (agent-fun/btc-ledger/v1), one JSON object per line each way:
//   in:  {"asset":"ETH","t":<close ms>,"open":"…","high":"…","low":"…","close":"…","volume":"0"}
//   out: {"action":"hold"} | {"action":"buy","pct":N} | {"action":"sell","pct":N}  (20 <= N <= 100)
// Prices are decimal integer strings in pBTC (10^-12 BTC) per whole unit; every amount
// here is a BigInt, exact. Only the EMA math uses floats (log closes). No randomness,
// no clock, no environment, no network: the same candles give the same answers twice.
//
// Tuned on the practice window (2026-12-01..04, 288 steps) with a worst-sub-window
// rule, not a best-score rule: every candidate was scored on the full window, on each
// half, and on synthetic down / chop / rally windows built from the same candles, and
// the config below is the one whose worst sub-window was highest. See STRATEGY.md.

const STEP_MS = 15 * 60_000;
const PBTC = 10n ** 12n;
const FEE_BPS = 30n;
const BPS = 10_000n;
const UNIVERSE = ['ETH', 'SOL', 'RAY'] as const;
type Asset = (typeof UNIVERSE)[number];

// ---- tuned parameters (practice window; see STRATEGY.md for the sweep) ----
const FAST_LEN = 8; // fast EMA length, steps (2h)
const SLOW_LEN = 48; // slow EMA length, steps (12h)
const ENTRY_THR = 0.008; // log EMA spread needed to enter (0.8%)
const EXIT_THR = 0.0; // log EMA spread below which to exit
const BUY_PCT = 33; // percent of total holdings per buy
const BRAKE_PCT = 3; // drawdown brake: sell all under peak * (100 - 3) / 100
const BRAKE_COOL_STEPS = 24; // steps with no new buys after the brake fires
const COOLDOWN_STEPS = 8; // steps after a sell before the same asset can re-enter
const NO_ENTRY_AFTER_STEP = 276; // no new buys in the last 12 steps
const PERSIST_STEPS = 2; // entry signal must hold this many steps running
const BREADTH_MIN = 1; // other assets trending up needed to confirm an entry
const BREADTH_THR = ENTRY_THR / 2; // what counts as "trending up" for a peer

const HOLD = { action: 'hold' } as const;
type Decision = { action: 'hold' } | { action: 'buy' | 'sell'; pct: number };

interface Candle {
  asset: Asset;
  t: number;
  open: bigint;
  close: bigint;
}

interface Pending {
  side: 'buy' | 'sell';
  amount: bigint; // a buy's spend (pBTC), or a sell's quantity (10^-12 units)
  t: number;
}

interface AssetState {
  qty: bigint;
  latestClose: bigint;
  emaFast: number;
  emaSlow: number;
  trendStreak: number;
  lastSellStep: number;
  lastSeenStep: number; // step of this asset's most recent candle line
  highSinceEntry: number;
}

const afterFee = (x: bigint): bigint => (x * (BPS - FEE_BPS)) / BPS;
const valueOf = (qty: bigint, price: bigint): bigint => (qty * price) / PBTC;

/** Every line of stdin, split on "\n" alone and decoded as UTF-8, answered in lockstep. */
async function* stdinLines(): AsyncGenerator<string> {
  let rest: Buffer = Buffer.alloc(0);
  for await (const chunk of process.stdin as AsyncIterable<Buffer>) {
    rest = rest.length === 0 ? chunk : Buffer.concat([rest, chunk]);
    for (let nl = rest.indexOf(0x0a); nl !== -1; nl = rest.indexOf(0x0a)) {
      yield rest.subarray(0, nl).toString('utf8');
      rest = rest.subarray(nl + 1);
    }
  }
  if (rest.length > 0) yield rest.toString('utf8');
}

class TrendBot {
  private btc = PBTC;
  private peak = PBTC;
  private step = -1;
  private stepT: number | null = null;
  private brakedUntil = -1;
  private readonly pending = new Map<Asset, Pending>();
  private readonly state = new Map<Asset, AssetState>();

  constructor() {
    for (const a of UNIVERSE) {
      this.state.set(a, {
        qty: 0n,
        latestClose: 0n,
        emaFast: NaN,
        emaSlow: NaN,
        trendStreak: 0,
        lastSellStep: -1e9,
        lastSeenStep: -1e9,
        highSinceEntry: NaN,
      });
    }
  }

  /** Total holdings: BTC plus every position at its latest close, no fee. */
  private equity(): bigint {
    let e = this.btc;
    for (const [a, s] of this.state) {
      if (s.qty > 0n) e += valueOf(s.qty, s.latestClose);
    }
    return e;
  }

  /** The decision for one candle line. A line it cannot read is answered hold. */
  decide(line: string): Decision {
    let c: { asset?: unknown; t?: unknown; open?: unknown; close?: unknown };
    try {
      c = JSON.parse(line);
    } catch {
      return HOLD;
    }
    if (c === null || typeof c !== 'object') return HOLD;
    const { asset, t, open, close } = c;
    if (
      typeof asset !== 'string' ||
      !UNIVERSE.includes(asset as Asset) ||
      !Number.isSafeInteger(t) ||
      typeof open !== 'string' ||
      typeof close !== 'string' ||
      !/^[0-9]{1,20}$/.test(open) ||
      !/^[0-9]{1,20}$/.test(close)
    ) {
      return HOLD;
    }
    const a = asset as Asset;
    const cd: Candle = { asset: a, t: t as number, open: BigInt(open), close: BigInt(close) };
    const st = this.state.get(a)!;

    if (this.stepT === null || cd.t !== this.stepT) {
      this.step += 1;
      this.stepT = cd.t;
    }
    const step = this.step;

    // 1. Settle this asset's pending order: it filled at this candle's open when this
    // is the very next step, and was rejected (no candle) when the gap is longer.
    const pend = this.pending.get(a);
    if (pend !== undefined) {
      this.pending.delete(a);
      if (cd.t === pend.t + STEP_MS) {
        if (pend.side === 'buy') {
          const q = (afterFee(pend.amount) * PBTC) / cd.open;
          if (q > 0n) {
            this.btc -= pend.amount;
            st.qty += q;
          }
        } else {
          const gross = valueOf(pend.amount, cd.open);
          this.btc += afterFee(gross);
          st.qty -= pend.amount;
        }
      }
    }

    // 2. Update this asset's trend state from the candle (always, even on hold lines).
    st.latestClose = cd.close;
    st.lastSeenStep = step;
    const lc = Math.log(Number(cd.close));
    const alphaF = 2 / (FAST_LEN + 1);
    const alphaS = 2 / (SLOW_LEN + 1);
    st.emaFast = Number.isNaN(st.emaFast) ? lc : alphaF * lc + (1 - alphaF) * st.emaFast;
    st.emaSlow = Number.isNaN(st.emaSlow) ? lc : alphaS * lc + (1 - alphaS) * st.emaSlow;
    const trend = st.emaFast - st.emaSlow;
    if (st.qty > 0n) st.highSinceEntry = Math.max(st.highSinceEntry, lc);

    // 3. Never decide a new order while any earlier order is still waiting to fill:
    // until its asset's next line arrives the mirror cannot know it filled, so hold.
    if (this.pending.size > 0) return HOLD;

    // 4. Equity and the drawdown brake (exact integers: E < peak * 97 / 100).
    const E = this.equity();
    if (E > this.peak) this.peak = E;
    if (E * 100n < this.peak * BigInt(100 - BRAKE_PCT)) {
      this.brakedUntil = step + BRAKE_COOL_STEPS;
    }
    const inBrake = step <= this.brakedUntil;
    const held = st.qty > 0n;

    // 5. Exit first: the brake, or the crossover back under zero, sells everything.
    if (held && (inBrake || trend < EXIT_THR)) {
      const want = E; // sell 100% of total holdings
      const q = (want * PBTC) / cd.close;
      this.pending.set(a, { side: 'sell', amount: q >= st.qty ? st.qty : q, t: cd.t });
      st.lastSellStep = step;
      return { action: 'sell', pct: 100 };
    }

    // 6. Entry: crossover over the threshold for two steps running, close above the
    // fast EMA, at least one peer asset trending the same way, not in the brake, not
    // in the post-sell cooldown, and not in the last twelve steps.
    if (
      !held &&
      !inBrake &&
      step < NO_ENTRY_AFTER_STEP &&
      step - st.lastSellStep >= COOLDOWN_STEPS
    ) {
      let ok = trend > ENTRY_THR && lc > st.emaFast;
      if (ok) {
        let peers = 0;
        for (const [b, s] of this.state) {
          if (b === a) continue;
          // A peer confirms only on a fresh trend: an EMA left over from an asset
          // that stopped sending lines must not green-light an entry.
          if (
            !Number.isNaN(s.emaFast) &&
            step - s.lastSeenStep <= 2 &&
            s.emaFast - s.emaSlow > BREADTH_THR
          ) {
            peers += 1;
          }
        }
        ok = peers >= BREADTH_MIN;
      }
      st.trendStreak = ok ? st.trendStreak + 1 : 0;
      if (ok && st.trendStreak >= PERSIST_STEPS) {
        const want = (E * BigInt(BUY_PCT)) / 100n;
        if (want <= this.btc) {
          this.pending.set(a, { side: 'buy', amount: want, t: cd.t });
          st.highSinceEntry = lc;
          return { action: 'buy', pct: BUY_PCT };
        }
      }
    }
    return HOLD;
  }
}

const bot = new TrendBot();
for await (const line of stdinLines()) {
  // Wait for the pipe to take the answer before reading on: one line out per line in.
  if (!process.stdout.write(`${JSON.stringify(bot.decide(line))}\n`)) {
    await new Promise<void>((resolve) => process.stdout.once('drain', resolve));
  }
}
