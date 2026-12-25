// Prices of the US stocks during the day, for the phone app.
// node us-quotes.mjs <folder with us.json>   writes us_quotes.json there, or nothing when no newer price exists.
//
// us.json is the last full run of the US tool. Its prices end at `prices_to`. This file carries them on:
//   closed  true when the prices are those of a close
//   quotes  price now and close of the day before, for each stock of us.json
//   growth  what one dollar became since `prices_to`, dividends included, for the holdings and SPY
//   splits  of the holdings after `prices_to`: { ticker: [[day, new shares for one old share]] }
//   record  the record of the published lists, by the rules of record() and simulate() in the US tool
import { readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const YAHOO = 'https://query1.finance.yahoo.com';
const newYorkDay = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/New_York' });
const dayOf = seconds => newYorkDay.format(seconds * 1000);
const round = (value, digits) => Number(value.toFixed(digits));

async function ask(path) {
  for (let turn = 0; ; turn += 1) {
    try {
      const response = await fetch(YAHOO + path, {
        headers: { 'user-agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(20_000),
      });
      if (response.status === 404) return null; // No such code any more.
      if (!response.ok) throw new Error(`HTTP ${response.status} for ${path}`);
      return await response.json();
    } catch (error) {
      if (turn === 3) throw error;
      await new Promise(done => setTimeout(done, 3_000 * 3 ** turn));
    }
  }
}

/** Run `work` on each item, a few at a time. */
async function each(items, work, atOnce = 5) {
  const waiting = [...items.entries()];
  const results = [];
  await Promise.all(Array.from({ length: atOnce }, async () => {
    for (let next = waiting.shift(); next; next = waiting.shift()) results[next[0]] = await work(next[1]);
  }));
  return results;
}

/** Yahoo also books spin-offs as splits, with ratios like 1.281, and can list a split twice. */
export function realSplits(events) {
  return events.map(({ date, numerator, denominator }) => [dayOf(date), numerator / denominator]).filter(([, ratio], i, all) => {
    const size = Math.max(ratio, 1 / ratio);
    const whole = Array.from({ length: 10 }, (_, n) => size * (n + 1)).some(value => Math.abs(value - Math.round(value)) < 1e-5);
    return size > 1.01 && whole && ratio !== all[i - 1]?.[1];
  });
}

/** Closes with dividends and splits worked in, by day, from a week before `base` until now. */
async function history(ticker, base) {
  const from = Date.parse(base) / 1000 - 7 * 86_400;
  const answer = await ask(`/v8/finance/chart/${encodeURIComponent(ticker)}?period1=${from}`
    + `&period2=${Math.ceil(Date.now() / 1000)}&interval=1d&events=div,splits`);
  const result = answer?.chart.result?.[0];
  if (!result?.timestamp) return null;
  const closes = result.indicators.adjclose[0].adjclose;
  const { regularMarketTime: time, regularMarketPrice: price, currentTradingPeriod: { regular } } = result.meta;
  const days = new Map(result.timestamp.map((time, i) => [dayOf(time), closes[i]]).filter(([, close]) => close > 0));
  // In the night after a session its close can be missing. The last trade of that day is the close.
  const newest = dayOf(result.timestamp.at(-1));
  if (!days.has(newest) && newest === dayOf(time)) days.set(newest, price);
  return {
    time,
    closed: time >= regular.end || time < regular.start,
    splits: realSplits(Object.values(result.events?.splits || {})).filter(([day]) => day > base),
    days,
  };
}

/** One dollar at the close of `base`, on each of `dates`. A day without a price keeps the one before it. */
export function growth(days, base, dates) {
  const until = day => [...days].filter(([date]) => date <= day).at(-1)?.[1];
  const start = until(base);
  return start ? dates.map(day => round(until(day) / start, 5)) : null;
}

/** The record after `prices_to`. The newest list is bought at the first close after the day of its publication. */
export function extendRecord({ prices_to: base, published, holdings, record, rules }, dates, grown) {
  const start = published >= base ? dates.find(day => day > published) : null;
  if (!record && !start) return null;
  const nav = record
    ? { dates: [...record.nav.dates], own: [...record.nav.own], bench: [...record.nav.bench] }
    : { dates: [], own: [], bench: [] };
  const fund = i => grown.SPY[i] * (record ? 1 + record.bench : 1 / grown.SPY[dates.indexOf(start)]);
  let from = 0; // The day on which the parts were last weighed.
  let parts = Object.entries(record?.weights || {}).map(([ticker, weight]) => [ticker, weight * (1 + record.own)]);
  dates.forEach((day, i) => {
    if (i === 0 || (!record && day < start)) return; // The full run already holds the day of `base`.
    const now = parts.map(([ticker, value]) => [ticker, value * (grown[ticker]?.[i] ?? 1) / (grown[ticker]?.[from] ?? 1)]);
    let worth = record || day > start ? now.reduce((sum, [, value]) => sum + value, 0) : 1;
    if (day === start) {
      const before = new Map(now.map(([ticker, value]) => [ticker, value / worth]));
      const next = holdings.map(item => item.t).filter(ticker => grown[ticker]);
      const traded = [...new Set([...before.keys(), ...next])]
        .reduce((sum, ticker) => sum + Math.abs((next.includes(ticker) ? 1 / next.length : 0) - (before.get(ticker) || 0)), 0);
      worth *= 1 - traded * rules.cost_bps / 1e4;
      parts = next.map(ticker => [ticker, worth / next.length]);
      from = i;
    }
    nav.dates.push(day);
    nav.own.push(round(worth, 4));
    nav.bench.push(round(fund(i), 4));
  });
  if (!nav.dates.length) return null;
  return { since: record?.since || start, own: round(nav.own.at(-1) - 1, 4), bench: round(nav.bench.at(-1) - 1, 4), nav };
}

export async function build(data, before) {
  const base = data.prices_to;
  const fund = await history('SPY', base);
  if (!fund) throw new Error('No prices for SPY.');
  const time = new Date(fund.time * 1000).toISOString();
  if (before?.base === base && before.time === time) return null;
  const dates = [base, ...[...fund.days.keys()].filter(day => day > base)];

  const held = [...new Set([...data.holdings.map(item => item.t), ...Object.keys(data.record?.weights || {})])];
  const lines = await each(held, ticker => history(ticker, base));
  const grown = { SPY: growth(fund.days, base, dates) };
  held.forEach((ticker, i) => {
    const line = lines[i] && growth(lines[i].days, base, dates);
    if (line) grown[ticker] = line;
  });

  const splits = Object.fromEntries(held.map((ticker, i) => [ticker, lines[i]?.splits]).filter(([, list]) => list?.length));

  const tickers = ['SPY', ...data.stocks.rows.map(row => row[0])];
  const batches = Array.from({ length: Math.ceil(tickers.length / 20) }, (_, i) => tickers.slice(i * 20, i * 20 + 20));
  const quotes = {};
  for (const answer of await each(batches, batch => ask(`/v7/finance/spark?symbols=${batch.map(encodeURIComponent).join(',')}&range=1d&interval=1d`))) {
    for (const { symbol, response } of answer?.spark.result || []) {
      const { regularMarketPrice: price, regularMarketTime: at, chartPreviousClose: last } = response[0].meta;
      if (!(price > 0) || dayOf(at) < base) continue;
      // A stock that did not trade today keeps its price and shows no change.
      quotes[symbol] = dayOf(at) === dates.at(-1) && last > 0 ? [round(price, 4), round(last, 4)] : [round(price, 4)];
    }
  }
  if (Object.keys(quotes).length < tickers.length * 0.8) {
    throw new Error(`Only ${Object.keys(quotes).length} of ${tickers.length} prices came.`);
  }
  return { schema: 1, base, time, closed: fund.closed, quotes, growth: { dates, lines: grown }, splits,
    record: extendRecord(data, dates, grown) };
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const folder = process.argv[2] || '.';
  const read = async name => JSON.parse(await readFile(`${folder}/${name}`, 'utf8'));
  const answer = await build(await read('us.json'), await read('us_quotes.json').catch(() => null));
  if (answer) await writeFile(`${folder}/us_quotes.json`, JSON.stringify(answer));
  console.log(answer ? `${Object.keys(answer.quotes).length} prices of ${answer.time}` : 'No newer price.');
}
