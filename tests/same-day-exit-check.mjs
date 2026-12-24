// A stop on the rotation day must stay in that period's average.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';

const app = {
  window: { location: { hostname: 'localhost', hash: '' }, addEventListener() {} },
  document: { getElementById: () => ({ style: {} }) },
  navigator: {}, PortfolioCosts: createRequire(import.meta.url)('../portfolio-costs.js'),
  AbortController, setTimeout() {}, clearTimeout() {},
  console: { log() {}, warn() {}, error() {} }
};
runInNewContext(readFileSync(new URL('../app.js', import.meta.url), 'utf8'), app);
app.getPriceOnOrBefore = () => 100;
app.getBenchmarkEndPrice = () => 100;
app.getPriceDataState = () => ({ stockPriceDate: '2026-07-20' });
app.queryAll = sql => sql.includes('exit_date > :startDate') ? [
  { ticker: 'B', selection_date: '2026-07-01', exit_date: '2026-07-01', exit_price: 90 },
  { ticker: 'C', selection_date: '2026-07-15', exit_date: '2026-07-15', exit_price: 80 },
] : [];
const mark = (cycle_date, ticker, ref_price) => ({ cycle_date, ticker, ref_price });
const records = app.buildCycleMarkRecords([
  mark('2026-07-01', 'A', 100), mark('2026-07-01', 'B', 100),
  mark('2026-07-15', 'A', 110), mark('2026-07-15', 'C', 100),
], [{ ticker: 'A', selection_date: '2026-07-01' }], { A: 110 });
const seen = records.map(r => r.positions.map(p => `${p.ticker}:${p.exitPrice}`).join());
if (seen.join('|') !== 'A:110,B:90|A:110,C:80') throw new Error(`Lost a rotation-day exit: ${seen.join('|')}`);
