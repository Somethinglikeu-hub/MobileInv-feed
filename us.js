/**
 * US market: data and screens. A full run of the US picker writes us.json and us_prices.json to the branch us-data.
 * During the day a job adds us_quotes.json with the newest prices.
 */

const US_DATA = 'https://raw.githubusercontent.com/Somethinglikeu-hub/MobileInv-feed/us-data';

const us = { status: 'idle', data: null, quotes: null, now: null, record: null, askedQuotes: 0,
  stocks: [], find: new Map(), prices: null, askedPrices: false };

const US_SECTORS = {
  'Agriculture': 'Tarım', 'Mining & Energy': 'Enerji ve maden', 'Construction': 'İnşaat',
  'Consumer & Chemicals': 'Tüketim ve kimya', 'Pharma': 'İlaç', 'Industrial': 'Sanayi',
  'Tech Hardware': 'Teknoloji donanımı', 'Transport Equipment': 'Taşıt üretimi',
  'Instruments & Medical': 'Ölçüm ve tıbbi cihaz', 'Transport': 'Taşımacılık', 'Telecom & Media': 'Telekom ve medya',
  'Utilities': 'Elektrik, su, gaz', 'Wholesale': 'Toptan ticaret', 'Retail': 'Perakende', 'Financial': 'Finans',
  'Services': 'Hizmet', 'Software & IT': 'Yazılım',
};
const US_FLAGS = {
  'bankruptcy': 'İflas başvurusu yaptı', 'debt called early': 'Borcunun erken ödenmesi istendi',
  'listing notice': 'Borsadan uyarı aldı', 'auditor changed': 'Denetçisini değiştirdi',
  'past financials withdrawn': 'Eski mali tablolarını geri çekti', 'late annual report': 'Yıllık raporu gecikti',
  'late quarterly report': 'Üç aylık raporu gecikti', 'tender offer': 'Satın alma teklifi aldı',
  'merger vote': 'Birleşme oylaması var', 'no SEC record': 'SEC kaydı bulunamadı', 'no prices any more': 'Artık fiyatı gelmiyor',
};
const US_FUNDS = [
  ['SPY', 'S&P 500 fonu'], ['RSP', 'S&P 500, eşit paylı fon'], ['IWM', 'Küçük şirket fonu'],
  ['FACTOR_MIX', 'Üç hazır faktör fonu'], ['UNIVERSE_EW', 'Aynı 1000 şirketin hepsi'], ['BIL', 'Kısa vadeli hazine bonosu'],
];

/** Text in us.json: "auditor changed (2026-03-20); listing notice (2026-01-07)" */
function usFlags(text) {
  return String(text || '').split('; ').filter(Boolean).map(item => {
    const [, name, day] = /^(.*?)(?: \((\d{4}-\d{2}-\d{2})\))?$/.exec(item);
    return `${US_FLAGS[name] || name}${day ? `, ${fullDay(day)}` : ''}`;
  });
}

/** Claude's reading of the list is about one day. A warning that came later must not hide behind it. */
function usUnread(item) {
  const note = us.data.review?.notes[item.t];
  return !note || item.flags.split('; ').some(text => !(/\((.+)\)$/.exec(text)?.[1] <= note.reviewed));
}

const usDay = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' });

async function loadUs() {
  if (us.status !== 'missing') us.status = us.data ? 'ready' : 'loading';
  try {
    const response = await fetch(`${US_DATA}/us.json`, { cache: 'no-cache' });
    if (response.status === 404) { us.status = 'missing'; return; }
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();
    if (data.schema !== 1 || !data.holdings?.length || !data.stocks?.rows?.length) throw new Error('unknown layout');
    if (us.data && us.data.prices_to !== data.prices_to) us.prices = null;
    us.data = data;
    us.status = 'ready';
    joinUs();
  } catch (error) {
    console.warn('[US] Data unavailable:', error);
    us.status = us.data ? 'ready' : 'failed';
  }
}

/** The full run with the newest prices on top, if they belong to it. */
function joinUs() {
  const { data, quotes } = us;
  us.now = quotes?.base === data.prices_to ? quotes : null;
  us.record = us.now?.record || data.record;
  const held = new Map(data.holdings.map(item => [item.t, item]));
  us.stocks = data.stocks.rows.map(row => {
    const stock = Object.fromEntries(data.stocks.cols.map((name, i) => [name, row[i]]));
    const item = held.get(stock.t);
    const [price, last] = us.now?.quotes[stock.t] || [];
    return {
      ...stock, ...item, ...(item && us.now && usGain(item, us.now.growth)),
      ...(price && { price, today: last ? price / last - 1 : 0 }),
      read: data.review?.notes[stock.t], key: searchKey(`${stock.t} ${stock.name}`),
    };
  });
  us.find = new Map(us.stocks.map(stock => [stock.t, stock]));
}

/** Gain of a holding until now. The stocks of a new list are bought after the full run, at the close of the trade day. */
function usGain({ t, since, ret }, { dates, lines }) {
  const line = lines[t];
  const bought = dates.findIndex(day => day >= us.data.trade);
  if (!line || !since && bought < 0) return {};
  return since ? { ret: (1 + ret) * line.at(-1) - 1 } : { since: dates[bought], ret: line.at(-1) / line[bought] - 1 };
}

async function loadUsQuotes() {
  us.askedQuotes = Date.now();
  try {
    const response = await fetch(`${US_DATA}/us_quotes.json`, { cache: 'no-cache', signal: AbortSignal.timeout(10_000) });
    if (!response.ok) return; // The job has not run yet.
    const quotes = await response.json();
    if (quotes.schema !== 1 || quotes.base === us.quotes?.base && quotes.time === us.quotes.time) return;
    us.quotes = quotes;
    if (!us.data) return; // us.json is still on its way and joins them.
    if (quotes.base > us.data.prices_to) await loadUs();
    else joinUs();
    if (state.market === 'us') rerenderLivePriceConsumers();
  } catch (error) {
    console.warn('[US] Newest prices unavailable:', error);
  }
}

/** The job runs every half hour, so a look every four minutes is enough. */
function askUsQuotes() {
  if (!us.data || state.market !== 'us' || document.hidden || Date.now() - us.askedQuotes < 240_000) return;
  loadUsQuotes();
}
setInterval(askUsQuotes, 60_000);
document.addEventListener('visibilitychange', askUsQuotes);

/** Bugün, or the day of the newest price. */
function usDayWord() {
  const day = usDay.format(Date.parse(us.now.time));
  return day === usDay.format(Date.now()) ? 'Bugün' : longDay(day);
}

function usFreshness(word = 'fiyatları') {
  if (!us.now) return `${longDay(us.data.prices_to)} kapanışı`;
  const { time, closed } = us.now;
  if (closed) return `${longDay(usDay.format(Date.parse(time)))} kapanışı`;
  const day = localIsoDate(new Date(time));
  return `${day === localIsoDate() ? '' : `${shortDay(day)} `}${clock(time)} ${word}`;
}

/** Chart prices are a separate, larger file, so the first stock that is opened asks for them. */
async function loadUsPrices() {
  if (us.askedPrices) return;
  us.askedPrices = true;
  try {
    const response = await fetch(`${US_DATA}/us_prices.json`, { cache: 'no-cache' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    us.prices = await response.json();
  } catch (error) {
    console.warn('[US] Chart prices unavailable:', error);
    us.prices = { failed: true };
    us.askedPrices = false;
  }
  if (sheet.render && state.market === 'us') paintSheet();
}

function usSeries(ticker) {
  const { day, week } = us.prices;
  const lines = day?.close[ticker] ? day : week;
  const series = (lines?.close[ticker] || []).map((close, i) => ({ date: lines.dates[i], close })).filter(row => row.close != null);
  const last = series.at(-1);
  const line = us.now?.growth.lines[ticker];
  if (!line || last?.date !== us.now.base) return series;
  return [...series, ...line.slice(1).map((grown, i) => ({ date: us.now.growth.dates[i + 1], close: last.close * grown }))];
}

const usHoldings = () => us.data.holdings.map(item => us.find.get(item.t));

// --- Portföy ---

function usToday({ left, done }) {
  const { trade, sold, holdings, next_signal: signal, next_trade: next } = us.data;
  const today = usDay.format(Date.now());
  const ahead = daysBetweenIsoDates(today, trade);
  if (done) return ['Bugünün işlemleri tamam', `Sıradaki liste ${weekDay(signal)} kapanışından sonra.`, next];
  if (ahead >= 0) {
    return [ahead === 0 ? 'Bugün işlem günü' : 'Yeni liste hazır',
      `${weekDay(trade)}: ${sold.length} satış, ${holdings.filter(item => item.action === 'BUY').length} alım.`, ahead > 0 && trade];
  }
  if (left) return [`${left} işlem kaldı`, `${longDay(trade)} yenilemesinden. Yaptıklarını aşağıda işaretle.`];
  if (today > signal) return ['Yeni liste bekleniyor', `İşlem günü ${weekDay(next)}. Liste yayınlanınca burada görünür.`, today < next && next];
  return ['Bugün işlem yok', `Liste ${weekDay(signal)} kapanışından sonra yenilenecek, ${daysBetweenIsoDates(today, signal)}\u00a0gün var.`, next];
}

function usHolding(stock) {
  return html`<li><button class="holding" data-do="stock" data-ticker="${stock.t}">
    <span class="pair"><span><b>${stock.t}</b>${stock.read && stock.read.verdict !== 'keep' && html` <em class="held">uyarı</em>`} <small>${stock.name}</small></span><b>${money(stock.price)}</b></span>
    <span class="pair"><small>${us.now ? html`${usDayWord()} ${move(stock.today)}` : html`1 ayda ${move(stock.m1)}`}</small>
      <small>${stock.since ? html`Girişten beri ${move(stock.ret)}` : 'Alınacak'}</small></span>
    ${rankScale(stock.rank, us.data.rules.hold_rank)}
  </button></li>`;
}

function usTickers(items) {
  return items.length ? items.map((item, i) => html`${i > 0 && ', '}${us.find.has(item.t)
    ? html`<button class="link" data-do="stock" data-ticker="${item.t}">${item.t}</button>` : item.t}`) : 'yok';
}

/** The list against the fund: the last trading day and since its publication. */
function usStanding(holdings) {
  const { now, record } = us;
  const nav = record?.nav.own.length > 1 && record.nav;
  const step = values => values.at(-1) / values.at(-2) - 1;
  const [price, last] = now?.quotes.SPY || [];
  const today = nav ? step(nav.own) : holdings.reduce((sum, item) => sum + (item.today || 0), 0) / holdings.length;
  return html`${(now || record) && html`<p class="columns"><span></span><span>Liste</span><span>S&amp;P&nbsp;500</span></p>
    <ul class="table">
      ${now && html`<li><span>${usDayWord()}</span>${move(today)}${move(nav ? step(nav.bench) : price / last - 1)}</li>`}
      ${record && html`<li><span>${sinceDay(record.since)}</span>${move(record.own)}${move(record.bench)}</li>`}
    </ul>`}
    ${!record && html`<p>Yayınlanan listenin karnesi ilk işlem gününün kapanışıyla başlar.</p>`}`;
}

function usReading(holdings) {
  const { day, notes } = us.data.review;
  const [struck, warned] = ['strike', 'warn'].map(verdict => holdings.filter(item => item.read?.verdict === verdict));
  return html`<section class="panel"><h2>Claude listeyi okudu</h2>
    <p>${longDay(day)} günü ${holdings.length} şirketin rakamlarına ve haberlerine baktı.
      ${struck.length ? html`Listeden çıkarılmalı dedikleri: ${usTickers(struck)}.` : 'Listeden çıkarılması gereken şirket görmedi.'}
      ${warned.length > 0 && `${warned.length} şirkette uyarısı var.`}</p>
    <ul class="plain-list">${notes['*'] && html`<li>${notes['*'].note}</li>`}
      ${[...struck, ...warned].map(item => html`<li>${usTickers([item])} ${item.read.note}</li>`)}</ul>
    <p class="hint">Bu bir yorum, yanılabilir. Model buna göre alıp satmaz. Her hissenin notu kendi sayfasında.</p></section>`;
}

function usPortfolio() {
  const { trade, next_trade: next, prices_to: day, rules, sold, test } = us.data;
  const today = usDay.format(Date.now());
  const holdings = usHoldings().sort((a, b) => (a.rank || 9999) - (b.rank || 9999));
  const [bought, kept] = [holdings.filter(item => item.action === 'BUY'), holdings.filter(item => item.action !== 'BUY')];
  const flagged = holdings.filter(item => item.flags && usUnread(item));
  const falling = holdings.filter(item => !item.rank || item.rank > rules.hold_rank);
  const trades = openTrades(trade, today,
    sold.map(item => ({ id: item.t, ticker: item.t, words: item.name, side: '' })),
    bought.map(item => ({ id: item.t, ticker: item.t, words: item.name, side: buySide(item.t, item.price) })));
  const [title, words, remember] = usToday(trades);
  const fund = test.vs.SPY;
  return html`
    <header class="today">
      <h1>${title}</h1>
      <p>${words} ${remember && calendarLink(remember, 'ABD işlem günü', '0930', '1000', 'America/New_York')}</p>
      ${trade <= today && ruler(trade, next, today)}
    </header>
    <button class="notice" data-do="tab" data-tab="sonuclar">${icon('alert')}<span><b>Bu listenin bir fondan iyi olduğu kanıtlanmadı.</b>
      ${num(fund.years, 1)} yıllık denemede yılda ${pct(fund.own_cagr)}, S&amp;P&nbsp;500 fonu ${pct(fund.bench_cagr)}.</span></button>
    ${trades.panel}

    <section class="panel">
      ${sideSwitch()}
      ${showsMine() ? mineHoldings(trades) : html`<h2>${holdings.length} hisse, eşit paylı</h2>
      ${usStanding(holdings)}
      ${falling.length > 0 && html`<p>${falling.map(item => item.t).join(', ')} ilk ${rules.hold_rank} dışında. Yenileme günü de öyleyse satılacak.</p>`}
      ${!trades.panel && html`<div class="buttons"><button class="button strong" data-do="budget">Paramı dağıt</button></div>`}
      <p class="gauge-key" aria-hidden="true"><span class="k-now">${longDay(day)} sırası</span><span class="k-end">satış sınırı, ${rules.hold_rank}</span></p>
      <ul class="rows">${holdings.map(usHolding)}</ul>`}
    </section>

    ${us.data.review && usReading(holdings)}
    ${flagged.length > 0 && html`<section class="panel"><h2>Şirket bildirimlerinde dikkat</h2>
      <ul class="plain-list">${flagged.map(item => html`<li><button class="link" data-do="stock" data-ticker="${item.t}">${item.t}</button> ${usFlags(item.flags).join('. ')}.</li>`)}</ul>
      <p class="hint">Son bir yılın SEC bildirimlerinden. Okuman için bir işaret, model bunlara göre satmaz.</p></section>`}

    ${!trades.panel && html`<section class="panel"><h2>${longDay(trade)} yenilemesi</h2>
      ${facts([['Giren', usTickers(bought)], ['Çıkan', usTickers(sold)], ['Kalan', usTickers(kept)]])}</section>`}`;
}

// --- Hisseler ---

/** What stands under a price in the list. */
function usChange() {
  return { y1: ['1 yılda', 'y1'], m1: ['1 ayda', 'm1'] }[lists.us.sort]
    || (us.now ? [usDayWord().toLocaleLowerCase('tr-TR'), 'today'] : ['1 ayda', 'm1']);
}

function usList() {
  const watched = saved.list(MARKETS.us.watchKey);
  const { hold_rank: limit } = us.data.rules;
  return listScreen({
    columns: ['Sıra', `Fiyat, ${usChange()[0]}`],
    views: [
      ['ilk50', `İlk ${limit}`, us.stocks.filter(item => item.rank && item.rank <= limit).length],
      ['takip', 'Takip', us.stocks.filter(item => watched.has(item.t)).length],
      ['hepsi', 'Tümü', us.stocks.length],
    ],
    sectors: [...new Set(us.stocks.map(item => item.sector))].map(id => [id, US_SECTORS[id] || id]).sort((a, b) => a[1].localeCompare(b[1], 'tr')),
    sorts: [['sira', 'Model sırası'], us.now && ['today', 'Günün değişimi'], ['m1', '1 aylık değişim'], ['y1', '1 yıllık değişim'], ['deger', 'Piyasa değeri'], ['ad', 'Kod']].filter(Boolean),
    hint: {
      ilk50: `En iyi 25’i alınır, eldekiler ilk ${limit} içinde kaldıkça tutulur. Aynı sektörden en çok ${us.data.rules.sector_max}.`,
      takip: 'Bir hisseyi açıp yıldıza basınca buraya eklenir.',
      hepsi: 'Finans dışındaki en büyük 1000 şirket.',
    }[lists.us.view],
  });
}

function usFilter({ view, sector, sort, query }) {
  const start = searchKey(query).trim();
  // A search looks at all stocks. Codes that start with the typed text come first.
  if (start) return us.stocks.filter(item => matches(item.key, query)).sort((a, b) => b.key.startsWith(start) - a.key.startsWith(start));
  const watched = saved.list(MARKETS.us.watchKey);
  const limit = us.data.rules.hold_rank;
  const rows = us.stocks.filter(item => (view === 'hepsi' || (view === 'takip' ? watched.has(item.t) : item.rank && item.rank <= limit))
    && (!sector || item.sector === sector));
  const by = { today: 'today', m1: 'm1', y1: 'y1', deger: 'mcap' }[sort];
  if (by) rows.sort((a, b) => (b[by] ?? -9) - (a[by] ?? -9));
  if (sort === 'ad') rows.sort((a, b) => a.t.localeCompare(b.t));
  return rows;
}

function usRow(item) {
  return html`<li><button class="stock" data-do="stock" data-ticker="${item.t}">
    <span class="score ${item.rank ? '' : 'off'}">${num(item.rank)}</span>
    <span class="who"><b>${item.t}${item.action && html` <em class="held">portföyde</em>`}</b><small>${item.name}</small></span>
    <span class="figures"><b>${money(item.price)}</b><small>${move(item[usChange()[1]])}</small></span>
  </button></li>`;
}

// --- One stock ---

function usStock(ticker) {
  const item = us.find.get(ticker);
  if (!us.prices) loadUsPrices();
  const { rules, prices_to: day } = us.data;
  const flags = usFlags(item.flags);
  return {
    title: ticker,
    note: item.name,
    watch: ticker,
    body: html`
      <div class="price"><b>${money(item.price)}</b> ${item.today != null && html`<span>${move(item.today, 2)} ${usDayWord() === 'Bugün' && 'bugün'}</span>`}
        <small>${usFreshness('fiyatı')}</small></div>
      <section class="panel stand">
        <h3>${item.action ? item.since ? html`Portföyde, ${move(item.ret)}` : 'Alınacak' : 'Portföyde değil'}</h3>
        <p>${item.action && item.since && `Model hesabında ${longDay(item.since)} kapanışında girdi. `}${item.rank
          ? `${longDay(day)} kapanışına göre ${num(item.rank)}. sırada. ${item.action ? `İlk ${rules.hold_rank} dışına çıkarsa bir sonraki yenilemede satılır.` : `Alınmak için ilk ${rules.size} civarına girmesi gerekir.`}`
          : 'Artık sıralamada değil, bir sonraki yenilemede satılır.'}</p>
        ${rankScale(item.rank, rules.hold_rank)}
      </section>
      ${mineOne(ticker)}
      ${item.read && html`<section class="panel"><h3>Claude’un notu</h3>
        <p>${item.read.note}</p>
        <p class="hint">${longDay(item.read.reviewed)} tarihli yorum, yanılabilir. Kaynak: <a href="${item.read.source}" target="_blank" rel="noopener noreferrer">${new URL(item.read.source).hostname.replace('www.', '')}</a></p></section>`}
      <section class="panel">${!us.prices ? html`<p class="empty">Grafik yükleniyor</p>`
        : us.prices.failed ? html`<p class="empty">Grafik için bağlantı gerekiyor.</p>`
          : priceChart(usSeries(ticker), { mark: item.since, note: `Temettü dahil.${item.since ? ' Nokta, modelin girdiği gün.' : us.now ? ` ${longDay(day)} kapanışına kadar.` : ''}` })}</section>
      ${flags.length > 0 && html`<section class="panel"><h3>Şirket bildirimlerinde dikkat</h3>
        <ul class="plain-list">${flags.map(text => html`<li>${text}</li>`)}</ul></section>`}
      ${item.score != null && html`<section class="panel"><h3>Puanı ${num(item.score)} / 100</h3>
        <p class="hint">80, 1000 şirketin yüzde sekseninden iyi demek. Üçü eşit ağırlıkta.</p>
        <ul class="bars">${bar('Ucuzluk', item.value, 'Kârına ve nakit akışına göre fiyatı')}${bar('Kalite', item.quality, 'Varlıklarına göre kârı')}${bar('Fiyat gücü', item.mom, 'Son bir ay hariç geçen yılın getirisi')}</ul></section>`}
      <section class="panel"><h3>Şirket</h3>${facts([
        ['Sektör', US_SECTORS[item.sector] || item.sector],
        item.mcap && ['Piyasa değeri', bigMoney(item.mcap * 1e6)],
        ['Son 1 ay', move(item.m1)], ['Son 3 ay', move(item.m3)], ['Son 1 yıl', move(item.y1)],
      ])}${us.now && html`<p class="hint">${longDay(day)} kapanışına göre.</p>`}</section>
      <p class="links"><a href="https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&amp;CIK=${encodeURIComponent(ticker)}&amp;type=10-&amp;owner=exclude" target="_blank" rel="noopener noreferrer">SEC raporları</a>
        <a href="https://tr.tradingview.com/symbols/${encodeURIComponent(ticker)}/" target="_blank" rel="noopener noreferrer">TradingView’de aç</a></p>`,
  };
}

// --- Sonuçlar ---

function usResults() {
  const { test, published } = us.data;
  const { record } = us;
  const fund = test.vs.SPY;
  const gap = fund.own_cagr - fund.bench_cagr;
  const dates = test.months.map(month => `${month}-28`);
  const years = [...new Set(test.months.map(month => month.slice(0, 4)))].map(year => {
    const last = test.months.findLastIndex(month => month.startsWith(year));
    const first = test.months.findIndex(month => month.startsWith(year));
    const base = values => first ? values[first - 1] : 1;
    return [year, test.own[last] / base(test.own) - 1, test.spy[last] / base(test.spy) - 1];
  }).reverse();
  const funds = US_FUNDS.filter(([id]) => test.vs[id]).map(([id, name]) => [name, test.vs[id]]);
  const reach = Math.max(...funds.flatMap(([, item]) => [Math.abs(item.lo), Math.abs(item.hi)]));
  const at = v => `${((v / reach + 1) * 50).toFixed(1)}%`;
  return html`
    <header class="today">
      <h1>${gap < 0 ? 'Fonun gerisinde kaldı' : fund.lo > 0 ? 'Fonu geçti' : 'Fonla arasında kanıtlı fark yok'}</h1>
      <p>${num(fund.years, 1)} yıllık denemede bu kurallar yılda ${pct(fund.own_cagr)}, S&amp;P&nbsp;500 fonu ${pct(fund.bench_cagr)} kazandırdı.</p>
    </header>

    <section class="panel"><h2>Yayınlanan listelerin karnesi</h2>
      ${record?.nav?.dates.length > 4 ? chart('us-record', {
        label: `Listeler ${pct(record.own, 1, true)}, S&P 500 fonu ${pct(record.bench, 1, true)}`,
        dates: record.nav.dates,
        series: [{ values: record.nav.own.map(v => v - 1), tone: 'own' }, { values: record.nav.bench.map(v => v - 1), tone: 'other' }],
        format: (v, digits) => pct(v, Math.max(0, digits - 2)),
        read: i => legend([['Listeler', move(record.nav.own.at(i ?? -1) - 1), 'own'], ['S&P 500 fonu', move(record.nav.bench.at(i ?? -1) - 1), 'other']]),
      }) : record ? html`<p>${sinceDay(record.since)} listeler ${move(record.own)}, S&amp;P&nbsp;500 fonu ${move(record.bench)}.</p>`
        : html`<p>İlk liste ${published ? fullDay(published) : ''} günü yayınlandı. Karne bir sonraki işlem gününün kapanışıyla başlar.</p>`}
      <p class="hint">Sonradan değiştirilemeyen tek kanıt bu: her liste yayınlandığı gün tarihiyle kaydedilir.</p>
    </section>

    <section class="panel"><h2>1 dolar ne oldu?</h2>
      ${chart('us-test', {
        label: `2012’den beri 1 dolar kurallarla ${num(test.own.at(-1), 1)}, S&P 500 fonuyla ${num(test.spy.at(-1), 1)} dolar oldu`,
        dates, log: true, height: 240, format: v => `$${num(v)}`,
        series: [{ values: test.own, tone: 'own' }, { values: test.spy, tone: 'other' }],
        read: i => legend([['Kurallar', `$${num(test.own.at(i ?? -1), 2)}`, 'own'], ['S&P 500 fonu', `$${num(test.spy.at(i ?? -1), 2)}`, 'other']]),
        when: i => `${MONTHS[Number(test.months[i].slice(5)) - 1]} ${test.months[i].slice(0, 4)}`,
      })}
      ${facts([
        ['Yolda en derin düşüş', move(test.stats.maxdd, 0), `fon ${pct(fund.bench_maxdd, 0)}`],
        ['Al-sat maliyeti binde 5 olsaydı', `yılda ${pct(test.cost_cagr['50'])}`],
      ])}
      <p class="hint">Gerçek işlem değil: kurallar eski raporlara ve fiyatlara uygulandı. İflas eden veya satın alınan şirketlerin çoğu veride yok, bu da sonucu olduğundan iyi gösterir. Vergi ve kur dahil değil.</p>
    </section>

    <section class="panel"><h2>Başka ne alınabilirdi?</h2>
      <p>Nokta yıllık fark, çubuk olası aralığı. Çubuk ortadaki çizgiyi kesiyorsa fark şans olabilir. Çizginin sağı kuralların lehine.</p>
      <ul class="ranges-list">${funds.map(([name, item]) => html`<li><span>${name}</span>${move(item.excess)}
        <span class="interval" role="img" aria-label="${pct(item.lo, 0, true)} ile ${pct(item.hi, 0, true)} arası"><i style="left:${at(item.lo)};right:${`${(100 - parseFloat(at(item.hi))).toFixed(1)}%`}"></i><b style="left:${at(item.excess)}"></b></span></li>`)}</ul>
    </section>

    <section class="panel"><h2>Yıl yıl</h2>
      <p class="columns"><span>Yıl</span><span>Kurallar</span><span>S&amp;P&nbsp;500</span></p>
      <ul class="table">${years.map(([year, own, spy]) => html`<li><span>${year}</span>${move(own, 0)}${move(spy, 0)}</li>`)}</ul>
    </section>`;
}

// --- Bilgi ---

function usInfo() {
  const { rules, prices_to: prices, signal, published, generated, next_signal: next, next_trade: trade } = us.data;
  return html`
    <header class="today"><h1>Nasıl kullanılır?</h1></header>
    <section class="panel"><ol class="how">
      <li><b>Üç ayda bir işlem yap.</b> Liste Şubat, Mayıs, Ağustos ve Kasım’ın son işlem günü kapanışından sonra yenilenir, ertesi işlem günü alınıp satılır.</li>
      <li><b>Parayı ${rules.size} hisseye eşit böl.</b> “Paramı dağıt” her birine düşen adedi hesaplar.</li>
      <li><b>Aldıklarını “Benim” tarafına yaz.</b> Uygulama her yenilemede senin adetlerine göre neyi satıp neyi alacağını söyler. Yazdıkların bu cihazda kalır.</li>
      <li><b>Arada bir şey yapma.</b> Zarar-kes veya hedef yok. Hisse, yenileme günü ilk ${rules.hold_rank} içindeyse kalır.</li>
      <li><b>Notları ve uyarıları oku.</b> Claude her yeni listede hesabın göremediği şeyleri yazar. Model onlara göre alıp satmaz, karar senin.</li>
    </ol></section>
    <section class="panel"><h2>Model nasıl seçiyor?</h2>${facts([
      ['Baktığı şirketler', `finans dışındaki en büyük ${num(rules.universe)}`],
      ['Portföy', `${rules.size} hisse, eşit pay`],
      ['Aynı sektörden', `en çok ${rules.sector_max}`],
      ['En düşük fiyat', `$${num(rules.min_price)}`],
      ['Bakılan şeyler', 'ucuzluk, kalite, fiyat gücü'],
    ])}</section>
    <section class="panel"><h2>Veri</h2>${facts([
      ['Fiyatlar', usFreshness()], ['Sıralama', `${fullDay(prices)} kapanışı`], ['Son liste', fullDay(signal)], published && ['Listenin yayını', fullDay(published)],
      ['Dosyanın tarihi', fullDay(generated)], ['Sıradaki liste', fullDay(next)], ['Sıradaki işlem günü', fullDay(trade)],
    ])}<p class="hint">Mali veriler şirketlerin SEC’e verdiği raporlardan, fiyatlar Yahoo Finance’ten. New York açıkken fiyatlar yarım saatte bir yenilenir.</p></section>
    <section class="panel"><h2>Ayarlar</h2>${themeSetting()}</section>
    ${disclaimer()}`;
}

function usWaiting() {
  if (us.status === 'missing') {
    return html`<div class="blank"><h1>ABD verisi henüz yayınlanmadı</h1><p>Yayınlandığında bu sayfa kendiliğinden dolar. BIST tarafı çalışmaya devam ediyor.</p></div>`;
  }
  if (us.status === 'failed') {
    return html`<div class="blank"><h1>ABD verisi alınamadı</h1><p>Bağlantını kontrol edip yeniden dene.</p><button class="button strong" data-do="refresh">Yeniden dene</button></div>`;
  }
  return html`<div class="blank"><p>ABD verisi yükleniyor</p></div>`;
}

MARKETS.us = {
  watchKey: 'bp_watch_us_v1',
  ready: () => Boolean(us.data),
  waiting: usWaiting,
  open() {
    if (us.data || us.status === 'loading') return askUsQuotes();
    loadUs().then(renderPage);
    loadUsQuotes();
  },
  freshness: usFreshness,
  screens: { portfoy: usPortfolio, hisseler: usList, sonuclar: usResults, bilgi: usInfo },
  sheets: {},
  fractional: true,
  dayWord: () => us.now ? usDayWord() : longDay(us.data.prices_to),
  quote(ticker) {
    const item = us.find.get(ticker);
    return item && { name: item.name, price: item.price, today: item.today };
  },
  /** Shares today for one share on that day. */
  split(ticker, day) {
    return [...us.data.splits?.[ticker] || [], ...us.now?.splits?.[ticker] || []].reduce((all, [on, ratio]) => on > day ? all * ratio : all, 1);
  },
  stock: usStock,
  filter: usFilter,
  row: usRow,
  async refresh() {
    const before = us.data?.generated;
    toast('Bakılıyor');
    // Offline the service worker answers with the copy it kept, so ask past it first.
    const reached = await fetch(`${US_DATA}/us.json`, { method: 'HEAD', cache: 'no-store' }).catch(() => null);
    if (!reached && us.data) return toast('Bağlantı kurulamadı. Kayıtlı veri gösteriliyor.');
    await Promise.all([loadUs(), loadUsQuotes()]);
    renderPage();
    toast(us.status === 'missing' ? 'ABD verisi henüz yayınlanmadı.' : !us.data ? 'ABD verisi alınamadı.' : us.data.generated === before ? `Veri güncel: ${usFreshness()}.` : 'Yeni veri yüklendi.');
  },
  budget() {
    const days = daysBetweenIsoDates(usDay.format(Date.now()), us.data.next_trade);
    return {
      share: 1,
      size: us.data.rules.size,
      items: usHoldings().map(item => ({ ticker: item.t, price: item.price })),
      note: `Model portföyünü ${us.now ? 'en yeni fiyatlarla' : 'son kapanış fiyatıyla'} kurmak için.${days > 0 ? ` Liste ${days} gün sonra değişecek.` : ''}`,
    };
  },
};
