import assert from 'node:assert/strict';
import { test } from 'node:test';
import { build, extendRecord, growth, realSplits } from './us-quotes.mjs';

const rules = { cost_bps: 15 };
const list = (...tickers) => tickers.map(t => ({ t }));

test('growth starts at 1 and keeps the last price on a day without one', () => {
  const days = new Map([['2026-12-22', 10], ['2026-12-24', 12], ['2026-12-29', 9]]);
  assert.deepEqual(growth(days, '2026-12-23', ['2026-12-23', '2026-12-24', '2026-12-28', '2026-12-29']), [1, 1.2, 1.2, 0.9]);
  assert.equal(growth(new Map([['2026-12-24', 12]]), '2026-12-23', ['2026-12-23']), null);
});

test('the first list is bought at the first close after its publication', () => {
  const data = { prices_to: '2026-12-23', published: '2026-12-24', holdings: list('A', 'B', 'GONE'), record: null, rules };
  const dates = ['2026-12-23', '2026-12-24', '2026-12-28', '2026-12-29'];
  const grown = { SPY: [1, 1.1, 1.2, 1.26], A: [1, 5, 2, 2.2], B: [1, 5, 4, 4] };
  assert.equal(extendRecord(data, dates.slice(0, 2), grown), null);
  assert.deepEqual(extendRecord(data, dates.slice(0, 3), grown).nav, { dates: ['2026-12-28'], own: [0.9985], bench: [1] });
  const { since, own, bench, nav } = extendRecord(data, dates, grown);
  assert.equal(since, '2026-12-28');
  assert.deepEqual(nav.dates, dates.slice(2));
  assert.equal(own, 0.0484); // 0.9985 * (1.1 + 1) / 2 - 1
  assert.equal(bench, 0.05);
});

const running = {
  prices_to: '2027-02-26', published: '2026-12-24', holdings: list('A', 'B'), rules,
  record: { since: '2026-12-28', own: 0.1, bench: 0.2, weights: { A: 0.75, B: 0.25 },
    nav: { dates: ['2026-12-28', '2027-02-26'], own: [0.9985, 1.1], bench: [1, 1.2] } },
};

test('a running record goes on with the weights it has', () => {
  const { nav, own, since } = extendRecord(running, ['2027-02-26', '2027-03-01'], { SPY: [1, 1.01], A: [1, 1.1], B: [1, 0.9] });
  assert.equal(since, '2026-12-28');
  assert.deepEqual(nav, { dates: ['2026-12-28', '2027-02-26', '2027-03-01'], own: [0.9985, 1.1, 1.155], bench: [1, 1.2, 1.212] });
  assert.equal(own, 0.155); // 1.1 * (0.75 * 1.1 + 0.25 * 0.9)
  assert.deepEqual(extendRecord(running, ['2027-02-26'], { SPY: [1], A: [1], B: [1] }).nav, running.record.nav);
});

test('a new list replaces the old one and pays for what is traded', () => {
  const data = { ...running, published: '2027-02-27', holdings: list('A', 'C') };
  const grown = { SPY: [1, 1, 1], A: [1, 1, 1.2], B: [1, 1, 9], C: [1, 2, 2.2] };
  // At the close of 1 March: A from 75% to 50%, B sold, C bought. Traded: 0.25 + 0.25 + 0.5 = 1.
  const { nav } = extendRecord(data, ['2027-02-26', '2027-03-01', '2027-03-02'], grown);
  assert.deepEqual(nav.own.slice(2), [1.0984, 1.2631]); // 1.1 * 0.9985, then * (1.2 + 1.1) / 2
});

test('only real splits count, and each of them once', () => {
  const event = (day, numerator, denominator) => ({ date: Date.parse(`${day}T14:30:00Z`) / 1000, numerator, denominator });
  assert.deepEqual(realSplits([event('2027-01-05', 8, 1), event('2027-01-06', 8, 1), event('2027-01-20', 1281, 1000), event('2027-02-01', 3, 2),
    event('2027-02-02', 1, 15)]), [['2027-01-05', 8], ['2027-02-01', 1.5], ['2027-02-02', 1 / 15]]);
});

test('build: prices, a stock that did not trade, nothing new, too few prices', async t => {
  const at = Date.parse('2026-12-24T18:00:00Z') / 1000;
  const closes = { SPY: [100, 101], A: [10, 11], B: [20, 20] };
  const prices = { SPY: 101, A: 11, B: 20 };
  let known = ['SPY', 'A', 'B'];
  let end = at;
  t.mock.method(globalThis, 'fetch', async url => {
    const { pathname, searchParams } = new URL(url);
    if (pathname.startsWith('/v8/')) {
      const adjclose = closes[pathname.split('/').at(-1)];
      return Response.json({ chart: { result: [{ meta: { regularMarketTime: at, regularMarketPrice: prices[pathname.split('/').at(-1)], currentTradingPeriod: { regular: { start: at - 12_600, end } } }, timestamp: [at - 86_400, at],
        events: { splits: { a: { date: at - 86_400, numerator: 3, denominator: 1 }, b: { date: at, numerator: 2, denominator: 1 } } }, indicators: { adjclose: [{ adjclose }] } }] } });
    }
    const result = searchParams.get('symbols').split(',').filter(symbol => known.includes(symbol)).map(symbol => ({
      symbol, response: [{ meta: { regularMarketPrice: prices[symbol], chartPreviousClose: closes[symbol][0], regularMarketTime: symbol === 'B' ? at - 86_400 : at } }],
    }));
    return Response.json({ spark: { result } });
  });
  const data = { prices_to: '2026-12-23', published: '2026-12-24', holdings: list('A'), record: null, rules, stocks: { rows: [['A'], ['B']] } };
  const answer = await build(data, null);
  assert.deepEqual(answer, {
    schema: 1, base: '2026-12-23', time: '2026-12-24T18:00:00.000Z', closed: true,
    quotes: { SPY: [101, 100], A: [11, 10], B: [20] },
    growth: { dates: ['2026-12-23', '2026-12-24'], lines: { SPY: [1, 1.01], A: [1, 1.1] } }, splits: { A: [['2026-12-24', 2]] }, record: null,
  });
  assert.equal(await build(data, answer), null);
  end = at + 60;
  assert.equal((await build(data, { ...answer, base: '2026-12-22' })).closed, false);
  closes.A = [10, null]; // Yahoo has no close yet, only the last trade.
  assert.deepEqual((await build(data, null)).growth.lines.A, [1, 1.1]);
  known = ['SPY'];
  await assert.rejects(build(data, null), /Only 1 of 3/);
});
