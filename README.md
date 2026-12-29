# Kütüphane

Kendi sunucunuzdaki PDF ve sesli kitapların kütüphanesi. Sunucu isteğe bağlıdır; bağlı
değilken kitaplar yalnızca tarayıcıda (IndexedDB) saklanır. İnternet yokken indirilenler açılır.

## Özellikler
- **Ana sayfa:** dönen vitrin, okumaya devam et, yeni eklenenler, sesli kitaplar ve türlere göre sıralar
- **Ortak kütüphane:** sunucudaki kitapları bağlanan herkes görür; okunan kitap cihaza kendiliğinden
  iner. Bağlıyken eklenen kitaplar herkese görünür; kitabı yalnızca ekleyen ve yönetici değiştirir
- **Davet bağlantısı:** Menü → Sunucu Bağlantısı'na yapıştırılır. Cihazın anahtarı yalnızca o
  tarayıcıda durur, depoya yazılmaz
- **Yönetici paneli:** toplu kitap yükleme, düzenleme, ses sırası, bağlı cihazlar, silinenleri geri
  getirme, davet yenileme. Yükleme sınırı yöneticide 300 MB, diğerlerinde 50 MB
- **Bağlantı yokken:** uygulama İndirilenler sayfasından açılır, bağlantı gelince ana sayfaya döner
- **Listem:** her profilin sonra okumak için ayırdığı kitaplar
- **Tek adımda ekleme:** PDF'i seçin; başlık dosya adından, kapak ilk sayfadan gelir
- **Kaldığınız yer:** son okuduğunuz kitap vitrinde, kaldığınız sayfadan devam eder
- **Her cihazda aynı yer:** sayfa ve dakika 10 saniyede bir sunucuya gider, başka cihazda oradan sürer
- **Okurken dinlemeye geç:** ses okunan sayfadan başlar, kitap da dinlenen sayfadan açılır
- **Sade okuyucu:** sürekli kaydırma, yakınlaştırma, gece okuma; sayfaya dokununca
  denetimler gizlenir
- **Sesli kitap (isteğe bağlı):** kitabı sunucuda seslendirir ya da hazır MP3, M4A, WAV dosyalarını
  yükler; bölümleri çalar, cihaza indirir ve kaldığı yerden sürdürür
- **Profiller:** açılışta kimin okuduğu seçilir; herkesin kitapları ve kaldığı sayfa ayrıdır. Sunucuya
  bağlıyken profiller de sunucuda saklanır.
  İsteyen profiline dört haneli PIN koyar
- Başlık, yazar ve tür arama, düzenleme, silme, paylaşma
- Sistem, açık ve koyu görünüm
- **Yedekle / Geri Yükle:** PDF'ler, kapaklar ve okuma ilerlemesi tek bir `.klib` dosyasında

## Çalıştırma
Herhangi bir statik sunucu yeterlidir:

```bash
python -m http.server 8090
# http://localhost:8090
```

GitHub Pages için depoyu gönderip Settings → Pages → "Deploy from a branch" seçin.
Tüm yollar göreli olduğundan alt dizinde de çalışır.

## Klasör düzeni
```
index.html              sayfa iskeleti ve simgeler
sw.js                   çevrimdışı çalışma (kök dizinde durmalı)
manifest.webmanifest    ana ekrana ekleme bilgileri
assets/icons/           uygulama simgeleri
assets/art/             boş kitaplık görseli
styles/
  tokens.css            renk, yazı ve ölçü değişkenleri
  base.css              taban ve ortak düğmeler
  library.css           ana sayfa, sıralar, yan menü
  detail.css            kitap sayfası
  reader.css            okuyucu
  overlays.css          menü, pencere, bildirim
  listen.css            sesli kitap ve oynatıcı
  profiles.css          profil ekranı ve geçişler
  admin.css             yönetici paneli ve ses dosyası düzenleme
scripts/
  theme.js              görünüm tercihi
  db.js                 IndexedDB katmanı
  pdf.js                pdf.js yükleme ve sayfa çizimi
  backup.js             .klib biçimi
  ui.js                 bildirim, uyarı, menü
  reader.js             okuyucu
  library.js            ana sayfa, kitap sayfası, ekleme ve düzenleme
  shelf.js              sunucudaki ortak kütüphane ve bağlantı durumu
  server.js             davet, cihaz anahtarı ve sunucu istekleri
  listen.js             sesli kitap: gönderme, dinleme, indirme
  progress.js           kalınan sayfa ve dakika, 10 saniyede bir sunucuya
  voice.js              hazır ses dosyası yükleme ve bölüm düzenleme
  admin.js              yönetici paneli
  profiles.js           profil seçme ve düzenleme
  avatars.js            profil resimleri
  pin.js                profil kilidi
  cloud.js              sunucuda saklanan profillerin eşitlenmesi
  app.js                başlangıç
```
Yeni bir dosya eklerseniz `sw.js` içindeki `PRECACHE` listesine yazıp `CACHE_NAME`
sürümünü artırın.

## Önemli notlar
- Yedek yalnızca açık olan profilin bu cihaza inmiş kitaplarını içerir.
- Yedek dosyasına sesler girmez; gerekirse sunucudan yeniden indirilir.
- Veriler tarayıcıya ve adrese bağlıdır: başka tarayıcı, cihaz ya da port kitaplığı
  görmez. Taşımak için **Menü → Yedekle**, diğer tarafta **Geri Yükle** kullanın.
- Tarayıcının site verilerini temizlerseniz kitaplık silinir. Tek güvenceniz düzenli yedektir.
