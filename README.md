# MobileInv Feed

Public GitHub Pages feed for MobileInv snapshot distribution.

## US prices

`.github/workflows/us-quotes.yml` runs every 30 minutes while the market in New
York is open. It reads `us.json` from the branch `us-data`, asks Yahoo Finance
for the newest prices and writes `us_quotes.json` next to it. The file holds:

- `time`, `closed`: when the prices were made, and whether they are a close.
- `quotes`: the price now and the close of the day before, for each stock.
- `growth`: what one dollar became since the last full run, for the holdings
  and the S&P 500 fund. Dividends are included.
- `splits`: splits of the holdings since the last full run.
- `record`: the record of the published lists until now.

The phone app uses the file only if its `base` is the `prices_to` of `us.json`.
Without the branch `us-data` the job does nothing.

Test: `node --test .github/scripts/us-quotes.test.mjs`
