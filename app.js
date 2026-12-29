/**
 * BIST data for the screens: snapshot, prices, performance and startup.
 * Rendering is in ui.js. The US market is in us.js.
 */

window.livePrices = {};
window.livePriceDetails = {};
window.snapshotPrices = {};
window.feedManifest = null;
window.feedBacktestAudit = null;
window.liveFeedGeneratedAt = null;
let dbInstance = null;
let livePriceRefreshTimer = null;
let returnCostSettings = PortfolioCosts.normalizeSettings();

const LIVE_PRICE_FEED_URL = 'https://raw.githubusercontent.com/Somethinglikeu-hub/MobileInv-feed/live-data/live_prices.json';
const LIVE_PRICE_REFRESH_MS = 60_000;
const LIVE_PRICE_REQUEST_TIMEOUT_MS = 7_000;
const RECENT_QUOTE_MAX_AGE_MS = 45 * 60_000;
const USABLE_QUOTE_MAX_AGE_MS = 7 * 24 * 60 * 60_000;

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}

function finiteNumber(value, fallback = 0) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function parseQualityFlags(...payloads) {
  for (const payload of payloads) {
    if (!payload) continue;
    try {
      const parsed = Array.isArray(payload) ? payload : JSON.parse(payload);
      if (Array.isArray(parsed)) {
        return parsed
          .map(item => String(item || '').trim())
          .filter(Boolean);
      }
    } catch {
      // Ignore malformed payloads; the UI should degrade to "no flags".
    }
  }
  return [];
}

const SECTOR_LABELS_TR = {
  agriculture: 'Tarım',
  airlines: 'Havayolu',
  automotive: 'Otomotiv',
  banking_private: 'Bankacılık (Özel)',
  banking_state: 'Bankacılık (Kamu)',
  cement: 'Çimento',
  chemicals: 'Kimya',
  construction: 'İnşaat',
  defense: 'Savunma',
  energy_oil_gas: 'Enerji (Petrol & Gaz)',
  energy_power: 'Enerji (Elektrik)',
  financial_services: 'Finansal Hizmetler',
  food_production: 'Gıda Üretimi',
  food_retail: 'Gıda Perakendesi',
  glass: 'Cam',
  healthcare_pharma: 'Sağlık & İlaç',
  holding_diversified: 'Holding (Çeşitlendirilmiş)',
  holding_industrial: 'Holding (Sınai)',
  industrial_manufacturing: 'Sanayi İmalatı',
  insurance: 'Sigorta',
  logistics: 'Lojistik',
  media: 'Medya',
  mining: 'Madencilik',
  other: 'Diğer',
  paper: 'Kağıt & Ambalaj',
  real_estate: 'Gayrimenkul (GYO)',
  retail_general: 'Perakende (Genel)',
  retail_specialty: 'Perakende (Özel)',
  steel: 'Demir-Çelik',
  technology_hardware: 'Teknoloji (Donanım)',
  technology_software: 'Yazılım',
  Software: 'Yazılım',
  telecom: 'Telekomünikasyon',
  textiles: 'Tekstil',
  tourism_hotels: 'Turizm & Otelcilik',
};

function sectorLabel(slug) {
  if (!slug) return '—';
  if (SECTOR_LABELS_TR[slug]) return SECTOR_LABELS_TR[slug];
  return String(slug).replace(/_/g, ' ').replace(/\b\w/g, ch => ch.toUpperCase());
}

function quoteAgeMs(quoteTime) {
  const timestamp = Date.parse(String(quoteTime || ''));
  const age = Date.now() - timestamp;
  return Number.isFinite(age) && age >= 0 ? age : Infinity;
}

/** Where the shown price comes from: 'delayed' (about 15 minutes), 'last' (older trade) or 'close' (snapshot). */
function getQuoteStatus(ticker) {
  const time = window.livePriceDetails[ticker]?.quote_time;
  if (!time) return { kind: 'close', time: null };
  return { kind: quoteAgeMs(time) <= RECENT_QUOTE_MAX_AGE_MS ? 'delayed' : 'last', time };
}

// --- Service worker ---

if ('serviceWorker' in navigator) {
  const hadServiceWorkerController = Boolean(navigator.serviceWorker.controller);
  let isReloadingForServiceWorkerUpdate = false;

  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadServiceWorkerController || isReloadingForServiceWorkerUpdate) return;
    isReloadingForServiceWorkerUpdate = true;
    window.location.reload();
  });

  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' })
      .then(async reg => {
        console.log('[PWA] Service Worker registered:', reg.scope);
        try {
          await reg.update();
        } catch (updateError) {
          console.warn('[PWA] Update check skipped:', updateError);
        }

        if (reg.waiting) {
          reg.waiting.postMessage({ type: 'SKIP_WAITING' });
        }

        reg.addEventListener('updatefound', () => {
          const installingWorker = reg.installing;
          if (!installingWorker) return;

          installingWorker.addEventListener('statechange', () => {
            if (installingWorker.state === 'installed' && navigator.serviceWorker.controller) {
              installingWorker.postMessage({ type: 'SKIP_WAITING' });
            }
          });
        });
      })
      .catch(err => console.error('[PWA] Service Worker registration failed:', err));
  });
}

// --- Snapshot kept on the device (IndexedDB) ---

const IDB_NAME = 'BistPickerCache';
const IDB_VERSION = 3;
const STORE_NAME = 'snapshots';
const LEGACY_USER_STORE_NAME = 'user-data';
const RETURN_COST_SETTINGS_KEY = 'bp_return_cost_settings_v1';

function openIDB() {
  return new Promise((resolve, reject) => {
    let timedOut = false;
    const timeout = setTimeout(() => {
      timedOut = true;
      reject(new Error('IndexedDB open timeout (iOS Safari workaround)'));
    }, 10000);

    try {
      const request = indexedDB.open(IDB_NAME, IDB_VERSION);
      request.onupgradeneeded = (e) => {
        const db = e.target.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        }
        if (db.objectStoreNames.contains(LEGACY_USER_STORE_NAME)) {
          db.deleteObjectStore(LEGACY_USER_STORE_NAME);
        }
      };
      request.onsuccess = (e) => {
        clearTimeout(timeout);
        if (timedOut) e.target.result.close();
        else resolve(e.target.result);
      };
      request.onerror = (e) => {
        clearTimeout(timeout);
        reject(request.error || new Error('IndexedDB error'));
      };
    } catch (err) {
      clearTimeout(timeout);
      reject(err);
    }
  });
}

async function snapshotTransaction(mode, operation) {
  const db = await openIDB();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, mode);
      tx.onabort = () => reject(tx.error || new Error('Snapshot transaction aborted'));
      const request = operation(tx.objectStore(STORE_NAME));
      // A put can succeed while its transaction still fails, e.g. on quota.
      tx.oncomplete = () => resolve(request.result);
    });
  } finally {
    db.close();
  }
}

async function getCachedSnapshot() {
  try {
    return await snapshotTransaction('readonly', store => store.get(1)) || null;
  } catch (err) {
    console.warn('[DB] IndexedDB load failed:', err);
    return null;
  }
}

function setCachedSnapshot(data) {
  return snapshotTransaction('readwrite', store => store.put({ id: 1, ...data }));
}

// --- Commission settings and return math ---

function loadReturnCostSettings() {
  try {
    return PortfolioCosts.normalizeSettings(JSON.parse(
      localStorage.getItem(RETURN_COST_SETTINGS_KEY) || '{}'
    ));
  } catch {
    return PortfolioCosts.normalizeSettings();
  }
}

function saveReturnCostSettings(settings) {
  returnCostSettings = PortfolioCosts.normalizeSettings(settings);
  try {
    localStorage.setItem(RETURN_COST_SETTINGS_KEY, JSON.stringify(returnCostSettings));
  } catch { /* private mode / quota */ }
  return returnCostSettings;
}

function modelPositionResult(position, exitPrice, options = {}) {
  const entryPrice = finiteNumber(position.entry_price, null);
  const normalizedExit = finiteNumber(exitPrice, null);
  return {
    entryPrice,
    exitPrice: normalizedExit,
    returnFraction: PortfolioCosts.calculateTradeReturn({
      entryPrice,
      exitPrice: normalizedExit,
      buyCostPct: returnCostSettings.buyCostPct,
      sellCostPct: returnCostSettings.sellCostPct,
      view: returnCostSettings.returnView,
      includeBuyCost: options.includeBuyCost !== false,
      includeSellCost: options.includeSellCost !== false,
    }),
  };
}

// --- Snapshot download ---

function validateSnapshotManifest(value) {
  if (!value || typeof value !== 'object' || !value.snapshot || typeof value.snapshot !== 'object') {
    throw new Error('Manifest yapısı geçersiz.');
  }

  const filename = String(value.snapshot.filename || '');
  const sha256 = String(value.snapshot.sha256 || '').toLowerCase();
  const sizeBytes = Number(value.snapshot.size_bytes);

  if (!/^[a-zA-Z0-9._-]+$/.test(filename)) {
    throw new Error('Manifest snapshot dosya adı geçersiz.');
  }
  if (!/^[a-f0-9]{64}$/.test(sha256)) {
    throw new Error('Manifest snapshot SHA-256 değeri geçersiz.');
  }
  if (!Number.isSafeInteger(sizeBytes) || sizeBytes <= 0) {
    throw new Error('Manifest snapshot boyutu geçersiz.');
  }

  return value;
}

async function sha256Hex(arrayBuffer) {
  if (!globalThis.crypto?.subtle) {
    console.warn('[DB] Web Crypto unavailable; snapshot hash validation skipped.');
    return null;
  }
  const digest = await crypto.subtle.digest('SHA-256', arrayBuffer);
  return Array.from(new Uint8Array(digest))
    .map(byte => byte.toString(16).padStart(2, '0'))
    .join('');
}

async function fetchWithProgress(url, onProgress, options = {}) {
  const { timeout = 180000, expectedSize, ...fetchOptions } = options;
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeout);

  try {
    const response = await fetch(url, { ...fetchOptions, signal: controller.signal });
    if (!response.ok) throw new Error(`HTTP ${response.status} ${response.statusText}`);

    // Content-Length may be absent or describe a different transfer encoding.
    // Bound the allocation even if the manifest is malformed.
    if (!response.body?.getReader || !Number.isSafeInteger(expectedSize) ||
        expectedSize <= 0 || expectedSize > 64 * 1024 * 1024) {
      const buf = await response.arrayBuffer();
      onProgress(100);
      return buf;
    }

    const reader = response.body.getReader();
    const result = new Uint8Array(expectedSize);
    let loaded = 0;
    let lastPercent = -1;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (loaded + value.byteLength > expectedSize) {
        controller.abort();
        throw new Error('Snapshot boyutu manifest değerini aşıyor.');
      }
      result.set(value, loaded);
      loaded += value.byteLength;
      const percent = Math.floor(loaded * 100 / expectedSize);
      if (percent !== lastPercent) {
        onProgress(percent);
        lastPercent = percent;
      }
    }
    if (loaded !== expectedSize) {
      throw new Error(`Snapshot boyutu uyuşmuyor (${loaded}/${expectedSize}).`);
    }
    return result.buffer;
  } finally {
    clearTimeout(timeoutId);
  }
}

async function downloadSnapshot(manifest, onProgress) {
  const downloadUrl = `./${manifest.snapshot.filename}?t=${Date.now()}`;
  const arrayBuffer = await fetchWithProgress(downloadUrl, onProgress, {
    expectedSize: Number(manifest.snapshot.size_bytes)
  });

  if (arrayBuffer.byteLength !== Number(manifest.snapshot.size_bytes)) {
    throw new Error(
      `Snapshot boyutu uyuşmuyor (${arrayBuffer.byteLength}/${manifest.snapshot.size_bytes}).`
    );
  }

  const actualHash = await sha256Hex(arrayBuffer);
  if (actualHash && actualHash !== manifest.snapshot.sha256.toLowerCase()) {
    throw new Error('Snapshot bütünlük kontrolü başarısız (SHA-256 uyuşmuyor).');
  }

  return pako.ungzip(new Uint8Array(arrayBuffer));
}

// --- SQL ---

function queryAll(sql, params = {}) {
  if (!dbInstance) {
    console.error('[SQL] DB is not initialized!');
    return [];
  }
  let stmt = null;
  try {
    stmt = dbInstance.prepare(sql);
    stmt.bind(params);
    const list = [];
    while (stmt.step()) {
      list.push(stmt.getAsObject());
    }
    return list;
  } catch (e) {
    console.error('[SQL] Error executing query:', sql, params, e);
    return [];
  } finally {
    if (stmt) stmt.free();
  }
}

function queryOne(sql, params = {}) {
  const rows = queryAll(sql, params);
  return rows.length > 0 ? rows[0] : null;
}

// Load snapshot prices immediately so offline startup always has a fallback.
function loadSnapshotPrices(tickers) {
  window.livePrices = {};
  window.livePriceDetails = {};
  window.snapshotPrices = {};
  tickers.forEach(t => {
    const row = queryOne(`
      SELECT close FROM price_history_730d
      WHERE company_id = (SELECT id FROM companies WHERE ticker = :ticker LIMIT 1)
      ORDER BY date DESC LIMIT 1
    `, { ':ticker': t });
    if (row) {
      window.snapshotPrices[t] = row.close;
      window.livePrices[t] = row.close;
    }
  });

  const xu100Row = queryOne(`
    SELECT close FROM price_history_730d
    WHERE company_id = (SELECT id FROM companies WHERE ticker = 'XU100' LIMIT 1)
    ORDER BY date DESC LIMIT 1
  `);
  if (xu100Row) {
    window.snapshotPrices['XU100'] = xu100Row.close;
    window.livePrices['XU100'] = xu100Row.close;
  }
}

// --- Near-live prices ---

function validateLivePriceFeed(value) {
  if (
    !value ||
    typeof value !== 'object' ||
    value.schema_version !== 1 ||
    !value.prices ||
    typeof value.prices !== 'object'
  ) {
    throw new Error('Canlı fiyat feed yapısı geçersiz.');
  }
  const generatedAge = quoteAgeMs(value.generated_at);
  if (generatedAge > USABLE_QUOTE_MAX_AGE_MS) {
    throw new Error('Canlı fiyat feed verisi çok eski.');
  }
  return value;
}

/** The last day of the BIST 100 in the snapshot. In the evening it can be one day behind the stocks. */
function getIndexCloseDay() {
  return queryOne(`SELECT MAX(date) AS date FROM price_history_730d
    WHERE close > 0 AND company_id = (SELECT id FROM companies WHERE ticker = 'XU100')`)?.date || null;
}

/** Then the quote of that day is its close. */
function fillIndexClose(quote) {
  const day = getPriceDataState().stockPriceDate;
  if (!(getIndexCloseDay() < day) || !usableQuote(quote?.quote_time, null)
    || marketDay.format(Date.parse(quote.quote_time)) !== day) return;
  dbInstance.run(`INSERT OR REPLACE INTO price_history_730d (company_id, date, close, adjusted_close)
    SELECT id, :day, :price, :price FROM companies WHERE ticker = 'XU100'`, { ':day': day, ':price': quote.price });
  window.snapshotPrices.XU100 = window.livePrices.XU100 = quote.price;
  rerenderLivePriceConsumers();
}

async function refreshLivePrices() {
  const controller = new AbortController();
  const timeout = setTimeout(
    () => controller.abort(),
    LIVE_PRICE_REQUEST_TIMEOUT_MS
  );
  try {
    const response = await fetch(`${LIVE_PRICE_FEED_URL}?t=${Date.now()}`, {
      cache: 'no-store',
      signal: controller.signal
    });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    const feed = validateLivePriceFeed(await response.json());
    window.liveFeedGeneratedAt = feed.generated_at || null;
    fillIndexClose(feed.prices.XU100);
    const closeDay = getPriceDataState().stockPriceDate;
    // After a session some stocks get the close of that day hours later. Until then their quote is newer than their close.
    const closeDays = new Map(getBistStocks().map(row => [row.ticker, row.closeDate]));
    const nextPrices = { ...window.snapshotPrices };
    const nextDetails = {};
    let updated = 0;
    for (const [ticker, quote] of Object.entries(feed.prices)) {
      if (!quote || typeof quote !== 'object') continue;
      const price = finiteNumber(quote.price, 0);
      if (price <= 0 || !usableQuote(quote.quote_time, closeDays.get(ticker) || closeDay)) {
        continue;
      }
      nextPrices[ticker] = price;
      nextDetails[ticker] = {
        price,
        quote_time: quote.quote_time,
        source: feed.source || 'Yahoo Finance'
      };
      updated += 1;
    }
    if (updated > 0) {
      window.livePrices = nextPrices;
      window.livePriceDetails = nextDetails;
      console.info(`[Price] Updated ${updated} near-live quotes.`);
      rerenderLivePriceConsumers();
      return true;
    }
    throw new Error('Feed içinde kullanılabilir fiyat bulunamadı.');
  } catch (error) {
    if (Object.keys(window.livePriceDetails).length) {
      window.livePriceDetails = {};
      window.livePrices = { ...window.snapshotPrices };
      window.liveFeedGeneratedAt = null;
      rerenderLivePriceConsumers();
    }
    console.warn('[Price] Near-live feed unavailable; snapshot prices retained:', error);
    return false;
  } finally {
    clearTimeout(timeout);
  }
}

function startLivePriceRefresh() {
  if (livePriceRefreshTimer) clearInterval(livePriceRefreshTimer);
  let refreshing = false;
  const refreshVisible = () => {
    if (!document.hidden && !refreshing) {
      refreshing = true;
      refreshLivePrices().finally(() => { refreshing = false; });
    }
  };
  document.addEventListener('visibilitychange', refreshVisible);
  refreshVisible();
  livePriceRefreshTimer = setInterval(refreshVisible, LIVE_PRICE_REFRESH_MS);
}

// --- Performance since the start of live tracking ---

function getPriceOnOrBefore(ticker, dateStr) {
  const row = queryOne(`
    SELECT close FROM price_history_730d 
    WHERE company_id = (SELECT id FROM companies WHERE ticker = :ticker LIMIT 1) 
      AND date <= :date 
    ORDER BY date DESC LIMIT 1
  `, { ':ticker': ticker, ':date': dateStr });
  return row ? row.close : null;
}

const LIVE_TRACKING_START_DATE = '2026-05-21';

function modelCyclePositionResult({
  ticker,
  selectionDate,
  cycleStart,
  modelEntryPrice,
  modelExitPrice,
  includeSellCost,
}) {
  const entryPrice = finiteNumber(modelEntryPrice, null);
  const exitPrice = finiteNumber(modelExitPrice, null);
  const returnFraction = PortfolioCosts.calculateTradeReturn({
    entryPrice,
    exitPrice,
    buyCostPct: returnCostSettings.buyCostPct,
    sellCostPct: returnCostSettings.sellCostPct,
    view: returnCostSettings.returnView,
    includeBuyCost: selectionDate === cycleStart,
    includeSellCost,
  });
  return {
    ticker,
    entryPrice,
    exitPrice,
    returnPct: returnFraction,
  };
}

// B1 continuity (v16): held positions keep their ORIGINAL selection_date and
// no longer produce an exit row every rotation, so cohort-by-selection_date
// grouping under-counts held names. When the snapshot carries
// portfolio_cycle_marks (one ref price per position per rotation), period
// records are built mark-to-mark; legacy snapshots fall back to the old
// cohort logic below.
function buildWeeklyPerformanceRecords(dbPositions, livePrices) {
  let marks = [];
  const todayDate = localIsoDate();
  try {
    marks = queryAll(`
      SELECT * FROM portfolio_cycle_marks
      WHERE cycle_date >= :startDate AND cycle_date <= :todayDate
      ORDER BY cycle_date ASC, sort_order ASC
    `, {
      ':startDate': LIVE_TRACKING_START_DATE,
      ':todayDate': todayDate,
    });
  } catch { /* pre-B1 snapshot — no marks table */ }

  if (marks.length > 0) {
    // Marks start at the first post-B1 rotation; earlier periods still come
    // from the legacy cohort reconstruction so history doesn't lose them.
    const firstMarkDate = marks[0].cycle_date;
    const markRecords = buildCycleMarkRecords(marks, dbPositions, livePrices);
    const legacyRecords = buildLegacyCohortRecords(dbPositions, livePrices,
      marks.filter(mark => mark.cycle_date === firstMarkDate))
      .filter(rec => rec.weekStartDate < firstMarkDate && rec.isCompleted);
    return [...legacyRecords, ...markRecords]
      .sort((a, b) => a.weekStartDate.localeCompare(b.weekStartDate));
  }
  return buildLegacyCohortRecords(dbPositions, livePrices);
}

function buildCycleMarkRecords(marks, dbPositions, livePrices) {
  const todayDate = localIsoDate();
  const exitRows = queryAll(`
    SELECT * FROM portfolio_history
    WHERE exit_date IS NOT NULL AND exit_date > :startDate
      AND exit_date <= :todayDate
    ORDER BY exit_date ASC, sort_order ASC
  `, {
    ':startDate': LIVE_TRACKING_START_DATE,
    ':todayDate': todayDate,
  });
  const pendingExitRows = queryAll(`
    SELECT * FROM portfolio_history
    WHERE exit_date > :todayDate
    ORDER BY exit_date ASC, sort_order ASC
  `, { ':todayDate': todayDate });

  const byCycle = new Map();
  marks.forEach(mark => {
    if (!byCycle.has(mark.cycle_date)) byCycle.set(mark.cycle_date, []);
    byCycle.get(mark.cycle_date).push(mark);
  });
  const cycleDates = [...byCycle.keys()].sort();
  const records = [];

  // A stop, target or thesis exit that ended a position before the next rotation. A thesis exit
  // found in Friday's data is dated before the Monday it belongs to.
  const findSale = (ticker, start, end) => exitRows.find(row => row.ticker === ticker
    && row.exit_reason !== 'REBALANCE' && finiteNumber(row.exit_price) > 0
    && (row.exit_date >= start || row.selection_date === start)
    && (!end || row.exit_date < end));
  const findPendingExit = ticker => pendingExitRows.find(row => row.ticker === ticker);
  const selectionDateFor = (ticker, cycleDate) => {
    const candidates = [
      ...dbPositions.filter(row => row.ticker === ticker),
      ...exitRows.filter(row => row.ticker === ticker),
    ]
      .filter(row => row.selection_date && row.selection_date <= cycleDate)
      .sort((a, b) => b.selection_date.localeCompare(a.selection_date));
    return candidates[0]?.selection_date || cycleDate;
  };

  // Completed periods: consecutive mark dates C1 -> C2. Per stock the period
  // return is (next mark ref | realized exit) / this mark ref.
  for (let i = 0; i < cycleDates.length - 1; i++) {
    const c1 = cycleDates[i];
    const c2 = cycleDates[i + 1];
    const nextByTicker = new Map(byCycle.get(c2).map(m => [m.ticker, m]));
    const stockRecords = [];
    byCycle.get(c1).forEach(mark => {
      const ref = finiteNumber(mark.ref_price);
      if (!(ref > 0)) return;
      // The sale comes first: the next rotation may have bought the same stock again.
      let exitRow = findSale(mark.ticker, c1, c2);
      const nextMark = exitRow ? null : nextByTicker.get(mark.ticker);
      let endPrice = nextMark ? finiteNumber(nextMark.ref_price, null) : null;
      if (endPrice == null) {
        exitRow ||= exitRows.find(row => row.ticker === mark.ticker && row.exit_date === c2);
        if (exitRow && exitRow.exit_price != null) endPrice = finiteNumber(exitRow.exit_price, null);
      }
      if (endPrice == null || !(endPrice > 0)) return;
      stockRecords.push(modelCyclePositionResult({
        ticker: mark.ticker,
        selectionDate: exitRow?.selection_date || selectionDateFor(mark.ticker, c1),
        cycleStart: c1,
        modelEntryPrice: ref,
        modelExitPrice: endPrice,
        includeSellCost: !nextMark,
      }));
    });
    if (stockRecords.length === 0) continue;

    const bistStart = getPriceOnOrBefore('XU100', c1);
    const bistEnd = getPriceOnOrBefore('XU100', c2);
    if (!(bistStart > 0) || bistEnd == null) continue;
    records.push({
      weekStartDate: c1,
      weekEndDate: c2,
      positions: stockRecords,
      portfolioReturn: stockRecords.reduce((s, r) => s + r.returnPct, 0) / stockRecords.length,
      bist100StartPrice: bistStart,
      bist100EndPrice: bistEnd,
      bist100Return: bistEnd / bistStart - 1.0,
      isCompleted: true,
    });
  }

  // Active period: latest marks vs live/current prices, plus positions the
  // pipeline already closed after that rotation (realized returns).
  const cLast = cycleDates[cycleDates.length - 1];
  const posByTicker = new Map(dbPositions.map(p => [p.ticker, p]));
  const activeStocks = [];
  byCycle.get(cLast).forEach(mark => {
    const ref = finiteNumber(mark.ref_price);
    if (!(ref > 0)) return;
    const pos = posByTicker.get(mark.ticker);
    if (pos && (!pos.selection_date || pos.selection_date <= todayDate)) {
      const latest = finiteNumber(livePrices[mark.ticker] ?? pos.current_price, null);
      if (latest != null && latest > 0) {
        activeStocks.push(modelCyclePositionResult({
          ticker: mark.ticker,
          selectionDate: pos.selection_date || cLast,
          cycleStart: cLast,
          modelEntryPrice: ref,
          modelExitPrice: latest,
          includeSellCost: true,
        }));
      }
      return;
    }
    const pendingExit = findPendingExit(mark.ticker);
    if (pendingExit && finiteNumber(pendingExit.exit_price, null) > 0) {
      activeStocks.push(modelCyclePositionResult({
        ticker: mark.ticker,
        selectionDate: pendingExit.selection_date || cLast,
        cycleStart: cLast,
        modelEntryPrice: ref,
        modelExitPrice: finiteNumber(pendingExit.exit_price),
        includeSellCost: false,
      }));
      return;
    }
    const exitRow = findSale(mark.ticker, cLast, null);
    if (exitRow && exitRow.exit_price != null && finiteNumber(exitRow.exit_price) > 0) {
      activeStocks.push(modelCyclePositionResult({
        ticker: mark.ticker,
        selectionDate: exitRow.selection_date || cLast,
        cycleStart: cLast,
        modelEntryPrice: ref,
        modelExitPrice: finiteNumber(exitRow.exit_price),
        includeSellCost: true,
      }));
    }
  });

  const bistStart = getPriceOnOrBefore('XU100', cLast);
  const latestPriceDate = getPriceDataState().stockPriceDate;
  const endDate = latestPriceDate || cLast;
  const bistEnd = getBenchmarkEndPrice(endDate);
  if (activeStocks.length > 0 && bistStart > 0 && bistEnd != null) {
    records.push({
      weekStartDate: cLast,
      weekEndDate: endDate,
      positions: activeStocks,
      portfolioReturn: activeStocks.reduce((s, r) => s + r.returnPct, 0) / activeStocks.length,
      bist100StartPrice: bistStart,
      bist100EndPrice: bistEnd,
      bist100Return: bistEnd / bistStart - 1.0,
      isCompleted: false,
    });
  }

  return records.sort((a, b) => a.weekStartDate.localeCompare(b.weekStartDate));
}

function buildLegacyCohortRecords(dbPositions, livePrices, firstMarks = []) {
  const todayDate = localIsoDate();
  // From the first mark on, the marks carry the record. A stock that the last cohort still held on
  // that day leaves the cohort at the price of its mark, otherwise the weeks after it count twice.
  const handover = firstMarks[0]?.cycle_date;
  const handoverPrices = new Map(firstMarks.map(mark => [mark.ticker, mark.ref_price]));
  const completedRows = queryAll(`
    SELECT * FROM portfolio_history
    WHERE selection_date >= :startDate
      AND selection_date IS NOT NULL
      AND exit_date IS NOT NULL
      AND exit_date <= :todayDate
    ORDER BY selection_date ASC, exit_date ASC, sort_order ASC
  `, {
    ':startDate': LIVE_TRACKING_START_DATE,
    ':todayDate': todayDate,
  });

  const activeStart = dbPositions
    .filter(position => !position.selection_date || position.selection_date <= todayDate)
    .map(position => position.selection_date)
    .filter(Boolean)
    .sort()
    .pop() || null;

  // Group by selection COHORT (rotation date) only. The old
  // `selection|exit` pair key split a cohort into two pseudo-weeks when
  // the pipeline stop-exited one name midweek (auto exits are live since
  // 2026-07-02), double-counting that week in the cumulative product.
  // A stopped position keeps its own realized exit; the freed slot sits
  // in cash, so the equal-weight mean of per-position returns is exact.
  // The still-active cohort is excluded here — it's rendered by the live
  // block below together with its already-realized exits.
  const cohorts = new Map();
  completedRows.forEach(row => {
    if (activeStart && row.selection_date === activeStart) return;
    if (!cohorts.has(row.selection_date)) cohorts.set(row.selection_date, []);
    cohorts.get(row.selection_date).push(row);
  });

  const records = [];
  cohorts.forEach((rows, startDate) => {
    const carriedOver = row => Boolean(handover && startDate < handover && row.exit_date > handover);
    const stockRecords = rows
      .filter(row => row.entry_price > 0 && row.exit_price != null)
      .map(row => {
        const carried = carriedOver(row);
        const price = carried
          ? handoverPrices.get(row.ticker) ?? getPriceOnOrBefore(row.ticker, handover)
          : row.exit_price;
        const result = modelPositionResult(row, price, { includeSellCost: !carried });
        return {
          ticker: row.ticker,
          entryPrice: result.entryPrice,
          exitPrice: result.exitPrice,
          returnPct: result.returnFraction,
        };
      })
      .filter(row => row.returnPct != null);
    if (stockRecords.length === 0) return;

    const endDate = rows.map(row => (carriedOver(row) ? handover : row.exit_date)).sort().pop();
    const bistStart = getPriceOnOrBefore('XU100', startDate);
    const bistEnd = getPriceOnOrBefore('XU100', endDate);
    if (!(bistStart > 0) || bistEnd == null) return;

    records.push({
      weekStartDate: startDate,
      weekEndDate: endDate,
      positions: stockRecords,
      portfolioReturn: stockRecords.reduce((sum, stock) => sum + stock.returnPct, 0) / stockRecords.length,
      bist100StartPrice: bistStart,
      bist100EndPrice: bistEnd,
      bist100Return: bistEnd / bistStart - 1.0,
      isCompleted: true
    });
  });

  if (activeStart && activeStart >= LIVE_TRACKING_START_DATE) {
    const liveStocks = dbPositions
      .filter(position => position.selection_date === activeStart)
      .map(position => {
        const modelEntry = position.entry_price || position.current_price;
        const latest = livePrices[position.ticker] || position.current_price || modelEntry;
        const result = modelPositionResult(position, latest);
        if (!(result.entryPrice > 0) || result.exitPrice == null || result.returnFraction == null) return null;
        return {
          ticker: position.ticker,
          entryPrice: result.entryPrice,
          exitPrice: result.exitPrice,
          returnPct: result.returnFraction,
        };
      })
      .filter(Boolean);

    // Positions from this cohort that the pipeline already closed
    // (stop-loss / target) contribute their REALIZED return to the week.
    const realizedStocks = completedRows
      .filter(row => row.selection_date === activeStart
        && row.entry_price > 0 && row.exit_price != null)
      .map(row => {
        const result = modelPositionResult(row, row.exit_price);
        return {
          ticker: row.ticker,
          entryPrice: result.entryPrice,
          exitPrice: result.exitPrice,
          returnPct: result.returnFraction,
        };
      })
      .filter(row => row.returnPct != null);

    const activeStocks = [...liveStocks, ...realizedStocks];

    const bistStart = getPriceOnOrBefore('XU100', activeStart);
    const latestPriceDate = getPriceDataState().stockPriceDate;
    const endDate = latestPriceDate || activeStart;
    const bistEnd = getBenchmarkEndPrice(endDate);

    if (activeStocks.length > 0 && bistStart > 0 && bistEnd != null) {
      records.push({
        weekStartDate: activeStart,
        weekEndDate: endDate,
        positions: activeStocks,
        portfolioReturn: activeStocks.reduce((sum, stock) => sum + stock.returnPct, 0) / activeStocks.length,
        bist100StartPrice: bistStart,
        bist100EndPrice: bistEnd,
        bist100Return: bistEnd / bistStart - 1.0,
        isCompleted: false
      });
    }
  }

  return records.sort((a, b) => a.weekStartDate.localeCompare(b.weekStartDate));
}

// --- Dates and freshness ---

// Business days elapsed strictly after dateStr up to today. Morning cron
// runs legitimately carry the previous close, so 0-1 business days is fresh.
function businessDaysSince(dateStr) {
  const start = new Date(`${dateStr}T00:00:00`);
  if (Number.isNaN(start.getTime())) return null;
  const now = new Date(localIsoDate() + "T00:00:00");
  let count = 0;
  const cursor = new Date(start);
  cursor.setDate(cursor.getDate() + 1);
  while (cursor <= now && count < 60) {
    const dow = cursor.getDay();
    if (dow !== 0 && dow !== 6) count += 1;
    cursor.setDate(cursor.getDate() + 1);
  }
  return count;
}

function getSnapshotMetadata() {
  return queryOne('SELECT snapshot_date, latest_price_date, exported_at FROM snapshot_metadata WHERE id = 1') || {};
}

function getMarketWidePriceDate() {
  const rows = queryAll(`
    SELECT ph.date AS date, COUNT(DISTINCT ph.company_id) AS company_count
    FROM price_history_730d ph
    JOIN companies c ON c.id = ph.company_id
    WHERE c.ticker != 'XU100'
      AND c.is_active = 1
    GROUP BY ph.date
    ORDER BY ph.date DESC
    LIMIT 20
  `);
  if (rows.length === 0) {
    return getSnapshotMetadata().latest_price_date || null;
  }

  const maxCoverage = rows.reduce(
    (max, row) => Math.max(max, finiteNumber(row.company_count, 0)),
    0
  );
  const coverageFloor = Math.max(1, Math.floor(maxCoverage * 0.5));
  const broadDate = rows.find(row => finiteNumber(row.company_count, 0) >= coverageFloor);
  return broadDate?.date || rows[0]?.date || null;
}

// Computed once per immutable SQLite snapshot, shared by all screens.
let priceStateCache;
function getPriceDataState() {
  return priceStateCache ??= readPriceDataState();
}

const marketDay = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit'
});

function usableQuote(time, closeDay) {
  const timestamp = Date.parse(time);
  if (!Number.isFinite(timestamp) || quoteAgeMs(time) > USABLE_QUOTE_MAX_AGE_MS) return false;
  // The daily series already contains the completed close for this day.
  return !closeDay || marketDay.format(timestamp) > closeDay;
}

function readPriceDataState() {
  const metadata = getSnapshotMetadata();
  const stockPriceDate = getMarketWidePriceDate();
  const metadataPriceDate = metadata.latest_price_date || null;
  return {
    portfolioDate: queryAll('SELECT * FROM open_positions')
      .map(pos => pos.cycle_ref_date || pos.selection_date)
      .filter(Boolean).sort().pop() || metadata.snapshot_date || null,
    exportedAt: metadata.exported_at || null,
    metadataPriceDate,
    stockPriceDate: stockPriceDate || metadataPriceDate,
    hasMetadataMismatch: Boolean(
      stockPriceDate && metadataPriceDate && stockPriceDate !== metadataPriceDate
    )
  };
}

function getBenchmarkEndPrice(endDate) {
  const liveBenchmark = finiteNumber(window.livePrices.XU100, 0);
  if (getQuoteStatus('XU100').kind !== 'close' && liveBenchmark > 0) return liveBenchmark;
  return getPriceOnOrBefore('XU100', endDate);
}

const watchKey = 'bist_picker_watch_v1';

function searchKey(text) {
  return String(text || '').replace(/ı/g, 'i').normalize('NFD').replace(/\p{M}/gu, '').toUpperCase();
}

function daysBetweenIsoDates(startDate, endDate) {
  const startMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(startDate || ''));
  const endMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(endDate || ''));
  if (!startMatch || !endMatch) return null;
  const start = Date.UTC(Number(startMatch[1]), Number(startMatch[2]) - 1, Number(startMatch[3]));
  const end = Date.UTC(Number(endMatch[1]), Number(endMatch[2]) - 1, Number(endMatch[3]));
  return Math.round((end - start) / 86400000);
}

function localIsoDate(value = new Date()) {
  return marketDay.format(value);
}

// --- What the screens show about BIST ---

const FINANCE_TYPES = ['BANK', 'FINANCIAL', 'HOLDING', 'REIT', 'INSURANCE'];
const BLOCKERS = [
  [/^Data-Unscorable/, 'Mali verisi yetersiz, puanlanamıyor'],
  [/^Risk tier/, 'Risk sınıfı yüksek'],
  [/^Halka aciklik </, 'Halka açıklığı %25’in altında'],
  [/^Halka aciklik verisi/, 'Halka açıklık oranı bilinmiyor'],
  [/^Son donem zarar/, 'Son dönemde zarar etti'],
  [/^Likidite/, 'Günlük işlem hacmi çok düşük'],
  [/^Piotroski/, 'Bilanço sağlığı zayıf'],
  [/^Veri kapsami/, 'Mali verisi eksik'],
];

/**
 * Why the model does not buy this company, or null when it can. Mirrors the backend's universe:
 * core companies, plus the finance group under its own limits.
 */
function buyBlocker(row) {
  if (row.alpha_core_eligible) return null;
  if (!FINANCE_TYPES.includes(row.type)) {
    if (row.type === 'SPORT') return 'Spor kulüpleri alınmıyor';
    const known = BLOCKERS.find(([pattern]) => pattern.test(row.alpha_primary_blocker || ''));
    return known ? known[1] : 'Modelin alım şartlarını karşılamıyor';
  }
  const float = mixedScalePercent(row.free_float_pct);
  if (row.ranking_score == null) return 'Mali verisi yetersiz, puanlanamıyor';
  if (row.risk === 'HIGH') return 'Risk sınıfı yüksek';
  if (float == null) return 'Halka açıklık oranı bilinmiyor';
  if (float < 25) return 'Halka açıklığı %25’in altında';
  if (!(row.data_completeness >= 60)) return 'Mali verisi eksik';
  if (!(row.avg_volume_try >= 50e6)) return 'Günlük işlem hacmi çok düşük';
  return null;
}

/** Some free-float values are stored as a fraction. */
function mixedScalePercent(value) {
  if (value === null || value === undefined || value === '') return null;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return null;
  return Math.abs(parsed) <= 1 ? parsed * 100 : parsed;
}

let bistStocksCache;
/** Every active company with its scores, last close and last daily change. Read once per snapshot. */
function getBistStocks() {
  if (bistStocksCache) return bistStocksCache;
  const last = new Map();
  // The two newest closes of each company, on today's share count.
  for (const row of queryAll(`
    SELECT company_id AS id, date, COALESCE(adjusted_close, close) AS close FROM price_history_730d
    WHERE close > 0 AND date >= (SELECT date(MAX(date), '-30 days') FROM price_history_730d)
    ORDER BY company_id, date DESC`)) {
    if (!last.has(row.id)) last.set(row.id, []);
    if (last.get(row.id).length < 2) last.get(row.id).push(row);
  }
  let place = 0;
  const held = new Set(queryAll('SELECT ticker FROM open_positions').map(pos => pos.ticker));
  bistStocksCache = queryAll('SELECT * FROM scoring_latest WHERE is_active = 1 ORDER BY ranking_score DESC')
    .map(row => {
      const [now, before] = last.get(row.company_id) || [];
      const blocker = buyBlocker(row);
      return {
        ...row,
        blocker,
        held: held.has(row.ticker),
        place: blocker ? null : ++place,
        close: now?.close ?? null,
        closeDate: now?.date ?? null,
        change: before ? now.close / before.close - 1 : null,
        flags: parseQualityFlags(row.quality_flags_json),
        key: searchKey(`${row.ticker} ${row.name || ''}`),
      };
    });
  return bistStocksCache;
}

/** Open positions with today's price, result and distance to the stop. */
function getBistPositions() {
  const state = getPriceDataState();
  return queryAll('SELECT * FROM open_positions ORDER BY sort_order ASC').map(pos => {
    const quote = getQuoteStatus(pos.ticker);
    const price = finiteNumber(window.livePrices[pos.ticker] ?? pos.current_price, 0) || null;
    const pricedThrough = quote.time ? marketDay.format(Date.parse(quote.time)) : state.stockPriceDate;
    const entry = finiteNumber(pos.entry_price, 0) || null;
    const planned = Boolean(pos.selection_date && pricedThrough && pos.selection_date > pricedThrough);
    const stop = finiteNumber(pos.stop_loss_price, 0) > 0 ? pos.stop_loss_price : null;
    const target = finiteNumber(pos.target_price, 0) > 0 ? pos.target_price : null;
    return {
      ...pos, price, entry, stop, target, planned,
      result: !planned && entry && price ? price / entry - 1 : null,
      stopLoss: stop && price ? 1 - stop / price : null,
      flags: parseQualityFlags(pos.quality_flags_json),
    };
  });
}

/**
 * What the last rotation did, from the positions themselves. Held positions keep their first
 * selection_date, so the rotation is the newest cycle_ref_date (selection_date in older snapshots).
 */
function computeRebalanceDecisions(positions) {
  const rotationDate = positions
    .map(pos => pos.cycle_ref_date || pos.selection_date)
    .filter(Boolean).sort().pop() || null;
  const result = { rotationDate, buys: [], holds: [], sells: [], riskExits: [] };
  if (!rotationDate) return result;

  const exits = queryAll(`
    SELECT * FROM portfolio_history
    WHERE portfolio = 'ALPHA' AND exit_date IS NOT NULL AND exit_date <= :today
      AND (exit_date >= :d OR selection_date = :d)
    ORDER BY exit_date DESC, sort_order ASC
  `, { ':d': rotationDate, ':today': [localIsoDate(), rotationDate].sort().pop() });
  const onRotation = exits.filter(row => row.exit_date === rotationDate && row.selection_date !== rotationDate);
  const exited = new Set(onRotation.map(row => row.ticker));
  const open = new Set(positions.map(pos => pos.ticker));

  for (const pos of positions) {
    const isNew = pos.selection_date === rotationDate && !exited.has(pos.ticker);
    result[isNew ? 'buys' : 'holds'].push(pos);
  }
  const seen = new Set();
  for (const row of onRotation) {
    if (open.has(row.ticker) || seen.has(row.ticker)) continue;
    seen.add(row.ticker);
    result.sells.push(row);
  }
  // Closed by the model after the rotation: stop, target or a broken reason to hold.
  result.riskExits = exits.filter(row => row.exit_reason !== 'REBALANCE' && !onRotation.includes(row));
  return result;
}

/** Days to the next rotation from the published calendar. Null when it is unknown or already past. */
function getRotationPeriod(rotationDate) {
  const published = window.feedManifest?.rotation || {};
  const weeks = Number(published.rotation_weeks) > 0 ? Number(published.rotation_weeks) : 4;
  const next = published.next_rotation_date
    || (rotationDate ? addDays(rotationDate, weeks * 7) : null);
  const left = next ? daysBetweenIsoDates(localIsoDate(), next) : null;
  return { weeks, start: rotationDate, next, left: left != null && left >= 0 ? left : null };
}

function addDays(iso, days) {
  return new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
}

/** Periods since live tracking began, with the running result of the basket and of the index. */
function getBistRecord() {
  const periods = buildWeeklyPerformanceRecords(queryAll('SELECT * FROM open_positions'), window.livePrices);
  let own = 1;
  let index = 1;
  const steps = periods.map(period => {
    own *= 1 + period.portfolioReturn;
    index *= 1 + period.bist100Return;
    return { ...period, own: own - 1, index: index - 1 };
  });
  return { periods: steps, own: own - 1, index: index - 1, start: steps[0]?.weekStartDate || null };
}

function getClosedTrades() {
  return queryAll(`
    SELECT * FROM portfolio_history
    WHERE selection_date >= :startDate AND exit_date > selection_date AND exit_date <= :todayDate
    ORDER BY exit_date DESC, sort_order ASC
  `, { ':startDate': LIVE_TRACKING_START_DATE, ':todayDate': localIsoDate() });
}

/** Closing prices on today's share count: a bonus issue is not a crash. */
function getBistSeries(companyId) {
  return queryAll(`SELECT date, COALESCE(adjusted_close, close) AS close FROM price_history_730d
    WHERE company_id = :id AND close > 0 ORDER BY date ASC`, { ':id': companyId });
}

// --- Startup ---

async function fetchSnapshotManifest() {
  try {
    const res = await fetch('./manifest.json?t=' + Date.now(), {
      cache: 'no-store', signal: AbortSignal.timeout?.(12000)
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return validateSnapshotManifest(await res.json());
  } catch (error) {
    console.warn('[DB] Could not query live manifest:', error);
    return null;
  }
}

function openSnapshotDatabase(SQL, bytes) {
  if (!bytes?.byteLength) throw new Error('Snapshot verisi boş.');
  const db = new SQL.Database(bytes);
  try {
    // SQLite can defer reading the file header and schema until the first query.
    db.exec('SELECT ticker FROM open_positions LIMIT 0');
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

async function initApp() {
  const statusEl = document.getElementById('splash-status');
  const progressFill = document.getElementById('splash-progress');
  const retryBtn = document.getElementById('splash-retry-btn');
  const step = (text, percent) => {
    statusEl.textContent = text;
    progressFill.style.width = `${percent}%`;
  };

  // The first launch downloads about 10 MB. Slow mobile connections can take longer than 20 seconds.
  const slowLoadTimer = setTimeout(() => {
    statusEl.textContent = 'İlk kurulum biraz uzun sürüyor, indirme devam ediyor.';
  }, 20000);

  try {
    step('Yeni veri var mı bakılıyor', 10);
    const [manifest, cached, SQL] = await Promise.all([
      fetchSnapshotManifest(),
      getCachedSnapshot(),
      initSqlJs({ locateFile: filename => `./vendor/${filename}?v=30` })
    ]);

    let rawBytes = null;
    let fallback = false;
    let opened = null;
    const persistDownloadedSnapshot = async () => {
      step('Telefona kaydediliyor', 80);
      try {
        await setCachedSnapshot({
          db_blob: rawBytes,
          sha256: manifest.snapshot.sha256,
          exported_at: manifest.exported_at,
          manifest,
          snapshot_version: manifest.snapshot_version,
          backtest_audit: manifest.backtest_audit || null
        });
      } catch (cacheErr) {
        console.warn('[DB] Failed writing database snapshot to browser IndexedDB:', cacheErr);
      }
    };

    if (cached?.db_blob && (!manifest || cached.sha256 === manifest.snapshot.sha256)) {
      step('Kayıtlı veri açılıyor', 50);
      try {
        rawBytes = cached.db_blob;
        opened = openSnapshotDatabase(SQL, rawBytes);
        fallback = !manifest;
      } catch (error) {
        if (!manifest) throw error;
        console.warn('[DB] Invalid cached database, downloading a clean copy:', error);
      }
      if (opened && manifest && !cached.manifest) await persistDownloadedSnapshot();
    }

    if (!opened) {
      if (!manifest) throw new Error('Bağlantı yok ve bu cihazda kayıtlı veri bulunmuyor.');
      step('Güncel veri indiriliyor', 20);
      try {
        rawBytes = await downloadSnapshot(manifest, percent => {
          step(`Güncel veri indiriliyor, %${percent}`, 20 + percent * 0.5);
        });
        opened = openSnapshotDatabase(SQL, rawBytes);
      } catch (error) {
        // Only retry a different, older cache. Never pair it with new metadata.
        if (!cached?.db_blob || cached.sha256 === manifest.snapshot.sha256) throw error;
        console.warn('[DB] New snapshot unavailable, opening previous snapshot:', error);
        opened = openSnapshotDatabase(SQL, cached.db_blob);
        fallback = true;
      }
      if (!fallback) await persistDownloadedSnapshot();
    }

    dbInstance = opened;
    progressFill.style.width = '100%';
    clearTimeout(slowLoadTimer);

    window.snapshotFallback = fallback;
    returnCostSettings = loadReturnCostSettings();
    window.feedManifest = fallback ? cached?.manifest ?? null : manifest;
    window.feedBacktestAudit = window.feedManifest?.backtest_audit ?? (fallback ? cached?.backtest_audit : null);

    // Closing prices first, so the app works offline. The public near-live feed updates them later.
    loadSnapshotPrices(queryAll('SELECT ticker FROM open_positions').map(p => p.ticker));
    renderPage();
    startLivePriceRefresh();
    return true;
  } catch (err) {
    clearTimeout(slowLoadTimer);
    console.error('[Launch] App start failed:', err);
    statusEl.textContent = err?.message || 'Uygulama açılamadı.';
    retryBtn.style.display = 'block';
    return false;
  }
}
