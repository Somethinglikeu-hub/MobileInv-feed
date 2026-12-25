/**
 * Shared interface: HTML and number helpers, navigation, the detail sheet, charts and lists.
 * The screens themselves are in bist.js. A second market can add its own to MARKETS.
 */

// --- HTML ---

class Html {
  constructor(text) { this.text = text; }
}

function htmlText(value) {
  if (value instanceof Html) return value.text;
  if (Array.isArray(value)) return value.map(htmlText).join('');
  return value == null || typeof value === 'boolean' ? '' : escapeHtml(value);
}

/** Template tag. Every value is escaped unless it was made by this tag. */
function html(parts, ...values) {
  return new Html(parts.reduce((out, part, i) => out + htmlText(values[i - 1]) + part));
}

/** Put content on the page. Open details and the focused field survive a repaint with new prices. */
function paint(el, content) {
  const text = htmlText(content);
  if (el.painted !== text) {
    const open = [...el.querySelectorAll('details[id]')].map(node => [node.id, node.open]);
    const field = document.activeElement;
    const focused = el.contains(field) ? field.id : '';
    const caret = focused ? field.selectionStart : null;
    const typed = focused && field.matches('input') ? field.value : null;
    el.painted = text;
    el.innerHTML = text;
    for (const [id, isOpen] of open) {
      const node = document.getElementById(id);
      if (node) node.open = isOpen;
    }
    const again = focused && document.getElementById(focused);
    if (again) {
      again.focus({ preventScroll: true });
      if (typed != null) again.value = typed;
      if (caret != null) again.setSelectionRange(caret, caret);
    }
  }
  el.querySelectorAll('.chart').forEach(drawChart);
}

function icon(name) {
  return html`<svg class="icon" aria-hidden="true"><use href="#i-${name}"/></svg>`;
}

// --- Numbers and dates, the Turkish way ---

const numberFormats = new Map();

function num(value, digits = 0) {
  if (value == null || !Number.isFinite(Number(value))) return '—';
  if (!numberFormats.has(digits)) {
    numberFormats.set(digits, new Intl.NumberFormat('tr-TR', {
      minimumFractionDigits: digits, maximumFractionDigits: digits,
    }));
  }
  const rounded = Number(Number(value).toFixed(digits));
  return (rounded < 0 ? '−' : '') + numberFormats.get(digits).format(Math.abs(rounded));
}

/** 0.055 becomes %5,5. */
function pct(value, digits = 1, plus = false) {
  if (value == null || !Number.isFinite(Number(value))) return '—';
  const rounded = Number((value * 100).toFixed(digits));
  return (rounded < 0 ? '−' : plus && rounded > 0 ? '+' : '') + '%' + num(Math.abs(rounded), digits);
}

/** A gain or loss: always with its sign, coloured. */
function move(value, digits = 1) {
  const text = pct(value, digits, true);
  const tone = text.startsWith('+') ? 'up' : text.startsWith('−') ? 'down' : 'flat';
  return html`<span class="${tone}">${text}</span>`;
}

function points(value, digits = 1) {
  return `${num(Math.abs(value) * 100, digits)}\u00a0puan`;
}

const CURRENCY = { bist: '₺', us: '$' };

function money(value, digits = 2) {
  if (value == null || !Number.isFinite(Number(value))) return '—';
  return (value < 0 ? '−' : '') + CURRENCY[state.market] + num(Math.abs(value), digits);
}

function bigMoney(value) {
  if (value == null || !Number.isFinite(Number(value))) return '—';
  const size = Math.abs(value);
  const [unit, word] = [[1e12, 'trilyon'], [1e9, 'milyar'], [1e6, 'milyon'], [1e3, 'bin']]
    .find(([limit]) => size >= limit) || [1, ''];
  const scaled = size / unit;
  return `${value < 0 ? '−' : ''}${CURRENCY[state.market]}${num(scaled, scaled < 100 && unit > 1 ? 1 : 0)} ${word}`.trim();
}

const MONTHS = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim',
  'Kasım', 'Aralık'];
const MONTH_ENDINGS = ['ta', 'ta', 'ta', 'da', 'ta', 'da', 'da', 'ta', 'de', 'de', 'da', 'ta'];
const WEEKDAYS = ['Pazar', 'Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi'];

function dateParts(iso) {
  const date = new Date(`${String(iso).slice(0, 10)}T00:00:00Z`);
  return { day: date.getUTCDate(), month: date.getUTCMonth(), year: date.getUTCFullYear(), weekday: date.getUTCDay() };
}

/** 14 Aralık, with the year only when it is not obvious. */
function longDay(iso) {
  if (!iso) return '—';
  const { day, month, year } = dateParts(iso);
  const far = Math.abs(daysBetweenIsoDates(String(iso).slice(0, 10), localIsoDate())) > 200;
  return `${day} ${MONTHS[month]}${far ? ` ${year}` : ''}`;
}

function shortDay(iso) {
  const { day, month } = dateParts(iso);
  return `${day} ${MONTHS[month].slice(0, 3)}`;
}

function fullDay(iso) {
  const { day, month, year } = dateParts(iso);
  return `${day} ${MONTHS[month]} ${year}`;
}

function weekDay(iso) {
  return `${longDay(iso)} ${WEEKDAYS[dateParts(iso).weekday]}`;
}

/** 14 Aralık'ta */
function onDay(iso) {
  const { day, month } = dateParts(iso);
  return `${day} ${MONTHS[month]}’${MONTH_ENDINGS[month]}`;
}

/** 14 Aralık'tan beri */
function sinceDay(iso) {
  return `${onDay(iso)}n beri`;
}

function clock(time) {
  return new Date(time).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
}

// --- What the device remembers ---

const saved = {
  get(key) {
    try { return localStorage.getItem(key); } catch { return null; }
  },
  set(key, value) {
    try { localStorage.setItem(key, value); } catch { /* private mode or full */ }
  },
  list(key) {
    try {
      const values = JSON.parse(saved.get(key));
      return new Set(Array.isArray(values) ? values.filter(value => typeof value === 'string') : []);
    } catch { return new Set(); }
  },
  toggle(key, value) {
    const values = saved.list(key);
    if (!values.delete(value)) values.add(value);
    saved.set(key, JSON.stringify([...values]));
    return values.has(value);
  },
};

const TABS = ['portfoy', 'hisseler', 'sonuclar', 'bilgi'];
const MARKETS = {};
const state = {
  market: saved.get('bp_market_v1') === 'us' ? 'us' : 'bist',
  tab: 'portfoy',
  range: '6A',
  scroll: {},
};
const market = () => MARKETS[state.market];

// --- Pages ---

function renderPage() {
  const now = market();
  document.querySelectorAll('[data-market]').forEach(button => {
    button.setAttribute('aria-pressed', String(button.dataset.market === state.market));
  });
  document.querySelectorAll('.tabs [data-tab]').forEach(button => {
    if (button.dataset.tab === state.tab) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  });
  paint(document.getElementById('freshness'), now.ready() ? now.freshness() : '');
  document.getElementById('splash-screen').hidden = state.market !== 'bist' || now.ready();
  for (const tab of TABS) {
    const page = document.getElementById(`page-${tab}`);
    page.hidden = tab !== state.tab;
    if (!page.hidden) paint(page, now.ready() ? now.screens[tab]() : now.waiting());
  }
  if (state.tab === 'hisseler' && now.ready()) renderList();
}

/** New near-live prices arrived. */
function rerenderLivePriceConsumers() {
  renderPage();
  paintSheet();
}

function go(tab, marketName = state.market) {
  const same = tab === state.tab && marketName === state.market;
  if (same) {
    window.scrollTo({ top: 0, behavior: calm.matches ? 'auto' : 'smooth' });
    return;
  }
  state.scroll[`${state.market}/${state.tab}`] = window.scrollY;
  state.tab = tab;
  state.market = marketName;
  saved.set('bp_market_v1', marketName);
  closeSheet();
  market().open?.();
  renderPage();
  window.scrollTo(0, state.scroll[`${marketName}/${tab}`] || 0);
}

// --- The stock list, the same for both markets ---

const LIST_STEP = 60;
const lists = {
  bist: { view: 'alinabilir', sector: '', sort: 'puan', query: '', shown: LIST_STEP },
  us: { view: 'ilk50', sector: '', sort: 'sira', query: '', shown: LIST_STEP },
};

function listScreen({ views, sectors, sorts, hint, columns }) {
  const list = lists[state.market];
  return html`
    <h1 class="spoken">Hisseler</h1>
    <div class="search">
      ${icon('search')}
      <input id="stock-search" type="search" inputmode="search" autocomplete="off" autocapitalize="characters"
        spellcheck="false" enterkeyhint="search" placeholder="Hisse kodu veya şirket adı" aria-label="Hisse ara">
    </div>
    <div class="chips" role="group" aria-label="Hangi hisseler">
      ${views.map(([id, name, count]) => html`<button class="chip" data-do="view" data-view="${id}"
        aria-pressed="${String(list.view === id)}">${name} <span>${num(count)}</span></button>`)}
    </div>
    <div class="selects">
      <label>Sektör
        <select id="list-sector" data-change="sector"><option value="">Tümü</option>${sectors.map(([id, name]) => html`
          <option value="${id}" ${list.sector === id && new Html('selected')}>${name}</option>`)}</select>
      </label>
      <label>Sırala
        <select id="list-sort" data-change="sort">${sorts.map(([id, name]) => html`
          <option value="${id}" ${list.sort === id && new Html('selected')}>${name}</option>`)}</select>
      </label>
    </div>
    <p class="hint">${hint}</p>
    <p class="columns stock-columns"><span>${columns[0]}</span><span>Hisse</span><span>${columns[1]}</span></p>
    <div id="stock-list" class="panel flush"></div>
    <div id="list-end" aria-hidden="true"></div>`;
}

function renderList() {
  const list = lists[state.market];
  const search = document.getElementById('stock-search');
  if (search.value !== list.query) search.value = list.query;
  const rows = market().filter(list);
  const target = document.getElementById('stock-list');
  paint(target, rows.length
    ? html`<ul class="rows">${rows.slice(0, list.shown).map(market().row)}</ul>`
    : html`<p class="empty">${list.query ? html`“${list.query}” için sonuç yok.` : 'Bu listede hisse yok.'}</p>`);
  const more = rows.length > list.shown;
  const end = document.getElementById('list-end');
  end.hidden = !more;
  if (more) listEnd.observe(end);
}

const listEnd = new IntersectionObserver(entries => {
  if (!entries.some(entry => entry.isIntersecting)) return;
  listEnd.disconnect();
  lists[state.market].shown += LIST_STEP;
  renderList();
}, { rootMargin: '600px' });

function matches(key, query) {
  return searchKey(query).split(/\s+/).filter(Boolean).every(word => key.includes(word));
}

// --- Sheet: one stock or one explanation, over the page or beside it on wide screens ---

const wide = window.matchMedia('(min-width: 1100px)');
const calm = window.matchMedia('(prefers-reduced-motion: reduce)');
const sheet = { render: null, closing: false };
const dialog = document.getElementById('sheet');

function paintSheet() {
  if (!sheet.render) return;
  const { title, note, watch, body } = sheet.render();
  paint(document.getElementById('sheet-title'), html`<h2>${title}</h2>${note && html`<p>${note}</p>`}`);
  const star = document.getElementById('sheet-watch');
  star.hidden = !watch;
  if (watch) {
    const on = saved.list(market().watchKey).has(watch);
    star.dataset.ticker = watch;
    star.setAttribute('aria-pressed', String(on));
    star.setAttribute('aria-label', on ? 'Takipten çıkar' : 'Takibe al');
  }
  paint(document.getElementById('sheet-body'), body);
}

function openSheet(render) {
  sheet.render = render;
  const fresh = !dialog.open;
  if (fresh) {
    if (wide.matches) dialog.show(); else dialog.showModal();
    window.history.pushState({ sheet: true }, '');
  }
  paintSheet();
  document.getElementById('sheet-body').scrollTop = 0;
}

/** The back button does the same, so both leave the history as it was. */
function closeSheet() {
  sheet.render = null;
  // Going back takes a moment. A second tap in that time would leave the app.
  if (sheet.closing || !window.history.state?.sheet) return;
  sheet.closing = true;
  window.history.back();
}

window.addEventListener('popstate', () => {
  sheet.closing = false;
  if (!dialog.open) return;
  dialog.close();
  sheet.render = null;
  paint(document.getElementById('sheet-body'), '');
});
dialog.addEventListener('cancel', event => { event.preventDefault(); closeSheet(); });
// A second back gesture can close the dialog without a cancel event.
dialog.addEventListener('close', () => { if (window.history.state?.sheet) closeSheet(); });
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && dialog.open && wide.matches) closeSheet();
});

// Swipe right to close, unless the finger is on something that moves sideways itself.
let swipe = null;
dialog.addEventListener('touchstart', event => {
  const touch = event.touches[0];
  swipe = event.touches.length === 1 && !event.target.closest('.chart, .chips, input, select')
    ? { x: touch.clientX, y: touch.clientY } : null;
}, { passive: true });
dialog.addEventListener('touchend', event => {
  if (!swipe) return;
  const touch = event.changedTouches[0];
  if (touch.clientX - swipe.x > 90 && Math.abs(touch.clientY - swipe.y) < 50) closeSheet();
  swipe = null;
}, { passive: true });

let toastTimer;
function toast(content) {
  const el = document.getElementById('toast');
  paint(el, content);
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 6000);
}

// --- Charts: thin lines, one axis, the figures above the plot follow the finger ---

const charts = new Map();
const DAY_MS = 86_400_000;

/**
 * spec: { label, dates, series: [{ values, tone }], format, read, when, height, log, levels, mark }
 * `read(index)` gives the line above the plot for one date, or for the whole range when index is null.
 * levels: [{ value, name, tone }] are drawn as horizontal lines, mark is a date on the first series.
 */
function chart(id, spec) {
  charts.set(id, spec);
  return html`<figure class="chart" id="${id}"><figcaption></figcaption><svg role="img" aria-label="${spec.label}"></svg></figure>`;
}

/** Round values for the value axis, and how many decimals they need. */
function valueTicks(low, high, log) {
  const ticks = [];
  if (log) {
    for (let e = Math.floor(Math.log10(low)); e <= Math.ceil(Math.log10(high)); e += 1) {
      for (const m of [1, 2, 5]) if (m * 10 ** e >= low && m * 10 ** e <= high) ticks.push(m * 10 ** e);
    }
    return { ticks, digits: 0 };
  }
  const raw = (high - low) / 3;
  const unit = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map(m => m * unit).find(size => size >= raw);
  for (let v = Math.ceil(low / step) * step; v <= high + step * 1e-6; v += step) ticks.push(Math.abs(v) < step * 1e-6 ? 0 : v);
  let digits = 0;
  while (digits < 6 && Math.abs(step * 10 ** digits - Math.round(step * 10 ** digits)) > 1e-6) digits += 1;
  return { ticks, digits };
}

/** Starts of years, months or weeks, whichever fits: [time, text]. */
function timeTicks(from, to, width) {
  const days = (to - from) / DAY_MS;
  const room = Math.max(2, Math.floor(width / 74));
  const ticks = [];
  const date = new Date(from);
  if (days < 80) {
    const step = Math.max(1, Math.ceil(days / 7 / room));
    date.setUTCDate(date.getUTCDate() + (8 - date.getUTCDay()) % 7);
    for (; date <= to; date.setUTCDate(date.getUTCDate() + 7 * step)) ticks.push([+date, shortDay(date.toISOString())]);
    return ticks;
  }
  const step = [1, 2, 3, 6, 12, 24, 36, 48, 60].find(months => days / 30.4 / months <= room);
  for (let month = date.getUTCFullYear() * 12 + date.getUTCMonth() + 1; ; month += 1) {
    const time = Date.UTC(Math.floor(month / 12), month % 12);
    if (time > to) return ticks;
    if (month % step === 0) ticks.push([time, month % 12 ? MONTHS[month % 12].slice(0, 3) : String(month / 12)]);
  }
}

function drawChart(el) {
  const spec = charts.get(el.id);
  const width = el.clientWidth;
  if (!spec || !width) return;
  const { dates, series, format, when = i => fullDay(dates[i]), log = false, levels = [], mark, height = 210 } = spec;
  const svg = el.querySelector('svg');
  const caption = el.querySelector('figcaption');
  const values = series.flatMap(line => line.values).filter(v => v != null).concat(levels.map(level => level.value));
  const scale = log ? Math.log : v => v;
  let low = Math.min(...values);
  let high = Math.max(...values);
  if (low === high) { low -= 1; high += 1; }
  const room = (scale(high) - scale(low)) * 0.06;
  const [from, to] = [scale(low) - room, scale(high) + room];
  const [top, bottom] = [6, height - 26];
  const { ticks, digits } = valueTicks(low, high, log);
  const marks = ticks.map(v => [v, format(v, digits)]);
  const right = width - 12 - 7.2 * Math.max(...marks.map(([, text]) => text.length));
  const times = dates.map(date => Date.parse(date));
  const last = times.length - 1;
  const span = times[last] - times[0] || 1;
  const x = time => (time - times[0]) / span * (right - 6) + 3;
  const y = v => bottom - (scale(v) - from) / (to - from) * (bottom - top);
  const at = n => n.toFixed(1);

  const grid = marks.map(([v, text]) => `<line class="grid" x1="0" x2="${at(right)}" y1="${at(y(v))}" y2="${at(y(v))}"/>
    <text class="tick" x="${width}" y="${at(y(v) + 4.5)}" text-anchor="end">${escapeHtml(text)}</text>`).join('');
  const lines = series.map(({ values: line, tone }) => {
    let path = '';
    let pen = 'M';
    line.forEach((v, i) => {
      if (v == null) { pen = 'M'; return; }
      path += `${pen}${at(x(times[i]))} ${at(y(v))}`;
      pen = 'L';
    });
    return `<path class="line ${tone}" d="${path}"/>`;
  }).reverse().join('');
  const guides = levels.map(level => {
    const height = y(level.value);
    // The name goes to the end of the line where the price is further away.
    const space = (start, end) => Math.min(...times.map((time, i) => (
      x(time) >= start && x(time) <= end ? Math.abs(y(series[0].values[i]) - height + 9) : Infinity)));
    const left = space(0, 64) >= space(right - 64, right);
    return `<line class="level ${level.tone}" x1="0" x2="${at(right)}" y1="${at(height)}" y2="${at(height)}"/>
      <text class="tick halo ${level.tone}" x="${left ? 0 : at(right)}" y="${at(height - 5)}" text-anchor="${left ? 'start' : 'end'}">${escapeHtml(level.name)}</text>`;
  }).join('');
  const days = timeTicks(times[0], times[last], right).filter(([time]) => x(time) > 12 && x(time) < width - 16)
    .map(([time, text]) => `<line class="grid" x1="${at(x(time))}" x2="${at(x(time))}" y1="${bottom}" y2="${bottom + 5}"/>
    <text class="tick time" x="${at(x(time))}" y="${height - 4}" text-anchor="middle">${text}</text>`).join('');
  const dot = (i, line, name) => line.values[i] == null ? ''
    : `<circle class="${name} ${line.tone}" cx="${at(x(times[i]))}" cy="${at(y(line.values[i]))}" r="4.5"/>`;
  // The first series is the one that matters, so it is drawn last, on top.
  const dots = i => series.map(line => dot(i, line, 'dot')).reverse().join('');
  const start = mark ? dates.findIndex(date => date >= mark) : -1;

  svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
  svg.setAttribute('height', height);
  svg.innerHTML = `${grid}<line class="axis" x1="0" x2="${at(right)}" y1="${bottom}" y2="${bottom}"/>${days}${guides}${lines}
    ${start >= 0 ? dot(start, series[0], 'mark') : ''}<g></g>`;
  const cursor = svg.lastElementChild;
  const show = i => {
    paint(caption, spec.read(i));
    const text = i == null ? '' : when(i);
    const half = text.length * 3.7;
    const middle = i == null ? -1000 : Math.min(width - half, Math.max(half, x(times[i])));
    // The date under the finger takes the place of the round dates next to it.
    svg.querySelectorAll('.time').forEach(label => {
      label.style.visibility = Math.abs(label.getAttribute('x') - middle) < half + 26 ? 'hidden' : '';
    });
    cursor.innerHTML = i == null ? dots(last) : `
      <line class="cursor" x1="${at(x(times[i]))}" x2="${at(x(times[i]))}" y1="${top}" y2="${bottom}"/>
      <text class="tick now" x="${at(middle)}" y="${height - 4}" text-anchor="middle">${escapeHtml(text)}</text>${dots(i)}`;
  };
  show(null);
  svg.onpointerdown = svg.onpointermove = event => {
    const time = times[0] + (event.clientX - svg.getBoundingClientRect().left - 3) / (right - 6) * span;
    let best = 0;
    times.forEach((t, i) => { if (Math.abs(t - time) < Math.abs(times[best] - time)) best = i; });
    show(best);
  };
  svg.onpointerleave = svg.onpointercancel = () => show(null);
}

let resizeTimer;
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => document.querySelectorAll('.chart').forEach(drawChart), 120);
});

/** items: [name, value, tone of the line] */
function legend(items) {
  return items.map(([name, value, tone]) => html`<span class="key ${tone}">${name} <b>${value}</b></span>`);
}

const RANGES = [['1A', 31, '1 ayda'], ['3A', 92, '3 ayda'], ['6A', 183, '6 ayda'], ['1Y', 366, '1 yılda'], ['2Y', 740, '2 yılda']];

/** A stock's price line with its range buttons. */
function priceChart(series, { levels, mark, note } = {}) {
  if (series.length < 5) return html`<p class="empty">Bu hisse için yeterli fiyat geçmişi yok.</p>`;
  const [, days, words] = RANGES.find(([id]) => id === state.range);
  const last = series[series.length - 1];
  const from = addDays(last.date, -days);
  const shown = series.filter(row => row.date >= from);
  const change = last.close / shown[0].close - 1;
  // A level far away from the price would flatten the line.
  const [low, high] = [Math.min(...shown.map(row => row.close)), Math.max(...shown.map(row => row.close))];
  const near = (levels || []).filter(level => level.value > low * 0.75 && level.value < high * 1.25);
  return html`
    ${chart('price-chart', {
      label: `Fiyat grafiği. ${words} ${pct(change, 1, true)}.`,
      dates: shown.map(row => row.date),
      series: [{ values: shown.map(row => row.close), tone: 'plain' }],
      format: num,
      levels: near,
      mark,
      read: i => i == null ? html`<span>${words} ${move(change)}</span>` : html`<b>${money(shown[i].close)}</b>`,
    })}
    <div class="ranges" role="group" aria-label="Süre">${RANGES.map(([id]) => html`<button data-do="range" data-range="${id}"
      aria-pressed="${String(id === state.range)}">${id}</button>`)}</div>
    ${note && html`<p class="hint">${note}</p>`}`;
}

// --- Scales ---

/** Time between two lists with a pointer at today. */
function ruler(start, end, today) {
  const total = daysBetweenIsoDates(start, end);
  const passed = Math.min(total, Math.max(0, daysBetweenIsoDates(start, today)));
  const months = total > 45;
  const ticks = [];
  for (let n = 0; n <= total; n += 1) {
    const { day, weekday, month } = dateParts(addDays(start, n));
    const big = months ? day === 1 || n === 0 || n === total : weekday === 1;
    const middle = months && weekday === 1;
    ticks.push(html`<i class="${big ? 'big' : middle ? 'middle' : ''}" style="left:${(n / total * 100).toFixed(2)}%"></i>`);
    const edge = n === 0 ? 'first' : n === total ? 'last' : '';
    const clear = Math.min(n, total - n) / total > 0.12;
    if (edge || big && clear) {
      ticks.push(html`<span class="${edge}" style="left:${(n / total * 100).toFixed(2)}%">${
        edge || !months ? shortDay(addDays(start, n)) : MONTHS[month].slice(0, 3)}</span>`);
    }
  }
  return html`<div class="ruler" role="img" aria-label="${longDay(start)} ile ${longDay(end)} arası, ${total} günün ${passed} günü geçti">
    ${ticks}<em style="left:${(passed / total * 100).toFixed(2)}%"></em></div>`;
}

/** Where the price stands between the two sell lines. */
function gauge({ stop, entry, price, target }) {
  if (!price || !entry || !(stop || target)) return '';
  const low = Math.min(stop || entry * 0.8, price);
  const reach = Math.max(entry, price) * 1.35;
  const cut = !target || target > reach;
  const high = Math.max(cut ? reach : target, price);
  const at = v => `${((v - low) / (high - low) * 100).toFixed(2)}%`;
  const [a, b] = [Math.min(entry, price), Math.max(entry, price)];
  return html`<span class="gauge" role="img" aria-label="Zarar-kes ${money(stop)}, giriş ${money(entry)}, şimdi ${money(price)}, hedef ${money(target)}">
    <i class="fill ${price >= entry ? 'up' : 'down'}" style="left:${at(a)};width:${((b - a) / (high - low) * 100).toFixed(2)}%"></i>
    ${stop && html`<i class="end" style="left:${at(stop)}"></i>`}
    ${cut ? html`<i class="open"></i>` : html`<i class="end" style="left:${at(target)}"></i>`}
    <i class="entry" style="left:${at(entry)}"></i><i class="now" style="left:${at(price)}"></i></span>`;
}

/** Rank on a scale of 100 with the line where a holding is sold. */
function rankScale(rank, limit) {
  return html`<span class="ranked"><span class="gauge rank" aria-hidden="true"><i class="zone" style="left:${limit}%"></i>
    <i class="end" style="left:0"></i><i class="limit" style="left:${limit}%"></i><i class="now" style="left:${Math.min(rank || 100, 100)}%"></i></span>
    <small class="${!rank || rank > limit ? 'down' : ''}">${rank ? `${num(rank)}. sıra` : 'liste dışı'}</small></span>`;
}

function bar(name, value, words) {
  return html`<li><span class="bar-name">${name}</span><span class="bar-value">${num(value)}</span>
    <span class="bar"><i style="width:${Math.max(0, Math.min(100, value || 0)).toFixed(0)}%"></i></span><small>${words}</small></li>`;
}

/** Opens Google Calendar with the first half hour of the trade day filled in, in the time of its market. */
function calendarLink(day, name, from, to, zone) {
  const at = time => `${day.replaceAll('-', '')}T${time}00`;
  const query = new URLSearchParams({ action: 'TEMPLATE', text: name, dates: `${at(from)}/${at(to)}`, ctz: zone,
    details: 'Satılacakları ve alınacakları uygulamanın Portföy sayfası gösterir.' });
  return html`<a href="https://calendar.google.com/calendar/render?${String(query)}" target="_blank" rel="noopener noreferrer">Takvime ekle</a>`;
}

function facts(rows) {
  return html`<dl class="facts">${rows.filter(Boolean).map(([name, value, note]) => html`<div><dt>${name}</dt><dd>${value}${
    note && html`<small>${note}</small>`}</dd></div>`)}</dl>`;
}

// --- Trades to make, with ticks kept on this device ---

/** trades: [{ id, ticker, words, side }] */
function checklist(key, trades) {
  const done = saved.list(key);
  return html`<ul class="rows">${trades.map(({ id, ticker, words, side }) => html`<li>
    <button class="check" data-do="tick" data-key="${key}" data-id="${id}" aria-pressed="${String(done.has(id))}">
      <span class="box">${icon('check')}</span>
      <span class="who"><b>${ticker}</b><small>${words}</small></span>
      <span class="figures">${side}</span>
    </button></li>`)}</ul>`;
}

/** Price of a stock to buy, and how many when the sum is known. */
function buySide(ticker, price) {
  const row = shareOut(market().budget(), budgetAmount()).find(item => item.ticker === ticker);
  return row?.count ? html`<b>${pieces(row.count)}</b><small>${money(price)}</small>` : html`<b>${money(price)}</b>`;
}

/**
 * The trades of a new list. They stay on the page from the day the list is out until four days after the trade day,
 * or until all are ticked. `exits` were sold by the model after that day. The fresh ones are still to do.
 */
function openTrades(day, today, sells, buys, exits = []) {
  if (ownsAny()) return mineTrades(day, today, sells, exits);
  const key = `bp_trade_done_${state.market === 'us' ? 'us_' : ''}${day}`;
  const passed = day ? daysBetweenIsoDates(day, today) : 5;
  const done = saved.list(key);
  const left = [...sells, ...buys].filter(trade => !done.has(trade.id)).length;
  const fresh = exits.filter(row => !done.has(row.id) && daysBetweenIsoDates(row.day, today) <= 4);
  if (!sells.length && !buys.length || passed > 4 || passed > 0 && !left) return { key, left: 0, fresh, panel: '' };
  const amount = budgetAmount();
  return { key, left: passed > 0 ? left : 0, done: !left && passed === 0, fresh, panel: html`<section class="panel">
    <h2>${longDay(day)} işlemleri</h2>
    ${sells.length > 0 && html`<h3>Önce ${sells.length} satış</h3>${checklist(key, sells)}`}
    ${buys.length > 0 && html`<h3>${sells.length ? 'Sonra ' : ''}${buys.length} alış</h3>${checklist(key, buys)}`}
    <p class="hint">${amount ? `Adetler ${money(amount, 0)} için.` : 'Kaç adet alacağını görmek için paranı yaz.'}
      İşaretler bu cihazda kalır, uygulama emir göndermez.</p>
    <div class="buttons"><button class="button strong" data-do="budget">${amount ? 'Tutarı değiştir' : 'Paramı dağıt'}</button></div>
  </section>` };
}

// --- How much of each stock for a given sum ---

const budgetKey = () => `bp_budget_${state.market}_v1`;
const budgetAmount = () => Number(saved.get(budgetKey())) || 0;

/** plan: { size, share, items: [{ ticker, price }] }. Every one of `size` stocks gets the same sum. */
function shareOut(plan, amount) {
  const each = amount * plan.share / plan.size;
  return plan.items.filter(item => item.price).map(item => {
    const count = roundPieces(each / item.price);
    return { ...item, count, cost: count * item.price };
  });
}

/** BIST sells whole pieces. Brokers sell parts of US stocks. */
const pieceDigits = count => !market().fractional || count >= 100 ? 0 : count >= 1 ? 2 : 4;

function roundPieces(count) {
  return market().fractional ? Number(count.toFixed(pieceDigits(count))) : Math.floor(count + 1e-6);
}

function pieces(count) {
  return `${num(count, pieceDigits(count))} adet`;
}

function budgetSheet() {
  const plan = market().budget();
  const amount = budgetAmount();
  return {
    title: 'Paramı dağıt',
    body: html`
      <section class="panel">
        <label class="amount">Toplam para (${CURRENCY[state.market]})
          <input id="budget" inputmode="numeric" autocomplete="off" enterkeyhint="done" placeholder="100.000" value="${amount ? num(amount) : ''}">
        </label>
        <p class="hint">${plan.note} Yazdığın tutar bu cihazdan çıkmaz.</p>
      </section>
      <div id="budget-result">${budgetResult(plan, amount)}</div>`,
  };
}

function budgetResult(plan, amount) {
  if (!amount) return '';
  const rows = shareOut(plan, amount);
  const spent = rows.reduce((sum, row) => sum + row.cost, 0);
  const empty = plan.size - rows.length;
  const rest = amount * plan.share * rows.length / plan.size - spent;
  return html`
    <section class="panel">${facts([
      ['Hisselere', money(spent, 0), `${rows.length} hisse, her birine ${money(amount * plan.share / plan.size, 0)}`],
      plan.share < 1 && ['Nakitte kalan pay', money(amount * (1 - plan.share), 0), pct(1 - plan.share, 0)],
      empty > 0 && ['Boş yer, nakitte bekler', money(amount * plan.share * empty / plan.size, 0), `${empty} hisselik`],
      rest >= 1 && ['Küsurattan artan', money(rest, 0)],
    ])}</section>
    <section class="panel"><ul class="rows">${rows.map(row => html`<li class="plain"><span class="who"><b>${row.ticker}</b><small>${money(row.price)}</small></span>
      <span class="figures"><b>${pieces(row.count)}</b><small>${money(row.cost, 0)}</small></span></li>`)}</ul>
      ${rows.some(row => !row.count) && html`<p class="hint">0 görünen hissede bir adet bile bu paya sığmıyor.</p>`}
      ${rows.some(row => row.count) && html`<div class="buttons"><button class="button strong" data-do="mine-bought">${ownsAny() ? 'Bunları da aldım, portföyüme ekle' : 'Bunları aldım, portföyüme yaz'}</button></div>
      <p class="hint">Farklı fiyattan veya adetten aldıysan sonra hisse sayfasında düzelt.</p>`}
    </section>`;
}

// --- Settings ---

// applyTheme() is in index.html, because it has to run before the first paint.
const THEMES = [['auto', 'Otomatik'], ['light', 'Açık'], ['dark', 'Koyu']];

function themeSetting() {
  const theme = saved.get('bp_theme_v1') || 'auto';
  return html`<div class="setting"><span>Görünüm</span><div class="segment" role="group" aria-label="Görünüm">
    ${THEMES.map(([id, name]) => html`<button data-do="theme" data-theme-name="${id}" aria-pressed="${String(id === theme)}">${name}</button>`)}
  </div></div>`;
}

// --- What a tap does ---

const actions = {
  market: el => go(state.tab, el.dataset.market),
  tab: el => go(el.dataset.tab),
  stock: el => openSheet(() => market().stock(el.dataset.ticker)),
  sheet: el => openSheet(market().sheets[el.dataset.sheet]),
  budget: () => openSheet(budgetSheet),
  close: closeSheet,
  watch(el) {
    saved.toggle(market().watchKey, el.dataset.ticker);
    paintSheet();
    renderPage();
  },
  view(el) {
    Object.assign(lists[state.market], { view: el.dataset.view, shown: LIST_STEP });
    renderPage();
  },
  range(el) {
    state.range = el.dataset.range;
    paintSheet();
  },
  tick(el) {
    saved.toggle(el.dataset.key, el.dataset.id);
    renderPage();
  },
  theme(el) {
    saved.set('bp_theme_v1', el.dataset.themeName);
    applyTheme();
    renderPage();
  },
  refresh: () => market().refresh(),
  reload: () => window.location.reload(),
};

document.addEventListener('click', event => {
  const el = event.target.closest('[data-do]');
  if (el) actions[el.dataset.do]?.(el);
});

document.addEventListener('input', event => {
  const { id, value } = event.target;
  if (id === 'stock-search') {
    Object.assign(lists[state.market], { query: value, shown: LIST_STEP });
    renderList();
  } else if (id === 'budget') {
    const amount = Number(value.replace(/\D/g, '').slice(0, 12));
    event.target.value = amount ? num(amount) : '';
    saved.set(budgetKey(), String(amount || ''));
    paint(document.getElementById('budget-result'), budgetResult(market().budget(), amount));
  }
});

document.addEventListener('change', event => {
  const { dataset, value } = event.target;
  if (dataset.change === 'sector' || dataset.change === 'sort') {
    Object.assign(lists[state.market], { [dataset.change]: value, shown: LIST_STEP });
    renderList();
  } else if (dataset.change === 'cost') {
    market().saveCosts();
  }
});

/** Runs once all scripts are loaded. */
document.addEventListener('DOMContentLoaded', () => {
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyTheme);
  if (window.history.state?.sheet) window.history.replaceState(null, '');
  if (!market()) state.market = 'bist';
  market().open?.();
  renderPage();
  initApp();
});
