// Exercise the real app helpers without launching a browser or using personal data.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInContext, runInNewContext } from 'node:vm';

const source = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
const app = {
  window: { location: { hostname: 'localhost', hash: '' }, addEventListener() {} },
  navigator: {},
  PortfolioCosts: { normalizeSettings: () => ({}) },
};
runInNewContext(source, app);
assert.equal(app.daysBetweenIsoDates('2026-12-14', '2026-12-13'), -1);
assert.equal(app.daysBetweenIsoDates('2026-12-13', '2026-12-14'), 1);
assert.equal(app.daysBetweenIsoDates('2026-12-13', null), null);
assert.equal(app.searchKey('İş Girişim'), 'IS GIRISIM');
assert.equal(app.searchKey('Koç Holding'), 'KOC HOLDING');
assert.equal(app.usableQuote('invalid', null), false);
assert.equal(app.usableQuote(new Date(Date.now() + 60000).toISOString(), null), false);
assert.equal(app.usableQuote(new Date(Date.now() - 8 * 86400000).toISOString(), null), false);
const now = new Date().toISOString();
assert.equal(app.usableQuote(now, '2099-01-01'), false);
assert.equal(app.usableQuote(now, '2000-01-01'), true);
const boundary = new Date('2026-12-14T02:00:00Z');
assert.equal((app.marketIsoDate || app.localIsoDate)(boundary), '2026-12-14');
app.getSnapshotMetadata = () => ({snapshot_date: '2026-12-11'});
app.getMarketWidePriceDate = () => '2026-12-11';
app.queryAll = () => [{selection_date: '2026-10-19', cycle_ref_date: '2026-12-14'}];
assert.equal(app.getPriceDataState().portfolioDate, '2026-12-14');
assert.equal(app.getPriceDataState().stockPriceDate, '2026-12-11');

// The evening snapshot of 24 December had the stocks of that day, but the index only until the day before.
const day = app.localIsoDate(new Date(Date.now() - 3 * 3600_000));
const at = `${day}T12:00:00+03:00`;
const written = [];
app.queryOne = () => ({ date: '2026-12-23' });
app.getPriceDataState = () => ({ stockPriceDate: day });
app.rerenderLivePriceConsumers = () => {};
Object.assign(app.window, { snapshotPrices: {}, livePrices: {} });
app.write = (sql, values) => written.push(values);
runInContext('dbInstance = { run: write }', app);
app.usableQuote = time => Number.isFinite(Date.parse(time));
app.fillIndexClose({ price: 11094.44, quote_time: at });
assert.equal(JSON.stringify(written), JSON.stringify([{ ':day': day, ':price': 11094.44 }]));
assert.equal(app.window.snapshotPrices.XU100, 11094.44);
app.fillIndexClose({ price: 1, quote_time: '2026-12-23T18:10:00+03:00' }); // a quote of another day
app.fillIndexClose(undefined);
app.queryOne = () => ({ date: day }); // nothing is missing
app.fillIndexClose({ price: 1, quote_time: at });
assert.equal(written.length, 1);
console.log('Market data and search checks passed.');
