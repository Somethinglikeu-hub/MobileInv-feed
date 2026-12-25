import './same-day-exit-check.mjs';
import './snapshot-startup-check.mjs';
import './market-data-check.mjs';
import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const read = (path) => readFileSync(resolve(root, path), "utf8");

const VERSION = 29;
const files = Object.fromEntries(
  ["index.html", "index.css", "sw.js", "app.js", "ui.js", "mine.js", "us.js", "bist.js", "portfolio-costs.js"].map((name) => [name, read(name)]),
);

function check(ok, message) {
  if (!ok) throw new Error(message);
}

/** Every text must be in the file. */
function needs(file, texts, message) {
  const missing = texts.filter((text) => !files[file].includes(text));
  check(!missing.length, `${message} Missing in ${file}: ${missing.join(" | ")}`);
}

// --- Files and versions ---

// One missing file makes the install of the service worker fail, and installed apps then never update.
const shell = [...files["sw.js"].match(/const APP_SHELL = \[([^\]]+)\]/)[1].matchAll(/'([^']+)'/g)].map((match) => match[1]);
for (const asset of shell) {
  check(existsSync(resolve(root, asset.split("?")[0])), `The service worker lists a file that does not exist: ${asset}`);
}
for (const [, asset] of files["index.html"].matchAll(/(?:src|href)="(\.\/[^"]+)"/g)) {
  check(shell.includes(asset), `index.html uses a file that is not kept for offline use: ${asset}`);
}
for (const [, font] of files["index.css"].matchAll(/url\((\.\/fonts\/[^)]+)\)/g)) {
  check(shell.includes(font), `index.css uses a font that is not kept for offline use: ${font}`);
}
for (const name of ["index.html", "sw.js", "app.js"]) {
  for (const [text, version] of files[name].matchAll(/\?v=(\d+)/g)) {
    check(Number(version) === VERSION, `${name} still has ${text}, expected v=${VERSION}.`);
  }
}
needs("sw.js", [`bist-picker-shell-v${VERSION}`], "The cache name was not changed with the version.");
needs("app.js", ["./vendor/${filename}?v=" + VERSION], "The sql.js WASM address has another version.");
for (const name of ["index.html", "index.css"]) {
  check(!/(?:src|href)="https?:|url\(["']?https?:|@import/.test(files[name]), `${name} depends on another server.`);
}

const manifest = JSON.parse(read("manifest.webmanifest"));
check(manifest.start_url === "./" && manifest.scope === "./" && manifest.display === "standalone",
  "PWA manifest install scope/display configuration is invalid.");

// --- The published snapshot ---

const { snapshot } = JSON.parse(read("manifest.json"));
const snapshotPath = resolve(root, snapshot.filename);
check(createHash("sha256").update(readFileSync(snapshotPath)).digest("hex") === snapshot.sha256,
  "Published snapshot SHA-256 does not match manifest.json.");
check(statSync(snapshotPath).size === snapshot.size_bytes, "Published snapshot size does not match manifest.json.");
needs("app.js", ["Snapshot bütünlük kontrolü başarısız"], "Snapshot SHA-256 validation is missing.");

// --- Prices and dates ---

needs("app.js", ["MobileInv-feed/live-data/live_prices.json"], "The near-live price feed address is missing.");
needs("us.js", ["MobileInv-feed/us-data", "/us.json", "/us_prices.json", "/us_quotes.json"], "The address of the US data is missing.");
needs("app.js", ["getMarketWidePriceDate", "getBenchmarkEndPrice"], "Market-wide price-date safeguards are missing.");
needs("app.js", ["COALESCE(adjusted_close, close)"], "Charts and daily changes must use prices on today's share count.");
needs("bist.js", ["Son kapanış", "Son liste", "Yayınlandığı an", "Gün içi fiyatlar"],
  "The dates of prices, list, publication and quotes must be shown apart.");
needs("bist.js", ["yaklaşık 15 dakika gecikmeli", "yok, kapanış kullanılıyor", "kapanışı", "Son işlem"],
  "Fresh, delayed and closing prices must be named apart.");
needs("bist.js", ["Yenisi gelmeden işlem yapma", "Son kaydedilen veri gösteriliyor"], "Old data is shown without a warning.");
check(!/loadSimulatedLivePrices|canlıya yakın`/.test(files["app.js"] + files["bist.js"]),
  "Snapshot prices are still labelled as live prices.");

// --- The model's rules ---

// The signal comes from the evening before the trade day. Until prices of that day arrive, a buy is only planned.
needs("app.js", ["pos.selection_date > pricedThrough", "cycle_date <= :todayDate", "exit_date <= :todayDate"],
  "The list of tomorrow must not count as traded.");
needs("bist.js", ["Yarın işlem günü", "Alınacak", "4 haftada bir Pazartesi", "Yerine yenisi alınmaz"], "The rules of the rotation are not explained.");
// Held positions keep their first selection_date, so the rotation is the newest cycle_ref_date.
needs("app.js", ["pos.cycle_ref_date || pos.selection_date", "portfolio_cycle_marks", "buildLegacyCohortRecords"],
  "The history cannot follow positions that stay over a rotation.");
needs("bist.js", ["5 iş günü aynı kalmadan", "20 gün geçmeden", "[['0–1', 0], ['2', 25], ['3', 50], ['4', 75]]"],
  "The cash rule is missing or misleading.");
needs("app.js", ["mixedScalePercent(row.free_float_pct)", "parseQualityFlags"], "Free float or quality flags are read without their guards.");
needs("bist.js", ["mixedScalePercent(row.free_float_pct)", "DCF_OVERVALUED", "PIOTROSKI_LOW", "LIMITED_DATA", "WEAK_TECHNICAL", "SCORE_IMPLIED"],
  "Warnings about a stock or the source of its target are missing.");

// --- Results ---

needs("app.js", ["PortfolioCosts.normalizeSettings", "PortfolioCosts.calculateTradeReturn"], "The commission is not part of the results.");
needs("bist.js", ["cost-buy", "cost-sell", "Komisyon düşülmedi", "Nakitte duran para ve faizi bu hesapta yok"],
  "The results must say what is and is not deducted.");
needs("bist.js", ["audit.start_date", "audit.end_date", "cpi_real", "usd", "gram_gold", "max_drawdown_pct", "Gerçek işlem değil"],
  "The simulation must show its period, inflation, dollar, gold, costs and worst fall.");
needs("us.js", ["Bu listenin bir fondan iyi olduğu kanıtlanmadı", "bench_cagr", "Gerçek işlem değil"], "The US list must stand next to the plain fund.");
needs("us.js", ["Bu bir yorum, yanılabilir", "tarihli yorum, yanılabilir"], "A note by Claude must say that it is an opinion.");
needs("mine.js", ["bu cihazdan çıkmaz", "modelin sonuçlarına karışmaz", "Uygulama emir göndermez"],
  "The own portfolio must say that it stays on the device, apart from the model, and that no order is sent.");
needs("bist.js", ["Yatırım tavsiyesi değildir"], "The disclaimer is missing.");

console.log("PWA static checks passed.");
