# MobileInv PWA

MobileInv'in kurulabilir, offline-first ve tek aktif kullanıcı uygulaması. Üstteki
seçici BIST ile ABD arasında geçer, iki tarafta da aynı dört sayfa vardır:
Portföy, Hisseler, Sonuçlar, Bilgi.

- Canlı: [BIST Picker PWA](https://somethinglikeu-hub.github.io/MobileInv-feed/)
- Yayın branch'i: `gh-pages`
- Canlıya yakın fiyat branch'i: `live-data`
- Shell/cache sürümü: `sw.js` içindeki `CACHE_NAME`

Android repo arşivdir; yeni arayüz, sonuç, fiyat ve karar görünürlüğü işleri bu
PWA'da yapılır.

## Veri akışı

```text
MobileInv backend
  ├─ manifest.json + mobile_snapshot.db.gz ─► gh-pages
  └─ live_prices.json ──────────────────────► live-data
                                                │
ABD aracı (Us-Stock-Picker)                     ▼
  └─ us.json + us_prices.json ─► us-data ─► PWA/WebUI
```

- `manifest.json` küçük pointer ve doğrulama özetidir.
- Şirketler, skorlar, pozisyonlar, history ve performans gzip SQLite snapshot
  içindedir.
- Live feed yoksa PWA son işlem/snapshot fiyatına düşer ve kaynağı etiketler.
- `us-data` dalında `us.json` listeyi, sıralamayı ve sonuçları, `us_prices.json`
  grafik fiyatlarını taşır. İkisini ABD aracı `python main.py --mode live` ile
  yazar. Claude'un hisse notları (`review`) ve bölünmeler (`splits`) da `us.json` içindedir.
  Seans içinde `main` dalındaki `us-quotes.yml` işi `us_quotes.json` ile yeni fiyatları
  ekler. `base` alanı `us.json` içindeki `prices_to` ile aynı değilse kullanılmaz.
  Dosyalar yoksa ABD tarafı "veri henüz yayınlanmadı" der, BIST tarafı etkilenmez.
- Quote zamanı, model tarihi ve son kapanış tarihi birbirinin yerine kullanılmaz.
- History/performance yalnız backend snapshot sözleşmesinden okunur; sabit veya
  `localStorage` performans verisi üretilmez. Kullanıcının kendi adet ve maliyetleri
  ("Benim" görünümü, `mine.js`) yalnızca cihazda durur ve bu sonuçlara karışmaz.

Model, backtest ve bilinen risklerin kanonik açıklaması backend reposundaki
`docs/CURRENT_STATE.md` ve `docs/MODEL_AND_BACKTEST.md` dosyalarındadır.

## Ana dosyalar

| Dosya | Rol |
|---|---|
| `index.html` | PWA shell, başlık, sekmeler ve tema seçimi |
| `app.js` | BIST verisi: SQLite yükleme, fiyatlar, dönem hesapları, açılış |
| `ui.js` | İki borsanın ortak parçaları: gezinme, detay sayfası, liste, grafik, hesaplayıcı |
| `mine.js` | Kullanıcının kendi portföyü: adetler, kâr, modelle fark. Yalnızca cihazda durur |
| `bist.js` | BIST ekranları |
| `us.js` | ABD verisi ve ekranları |
| `portfolio-costs.js` | Komisyonlu getiri hesabı |
| `index.css` | Tasarım, açık ve koyu tema, geniş ekran |
| `sw.js` | Offline cache ve asset güncelleme |
| `manifest.webmanifest` | Kurulum metadata'sı |
| `vendor/`, `fonts/` | Sabitlenmiş Pako, SQL.js/WASM ve Barlow yazı tipi |
| `tests/pwa-static-check.mjs` | Asset, cache, snapshot hash ve kritik UI sözleşmeleri |

## Geliştirme ve kalite

```bash
for file in *.js; do node --check "$file"; done
node tests/pwa-static-check.mjs
```

Her push'ta `.github/workflows/pwa-quality.yml` aynı çekirdek kontrolleri
çalıştırır. UI davranışı değiştiyse ayrıca tarayıcıda:

1. BIST ile ABD arasında geçiş ve dört sayfa,
2. Portföy: bugün ne yapılacağı, işlem listesi, "Paramı dağıt" ve "Benim" görünümü,
3. Hisseler: arama, filtre, sıralama,
4. hisse sayfasını açma, kapatma ve geri tuşu,
5. açık ve koyu tema,
6. offline/service-worker güncellemesi

kontrol edilir.

## Yayın güvenliği

- Snapshot SHA-256 manifest ile eşleşmelidir.
- Eski snapshot yeni feed'i bilinçsizce ezemez.
- Asset/cache versiyonları birlikte artırılır.
- Generated manifest/snapshot UI PR'ına elle eklenmez; backend publish run'ı
  üretir.
- Yanlış yayın force-push ile değil revert commit/PR ve yeni Pages deploy ile
  geri alınır.
