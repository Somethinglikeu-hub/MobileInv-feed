// The user's own portfolio: what separates it from the model, how a trade changes it, and what a split does.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';

const prices = { A: 10, B: 20, C: 50, D: 100, E: 5 };
let kept = null;
let split = 1;
const app = createContext({
  state: { market: 'bist' }, actions: {}, document: { addEventListener() {} },
  saved: { get: () => kept }, finiteNumber: value => Number(value) || 0, localIsoDate: () => '2027-01-11',
  roundPieces: Math.floor,
  market: () => ({ quote: ticker => ticker in prices ? { name: ticker, price: prices[ticker], today: 0 } : null, split: () => split }),
});
runInContext(readFileSync(new URL('../mine.js', import.meta.url), 'utf8'), app);
const same = (value, expected) => assert.deepEqual(JSON.parse(JSON.stringify(value)), expected);
const own = (cash, items) => {
  kept = JSON.stringify({ cash, items: Object.fromEntries(Object.entries(items).map(([ticker, n]) => [ticker, { n, c: 8, d: '2026-12-14' }])) });
  return app.readMine();
};
const plan = (tickers, share = 1, size = tickers.length) => ({ size, share, items: tickers.map(ticker => ({ ticker, price: prices[ticker] })) });
const trades = (mine, model) => {
  const { sells, buys } = app.modelTrades(mine, model);
  return [...sells.map(row => [row.ticker, -row.count]), ...buys.map(row => [row.ticker, row.count])];
};

// 100 A and 50 B are worth 1000 each. C takes the place of B, A stays as it is.
same(trades(own(0, { A: 100, B: 50 }), plan(['A', 'C'])), [['B', -50], ['C', 20]]);
same(trades(own(0, { A: 100, C: 20 }), plan(['A', 'C'])), []);
// Money for the first list, in equal parts. BIST sells whole pieces.
same(trades(own(1010, {}), plan(['A', 'B', 'C', 'D'])), [['A', 25], ['B', 12], ['C', 5], ['D', 2]]);
// The model holds half in cash: 4000 in all, 2000 for stocks, 1000 of that for the new one.
same(trades(own(2000, { A: 100, B: 50 }), plan(['A', 'D'], 0.5)), [['B', -50], ['D', 10]]);
// All money is in stocks, so the sale only fills the cash.
same(trades(own(0, { A: 100, B: 50 }), plan(['A', 'D'], 0.5)), [['B', -50], ['D', 0]]);
// A place that a stop has emptied stays empty: the sold one is not shared out among the others.
same(trades(own(1000, { A: 100 }), plan(['A', 'C'], 1, 3)), [['C', 10]]);
// Without a price there is nothing to work out, and the sale is still named.
same(trades(own(0, { GONE: 7, A: 100 }), { size: 2, share: 1, items: [{ ticker: 'A', price: 10 }, { ticker: 'NEW', price: null }] }),
  [['GONE', -7], ['NEW', 0]]);

const mine = { cash: 1000, items: {} };
app.book(mine, 'A', 50, 10);
app.book(mine, 'A', 50, 20);
same(mine, { cash: 0, items: { A: { n: 100, c: 15, d: '2027-01-11' } } });
app.book(mine, 'A', -40, 30);
same(mine, { cash: 1200, items: { A: { n: 60, c: 15, d: '2027-01-11' } } });
app.book(mine, 'A', -60, 30);
same(mine, { cash: 3000, items: {} });

// One share became 2.5: more pieces, each cheaper, the same sum paid.
split = 2.5;
const [row] = own(0, { A: 101 }).rows;
same([row.count, row.cost], [252, 3.2]);
const later = JSON.parse(kept);
app.book(later, 'A', -100, 10);
same(later.items.A, { n: 152, c: 3.2, d: '2027-01-11' });

kept = 'broken';
same(app.readMine(), { cash: 0, rows: [] });
assert.equal(app.ownsAny(), false);
same(['1.250', '1.250,5', '12.5', '0.125', '12,5', ''].map(app.readNumber), [1250, 1250.5, 12.5, 0.125, 12.5, 0]);
console.log('Own portfolio checks passed.');
