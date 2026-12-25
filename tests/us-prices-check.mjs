// The newest US prices on top of the last full run: prices, gains and chart lines must fit together.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';

const app = createContext({ MARKETS: {}, console, setInterval() {}, document: { addEventListener() {} }, searchKey: text => text.toUpperCase() });
runInContext(readFileSync(new URL('../us.js', import.meta.url), 'utf8'), app);
const us = runInContext('us', app);
const stock = ticker => us.find.get(ticker);
const near = (value, expected) => assert.ok(Math.abs(value - expected) < 1e-9, `${value} is not ${expected}`);

us.data = {
  prices_to: '2026-12-23', trade: '2026-12-24', record: null, review: null, splits: { OLD: [['2026-11-20', 8]] },
  holdings: [
    { t: 'OLD', action: 'HOLD', since: '2026-09-01', ret: 0.5, flags: '' },
    { t: 'NEW', action: 'BUY', since: null, ret: null, flags: '' },
    { t: 'GONE', action: 'HOLD', since: '2026-09-01', ret: 0.1, flags: '' },
  ],
  stocks: { cols: ['t', 'name', 'price'], rows: [['OLD', 'Old Inc', 10], ['NEW', 'New Inc', 20], ['GONE', 'Gone Inc', 30], ['OTHER', 'Other Inc', 40]] },
};
app.joinUs();
assert.equal(stock('OLD').price, 10);
assert.equal(stock('OLD').today, undefined);
assert.equal(us.now, null);

const quotes = {
  schema: 1, base: '2026-12-23', time: '2026-12-28T16:00:00.000Z', closed: false,
  quotes: { SPY: [101, 100], OLD: [12, 11], NEW: [33, 30], OTHER: [41] },
  growth: { dates: ['2026-12-23', '2026-12-24', '2026-12-28'], lines: { SPY: [1, 1, 1.01], OLD: [1, 1.1, 1.2], NEW: [1, 1.5, 1.65] } },
  splits: { OLD: [['2026-12-28', 2]] },
  record: { since: '2026-12-28', own: -0.0015, bench: 0, nav: { dates: ['2026-12-28'], own: [0.9985], bench: [1] } },
};
us.quotes = quotes;
app.joinUs();
assert.equal(stock('OLD').price, 12);
near(stock('OLD').today, 12 / 11 - 1);
near(stock('OLD').ret, 1.5 * 1.2 - 1);
// Bought at the close of 24 December, so the gain of that day does not count.
assert.equal(stock('NEW').since, '2026-12-24');
near(stock('NEW').ret, 1.65 / 1.5 - 1);
// Without a new price a holding stays as the full run left it.
assert.equal(stock('GONE').price, 30);
assert.equal(stock('GONE').ret, 0.1);
assert.equal(stock('OTHER').today, 0);
assert.equal(us.record.since, '2026-12-28');

us.prices = { day: { dates: ['2026-12-22', '2026-12-23'], close: { OLD: [9, 10] } }, week: { dates: ['2026-12-18', '2026-12-23'], close: { OTHER: [39, 40] } } };
assert.deepEqual(Array.from(app.usSeries('OLD'), row => [row.date, row.close]),
  [['2026-12-22', 9], ['2026-12-23', 10], ['2026-12-24', 11], ['2026-12-28', 12]]);
assert.equal(app.usSeries('OTHER').length, 2);

// Splits of the full run and of the days after it. A number written on the day of a split already knows it.
const { split } = runInContext('MARKETS.us', app);
assert.deepEqual(['2026-11-19', '2026-11-20', '2026-12-28'].map(day => split('OLD', day)), [16, 2, 1]);
assert.equal(split('NEW', '2026-01-01'), 1);

// Prices that belong to another full run would count days twice or not at all.
us.quotes = { ...quotes, base: '2026-12-22' };
app.joinUs();
assert.equal(us.now, null);
assert.equal(stock('OLD').ret, 0.5);
assert.equal(us.record, null);
console.log('US price checks passed.');
