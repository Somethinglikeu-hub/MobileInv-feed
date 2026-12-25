/**
 * "Benim portföyüm": the pieces that the user owns, next to the model. They are typed by hand or written by
 * "Paramı dağıt". They stay on this device and never enter the results of the model.
 */

const mineKey = () => `bp_mine_${state.market}_v1`;
const sideKey = () => `bp_side_${state.market}_v1`;

/** { cash, items: { TICKER: { n, c, d } } }: pieces, average cost of one, and the day on which both were right. */
function savedMine() {
  try {
    const { cash, items } = JSON.parse(saved.get(mineKey()));
    return { cash: finiteNumber(cash), items: { ...items } };
  } catch { return { cash: 0, items: {} }; }
}

/** Money alone counts too: between the sales and the purchases of a new list there may be nothing else. */
function ownsAny() {
  const { cash, items } = savedMine();
  return cash > 0 || Object.keys(items).length > 0;
}
const showsMine = () => saved.get(sideKey()) === 'mine';

/** Pieces and cost today. A split since the day that was written changes both. */
function afterSplit(ticker, { n, c, d }) {
  const split = Number(market().split(ticker, d).toFixed(6));
  return { split, count: split === 1 ? n : roundPieces(n * split), cost: c ? c / split : null };
}

/** The same with names, prices and values of today, the largest first. */
function readMine() {
  const { cash, items } = savedMine();
  const rows = Object.entries(items).map(([ticker, item]) => {
    const { name, price, today } = market().quote(ticker) || {};
    const { split, count, cost } = afterSplit(ticker, item);
    return { ticker, name, price, today, split, count, cost, worth: count * (price || cost || 0) };
  });
  return { cash, rows: rows.sort((a, b) => b.worth - a.worth) };
}

const sumOf = (rows, value) => rows.reduce((sum, row) => sum + value(row), 0);

/**
 * What it takes to hold what the model holds. Stocks that left the list are sold, and that money goes in equal parts
 * to the free places. Stocks that stay are left alone. In the US test, evening them out doubled the trades and changed
 * the result by only 0.2 points a year.
 */
function modelTrades({ cash, rows }, { items, size, share }) {
  const listed = new Set(items.map(item => item.ticker));
  const stay = rows.filter(row => listed.has(row.ticker));
  const held = new Set(stay.map(row => row.ticker));
  const free = (cash + sumOf(rows, row => row.worth)) * share - sumOf(stay, row => row.worth);
  const each = Math.max(0, free) / Math.max(1, size - stay.length);
  return {
    sells: rows.filter(row => !listed.has(row.ticker)),
    buys: items.filter(item => !held.has(item.ticker)).map(({ ticker, price }) => (
      { ticker, price, count: price ? roundPieces(each / price) : 0 })),
  };
}

/** Write a purchase, or a sale with a negative count. */
function book(mine, ticker, count, price) {
  const old = mine.items[ticker];
  const { count: had, cost } = old ? afterSplit(ticker, old) : { count: 0, cost: price };
  const n = Number((had + count).toFixed(6));
  if (n > 0) mine.items[ticker] = { n, c: count > 0 && cost ? (had * cost + count * price) / n : cost, d: localIsoDate() };
  else delete mine.items[ticker];
  mine.cash = Math.max(0, Number((mine.cash - count * (price || 0)).toFixed(2)));
}

/** Keep it and, when there is something to say, offer the way back. */
let mineBefore = null;
function saveMine(mine, words) {
  if (!ownsAny()) {
    saved.set(sideKey(), 'mine');
    navigator.storage?.persist?.(); // Typed by hand, so the browser should not clear it when space runs out.
  }
  mineBefore = [mineKey(), saved.get(mineKey())];
  saved.set(mineKey(), JSON.stringify(mine));
  renderPage();
  if (!words) return;
  paintSheet();
  toast(html`${words} <button class="link" data-do="mine-undo">Geri al</button>`);
}

/** 1.250,5 or 12.5 or 0.125. A point before three digits separates thousands, as everywhere in this app. */
function readNumber(text) {
  const plain = String(text).replace(/[^\d.,]/g, '');
  const thousands = plain.includes(',') || /^[1-9]\d{0,2}(\.\d{3})+$/.test(plain);
  return Number((thousands ? plain.replaceAll('.', '') : plain).replace(',', '.')) || 0;
}

// --- On the portfolio page ---

function sideSwitch() {
  const mine = showsMine();
  return html`<div class="segment whole" role="group" aria-label="Hangi portföy">
    <button data-do="side" data-side="model" aria-pressed="${String(!mine)}">Model</button>
    <button data-do="side" data-side="mine" aria-pressed="${String(mine)}">Benim</button></div>`;
}

function tradeRows(rows, words) {
  return html`<ul class="rows">${rows.map(({ ticker, count, price }) => html`<li>
    <button class="check" data-do="${count ? 'mine-trade' : 'stock'}" data-ticker="${ticker}">
      ${count ? html`<span class="box">${icon('check')}</span>` : html`<span></span>`}
      <span class="who"><b>${ticker}</b><small>${words(ticker)}</small></span>
      <span class="figures"><b>${count ? pieces(count) : 'nakit yetmiyor'}</b><small>${count && price ? money(count * price, 0) : ''}</small></span>
    </button></li>`)}</ul>`;
}

/** `reasons`: rows of the model's sales with { ticker, words }. */
function mineTradeList(reasons = []) {
  const { sells, buys } = modelTrades(readMine(), market().budget());
  const why = new Map(reasons.map(row => [row.ticker, row.words]));
  const name = ticker => market().quote(ticker)?.name || '';
  return html`
    ${sells.length > 0 && html`<h3>${buys.length ? 'Önce ' : ''}${sells.length} satış</h3>${tradeRows(sells, ticker => why.get(ticker) || name(ticker))}`}
    ${buys.length > 0 && html`<h3>${sells.length ? 'Sonra ' : ''}${buys.length} alış</h3>${tradeRows(buys, name)}`}
    <p class="hint">Yaptığın işleme dokun, portföyüne yazılsın. Kalan hisselerin adedini değiştirmen gerekmez. Uygulama emir göndermez.</p>`;
}

/** Like openTrades(), but for the user's own pieces: what is still missing is still to do. */
function mineTrades(day, today, sells, exits) {
  const { rows } = readMine();
  const held = new Set(rows.map(row => row.ticker));
  const passed = day ? daysBetweenIsoDates(day, today) : 5;
  const todo = modelTrades({ cash: 0, rows }, market().budget());
  const count = todo.sells.length + todo.buys.length;
  const fresh = exits.filter(row => held.has(row.ticker) && daysBetweenIsoDates(row.day, today) <= 4);
  const open = count > 0 && (passed <= 4 || fresh.length > 0);
  return { left: open && passed > 0 && passed <= 4 ? count : 0, done: !count && passed === 0, fresh, panel: open && html`<section class="panel">
    <h2>${passed <= 4 ? `${longDay(day)} işlemlerin` : 'Satman gereken'}</h2>
    ${mineTradeList([...exits, ...sells])}</section>` };
}

function gainLine(name, now, before) {
  const gain = Math.round(now - before);
  return before > 0 && html`<li><span>${name}</span>${move(now / before - 1)}<span class="${gain > 0 ? 'up' : gain < 0 ? 'down' : 'flat'}">${gain > 0 && '+'}${money(gain, 0)}</span></li>`;
}

function mineHoldings(trades) {
  const { cash, rows } = readMine();
  if (!rows.length && !cash) {
    return html`<h2>Kendi portföyün henüz boş</h2>
      <p>Aldığın hisseleri bir kez yaz. Her yenilemede neyi kaç adet alıp satacağını, kârını ve zararını burada gör. Yazdıkların bu cihazdan çıkmaz.</p>
      <div class="buttons"><button class="button strong" data-do="budget">Paramı dağıt</button>
        ${mineBefore?.[0] === mineKey() && mineBefore[1] && html`<button class="button" data-do="mine-undo">Sildiğimi geri getir</button>`}</div>
      <p class="hint">Hissen varsa: hisseye dokun, “Bende var” bölümüne adedini yaz.</p>`;
  }
  const plan = market().budget();
  const listed = new Set(plan.items.map(item => item.ticker));
  const worth = sumOf(rows, row => row.worth);
  const paid = rows.filter(row => row.price && row.cost);
  const moved = rows.filter(row => row.price && row.today != null);
  const { sells, buys } = modelTrades({ cash, rows }, plan);
  const gap = [sells.length && `${sells.length} satış`, buys.length && `${buys.length} alış`].filter(Boolean).join(', ');
  return html`
    <h2 class="total">${money(worth + cash, 0)}</h2>
    <ul class="table sums">
      ${gainLine(market().dayWord(), sumOf(moved, row => row.worth), sumOf(moved, row => row.worth / (1 + row.today)))}
      ${gainLine('Alıştan beri', sumOf(paid, row => row.worth), sumOf(paid, row => row.count * row.cost))}
    </ul>
    ${gap && !trades.panel && html`<div class="buttons"><button class="button strong" data-do="mine-gap">Modelle farkın: ${gap}</button></div>`}
    <ul class="rows">${rows.map(row => html`<li><button class="holding" data-do="stock" data-ticker="${row.ticker}">
      <span class="pair"><span><b>${row.ticker}</b>${!listed.has(row.ticker) && html` <em class="held">modelde yok</em>`} <small>${pieces(row.count)}</small></span><b>${money(row.worth, 0)}</b></span>
      <span class="pair"><small>${row.today != null ? html`${market().dayWord()} ${move(row.today)}` : !row.price && 'Fiyatı gelmiyor'}</small>
        <small>${row.price && row.cost ? html`Alıştan beri ${move(row.price / row.cost - 1)}` : 'Maliyeti yazılmadı'}</small></span>
    </button></li>`)}
      <li class="plain"><label for="mine-cash"><b>Nakit</b> <small>${pct(cash / (worth + cash), 0)}${plan.share < 1 && `, modelde ${pct(1 - plan.share, 0)}`}</small></label>
        <input id="mine-cash" inputmode="decimal" autocomplete="off" enterkeyhint="done" placeholder="0" value="${cash ? num(cash) : ''}"></li></ul>
    <p class="hint">Adet ve maliyeti düzeltmek için hisseye dokun. Yazdıkların bu cihazdan çıkmaz, modelin sonuçlarına karışmaz.</p>
    <div class="buttons"><button class="button" data-do="budget">Para ekle</button><button class="button" data-do="mine-clear">Portföyümü sil</button></div>`;
}

// --- On the page of one stock ---

function mineResult(row) {
  if (!row) return html`<p class="hint">Adedini yazınca portföyüne eklenir, silince çıkar.</p>`;
  const gain = row.price && row.cost ? row.price / row.cost - 1 : null;
  return html`<p>Değeri ${money(row.worth, 0)}${gain != null && html`, alıştan beri ${move(gain)}`}.</p>
    ${row.split !== 1 && html`<p class="hint">Hisse bölündüğü için adedin ve maliyetin kendiliğinden düzeltildi.</p>`}`;
}

function mineOne(ticker) {
  const row = readMine().rows.find(item => item.ticker === ticker);
  const fields = html`<div class="fields">
      <label>Adet <input id="mine-count" data-ticker="${ticker}" inputmode="${market().fractional ? 'decimal' : 'numeric'}" autocomplete="off" enterkeyhint="done" value="${row && plainNumber(row.count)}"></label>
      <label>Ortalama maliyet, ${CURRENCY[state.market]} <input id="mine-cost" data-ticker="${ticker}" inputmode="decimal" autocomplete="off" enterkeyhint="done" value="${row?.cost && plainNumber(row.cost)}"></label>
    </div>
    <div id="mine-result">${mineResult(row)}</div>`;
  return html`<section class="panel">${row ? html`<h3>Bende</h3>${fields}`
    : html`<details id="mine-one"><summary>Bende var</summary>${fields}</details>`}</section>`;
}

/** A number in a field: as many decimals as it has, four at most. */
const plainNumber = value => new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 4 }).format(value);

function typeMine(ticker) {
  const mine = savedMine();
  const [n, c] = ['mine-count', 'mine-cost'].map(id => readNumber(document.getElementById(id).value));
  if (n > 0) mine.items[ticker] = { n, c: c || null, d: localIsoDate() };
  else delete mine.items[ticker];
  saveMine(mine);
  paint(document.getElementById('mine-result'), mineResult(readMine().rows.find(item => item.ticker === ticker)));
}

document.addEventListener('input', ({ target }) => {
  if (target.id === 'mine-count' || target.id === 'mine-cost') typeMine(target.dataset.ticker);
});

document.addEventListener('change', ({ target }) => {
  if (target.id === 'mine-cash') saveMine({ ...savedMine(), cash: readNumber(target.value) });
  else if (target.id === 'mine-count' || target.id === 'mine-cost') {
    const value = readNumber(target.value);
    target.value = value ? plainNumber(value) : '';
  }
});

Object.assign(actions, {
  side(el) {
    saved.set(sideKey(), el.dataset.side);
    renderPage();
  },
  'mine-gap': () => openSheet(() => {
    const { sells, buys } = modelTrades(readMine(), market().budget());
    return {
      title: 'Modelle farkın',
      body: html`<section class="panel">${sells.length || buys.length ? mineTradeList() : html`<p>Fark kalmadı, elindekiler modelle aynı.</p>`}</section>`,
    };
  }),
  'mine-trade'(el) {
    const { ticker } = el.dataset;
    const { sells, buys } = modelTrades(readMine(), market().budget());
    const sale = sells.find(row => row.ticker === ticker);
    const { count, price } = sale || buys.find(row => row.ticker === ticker) || {};
    if (!count) return;
    const mine = savedMine();
    book(mine, ticker, sale ? -count : count, price);
    saveMine(mine, `${ticker} ${sale ? 'satışı' : 'alışı'} portföyüne yazıldı.`);
  },
  /** Under "Paramı dağıt": these pieces were bought. */
  'mine-bought'() {
    const mine = savedMine();
    const amount = budgetAmount();
    const rows = shareOut(market().budget(), amount).filter(row => row.count);
    mine.cash += amount;
    for (const { ticker, count, price } of rows) book(mine, ticker, count, price);
    saved.set(sideKey(), 'mine');
    closeSheet();
    go('portfoy');
    saveMine(mine, `${rows.length} hisse portföyüne yazıldı.`);
  },
  'mine-clear': () => saveMine({ cash: 0, items: {} }, 'Portföyün silindi.'),
  'mine-undo'() {
    const [key, text] = mineBefore;
    saved.set(key, text || '');
    renderPage();
    paintSheet();
    toast('Geri alındı.');
  },
});
