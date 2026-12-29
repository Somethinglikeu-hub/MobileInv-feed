/** BIST on screen. The figures come from app.js, the shared parts from ui.js. */

/** ANADOLU EFES BİRACILIK VE MALT SANAYİİ A.Ş. becomes Anadolu Efes Biracılık ve Malt. */
function companyName(name) {
  const short = String(name || '').trim()
    .replace(/(\s+(SANAYİİ?|SAN\.|VE|DIŞ|TİCARET|TİC\.|(T\.)?A\.\s?Ş\.?|ANONİM|ŞİRKETİ))+$/u, '');
  return short.split(/\s+/).map(word => {
    if (/^(VE|İLE)$/.test(word)) return word.toLocaleLowerCase('tr-TR');
    if (!/[AEIİOÖUÜ]/.test(word) || word === 'BİM') return word;
    return word.toLocaleLowerCase('tr-TR').replace(/(^|[-(.])(\p{L})/gu, (all, edge, letter) => edge + letter.toLocaleUpperCase('tr-TR'));
  }).join(' ');
}

const EXIT_WORDS = [
  [/^STOP/, 'zarar-kes sınırına indi'], [/^TARGET/, 'hedefine ulaştı'], [/^THESIS/, 'yöneticileri hisse sattı'],
  [/^FUNDAMENTAL/, 'bilançosu zayıfladı'], [/^TIME/, 'uzun süre endeksin gerisinde kaldı'], [/^REBALANCE/, 'listeden çıktı'],
];

// The reason column is short, so long names arrive cut.
function exitWords(reason) {
  return EXIT_WORDS.find(([pattern]) => pattern.test(reason || ''))?.[1] || 'listeden çıktı';
}

const RISK_WORDS = { HIGH: 'Yüksek', MEDIUM: 'Orta', LOW: 'Düşük' };
const FLAG_WORDS = {
  PIOTROSKI_LOW: ['Bilanço sağlığı zayıf', 'Dokuz maddelik bilanço testinden düşük not aldı.'],
  LIMITED_DATA: ['Mali verisi eksik', 'Puan eksik veriyle hesaplandı, daha az güvenilir.'],
  DCF_OVERVALUED: ['Nakit akışına göre pahalı', 'Fiyat, gelecekteki nakit akışından hesaplanan değerin üstünde.'],
  WEAK_TECHNICAL: ['Fiyat eğilimi zayıf', 'Fiyat ortalamalarının altında veya onlara yakın.'],
};
const FACTORS = [
  ['buffett', 'Kalite', 'Kârlılık, borç ve istikrar'],
  ['graham', 'Ucuzluk', 'Fiyatın kazanca ve öz sermayeye oranı'],
  ['piotroski', 'Bilanço sağlığı', 'Dokuz maddelik bilanço testi'],
  ['magic_formula', 'Verim ve fiyat', 'Sermaye getirisi ile fiyatı bir arada'],
  ['lynch_peg', 'Büyüme', 'Büyüme hızına göre fiyatı'],
  ['momentum', 'Fiyat gücü', 'Son ayların yükselişi'],
  ['technical', 'Fiyat eğilimi', 'Ortalamalara göre yeri ve hacmi'],
];

function cashWords(share) {
  return { 0: 'tamamı hissede', 25: 'çeyreği nakitte', 50: 'yarısı nakitte', 75: 'dörtte üçü nakitte' }[Math.round(share * 100)]
    || `${pct(share, 0)} kadarı nakitte`;
}

const homeSummary = () => queryOne('SELECT * FROM home_summary WHERE id = 1') || {};

function bistFreshness() {
  const quote = getQuoteStatus('XU100');
  if (quote.kind === 'close') return `${longDay(getPriceDataState().stockPriceDate)} kapanışı`;
  const day = marketDay.format(Date.parse(quote.time));
  return `${day === localIsoDate() ? '' : `${shortDay(day)} `}${clock(quote.time)} fiyatları`;
}

/** Messages that change how far the page can be trusted. */
function bistDataWarnings() {
  const day = getPriceDataState().stockPriceDate;
  const late = day ? businessDaysSince(day) : null;
  return [
    window.snapshotFallback && 'Bağlantı kurulamadı. Son kaydedilen veri gösteriliyor.',
    late >= 5 ? `Son kapanış verisi ${longDay(day)} gününden, çok eski. Yenisi gelmeden işlem yapma.`
      : late > 1 && `Son kapanış verisi ${longDay(day)} gününden. Yenisi henüz yayınlanmadı.`,
  ].filter(Boolean);
}

// --- Portföy ---

/** The first thing to read: is there anything to do today? The third value is a day to put into the calendar. */
function bistToday({ rotationDate, sells, buys, holds }, period, { fresh, left, done }) {
  const ahead = rotationDate ? daysBetweenIsoDates(localIsoDate(), rotationDate) : null;
  if (done) return ['Bugünün işlemleri tamam', `Sıradaki liste ${weekDay(period.next)} günü.`, period.next];
  if (ahead != null && ahead >= 0) {
    return [ahead === 0 ? 'Bugün işlem günü' : ahead === 1 ? 'Yarın işlem günü' : 'Yeni liste hazır',
      `${weekDay(rotationDate)}: ${sells.length} satış, ${buys.length} alım. ${holds.length} hisse kalıyor.`, ahead > 0 && rotationDate];
  }
  if (fresh.length) {
    return [fresh.length === 1 ? `${fresh[0].ticker} satılmalı` : `${fresh.length} hisse satılmalı`,
      'Model yenileme gününü beklemeden çıktı. Yerine yenisi alınmaz, para nakitte bekler.'];
  }
  if (left) return [`${left} işlem kaldı`, `${longDay(rotationDate)} yenilemesinden. Yaptıklarını aşağıda işaretle.`];
  if (period.left === 0) return ['Bugün yenileme günü', 'Yeni liste henüz gelmedi. Birazdan yeniden bak.'];
  if (period.left == null) return ['Yeni liste bekleniyor', 'Yenileme tarihi geçti ama yeni liste yayınlanmadı.'];
  return [period.left === 1 ? 'Bugün işlem yok, yarın yenileme var' : 'Bugün işlem yok',
    `Liste ${weekDay(period.next)} günü yenilenecek, ${period.left}\u00a0gün var.`, period.next];
}

function bistAlerts(positions) {
  return positions.filter(pos => !pos.planned && pos.price).map(pos => {
    if (pos.stop && pos.price <= pos.stop) {
      return [pos, 'zarar-kes sınırının altında', 'Akşam kapanışı da altında kalırsa model satar.'];
    }
    if (pos.target && pos.price >= pos.target) {
      return [pos, 'hedefinin üstünde', 'Akşam kapanışı da üstünde kalırsa model satar.'];
    }
    if (pos.stop && pos.stopLoss <= 0.03) {
      return [pos, `zarar-kes sınırına ${pct(pos.stopLoss)} uzakta`, `Sınır ${money(pos.stop)}, fiyat ${money(pos.price)}.`];
    }
    return null;
  }).filter(Boolean);
}

/** Bugün, or the day of the newest price. */
function quoteDayWord(ticker) {
  const quote = getQuoteStatus(ticker);
  const day = quote.kind !== 'close' ? marketDay.format(Date.parse(quote.time))
    : getBistStocks().find(row => row.ticker === ticker)?.closeDate || getPriceDataState().stockPriceDate;
  return day === localIsoDate() ? 'Bugün' : longDay(day);
}

function bistHolding(pos) {
  const stock = getBistStocks().find(row => row.ticker === pos.ticker);
  return html`<li><button class="holding" data-do="stock" data-ticker="${pos.ticker}">
    <span class="pair"><span><b>${pos.ticker}</b> <small>${companyName(pos.name)}</small></span><b>${money(pos.price)}</b></span>
    <span class="pair"><small>${quoteDayWord(pos.ticker)} ${move(stock ? bistDayChange(stock) : null)}</small>
      <small>${pos.planned ? 'Alınacak' : html`Girişten beri ${move(pos.result)}`}</small></span>
    ${gauge(pos)}
  </button></li>`;
}

/** The holdings against the index: the last trading day and the whole period. */
function bistStanding(positions, rotationDate) {
  const stocks = new Map(getBistStocks().map(row => [row.ticker, row]));
  let before = 0;
  let after = 0;
  for (const pos of positions) {
    const start = pos.cycle_ref_price || pos.entry;
    const change = stocks.has(pos.ticker) ? bistDayChange(stocks.get(pos.ticker)) : null;
    if (pos.planned || change == null || !start) continue;
    after += pos.price / start;
    before += pos.price / start / (1 + change);
  }
  const quote = getQuoteStatus('XU100');
  const [last, previous] = queryAll(`SELECT close FROM price_history_730d WHERE close > 0
    AND company_id = (SELECT id FROM companies WHERE ticker = 'XU100') ORDER BY date DESC LIMIT 2`);
  // Without the index of the same day there is nothing to compare with.
  const index = !previous || quote.kind === 'close' && getIndexCloseDay() < getPriceDataState().stockPriceDate ? null
    : quote.kind === 'close' ? last.close / previous.close - 1 : window.livePrices.XU100 / last.close - 1;
  const period = getBistRecord().periods.at(-1);
  return html`<p class="columns"><span></span><span>Portföy</span><span>BIST 100</span></p>
    <ul class="table">
      ${before > 0 && html`<li><span>${quoteDayWord('XU100')}</span>${move(after / before - 1)}${move(index)}</li>`}
      ${period && !period.isCompleted && html`<li><span>${sinceDay(rotationDate)}</span>${move(period.portfolioReturn)}${move(period.bist100Return)}</li>`}
    </ul>`;
}

function bistPortfolio() {
  const positions = getBistPositions();
  const decisions = computeRebalanceDecisions(positions);
  const { rotationDate, sells, buys, holds, riskExits } = decisions;
  const period = getRotationPeriod(rotationDate);
  const today = localIsoDate();
  const result = row => move(row.entry_price > 0 ? row.exit_price / row.entry_price - 1 : null);

  const exits = riskExits.map(row => ({ id: `${row.ticker}@${row.exit_date}`, ticker: row.ticker, day: row.exit_date,
    words: `${longDay(row.exit_date)}, ${exitWords(row.exit_reason)}`, side: result(row) }));
  const trades = openTrades(rotationDate, today,
    sells.map(row => ({ id: row.ticker, ticker: row.ticker, words: companyName(row.name), side: result(row) })),
    buys.map(pos => ({ id: pos.ticker, ticker: pos.ticker, words: companyName(pos.name), side: buySide(pos.ticker, pos.price) })), exits);
  const [title, words, remember] = bistToday(decisions, period, trades);
  const ahead = rotationDate > today;

  const cash = finiteNumber(homeSummary().cash_pct, 0);
  const empty = market().budget().size - positions.length;
  return html`
    <header class="today">
      <h1>${title}</h1>
      <p>${words} ${remember && calendarLink(remember, 'BIST işlem günü', '1000', '1030', 'Europe/Istanbul')}</p>
      ${ahead ? ruler(addDays(rotationDate, -period.weeks * 7), rotationDate, today)
        : period.left != null && ruler(rotationDate, period.next, today)}
    </header>
    ${bistDataWarnings().map(text => html`<p class="notice">${icon('alert')}<span>${text}</span></p>`)}
    ${bistAlerts(positions).map(([pos, what, detail]) => html`<button class="notice" data-do="stock" data-ticker="${pos.ticker}">
      ${icon('alert')}<span><b>${pos.ticker} ${what}.</b> ${detail}</span></button>`)}

    ${exits.length > 0 && !ownsAny() && html`<section class="panel">
      <h2>Yenilemeden sonra satılanlar</h2>
      ${checklist(trades.key, exits)}
      <p class="hint">Sattığını veya sende olmadığını işaretle. Uygulama emir göndermez.</p>
    </section>`}
    ${trades.panel}

    <section class="panel">
      <h2>Paranın ${cashWords(cash)}</h2>
      <div class="split" aria-hidden="true"><i style="width:${100 - cash * 100}%"></i></div>
      <p class="split-words"><span><b>${pct(1 - cash, 0)}</b> hisse</span><span><b>${pct(cash, 0)}</b> nakit</span></p>
      ${empty > 0 && html`<p class="hint">Satılan ${empty} hissenin payı da yenilemeye kadar nakitte bekler.</p>`}
      <div class="buttons">
        ${!trades.panel && !showsMine() && html`<button class="button strong" data-do="budget">Paramı dağıt</button>`}
        <button class="button" data-do="sheet" data-sheet="nakit">${cash > 0 ? 'Neden nakit var?' : 'Nakit kuralı'}</button>
      </div>
    </section>

    <section class="panel">
      ${sideSwitch()}
      ${showsMine() ? mineHoldings(trades) : html`<h2>${positions.length} hisse, ${empty > 0 ? `${empty} yer boş` : 'eşit paylı'}</h2>
      ${bistStanding(positions, rotationDate)}
      <p class="gauge-key" aria-hidden="true"><span class="k-end">zarar-kes</span><span class="k-entry">giriş</span><span class="k-now">şimdi</span><span class="k-end">hedef</span></p>
      <ul class="rows">${positions.map(bistHolding)}</ul>`}
    </section>

    ${rotationDate && !trades.panel && html`<section class="panel">
      <h2>${longDay(rotationDate)} yenilemesi</h2>
      ${facts([['Giren', tickers(buys)], ['Çıkan', tickers(sells)], ['Kalan', tickers(holds)]])}
    </section>`}`;
}

function tickers(rows) {
  return rows.length ? rows.map((row, i) => html`${i > 0 && ', '}<button class="link" data-do="stock" data-ticker="${row.ticker}">${row.ticker}</button>`) : 'yok';
}

// --- Hisseler ---

function bistList() {
  const all = getBistStocks();
  const watched = saved.list(watchKey);
  return listScreen({
    columns: ['Puan', `Fiyat, ${quoteDayWord('XU100').toLocaleLowerCase('tr-TR')}`],
    views: [
      ['alinabilir', 'Alınabilir', all.filter(row => !row.blocker).length],
      ['takip', 'Takip', all.filter(row => watched.has(row.ticker)).length],
      ['hepsi', 'Tümü', all.length],
    ],
    sectors: [...new Set(all.map(row => row.sector).filter(Boolean))].map(id => [id, sectorLabel(id)])
      .sort((a, b) => a[1].localeCompare(b[1], 'tr')),
    sorts: [['puan', 'Puan'], ['gun', 'Günün değişimi'], ['ad', 'Kod']],
    hint: {
      alinabilir: 'Modelin alım şartlarını geçenler. Puan tek başına al demek değil: model son 3 ayın gücüne, sektöre ve riske de bakar.',
      takip: 'Bir hisseyi açıp yıldıza basınca buraya eklenir.',
      hepsi: 'Modelin almadığı hisselerde nedeni yazar.',
    }[lists.bist.view],
  });
}

/** Null when the stock has neither a close nor a quote for the newest day. */
function bistDayChange(row) {
  if (getQuoteStatus(row.ticker).kind === 'close') return row.closeDate < getPriceDataState().stockPriceDate ? null : row.change;
  return row.close ? window.livePrices[row.ticker] / row.close - 1 : null;
}

function bistFilter({ view, sector, sort, query }) {
  const start = searchKey(query).trim();
  // A search looks at all stocks. Codes that start with the typed text come first.
  if (start) {
    return getBistStocks().filter(row => matches(row.key, query)).sort((a, b) => b.key.startsWith(start) - a.key.startsWith(start));
  }
  const watched = saved.list(watchKey);
  const rows = getBistStocks().filter(row => (view === 'hepsi' || (view === 'takip' ? watched.has(row.ticker) : !row.blocker))
    && (!sector || row.sector === sector));
  if (sort === 'ad') rows.sort((a, b) => a.ticker.localeCompare(b.ticker, 'tr'));
  if (sort === 'gun') rows.sort((a, b) => (bistDayChange(b) ?? -9) - (bistDayChange(a) ?? -9));
  return rows;
}

function bistRow(row) {
  const price = window.livePrices[row.ticker] ?? row.close;
  return html`<li><button class="stock" data-do="stock" data-ticker="${row.ticker}">
    <span class="score ${row.blocker ? 'off' : ''}">${row.ranking_score == null ? '—' : num(row.ranking_score)}</span>
    <span class="who"><b>${row.ticker}${row.held && html` <em class="held">portföyde</em>`}</b><small>${companyName(row.name)}</small>${row.blocker && html`<small class="why">${row.blocker}</small>`}</span>
    <span class="figures"><b>${money(price)}</b><small>${move(bistDayChange(row))}</small></span>
  </button></li>`;
}

// --- One stock ---

function bistStock(ticker) {
  const row = getBistStocks().find(item => item.ticker === ticker)
    || queryOne('SELECT id AS company_id, ticker, name, sector_custom AS sector FROM companies WHERE ticker = :t', { ':t': ticker }) || { ticker };
  const pos = getBistPositions().find(item => item.ticker === ticker);
  const quote = getQuoteStatus(ticker);
  const price = window.livePrices[ticker] ?? row.close;
  const metrics = queryOne('SELECT * FROM adjusted_metrics_latest WHERE company_id = :id', { ':id': row.company_id }) || {};
  const flags = (pos?.flags || row.flags || []).map(flag => FLAG_WORDS[flag]).filter(Boolean);
  const past = getClosedTrades().filter(trade => trade.ticker === ticker);
  const value = row.dcf_intrinsic_value;
  // Tiny bases give growth of thousands of percent that means nothing.
  const sane = (figure, limit) => figure != null && Math.abs(figure) <= limit;
  const away = level => price ? `%${num(Math.abs(level / price - 1) * 100, 1)} ${level > price ? 'yukarıda' : 'aşağıda'}` : '';
  const quoteDay = quote.kind === 'close' ? row.closeDate : marketDay.format(Date.parse(quote.time));
  const series = getBistSeries(row.company_id);
  if (quote.kind !== 'close') series.push({ date: quoteDay, close: price });

  return {
    title: ticker,
    note: companyName(row.name),
    watch: ticker,
    body: html`
      <div class="price"><b>${money(price)}</b> <span>${move(bistDayChange(row), 2)} ${quoteDay === localIsoDate() && 'bugün'}</span>
        <small>${quote.kind === 'close' ? `${longDay(quoteDay)} kapanışı`
          : quote.kind === 'delayed' ? `${clock(quote.time)}, yaklaşık 15 dakika gecikmeli` : `Son işlem ${longDay(quoteDay)} ${clock(quote.time)}`}</small></div>

      ${pos ? html`<section class="panel stand">
        <h3>${pos.planned ? `${longDay(pos.selection_date)} günü alınacak` : html`Portföyde, ${move(pos.result)}`}</h3>
        <p>${pos.planned ? `Yeni listeye girdi. ${money(pos.entry)} fiyatıyla hesaplandı.`
          : `${onDay(pos.selection_date)} ${money(pos.entry)} fiyatından girdi.`}
          ${pos.stop && ` Kapanış ${money(pos.stop)} seviyesine inerse${pos.target ? ` veya ${money(pos.target)} seviyesine çıkarsa` : ''} model satar.`}</p>
        ${gauge(pos)}
        ${facts([
          pos.stop && ['Zarar-kes', money(pos.stop), away(pos.stop)],
          pos.target && ['Hedef', money(pos.target), away(pos.target)],
        ])}
        ${pos.target_source === 'SCORE_IMPLIED' && html`<p class="hint">Hedef, şirketin değerinden değil puanından ve fiyat gücünden türetildi.</p>`}
      </section>` : html`<section class="panel stand">
        <h3>Portföyde değil</h3>
        <p>${row.blocker ? `Model bunu almaz: ${row.blocker.toLocaleLowerCase('tr-TR')}.`
          : row.place ? `Alınabilir ${getBistStocks().filter(item => !item.blocker).length} hisse arasında puan sırası ${row.place}.`
            : 'Artık işlem görmüyor veya puanlanmıyor.'}</p>
      </section>`}
      ${mineOne(ticker)}

      <section class="panel">${priceChart(series, {
        levels: pos && !pos.planned ? [
          pos.stop && { value: pos.stop, name: 'zarar-kes', tone: 'down' },
          pos.target && { value: pos.target, name: 'hedef', tone: 'up' },
        ].filter(Boolean) : [],
        mark: pos && !pos.planned ? pos.selection_date : null,
        note: `Kapanışlar, bedelsiz artışlara göre düzeltilmiş.${pos && !pos.planned ? ' Nokta, modelin girdiği gün.' : ''}`,
      })}</section>

      ${flags.length > 0 && html`<section class="panel"><h3>Dikkat</h3>
        <ul class="plain-list">${flags.map(([name, words]) => html`<li><b>${name}.</b> ${words}</li>`)}</ul></section>`}

      ${row.ranking_score != null && html`<section class="panel">
        <h3>Puanı ${num(row.ranking_score)} / 100</h3>
        <p class="hint">80, puanlanan hisselerin yüzde sekseninden iyi demek.</p>
        <ul class="bars">${FACTORS.filter(([id]) => row[id] != null).map(([id, name, words]) => bar(name, row[id],
          id === 'piotroski' && row.piotroski_raw != null ? `${words}: ${num(row.piotroski_raw)} / 9` : words))}</ul>
      </section>`}

      <section class="panel"><h3>Şirket</h3>
        ${facts([
          ['Sektör', sectorLabel(row.sector)],
          metrics.adjusted_net_income != null && ['Net kâr, enflasyon düzeltmeli', bigMoney(metrics.adjusted_net_income)],
          metrics.free_cash_flow != null && ['Serbest nakit akışı', bigMoney(metrics.free_cash_flow)],
          sane(metrics.roe_adjusted, 2) && ['Öz sermaye kârlılığı', pct(metrics.roe_adjusted, 0)],
          sane(metrics.roa_adjusted, 2) && ['Varlık kârlılığı', pct(metrics.roa_adjusted, 0)],
          sane(metrics.real_eps_growth_pct, 5) && ['Kâr büyümesi, enflasyon üstü', pct(metrics.real_eps_growth_pct, 0, true)],
          row.risk && ['Risk sınıfı', RISK_WORDS[row.risk] || row.risk],
          row.free_float_pct != null && ['Halka açıklık', pct(mixedScalePercent(row.free_float_pct) / 100, 0)],
          row.avg_volume_try && ['Günlük işlem hacmi', bigMoney(row.avg_volume_try)],
          row.data_completeness != null && ['Mali verisinin tamlığı', pct(row.data_completeness / 100, 0)],
        ])}
        ${metrics.period_end && html`<p class="hint">Mali veriler ${fullDay(metrics.period_end)} dönemine kadar.</p>`}
      </section>

      ${value > 0 && price > 0 && html`<section class="panel"><details id="dcf"><summary>Nakit akışına göre değeri ${money(value)}</summary>
        <p>Fiyat bu değerin ${pct(Math.abs(price / value - 1), 0)} ${price > value ? 'üstünde' : 'altında'}. Sonuç aşağıdaki varsayımlara çok duyarlı, tek başına karar verdirmez.</p>
        ${facts([
          row.dcf_growth_rate_pct != null && ['Yıllık büyüme', pct(row.dcf_growth_rate_pct / 100)],
          row.dcf_discount_rate_pct != null && ['İskonto oranı', pct(row.dcf_discount_rate_pct / 100)],
          row.dcf_terminal_growth_pct != null && ['Uzun vadeli büyüme', pct(row.dcf_terminal_growth_pct / 100)],
        ])}</details></section>`}

      ${past.length > 0 && html`<section class="panel"><h3>Portföydeki geçmişi</h3>
        <ul class="rows">${past.map(trade => tradeRow(trade, false))}</ul></section>`}

      <p class="links"><a href="https://tr.tradingview.com/symbols/BIST-${ticker}/" target="_blank" rel="noopener noreferrer">TradingView’de aç</a></p>`,
  };
}

function tradeRow(trade, named = true) {
  const days = `${shortDay(trade.selection_date)} – ${shortDay(trade.exit_date)}`;
  const reason = exitWords(trade.exit_reason);
  return html`<li class="plain"><span class="who"><b>${named ? trade.ticker : days}</b><small>${named ? `${days}, ${reason}` : reason}</small></span>
    <span class="figures"><b>${move(modelPositionResult(trade, trade.exit_price).returnFraction)}</b></span></li>`;
}

// --- Sonuçlar ---

function bistResults() {
  const record = getBistRecord();
  const trades = getClosedTrades().filter(trade => trade.exit_price > 0 && trade.entry_price > 0);
  const results = trades.map(trade => modelPositionResult(trade, trade.exit_price).returnFraction);
  const won = results.filter(value => value > 0);
  const lost = results.filter(value => value < 0);
  const mean = values => values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
  const gap = record.own - record.index;
  const behind = getQuoteStatus('XU100').kind === 'close' && getIndexCloseDay() < getPriceDataState().stockPriceDate;
  const costs = returnCostSettings;
  const costWords = costs.returnView === 'net' && (costs.buyCostPct || costs.sellCostPct)
    ? `Alışta %${num(costs.buyCostPct, 2)}, satışta %${num(costs.sellCostPct, 2)} komisyon düşüldü.` : 'Komisyon düşülmedi.';
  const audit = window.feedBacktestAudit;
  const base = audit?.cases?.find(item => item.case === 'base');

  return html`
    <header class="today">
      <h1>${Math.abs(gap) < 0.01 ? 'Endeksle başa baş' : gap > 0 ? `Endeksin ${points(gap)} önünde` : `Endeksin ${points(gap)} gerisinde`}</h1>
      <p>${record.start && sinceDay(record.start)} portföy ${move(record.own)}, BIST&nbsp;100 ${move(record.index)}.
        ${behind && `Endeksin son kapanışı ${longDay(getIndexCloseDay())} gününden, bir gün geride.`}</p>
    </header>

    <section class="panel">
      ${chart('record-chart', {
        label: `Portföy ${pct(record.own, 1, true)}, BIST 100 ${pct(record.index, 1, true)}`,
        dates: [record.start, ...record.periods.map(period => period.weekEndDate)],
        series: [
          { values: [0, ...record.periods.map(period => period.own)], tone: 'own' },
          { values: [0, ...record.periods.map(period => period.index)], tone: 'other' },
        ],
        format: (v, digits) => pct(v, Math.max(0, digits - 2)),
        read: i => {
          const point = i == null ? record : i === 0 ? { own: 0, index: 0 } : record.periods[i - 1];
          return legend([['Portföy', move(point.own), 'own'], ['BIST 100', move(point.index), 'other']]);
        },
      })}
      <p class="hint">Yalnızca hisse kısmı. Nakitte duran para ve faizi bu hesapta yok. ${costWords}</p>
    </section>

    <section class="panel">
      <h2>Dönemler</h2>
      <p class="columns"><span>Dönem</span><span>Portföy</span><span>BIST 100</span></p>
      ${[...record.periods].reverse().map(period => html`<details class="period" id="period-${period.weekStartDate}">
        <summary><span>${shortDay(period.weekStartDate)} – ${period.isCompleted ? shortDay(period.weekEndDate) : 'bugün'}</span>${move(period.portfolioReturn)}${move(period.bist100Return)}</summary>
        <ul class="mini">${[...period.positions].sort((a, b) => b.returnPct - a.returnPct).map(item => html`<li><button class="link" data-do="stock" data-ticker="${item.ticker}">${item.ticker}</button> ${move(item.returnPct)}</li>`)}</ul>
      </details>`)}
    </section>

    <section class="panel">
      <h2>Kapanan ${trades.length} işlemin ${won.length} tanesi kârlı</h2>
      ${facts([
        ['Kârlılarda ortalama', move(mean(won))],
        ['Zararlılarda ortalama', move(mean(lost))],
      ])}
      <ul class="rows">${trades.slice(0, 6).map(trade => tradeRow(trade))}</ul>
      ${trades.length > 6 && html`<details id="all-trades"><summary>Kalan ${trades.length - 6} işlem</summary><ul class="rows">${trades.slice(6).map(trade => tradeRow(trade))}</ul></details>`}
    </section>

    ${base && html`<section class="panel">
      <h2>Kuralların ${audit.start_date.slice(0, 4)} yılından beri denemesi</h2>
      <p>Gerçek işlem değil: bugünkü kurallar eski fiyatlara uygulandı. Kuralların bir kısmı aynı yıllara bakılarak seçildi, bu yüzden ileride daha kötü çıkmasını bekle.</p>
      <p class="columns"><span>${longDay(audit.end_date)} itibarıyla</span><span>Model</span><span>BIST 100</span></p>
      <ul class="table">
        ${[['TL olarak', base.total_return_pct, base.benchmark_return_pct],
          ['Enflasyon düşülünce', base.deflated?.cpi_real?.total_return_pct, base.deflated?.cpi_real?.benchmark_total_return_pct],
          ['Dolar olarak', base.deflated?.usd?.total_return_pct, base.deflated?.usd?.benchmark_total_return_pct],
          ['Gram altın olarak', base.deflated?.gram_gold?.total_return_pct, base.deflated?.gram_gold?.benchmark_total_return_pct],
        ].filter(([, own]) => own != null).map(([name, own, index]) => html`<li><span>${name}</span>${move(own / 100, 0)}${move(index == null ? null : index / 100, 0)}</li>`)}
      </ul>
      ${facts([
        ['Yolda en derin düşüş', move(base.max_drawdown_pct / 100, 0)],
        ...audit.cases.filter(item => item.case !== 'base').map(item => [`Al-sat maliyeti %${num(item.friction_round_trip_pct, 2)} olsaydı`, move(item.total_return_pct / 100, 0)]),
      ])}
      <p class="hint">Yukarıdaki tabloda al-sat maliyeti %${num(base.friction_round_trip_pct, 1)}. Borsadan çıkmış bazı şirketler veride eksik, bu da sonucu olduğundan iyi gösterebilir.</p>
    </section>`}`;
}

// --- Why there is cash ---

function bistCashSheet() {
  const home = homeSummary();
  const index = queryAll(`SELECT date, close FROM price_history_730d WHERE company_id = (SELECT id FROM companies WHERE ticker = 'XU100')
    AND close > 0 ORDER BY date ASC`);
  let sum = 0;
  const average = index.map((row, i) => {
    sum += row.close - (i >= 200 ? index[i - 200].close : 0);
    return i >= 199 ? sum / 200 : null;
  });
  const from = Math.max(0, index.length - 260);
  const [line, mean] = [index.slice(from), average.slice(from)];
  const above = getBistStocks().filter(row => row.above_200ma != null);
  const share = Math.round(finiteNumber(home.cash_pct, 0) * 100);
  return {
    title: `Paranın ${cashWords(share / 100)}`,
    note: home.cash_last_transition_date ? `${sinceDay(home.cash_last_transition_date)} böyle` : '',
    body: html`
      <section class="panel">
        <p>Model her akşam 0 ile 4 arasında bir risk notu verir. Notun yarısı BIST 100’ün eğiliminden ve oynaklığından, yarısı faizden ve ülke riskinden gelir. Bugünkü not <b>${num(home.cash_raw_signal)}</b>.</p>
        <ul class="steps">${[['0–1', 0], ['2', 25], ['3', 50], ['4', 75]].map(([mark, cash]) => html`<li ${cash === share && new Html('aria-current="true"')}>
          <small>not ${mark}</small><b>%${cash}</b><small>nakit</small></li>`)}</ul>
        <p class="hint">Not 5 iş günü aynı kalmadan ve son değişimden 20 gün geçmeden nakit payı değişmez.</p>
      </section>
      ${line.length > 5 && html`<section class="panel"><h3>BIST 100 ve 200 günlük ortalaması</h3>
        ${chart('index-chart', {
          label: `BIST 100 ${num(line.at(-1).close)}, 200 günlük ortalaması ${num(mean.at(-1))}`,
          dates: line.map(row => row.date),
          series: [{ values: line.map(row => row.close), tone: 'plain' }, { values: mean, tone: 'other' }],
          format: num,
          read: i => legend([['BIST 100', num(line.at(i ?? -1).close), 'plain'], ['Ortalama', num(mean.at(i ?? -1)), 'other']]),
        })}</section>`}
      <section class="panel"><h3>Piyasanın durumu</h3>
        ${facts([
          above.length > 0 && ['200 günlük ortalamasının üstündeki hisse', `${num(above.length)} içinde ${above.filter(row => row.above_200ma).length}`],
          home.policy_rate_pct && ['Merkez Bankası faizi', pct(home.policy_rate_pct, 0)],
          home.cpi_yoy_pct && ['Yıllık enflasyon', pct(home.cpi_yoy_pct)],
          home.usdtry_rate && ['Dolar', `₺${num(home.usdtry_rate, 2)}`],
        ])}
        ${home.macro_date && html`<p class="hint">${longDay(home.macro_date)} verisi.</p>`}
      </section>`,
  };
}

// --- Bilgi ---

function bistInfo() {
  const prices = getPriceDataState();
  const quote = getQuoteStatus('XU100');
  const tradable = window.feedManifest?.live_tickers?.ticker_count;
  const audit = window.feedBacktestAudit;
  const costs = returnCostSettings;
  return html`
    <header class="today"><h1>Nasıl kullanılır?</h1></header>
    <section class="panel">
      <ol class="how">
        <li><b>Dört haftada bir Pazartesi işlem yap.</b> O gün Portföy sayfası satılacakları ve alınacakları sırayla gösterir.</li>
        <li><b>Hisse payını 8’e eşit böl.</b> “Paramı dağıt” her hisseden kaç adet düştüğünü hesaplar.</li>
        <li><b>Aldıklarını “Benim” tarafına yaz.</b> Uygulama her yenilemede senin adetlerine göre neyi satıp neyi alacağını söyler. Yazdıkların bu cihazda kalır.</li>
        <li><b>Arada yalnızca uyarıya bak.</b> Bir hisse zarar-kes sınırına inerse veya hedefine çıkarsa model o akşam satar ve sayfanın en üstünde yazar.</li>
        <li><b>Nakit payına uy.</b> Model piyasayı riskli bulduğunda paranın bir kısmını nakitte tutar.</li>
      </ol>
    </section>

    <section class="panel"><h2>Model nasıl seçiyor?</h2>
      ${facts([
        ['Portföy', '8 hisse, eşit pay'],
        ['BIST 100 dışından', 'en çok 2'],
        ['Aynı sektörden', 'en çok 2'],
        ['Yenileme', '4 haftada bir Pazartesi'],
        ['Bakılan şeyler', 'kalite, ucuzluk, bilanço, büyüme, fiyat gücü'],
        ['Erken satış', 'zarar-kes, hedef, bozulan bilanço, yöneticilerin satışı'],
      ])}
    </section>

    <section class="panel"><h2>Veri</h2>
      ${facts([
        ['Son kapanış', prices.stockPriceDate ? fullDay(prices.stockPriceDate) : '—'],
        ['Son liste', prices.portfolioDate ? fullDay(prices.portfolioDate) : '—'],
        prices.exportedAt && ['Yayınlandığı an', `${longDay(localIsoDate(new Date(prices.exportedAt)))} ${clock(prices.exportedAt)}`],
        ['Gün içi fiyatlar', quote.kind === 'close' ? 'yok, kapanış kullanılıyor'
          : `${clock(quote.time)}, ${num(Object.keys(window.livePriceDetails).length)}${tradable ? ` / ${num(tradable)}` : ''} hisse`],
        audit?.end_date && ['Geçmiş denemesi', fullDay(audit.end_date)],
      ])}
      <p class="hint">Gün içi fiyatlar Yahoo Finance’ten yaklaşık 15 dakika gecikmeli gelir ve seans içinde yarım saatte bir yenilenir.</p>
    </section>

    <section class="panel"><h2>Ayarlar</h2>
      ${themeSetting()}
      <div class="setting"><span>Komisyon, yüzde</span><span class="costs">
        <label>Alış <input id="cost-buy" data-change="cost" inputmode="decimal" value="${num(costs.buyCostPct, 2)}"></label>
        <label>Satış <input id="cost-sell" data-change="cost" inputmode="decimal" value="${num(costs.sellCostPct, 2)}"></label></span></div>
      <p class="hint">Sonuçlar sayfasındaki getirilerden düşülür. Aracı kurumun almıyorsa 0 bırak.</p>
    </section>

    ${disclaimer()}`;
}

function disclaimer() {
  return html`<p class="disclaimer">Yatırım tavsiyesi değildir. Hisseler bir kural listesiyle seçilir, geçmiş sonuç geleceği garanti etmez. Uygulama emir göndermez, karar senin.</p>`;
}

/** Look for a newer publication. Prices are refreshed either way. */
async function bistRefresh() {
  if (!dbInstance) return;
  toast('Bakılıyor');
  const [manifest] = await Promise.all([fetchSnapshotManifest(), refreshLivePrices()]);
  if (!manifest) toast('Bağlantı kurulamadı. Kayıtlı veri gösteriliyor.');
  else if (manifest.snapshot.sha256 !== window.feedManifest?.snapshot?.sha256) {
    toast(html`Yeni veri var. <button class="link" data-do="reload">Yükle</button>`);
  } else toast(`Veri güncel: ${bistFreshness()}.`);
}

MARKETS.bist = {
  watchKey,
  ready: () => Boolean(dbInstance),
  waiting: () => '',
  freshness: bistFreshness,
  screens: { portfoy: bistPortfolio, hisseler: bistList, sonuclar: bistResults, bilgi: bistInfo },
  sheets: { nakit: bistCashSheet },
  stock: bistStock,
  filter: bistFilter,
  row: bistRow,
  refresh: bistRefresh,
  fractional: false,
  dayWord: () => quoteDayWord('XU100'),
  quote(ticker) {
    const row = getBistStocks().find(item => item.ticker === ticker);
    return row && { name: companyName(row.name), price: window.livePrices[ticker] ?? row.close, today: bistDayChange(row) };
  },
  /** Shares today for one share on that day. Bonus shares are frequent on BIST. */
  split(ticker, day) {
    return queryOne(`SELECT close / adjusted_close AS split FROM price_history_730d
      WHERE company_id = (SELECT id FROM companies WHERE ticker = :t) AND date <= :day AND close > 0 AND adjusted_close > 0
      ORDER BY date DESC LIMIT 1`, { ':t': ticker, ':day': day })?.split || 1;
  },
  budget() {
    const positions = getBistPositions();
    const { left } = getRotationPeriod(getPriceDataState().portfolioDate);
    return {
      share: 1 - finiteNumber(homeSummary().cash_pct, 0),
      // A place that a stop has emptied stays empty until the next list.
      size: Math.max(positions.length, Number(window.feedManifest?.rotation?.target_portfolio_size) || 0),
      items: positions.map(pos => ({ ticker: pos.ticker, price: pos.price })),
      note: `Model portföyünü bugünkü fiyatla kurmak için.${left > 0 ? ` Liste ${left} gün sonra değişecek.` : ''}`,
    };
  },
  saveCosts() {
    const rate = id => Number(document.getElementById(id).value.replace(',', '.')) || 0;
    saveReturnCostSettings({ ...returnCostSettings, buyCostPct: rate('cost-buy'), sellCostPct: rate('cost-sell'), returnView: 'net' });
    renderPage();
    toast('Kaydedildi.');
  },
};

// Coming back to the app after a while: is there a newer publication?
let lastLook = Date.now();
document.addEventListener('visibilitychange', () => {
  if (document.hidden || !dbInstance || Date.now() - lastLook < 30 * 60_000) return;
  lastLook = Date.now();
  fetchSnapshotManifest().then(manifest => {
    if (manifest && manifest.snapshot.sha256 !== window.feedManifest?.snapshot?.sha256) {
      toast(html`Yeni veri var. <button class="link" data-do="reload">Yükle</button>`);
    }
  });
});
