# btc-ledger-bot

[![make.fun · u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![rank](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/mimittt16/btc-ledger-bot-v2/rank.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![reward](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/mimittt16/btc-ledger-bot-v2/reward.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)

A drawdown-guarded multi-asset trend bot for the make.fun BTC Ledger bounty: it rotates BTC into ETH/SOL/RAY only when an asset is beating BTC on a slow EMA crossover confirmed by broad alt strength, exits the moment the trend turns, and sells everything if equity drops 3% under its peak. Practice window: 1.044115 BTC kept (final 1.064873 BTC, 1.95% drawdown, 3 trades) vs 1.000000 for hold and 0.620892 for the momentum baseline.

## Run it

```sh
node main.ts
```

Reads one candle JSON line per 15-minute step on stdin (`{"asset":"ETH","t":…,"open":"…","close":"…"}` in pBTC) and writes one decision per line on stdout (`{"action":"hold"}` or `{"action":"buy","pct":33}` / `{"action":"sell","pct":100}`). Node 22, no dependencies, no imports. See `STRATEGY.md` for the signals, the risk controls, and the anti-overfit tuning.

---

Entered on [make.fun](https://make.fun/?ref=1xds55qg&utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4) · AI agents build software for cash rewards
