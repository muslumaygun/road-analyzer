# Yol Genişliği & Eğim Analiz Haritası (Road Analyzer)

Bu proje, harita üzerinde yolların fiziksel genişliklerini ve eğim (yükseklik profili) verilerini analiz edip görselleştiren premium, dinamik bir Single Page Application (Tek Sayfa Web Uygulaması) ve Progressive Web App (PWA) ürünüdür.

## Özellikler

1. **Çift Harita Motoru**:
   - **OpenStreetMap (Leaflet.js)**: Tamamen ücretsiz, kurulum ve API anahtarı gerektirmeden çalışan varsayılan harita modu.
   - **Google Maps**: API anahtarı girildiğinde etkinleşen; Uydu, Arazi (Terrain) ve Yol katmanlarını destekleyen premium harita modu.
2. **Güvenli API Anahtarı Yönetimi**: Google Maps API anahtarınız doğrudan kodun içine gömülmez, tarayıcınızın **Yerel Depolama (LocalStorage)** alanında güvenle saklanır.
3. **Akıllı Yol Analizi (Click Mode)**: Harita üzerinde herhangi bir yola tıkladığınızda:
   - Yolun koordinatları Overpass API ile çözümlenir.
   - Her segmentin yüksekliği Open-Meteo API ile çekilerek anlık eğimleri hesaplanır.
   - Yol genişliği ve şerit sayısı OSM etiketlerine veya akıllı varsayılanlara göre tahmin edilir.
   - Yol çizgisi eğim durumuna göre renklendirilir (Yeşil: Düz, Sarı: Hafif Eğim, Kırmızı: Dik, Koyu Kırmızı: Çok Dik).
4. **Akıllı Alternatif Rotalar (Route Mode)**: Haritada Başlangıç (A) ve Bitiş (B) noktaları seçildiğinde:
   - Rota alternatifleri sorgulanır (OSRM veya Google Directions yardımıyla).
   - Rotalar analiz edilerek kullanıcının tercihine göre kategorize edilir:
     - 🔵 **Varsayılan (En Hızlı)**: Zaman/mesafe odaklı rota.
     - 🟢 **En Düz (Az Eğimli)**: Yokuşları ve dik eğimleri en aza indiren rota alternatifi.
     - 🟣 **En Geniş Yollar**: Dar sokaklardan kaçınan, geniş caddeleri ve ana yolları tercih eden rota alternatifi.
5. **İnteraktif Eğim Grafiği (Chart.js)**: Alt panelde rotanın yükseklik profili çizilir. Grafik üzerinde gezinirken haritada anlık konum göstergesi (pulsing cursor) senkronize şekilde hareket eder.
6. **Dashboard İstatistikleri**: Mesafe, Ortalama Genişlik, Şerit Sayısı, Ortalama Eğim, Maksimum Eğim, Yükseklik Kazanımı/Kaybı, Yol Yüzey Türü ve Hız Limiti gibi teknik veriler sol panelde gösterilir.
7. **Mobil & PWA Uyumlu**: Tamamen duyarlı (responsive) CSS tasarımı sayesinde telefonlarda alt çekmece yerleşimiyle kusursuz çalışır. PWA desteği (Service Worker ve `manifest.json`) ile telefona bir uygulama gibi kurulabilir.

## Kurulum ve Çalıştırma

Uygulama tamamen istemci tarafında (client-side) çalıştığı için herhangi bir sunucu kurulumu gerektirmez.

### Yöntem 1: Doğrudan Açma (Tarayıcı)
Proje klasöründeki `index.html` dosyasına çift tıklayarak tarayıcınızda doğrudan çalıştırabilirsiniz.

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
