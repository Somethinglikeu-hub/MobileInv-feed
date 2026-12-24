// Every position of a period ends at its own sale: on the rotation day, before it on Friday's data,
// and when the next rotation buys the stock again. The periods follow each other without an overlap.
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
  { ticker: 'D', selection_date: '2026-06-17', exit_date: '2026-07-01', exit_price: 95, exit_reason: 'REBALANCE' },
  { ticker: 'E', selection_date: '2026-07-01', exit_date: '2026-07-08', exit_price: 120, exit_reason: 'TARGET' },
  { ticker: 'F', selection_date: '2026-07-01', exit_date: '2026-06-29', exit_price: 100, exit_reason: 'FUNDAMENTAL_BREAKER' },
  { ticker: 'G', selection_date: '2026-06-17', exit_date: '2026-07-15', exit_price: 70, exit_reason: 'REBALANCE' },
  { ticker: 'C', selection_date: '2026-07-15', exit_date: '2026-07-15', exit_price: 80 },
] : [];
const mark = (cycle_date, ticker, ref_price) => ({ cycle_date, ticker, ref_price });
const records = app.buildCycleMarkRecords([
  mark('2026-07-01', 'A', 100), mark('2026-07-01', 'B', 100),
  ...['D', 'E', 'F', 'G'].map(ticker => mark('2026-07-01', ticker, 100)),
  mark('2026-07-15', 'A', 110), mark('2026-07-15', 'C', 100),
  mark('2026-07-15', 'D', 105), mark('2026-07-15', 'E', 90),
], ['A', 'D', 'E'].map(ticker => ({ ticker, selection_date: '2026-07-01' })), { A: 110, D: 105, E: 90 });
const seen = records.map(r => r.positions.map(p => `${p.ticker}:${p.exitPrice}`).join());
if (seen.join('|') !== 'A:110,B:90,D:105,E:120,F:100,G:70|A:110,C:80,D:105,E:90') throw new Error(`Wrong end price: ${seen.join('|')}`);

// Before 15 July there are no marks, only sales. A was sold two weeks after that day, when the marks already
// carried the record. It must leave the first period on 15 July at the price of its mark.
app.queryAll = sql => sql.includes('portfolio_cycle_marks') ? [mark('2026-07-15', 'A', 110), mark('2026-07-29', 'C', 100)]
  : sql.includes('exit_date > :todayDate') ? [] : [
    { ticker: 'A', selection_date: '2026-07-01', exit_date: '2026-07-29', entry_price: 100, exit_price: 50, exit_reason: 'REBALANCE' },
    { ticker: 'B', selection_date: '2026-07-01', exit_date: '2026-07-08', entry_price: 100, exit_price: 90, exit_reason: 'STOP_LOSS' },
  ];
const periods = app.buildWeeklyPerformanceRecords([{ ticker: 'C', selection_date: '2026-07-29' }], { C: 100 });
const chain = periods.map(r => `${r.weekStartDate} ${r.weekEndDate} ${r.positions.map(p => `${p.ticker}:${p.exitPrice}`)}`).join('|');
if (chain !== '2026-07-01 2026-07-15 A:110,B:90|2026-07-15 2026-07-29 A:50|2026-07-29 2026-07-20 C:100') {
  throw new Error(`Overlapping periods: ${chain}`);
}
