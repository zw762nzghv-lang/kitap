# Kütüphane

Kişisel PDF kitaplığınız. Hesap yoktur; kitaplarınız yalnızca kendi
tarayıcınızda (IndexedDB) saklanır ve uygulama çevrimdışı da çalışır.

## Özellikler
- **Tek adımda ekleme:** PDF'i seçin; başlık dosya adından, kapak ilk sayfadan gelir
- **Kaldığınız yer:** son okuduğunuz kitap en üstte, kaldığınız sayfadan devam eder
- **Sade okuyucu:** sürekli kaydırma, yakınlaştırma, gece okuma; sayfaya dokununca
  denetimler gizlenir
- **Sesli kitap (isteğe bağlı):** PDF'i kendi seslendirme sunucunuza gönderir; bölümleri çalar,
  cihaza indirir ve kaldığı yerden sürdürür. Adres Menü (⋯) → Seslendirme Sunucusu'ndan girilir
  ve yalnızca o cihazda saklanır, depoya yazılmaz
- Başlık ve yazar arama, düzenleme, silme, paylaşma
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
  library.css           kitaplık
  reader.css            okuyucu
  overlays.css          menü, pencere, bildirim
  listen.css            sesli kitap ve oynatıcı
scripts/
  theme.js              görünüm tercihi
  db.js                 IndexedDB katmanı
  pdf.js                pdf.js yükleme ve sayfa çizimi
  backup.js             .klib biçimi
  ui.js                 bildirim, uyarı, menü
  reader.js             okuyucu
  library.js            kitaplık, ekleme ve düzenleme
  listen.js             sesli kitap: gönderme, dinleme, indirme
  app.js                başlangıç
```
Yeni bir dosya eklerseniz `sw.js` içindeki `PRECACHE` listesine yazıp `CACHE_NAME`
sürümünü artırın.

## Önemli notlar
- Yedek dosyasına sesler girmez; gerekirse sunucudan yeniden indirilir.
- Veriler tarayıcıya ve adrese bağlıdır: başka tarayıcı, cihaz ya da port kitaplığı
  görmez. Taşımak için **Menü (⋯) → Yedekle**, diğer tarafta **Geri Yükle** kullanın.
- Tarayıcının site verilerini temizlerseniz kitaplık silinir. Tek güvenceniz düzenli yedektir.
