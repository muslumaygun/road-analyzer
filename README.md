# Yol Genişliği & Eğim Analiz Haritası (Road Analyzer)

Bu proje, harita üzerinde yolların tahmini genişliklerini ve eğim (yükseklik profili) verilerini analiz edip görselleştiren dinamik bir Single Page Application (Tek Sayfa Web Uygulaması) ve PWA arayüzüdür.

## Özellikler

1. **Çift Harita Motoru**:
   - **OpenStreetMap (Leaflet.js)**: Tamamen ücretsiz, kurulum ve API anahtarı gerektirmeden çalışan varsayılan harita modu.
   - **Google Maps**: API anahtarı girildiğinde etkinleşen; Uydu, Arazi (Terrain) ve Yol katmanlarını destekleyen premium harita modu.
2. **API Anahtarı Yönetimi**: Anahtar yalnızca bu tarayıcıda saklanır. Güvenlik için Google Cloud üzerinde alan adı ve API kısıtlamaları uygulanmalıdır.
3. **Akıllı Yol Analizi (Click Mode)**: Harita üzerinde herhangi bir yola tıkladığınızda:
   - Yolun koordinatları Overpass API ile çözümlenir.
   - Her segmentin yüksekliği Open-Meteo API ile çekilerek anlık eğimleri hesaplanır.
   - Yol genişliği ve şerit sayısı OSM etiketlerine veya akıllı varsayılanlara göre tahmin edilir.
   - Yol çizgisi eğim durumuna göre renklendirilir (Yeşil: Düz, Sarı: Hafif Eğim, Kırmızı: Dik, Koyu Kırmızı: Çok Dik).
4. **Alternatif Rotalar (Route Mode)**: Haritada Başlangıç (A) ve Bitiş (B) noktaları seçildiğinde:
   - Rota alternatifleri sorgulanır (OSRM veya Google Directions yardımıyla).
   - Rotalar analiz edilerek kullanıcının tercihine göre kategorize edilir:
     - 🔵 **Varsayılan (En Hızlı)**: Zaman/mesafe odaklı rota.
     - 🟢 **En Düz (Az Eğimli)**: Yokuşları ve dik eğimleri en aza indiren rota alternatifi.
     - 🟣 **Tahmini Geniş Yollar**: Dar sokaklardan kaçınan, geniş caddeleri ve ana yolları tercih eden rota alternatifi.
5. **İnteraktif Eğim Grafiği (Chart.js)**: Alt panelde rotanın yükseklik profili çizilir. Grafik üzerinde gezinirken haritada anlık konum göstergesi (pulsing cursor) senkronize şekilde hareket eder.
6. **Dashboard İstatistikleri**: Mesafe, ortalama tahmini genişlik, şerit sayısı, uzunluk ağırlıklı ortalama eğim, maksimum mutlak eğim, yükseklik kazanımı/kaybı, yol yüzey türü ve hız limiti gibi veriler sol panelde gösterilir.
7. **Mobil & PWA Uyumlu**: Duyarlı (responsive) arayüz ve Service Worker ile uygulama kabuğu kurulabilir. Harita karoları ve harici API özellikleri bağlantı gerektirir; bu sürüm tam çevrimdışı harita/API çalışması iddiasında bulunmaz.

## Kurulum ve Çalıştırma

Uygulama istemci tarafında (client-side) çalışır; harita, geocoding, rota ve yükseklik verileri için seçilen harici servislerle bağlantı kurar.

### Yöntem 1: Doğrudan Açma (Tarayıcı)
Temel arayüzü proje klasöründeki `index.html` dosyasına çift tıklayarak açabilirsiniz. Service Worker ve PWA kurulumu için yerel sunucu kullanın.

### Yöntem 2: Yerel Sunucu Başlatma (Tavsiye Edilen)
PWA ve Service Worker özelliklerinin tam çalışabilmesi için uygulamayı yerel bir sunucu üzerinden çalıştırmanız önerilir:

**Python ile:**
```bash
python -m http.server 8000
```
Tarayıcınızda `http://localhost:8000` adresine gidin.

**Node.js (http-server) ile:**
```bash
npx http-server -p 8000
```

## Nominatim Kullanımı

Kamuya açık Nominatim servisi autocomplete için kullanılmaz; adres araması kullanıcı Enter'a bastığında ve en az üç karakterlik sorguyla yapılır. Üretimde autocomplete gerekiyorsa Photon, Pelias veya uygun bir ticari geocoding sağlayıcısı kullanılmalıdır.

Kamuya açık Nominatim üretim ölçeğinde bir servis olarak kabul edilmemelidir; yüksek trafik için Photon, Pelias, ticari bir sağlayıcı veya sunucu tarafı proxy tercih edilmelidir.

## Geçilebilirlik Profilleri

Uygulama Karavan, Panelvan / Nakliye, Tekerlekli Sandalye, Bebek Arabası ve Bisiklet için hazır profiller sunar. Kullanıcı, gerekli minimum genişlik ve kabul edilen maksimum eğim değerlerini belirleyebildiği tek bir Özel Profil de kaydedebilir. Aktif profil ve özel profil değerleri yalnızca tarayıcının `localStorage` alanında saklanır.

Yol veya rota sonucu profil ölçütlerine göre **Geçer**, **Riskli**, **Geçmez** ya da veri yetersizse **Yetersiz Veri** olarak gösterilir. OSM genişlik etiketi ve yol sınıfından türetilen tahmini genişlik ayrı güven seviyeleriyle değerlendirilir; tahmini genişlik tek başına kesin bir geçiş sonucu üretmez.

### Dar Yol Taraması

Dar Yol Taraması, aktif profili yalnızca genişlik ihtiyacına göre uygular. OSM `width` etiketi, şerit sayısından türetilen genişlik ve yol sınıfı varsayımı ayrı güven kaynakları olarak gösterilir. Bu taramada toplu eğim analizi yapılmaz; genişlik uygun olsa bile eğim bilinmediği için tam **Geçer** sonucu verilmez. Profil değiştiğinde mevcut dar-yol sonuçları yeniden değerlendirilir ve yeni bir API isteği oluşturulmaz.

Profil eşikleri bu sürümün ürün varsayımlarıdır, yasal veya teknik standart değildir. Sonuçlar OSM, yükseklik servisi ve tahmini yol verilerine dayanır; kesin geçiş garantisi vermez.

## Mimari Karar Belgeleri

Build 3 kısıtlı rota mimarisi araştırması için [Build 3 — Gerçek Kısıtlı Rota Üretimi Mimari Karar Raporu](docs/Build3_Routing_Architecture_Decision.md) belgesine bakın.

## Testler

Saf analiz yardımcıları Node'un yerleşik test sistemiyle çalıştırılabilir:

```bash
node --test
```

## Mobil Uygulamaya Dönüştürme (Android & iOS)

Bu proje saf HTML, CSS ve JavaScript (Vanilla JS) ile yazıldığından, ileride **Capacitor** kullanarak kolayca native mobil uygulamalara dönüştürülebilir:

1. Proje dizininde npm projesi başlatın:
   ```bash
   npm init -y
   npm install @capacitor/core @capacitor/cli
   npx cap init "Yol Analiz" "com.yolanaliz.app" --web-dir=.
   ```
2. Android platformunu ekleyin:
   ```bash
   npm install @capacitor/android
   npx cap add android
   npx cap open android
   ```
3. iOS platformunu ekleyin (macOS gereklidir):
   ```bash
   npm install @capacitor/ios
   npx cap add ios
   npx cap open ios
   ```
