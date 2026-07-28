# Build 3 — Gerçek Kısıtlı Rota Üretimi Mimari Karar Raporu

**Araştırma tarihi:** 28 Temmuz 2026  
**Kapsam:** Mimari araştırma ve karar; uygulama kodu entegrasyonu bu Build’in kapsamında değildir.  
**Karar özeti:** MVP/PoC için ince bir backend proxy arkasında HeiGIT-hosted public openrouteservice API; mevcut OSRM yalnızca açıkça etiketlenmiş `post_analyzed_only` fallback; uzun vadeli self-host adayı Valhalla.

Bu rapor, Road Analyzer’ın rota üretiminde profil kısıtlarını gerçekten uygulayabilmesi için motor ve dağıtım seçeneklerini karşılaştırır. “Gerçek kısıtlı rota”, rotanın üretildiği sırada ilgili kısıtın rota motorunun maliyet/erişim hesabına girmiş olmasıdır. Bir rotayı sonradan genişlik ve eğim açısından puanlamak aynı şey değildir.

Resmî kaynakta doğrulanamayan bir özellik özellikle **Doğrulanamadı** olarak yazılmıştır. Kaynaklar, 28 Temmuz 2026 tarihinde erişilebilen motor dokümantasyonu ve proje depolarıdır; ölçülmemiş performans iddiaları benchmark sonucu gibi sunulmamıştır.

## 1. Yönetici Özeti

Mevcut uygulama frontend-only bir SPA/PWA’dır. Rota, tarayıcıdan OSRM veya yapılandırılmış Google Directions servisine istenir; genişlik çoğunlukla tahmin edilir, yükseklik ayrı bir Open-Meteo isteğiyle alınır ve profil kararı rota üretildikten sonra verilir. Bu nedenle mevcut **Geçer/Riskli/Geçmez** değerlendirmesi açıklayıcıdır; dar veya dik bir yolu rota motorunun kullanmasını engellemez.

Önerilen MVP:

1. Tarayıcı doğrudan rota sağlayıcısına gitmez.
2. `Frontend → Road Analyzer Routing API → Provider Adapter → openrouteservice` akışı kullanılır.
3. Karavan ve Panelvan/Nakliye için `driving-hgv` boyut, ağırlık, HGV/delivery ve erişim kısıtlarıyla kullanılır.
4. Tekerlekli sandalyesi için `wheelchair` profilinin minimum genişlik, maksimum eğim, yüzey, smoothness, basamak ve bordür seçenekleri kullanılır.
5. Bisiklet için eğim tercihi uygulanır; kullanıcının yüzde cinsinden kesin maksimum eğimi motor tarafından hard constraint olarak desteklenmiyorsa sonuç `partially_constrained` olur.
6. Bebek Arabası profili, wheelchair’a otomatik eşitlenmez; desteklenen alanların açıkça eşlendiği ve eşlenmeyen alanların uyarıldığı bir profil çevirisi gerekir.
7. Özel Profil’de sağlayıcının desteklemediği alanlar reddedilir veya `unsupportedConstraints` içinde gösterilir. Sessizce yok sayılmaz.

openrouteservice bu adaylar içinde MVP’ye en az özel motor geliştirmesiyle en geniş hazır kısıt kümesini sunar: `driving-hgv` için uzunluk, genişlik, yükseklik, aks yükü, ağırlık ve hazmat; `wheelchair` için yüzey, smoothness, eğim, bordür ve minimum genişlik seçenekleri resmî API dokümantasyonunda yer alır. [ORS routing options](https://giscience.github.io/openrouteservice/api-reference/endpoints/directions/routing-options) ve [ORS hizmet açıklaması](https://openrouteservice.org/services/)

Bu seçim kusursuz değildir. ORS public API’de `custom_model` kullanımı doğrulanmış değildir; güncel backend dokümanı bunun public API’de hiçbir profil için kullanılmadığını söyler. Bu yüzden ORS ile “her profil için keyfi genişlik + keyfi yüzde eğim” vaadi MVP kararı değildir. [ORS custom models](https://giscience.github.io/openrouteservice/api-reference/endpoints/directions/custom-models)

**Tek karar:** MVP/PoC için ilk sağlayıcı, ince bir backend proxy arkasında **HeiGIT-hosted public openrouteservice API**'dir; ikinci tercih **GraphHopper**, mevcut fallback **OSRM post-analysis**, uzun vadeli self-host adayı **Valhalla**.

Buradaki “MVP”, teknik PoC ve erken ürün adayı anlamındadır; public API production garantili kurumsal managed hizmet olarak sunulmamaktadır. Production SLA doğrulanmadı. Ticari kullanım koşulları ve gerekli plan/sözleşme Build 3.2 öncesinde doğrulanmalıdır. PoC başarılı olsa bile production kararı kota, kullanım koşulları, destek ve SLA doğrulamasına bağlıdır.

## 2. Mevcut Sistem

İnceleme yalnızca `README.md`, `app.js`, `analysis-utils.js`, `index.html` ve `sw.js` üzerinden yapılmıştır.

| Alan | Mevcut davranış |
| --- | --- |
| Uygulama biçimi | Statik HTML/CSS/JavaScript SPA ve PWA kabuğu; uygulama backend’i yok. |
| Rota oluşturma | `app.js` içindeki `calculateRoutes()` başlangıç ve bitiş noktaları varsa çağrılır. |
| Sağlayıcı seçimi | Google sağlayıcısı ve anahtarı kullanılabilir durumdaysa Google Directions; aksi halde doğrudan `https://router.project-osrm.org/route/v1/...` OSRM çağrısı. |
| Alternatifler | Google’da `provideRouteAlternatives: true`; OSRM’de `alternatives=true`. Alternatifler daha sonra sınıflandırılır. |
| Genişlik | Google adımlarından heuristik tahmin; OSRM rotalarında sabit/heuristik genişlik alanları. Bunlar rota motoruna verilen profil kısıtı değildir. |
| Eğim/elevation | Rota koordinatları azaltılır, Open-Meteo elevation çağrısıyla yükseklik alınır, sonra `processSlopeData()` ve slope istatistikleri çalışır. |
| Profil değerlendirmesi | `classifyAndLabelRoutes()` ve `displayStats()` içinde, rota üretildikten sonra `evaluateAccessibility()` ile yapılır. |
| Filtreler | Rota üretildikten sonra slider ve profil değişiklikleri mevcut sonuçları yeniden değerlendirir; yeni constrained route istemez. |
| Dar Yol Taraması | Overpass’tan aday yollar alınır; OSM `width`, `lanes` ve yol sınıfı varsayımları kullanılır. Toplu eğim hesabı yapılmaz. |
| Harici çağrılar | Overpass, OSRM, Google Maps/Directions, Nominatim ve Open-Meteo çağrıları doğrudan tarayıcıdan yapılır. |
| Anahtar yönetimi | Google anahtarı tarayıcı `localStorage` alanında tutulur; backend secret store yoktur. |
| Fallback | Google yolu kullanılamadığında mevcut seçim mantığı OSRM’e geçer. Overpass için endpoint listesi vardır. Constrained provider fallback’i yoktur. |
| Hata davranışı | Rota isteği hatası loader’ı kapatıp kullanıcıya `alert` gösterir; eski sonuçların semantiği constrained route olarak ayrıştırılmaz. |
| Service worker | Uygulama kabuğunu cache’ler; mevcut harici rota/elevation sağlayıcılarının graph veya API sonucunu yönetmez. |

Mevcut dış OSRM API’sinin kendi dokümantasyonu, `profile` değerinin `osrm-extract` sırasında kullanılan Lua profilinden geldiğini ve profile’ın sorgu zamanında uygulanmadığını açıkça belirtir. [OSRM API](https://project-osrm.org/docs/v5.24.0/api/) ve [OSRM profiles](https://github.com/Project-OSRM/osrm-backend/blob/master/docs/profiles.md)

Bu nedenle bugün uygulamadaki **“Tahmini Geniş Yollar”** etiketi “genişlik kısıtıyla üretildi” anlamına gelmemelidir. Build 3’ün temel ürün gereksinimi, rota üretim durumu ile rota sonrası analiz durumunu API sözleşmesinde ayırmaktır.

## 3. Ürün Gereksinimleri

### 3.1 Profil bazında gereksinim

| Profil | Rota üretiminde hard constraint adayı | Soft preference / uyarı | MVP notu |
| --- | --- | --- | --- |
| Karavan | Minimum geçiş genişliği, araç yüksekliği, uzunluğu, ağırlığı; açık `maxwidth`, `maxheight`, `maxweight`, HGV ve erişim kısıtları | Eğim, yüzey, otoyol/feribot/ücretli yol tercihi; eksik fiziksel genişlik | ORS `driving-hgv` boyutları karşılar; keyfi maksimum eğim public API’de tam karşılanmış sayılmaz. |
| Panelvan / Nakliye | Karavan alanlarına ek olarak `vehicle_type=delivery`, delivery erişimi, HGV/tonaj kısıtları | Yüzey, düşük sınıf yollar, otoyol/ücret tercihi | Araç değerleri ürün arayüzünde olmasa bile sözleşme genişlemeye hazır olmalıdır. |
| Tekerlekli Sandalye | Minimum yol genişliği, maksimum eğim, basamaklardan kaçınma, minimum yüzey/smoothness, maksimum bordür | Yol türü, feribot/ford, eksik wheelchair verisi | ORS wheelchair alanları en hazır seçenek; yine de bilinmeyen OSM verisi “garanti” değildir. |
| Bebek Arabası | Minimum genişlik, basamaklardan kaçınma, yüzey/smoothness ve ürünce belirlenecek eğim sınırı | Bordür, kaldırım sürekliliği, yol erişimi | Wheelchair profiline benzetilebilir fakat aynı kullanıcı güvenlik varsayımları değildir; açık çeviri gerekir. |
| Bisiklet | Bisiklet erişimi, motorways/steps gibi mod dışı yollar, ürünce seçilirse hard maksimum eğim | Eğim tercihi, yüzey, bisiklet yolu, otoyol/feribot/ücret tercihi | ORS ve Valhalla eğim tercihi sunar; yüzde cinsinden keyfi hard eşik ayrıca doğrulanmalıdır. |
| Özel Profil | Kullanıcının tanımladığı desteklenen alanların tümü | Motorun sadece tercih olarak uyguladığı alanlar | Bilinmeyen/unsupported alanlar hata veya açık partial durum üretmelidir. |

### 3.2 Kısıt semantiği

Ürün API’si üç farklı durumu ayırmalıdır:

- `generated_with_constraints`: İstenen hard constraint’lerin tamamı motorun route generation aşamasında uygulandı.
- `partially_constrained`: Bazı hard constraint’ler uygulandı, bazıları sağlayıcı veya veri nedeniyle uygulanamadı; hangi alanların eksik olduğu yanıtlanır.
- `post_analyzed_only`: Rota kısıtsız üretildi, sonra genişlik/eğim analizi yapıldı. Bu sonuç “kısıtlı rota” diye pazarlanamaz.

Bir yolun OSM verisi bilinmiyorsa bu, özellikle wheelchair ve karavan gibi güvenlik duyarlı profillerde kullanıcıya görünür bir belirsizliktir. “Bilinmeyeni tamamen engelle” politikası rota bulunamama oranını artırabilir; “biliyorsak engelle, bilinmiyorsa uyar” politikası ise daha fazla rota verir ama güvenlik iddiasını düşürür. Bu eşik ürün kararıdır ve PoC ile ölçülmelidir.

### 3.3 Motorun uyguladığı ile uygulamanın ölçtüğü ayrımı

Bir sağlayıcının `avoid_features: ["steps"]` veya `maximum_incline: 6` gibi gerçek routing parametresi varsa bu parametre `appliedConstraints` içine yazılır. Route geometry üzerinde sonradan hesaplanan `maxAbsSlope` ise yalnızca `observedMetrics` içine yazılır; tek başına `appliedConstraints` değildir.

## 4. OSM Veri Gerçekliği

### 4.1 Etiketlerin anlamı

| Etiket | Doğru yorum | Karar etkisi |
| --- | --- | --- |
| `width` | Yol veya feature’ın fiziksel/gerçek genişliği; yol için çoğunlukla kaldırım kenarından kenara taşıt yolu genişliği. [OSM Key:width](https://wiki.openstreetmap.org/wiki/Key%3Awidth) | Gerçek fiziksel genişlik için en iyi kaynaklardan biridir; yine de kapsama ve ölçüm kalitesi değişkendir. |
| `est_width` | Genişliğin tahmini olduğu açıkça belirtilen değer. [OSM Key:est_width](https://wiki.openstreetmap.org/wiki/Key%3Aest_width) | Hard “geçer” kararı için tek başına yeterli değildir; confidence düşürür. |
| `lanes` | Motorlu trafik için toplam şerit sayısı; genişlik değildir. [OSM lanes](https://wiki.openstreetmap.org/wiki/Key%3Alanes%3Aforward) | Sadece kaba tahmin üretir. `width:lanes` varsa şerit genişliği ayrıca ele alınabilir. |
| `maxwidth` | Bir araca izin verilen yasal maksimum genişlik. Fiziksel yol genişliği değildir. [OSM Key:maxwidth](https://wiki.openstreetmap.org/wiki/Key%3Amaxwidth) | Araç genişliği için açık hard restriction adayıdır. |
| `maxwidth:physical` | Fiziksel geçiş genişliği sınırı. | `maxwidth` ile karıştırılmamalı; varsa güvenlik açısından daha doğrudan engeldir. |
| `maxheight` | Araç için yasal maksimum yükseklik; fiziksel kısıt için `maxheight:physical` de kullanılabilir. [OSM Maxheight](https://wiki.openstreetmap.org/wiki/Maxheight) | Araç yüksekliği ile karşılaştırılacak hard constraint adayıdır. |
| `maxweight` | O anki aracın ve yükün gerçek ağırlığına uygulanan limit; kayıtlı azami ağırlık farklı bir anlamdır. [OSM Key:maxweight](https://wiki.openstreetmap.org/wiki/Key%3Amaxweight) | Araç kütlesi ile karşılaştırılır; `maxweightrating` aynı şey değildir. |
| `incline` | Yüzde gradyan veya derece; yönlü olabilir. OSM dokümanı yüzdeyi dikey/yatay değişim oranı olarak açıklar. [OSM Key:incline](https://wiki.openstreetmap.org/wiki/Key%3Aincline) | Açık ve doğruysa eğim hard/soft kuralına girebilir; `up/down` sayısal eşik değildir. |
| `surface` | Yol yüzeyinin türü. [OSM Key:surface](https://wiki.openstreetmap.org/wiki/Key%3Asurface) | Wheelchair/bisiklet için tercih veya uygunluk girdisi; eksikse bilinmeyen. |
| `smoothness` | Yüzeyin kullanılabilirlik/düzgünlük niteliği; OSM, başka sınırlamalar varsa uygun doğrudan etiketi kullanmayı önerir. [OSM Smoothness](https://wiki.openstreetmap.org/wiki/Smoothness) | Wheelchair/bebek arabasında soft veya profille tanımlanmış hard eşik olabilir. |
| `kerb` | Bordürün, özellikle curb cut/geçiş noktasının niteliği. [OSM Sloped curb](https://wiki.openstreetmap.org/wiki/Sloped_curb) | Wheelchair/bebek arabası için maksimum bordür yüksekliğiyle karşılaştırılabilir. |
| `wheelchair` | Feature’ın wheelchair erişilebilirliği; değer yoksa OSM Wiki’de varsayılan erişilebilirlik değeri olmadığı belirtilir. [OSM Key:wheelchair](https://wiki.openstreetmap.org/wiki/Key%3Awheelchair) | `wheelchair=no` açık hard engel; yokluğu “yes” değildir. |
| `access` | Tüm ulaşım modları için yasal erişim; alt moda özgü etiketler genel kuralı geçersiz kılabilir. [OSM Access tags](https://wiki.openstreetmap.org/wiki/Access_tags) | Açık `no/private/destination` gibi kısıtlar mod ve amaçla birlikte değerlendirilir. |
| `motor_vehicle` | Otomobil, HGV, otobüs vb. motorlu araçların yasal erişimi. [OSM Key:motor_vehicle](https://wiki.openstreetmap.org/wiki/Key%3Amotor_vehicle) | Karavan/panelvan için hard access girdisi. |
| `hgv` | Ağır yük araçlarının erişim izni/kısıtı. [OSM Key:hgv](https://wiki.openstreetmap.org/wiki/Key%3Ahgv) | Panelvan/karavan sınıfı ve `vehicle_type` kararına göre uygulanır. |
| `delivery` | Tek başına çoğunlukla işletmenin teslimat hizmeti etiketidir; yol erişimi için `access=delivery` veya `motor_vehicle=delivery` anlamına bakılmalıdır. [OSM Key:delivery](https://wiki.openstreetmap.org/wiki/Key%3Adelivery), [access=delivery](https://wiki.openstreetmap.org/wiki/Tag%3Aaccess%3Ddelivery) | Nakliye profilinde erişim amacı olarak explicit map edilmelidir. |

### 4.2 Hard constraint ve soft preference sınırı

**Hard constraint adayı:** Uygulanan moda ait açık erişim yasağı; `maxwidth`, `maxheight`, `maxweight`, `maxlength` gibi aracın boyut/ağırlığıyla karşılaştırılabilen explicit sınırlamalar; wheelchair için `highway=steps` veya sağlayıcının steps restriction’ı; motorun gerçek route generation parametresi olarak desteklediği maksimum eğim.

**Soft preference / analiz:** `est_width`; yalnız `lanes` sayısından türetilen genişlik; eksik `surface` veya `smoothness`; DEM’den sonradan çıkarılmış eğim; otoyol, feribot, ücretli yol ve düşük sınıf yol tercihi. Bir soft tercih yolun kesinlikle geçilemez olduğunu söylemez.

`width=3.0` ile `maxwidth=3.0` aynı iddia değildir: ilki yol geometrisinin fiziksel genişliğini, ikincisi araca konmuş yasal/işletim limitini anlatır. Ayrıca `lanes=1` değerinden güvenilir fiziksel genişlik türetilemez. Bu ayrım provider adapter’ında `physicalWidth`, `estimatedWidth` ve `legalMaxWidth` alanlarıyla korunmalıdır.

### 4.3 Veri eksikliği politikası

1. Açık `no`, `private`, boyut veya ağırlık sınırı varsa ve profil kapsamına giriyorsa motor bunu hard engel olarak ele almalıdır.
2. `width` yok ama `est_width` varsa rota motoruna hard gerçeklik olarak değil, confidence düşüren veri olarak aktarılmalıdır; motor açıkça desteklemiyorsa post-analysis yapılır.
3. Veri hiç yoksa yol otomatik olarak “geçer” sayılmamalıdır. Sonuçta `width: unknown`, `slope: unknown` ve `dataConfidence` gösterilmelidir.
4. Wheelchair ve bebek arabası için bilinmeyen bordür/steps verisi, güvenlik politikası gereği `partially_constrained` olabilir. Bu bir ürün varsayımıdır; PoC ölçümü olmadan evrensel güvenlik kuralı değildir.
5. Bilinmeyen tüm yolları engellemenin rota bulunamama oranı bu araştırmada ölçülmemiştir: **Doğrulanamadı**. İstanbul PoC’si bu oranı profil bazında raporlamalıdır.

## 5. Aday Motorlar

### 5.1 OSRM

OSRM profilleri Lua betikleridir. Resmî profil dokümanı, profilin OSM verisi preprocess edilirken kullanıldığını ve sorgu zamanında kullanılmadığını; değişiklikten sonra extract, contract ve reload gerektiğini açıklar. Aynı OSM girdisinden farklı profiller için ayrı output graph’ları üretmek mümkündür. [OSRM profiles](https://github.com/Project-OSRM/osrm-backend/blob/master/docs/profiles.md)

OSRM’nin `exclude` parametresi sorguda additive sınıfları çıkarabilir; fakat hangi sınıfların çıkarılabileceği profilin preprocess aşamasında `excludable` ile belirlenir. Bu, kullanıcıdan gelen 2.8 m genişlik veya yüzde eğim değerini yeni graph üretmeden uygulayan genel bir mekanizma değildir. [OSRM API `exclude`](https://project-osrm.org/docs/v5.24.0/api/)

Alternatif rota `alternatives=true` veya sayı ile istenebilir, ancak doküman sonuç sayısının garanti edilmediğini belirtir. Public `router.project-osrm.org` endpoint’i resmî API örneğinde gösterilir; üretim SLA’sı, kota garantisi ve Türkiye için hizmet taahhüdü bu kaynaklarda doğrulanamadı.

OSRM profile içinde elevation kaynağı yükleme veya segment bazlı işleme hooks’ları bulunur; ancak bu da preprocess tasarımının parçasıdır. Mevcut Road Analyzer’daki gibi her kullanıcı isteğinde farklı slope eşiği uygulayan, API yanıtında native elevation taşıyan bir özellik bu incelemede doğrulanamadı. [OSRM profile processing](https://github.com/Project-OSRM/osrm-backend/blob/master/docs/profiles.md)

**Açık soru cevabı — OSRM ile her kullanıcı profili için anlık eşik alanı gerçekçi mi?** Hayır, mevcut OSRM mimarisinde genel ve güvenilir bir MVP yaklaşımı değildir. Sonlu sayıda sabit profil için ayrı graph’lar hazırlanabilir; fakat kullanıcı başına keyfi genişlik/eğim eşiği yeni profile/preprocess döngüsü veya ayrı bir edge-cost katmanı gerektirir. Bu nedenle Road Analyzer için OSRM yalnız `post_analyzed_only` fallback olmalıdır.

Lisans metni iki maddeli kaynak ve binary dağıtım koşulları içeren BSD-2-Clause biçimindedir. [OSRM LICENSE.TXT](https://raw.githubusercontent.com/Project-OSRM/osrm-backend/master/LICENSE.TXT)

### 5.2 openrouteservice

ORS Directions API, `driving-hgv` için sorgu bazında `length`, `width`, `height`, `axleload`, `weight`, `hazmat` ve `vehicle_type` alanlarını; `wheelchair` için `surface_type`, `track_type`, `smoothness_type`, `maximum_sloped_kerb`, `maximum_incline` ve `minimum_width` alanlarını dokümante eder. Bisiklette `steepness_difficulty` 0–3 aralığında bir tercih seviyesidir; bu alan yüzde cinsinden kesin maksimum eğimle aynı değildir. [ORS routing options](https://giscience.github.io/openrouteservice/api-reference/endpoints/directions/routing-options)

ORS ayrıca `avoid_features` ile highways, tollways, ferries, fords ve steps gibi sınıfları profile göre etkileyebilir. Directions response’unda steepness, surface, waytype, access restrictions ve OSM way ID gibi `extra_info` alanları istenebilir; bunlar rota üretim kararının kanıtlanmasını ve sonradan audit edilmesini kolaylaştırır. [ORS extra info](https://giscience.github.io/openrouteservice/api-reference/endpoints/directions/extra-info)

Public API’de alternatif rota sayısı en fazla 3, sürüş mesafesi 6.000 km, wheelchair kısıtlı profil mesafesi 300 km ve elevation vertex sayısı 2.000 olarak yayımlanmıştır. [ORS API restrictions](https://openrouteservice.org/restrictions/) Public services sayfası da global directions, wheelchair ve heavy vehicle modlarını ve araç özelliklerine göre kısıtlamayı açıklar. [ORS services](https://openrouteservice.org/services/)

**ORS public endpoint geçişi:** 28 Nisan 2026 tarihli [resmî ORS duyurusuna](https://ask.openrouteservice.org/t/deprecating-api-openrouteservice-org-in-favour-of-api-heigit-org/7912) göre `api.openrouteservice.org` deprecated durumdadır ve planlanan kapanış tarihi 24 Ağustos 2026’dır. Build 3.2 PoC eski endpoint’i kullanmamalıdır. Provider adapter içinde ORS base URL sabit kodlanmamalı; environment/deployment configuration ile belirlenmelidir. Varsayılan PoC base URL’i `https://api.heigit.org/openrouteservice/v2` olmalıdır.

Örnek dönüşüm:

```text
Eski:
https://api.openrouteservice.org/v2/directions/{profile}

Yeni:
https://api.heigit.org/openrouteservice/v2/directions/{profile}
```

Eski hostun geçici olarak çalışması yeni entegrasyonlarda kullanılacağı anlamına gelmez. Duyuruya göre `api.heigit.org` için CORS Mayıs 2026’da düzeltilmiştir; yine de secret, quota ve provider değişimi sınırı için backend proxy önerisi değişmez.

HeiGIT-hosted public API için production SLA bu araştırmada doğrulanmadı; ticari kullanım koşulları, destek ve gerekli sözleşme ayrıca kontrol edilmelidir.

`custom_model` ORS’nin self-hosted graph build’inde encoder option ile etkinleştirilebilir; ancak güncel docs bunu deneysel ve public API’de hiçbir profil için kullanılamaz olarak belirtir. Bu nedenle karavan/panelvan boyutları ve wheelchair alanları tek adaptörle büyük ölçüde karşılanabilir; keyfi yüzde eğim, özel yüzey modeli veya her kullanıcı alanını özgürce custom model’e taşıma public MVP’de karşılanamaz.

**Açık soru cevabı — karavan, panelvan ve wheelchair tek ORS adaptörüyle ne ölçüde karşılanabilir?**

- Karavan: Boyut ve ağırlık alanlarıyla güçlü biçimde; maksimum eğim isteği için `partially_constrained`.
- Panelvan/Nakliye: `driving-hgv` + `vehicle_type=delivery` ile güçlü biçimde; OSM’deki delivery semantiği ve ölçümlerin varlığı ayrıca görünür kılınmalı.
- Tekerlekli sandalyesi: Minimum genişlik, discrete maksimum eğim, surface, smoothness, bordür ve steps seçenekleriyle en iyi hazır uyum; yine de eksik OSM verisi nedeniyle güvenlik garantisi değildir.
- Bebek arabası: Wheelchair alanlarının ürünce onaylanmış alt kümesiyle kısmen; sessiz eşleme yapılamaz.
- Bisiklet: Eğim tercihi ve yüzey/waytype ile kısmen; yüzde bazlı keyfi hard maksimum eğim değil.
- Özel Profil: Sadece desteklenen alanlar; geri kalanlar hata veya partial durum.

ORS backend GPL-3.0 lisanslıdır; self-host için Docker akışı resmî belgelerde önerilir. [ORS repository/license](https://github.com/GIScience/openrouteservice), [ORS Docker](https://giscience.github.io/openrouteservice/run-instance/running-with-docker)

Resmî system requirements, RAM ihtiyacının OSM veri boyutuna ve profile göre değiştiğini; Almanya extract’inin yaklaşık 8 GB, Baden-Württemberg’in 2–4 GB, planet’in bike/foot için yaklaşık 100–105 GB RAM istediğini örnekler. Türkiye için sabit güncel RAM ve build süresi bu raporda benchmark edilmedi: **Doğrulanamadı**. [ORS system requirements](https://giscience.github.io/openrouteservice/run-instance/system-requirements)

### 5.3 GraphHopper

GraphHopper, Apache-2.0 lisanslı, OSM import edebilen ve standalone web server olarak çalışabilen açık kaynak bir motordur. [GraphHopper repository](https://github.com/graphhopper/graphhopper), [GraphHopper license](https://raw.githubusercontent.com/graphhopper/graphhopper/master/LICENSE.txt)

`custom_model`, edge weighting için `priority`, `speed` ve `distance_influence` kullanabilir. Ancak custom model’in hangi encoded value’ları kullanabileceği graph/profile build’ine bağlıdır. Resmî API dokümanı, custom model için flexible/hybrid koşullarını ve `ch.disable=true` gereksinimini açıklar; CH speed mode’da yalnız önceden hazırlanmış profiller kullanılabilir. [GraphHopper Web API](https://github.com/graphhopper/graphhopper/blob/master/docs/web/api-doc.md), [GraphHopper custom models](https://github.com/graphhopper/graphhopper/blob/master/docs/core/custom-models.md)

GraphHopper config örneğinde `average_slope`, `hgv`, `lanes`, `max_height`, `max_length` ve benzeri encoded value’lar gösterilir; ancak her value’ın güncel managed cloud API’de kullanıcı isteğiyle erişilebilir olduğu varsayılmamalıdır. Cloud’da keyfi encoded value/custom model kullanımı bu incelemede **Doğrulanamadı**. [GraphHopper config example](https://github.com/graphhopper/graphhopper/blob/master/config-example.yml)

GraphHopper 9 release/change log’unda wheelchair vehicle ve ilgili parser’ların kaldırıldığı, tam replacement olmadığı yazılıdır. Bu nedenle native wheelchair profili bugün MVP için güvenilir varsayım değildir. [GraphHopper releases](https://github.com/graphhopper/graphhopper/releases), [GraphHopper changelog](https://github.com/graphhopper/graphhopper/blob/master/CHANGELOG.md)

**Açık soru cevabı — kullanıcı her istekte genişlik ve eğimi değiştirirse preprocess gerekir mi?** Hazır graph’ta gerekli encoded value’lar mevcut ve flexible/hybrid yol açık ise custom model ile bazı dinamik değerler preprocess olmadan sorguda değiştirilebilir. Fakat bu, her value ve cloud API için otomatik olarak geçerli değildir; yeni encoded value, yeni araç semantiği veya wheelchair davranışı graph/profile hazırlığı gerektirebilir. MVP’de bu nedenle GraphHopper ancak ORS PoC’si başarısız olur ve self-host custom model kararı verilirse ikinci tercihtir.

Hosted GraphHopper pricing sayfası ücretsiz planı 500 kredi/gün ve non-commercial kullanım olarak; ücretli Basic planı 5.000 kredi/gün ve 69 €/ay olarak gösterir. Free planın flexible mode kullanamadığı ve limitleri bulunduğu da aynı sayfada belirtilmiştir; satın alma öncesi güncel koşullar ayrıca doğrulanmalıdır. [GraphHopper pricing](https://www.graphhopper.com/pricing/)

### 5.4 Valhalla

Valhalla MIT lisanslı, tiled hierarchical graph kullanan, dynamic runtime costing sunan ve auto/truck/pedestrian/bicycle gibi costing modelleri bulunan açık kaynak bir motordur. Resmî repository, küçük bellek ayak izi ve bölgesel extract/partial update hedeflerini de açıklar. [Valhalla repository](https://github.com/valhalla/valhalla)

Valhalla route API’si `truck` costing’in truck access, width/height restrictions ve weight limits kontrol ettiğini; `height`, `width`, `length`, `weight`, `axle_load`, `hazmat` gibi sorgu seçeneklerini açıklar. Bu, karavan/panelvan boyutlarının route generation sırasında uygulanması için güçlü bir temel sağlar. [Valhalla route API](https://valhalla.github.io/valhalla/api/route/api-reference/)

Bisiklet costing’de `use_hills` 0–1 aralığında eğim ve elevation değişimine dayalı bir tercih/penalty’dir. Bu, kullanıcının keyfi `maximumSlopePercent=8` değerini tüm edge’lerde kesin hard engel yapan bir sözleşme değildir. Valhalla’nın elevation API’si shape/encoded polyline için DEM yüksekliği ve resampling sunar. [Valhalla bicycle costing](https://valhalla.github.io/valhalla/api/route/api-reference/), [Valhalla elevation](https://valhalla.github.io/valhalla/api/elevation/)

Alternatif rota isteği `alternates` ile mümkündür; iki location dışındaki multipoint veya time-dependent rotalarda sınırlamalar vardır. [Valhalla route API — alternates](https://valhalla.github.io/valhalla/api/route/api-reference/)

**Açık soru cevabı — mevcut parametreler ürün profillerini karşılıyor mu?** Karavan/panelvan boyut, ağırlık ve truck-access tarafında önemli bir bölümü karşılar; bisiklette eğim tercihi vardır. Ancak wheelchair için ORS’deki gibi hazır minimum genişlik/kerb/surface sözleşmesi ve keyfi yüzde hard slope alanı bu araştırmada doğrulanamadı. Tüm ürün profilleri için özel edge attribute ve costing mantığı istenirse C++ costing/plugin geliştirmesi ve test graph’ı gerekir. Uzun vadeli self-host için bu yatırım mantıklıdır; MVP’ye doğrudan almak operasyon ve geliştirme riskini büyütür.

Valhalla’nın kendi Docker ile çalıştırmayı öneren dokümanı vardır; public demo ve etkileşimli test arayüzü bulunur. Public demo için üretim SLA’sı, kota ve fiyatlandırma bu kaynaklarda doğrulanamadı. [Valhalla docs](https://valhalla.github.io/valhalla/), [Valhalla demo](https://valhalla.github.io/demos/routing/index-internal.html)

### 5.5 Profil bazında kısa değerlendirme

| Profil | OSRM | openrouteservice | GraphHopper | Valhalla |
| --- | --- | --- | --- | --- |
| Karavan | Preprocess edilmiş sabit profile indirgenir; anlık eşik yok | Boyut/ağırlık güçlü; eğim keyfi ise partial | Encoded value + custom model ile self-host partial/strong; cloud doğrulanmadı | Truck boyut/ağırlık güçlü; eğim custom costing ister |
| Panelvan / Nakliye | HGV/delivery için ayrı graph gerekir | `driving-hgv` ve delivery mapping ile güçlü | Truck/custom model ile partial; wheelchair gibi hazır profil yok | Truck costing ve `hgv` ile güçlü temel |
| Tekerlekli Sandalye | Native hazır profile ve anlık kısıt yok | Hazır wheelchair kısıtları en güçlü aday | Güncel native wheelchair parser kaldırılmış | Native product-level wheelchair kısıtları doğrulanmadı |
| Bebek Arabası | Foot profile yalnız; ürün kısıtları yok | Wheelchair alt kümesine explicit çeviriyle partial | Custom profile/encoded values gerekir | Pedestrian + custom costing gerekir |
| Bisiklet | Sabit bike Lua profile; anlık slope yok | Steepness preference var; keyfi hard slope partial | `average_slope`/custom model self-host partial | `use_hills` preference var; hard slope partial |
| Özel Profil | Sonlu prebuilt profile seti dışında gerçekçi değil | Capability ile bounded mapping; public custom model yok | Self-host custom model güçlü ama hazırlık ister | C++ costing/plugin ile güçlü fakat geliştirme ister |

## 6. Karşılaştırma Matrisi

Hücrelerin ilk ifadesi istenen dört durumdan biridir; kısa açıklama teknik nüansı verir.

| Kriter | OSRM | openrouteservice | GraphHopper | Valhalla |
| --- | --- | --- | --- | --- |
| Açık kaynak | Destekli — public GitHub repository | Destekli — public GitHub repository | Destekli — public GitHub repository | Destekli — public GitHub repository |
| Lisans | Destekli — BSD-2-Clause biçimindeki resmi license text | Destekli — GPL-3.0; repository’de LGPL bileşenleri de listelenir | Destekli — Apache-2.0 | Destekli — MIT |
| Yönetilen API | Doğrulanamadı — public demo endpoint var, üretim SLA’sı yok | Kısmen destekli — HeiGIT-hosted public API ve API key akışı vardır; production SLA ve ticari sözleşme bu araştırmada doğrulanmadı. | Destekli — hosted Directions API ve planlar var | Doğrulanamadı — public demo var, managed üretim sözleşmesi yok |
| Self-host desteği | Destekli — extract/contract/serve akışı | Destekli — Docker/JAR ve OSM extract | Destekli — standalone Java server | Destekli — Docker/source/tiled graph |
| Sorgu bazında dinamik genişlik | Desteklenmiyor — Lua profile preprocess tasarımı | Destekli — `driving-hgv.width`, wheelchair `minimum_width` | Kısmen destekli — encoded value/custom model profile’e bağlı | Destekli — truck `width` ve OSM restrictions |
| Sorgu bazında dinamik eğim | Desteklenmiyor — documented query parametresi yok | Kısmen destekli — wheelchair eğimi discrete, cycling preference; keyfi driving slope public custom model değil | Kısmen destekli — `average_slope`/custom model hazırlığı gerekir | Kısmen destekli — `use_hills` preference; keyfi hard yüzde yok |
| Araç genişliği/yüksekliği | Kısmen destekli — ayrı preprocess profiliyle mümkün | Destekli — HGV width/height/length/weight/axleload | Kısmen destekli — bazı encoded value’lar; cloud kapsamı doğrulanmadı | Destekli — truck height/width/length/weight |
| Tekerlekli sandalye profili | Desteklenmiyor — hazır native product profile yok | Destekli — wheelchair kısıtları dokümante | Desteklenmiyor — güncel release’te parser kaldırıldı | Kısmen destekli — pedestrian temel; product-level wheelchair kısıtları doğrulanmadı |
| Bisiklet eğim tercihi | Kısmen destekli — sabit Lua profile ile custom weighting | Destekli — `steepness_difficulty` 0–3 | Destekli — elevation/custom model ve bike profile | Destekli — `use_hills` elevation/grade penalty |
| Alternatif rota | Destekli — `alternatives`, sonuç sayısı garanti değil | Destekli — public limit 3 | Destekli — alternative route; custom/flexible koşulları var | Destekli — `alternates`, multipoint/time-dependent sınırlı |
| Elevation | Kısmen destekli — preprocess hook mümkün; native route elevation API’si doğrulanmadı | Destekli — elevation ve steepness/extra info | Destekli — `elevation=true`, ascend/descend | Destekli — DEM elevation service ve route kullanımı |
| OSM `width` kullanımı | Kısmen destekli — custom Lua profile gerekir | Kısmen destekli — profile-specific width restriction; physical width coverage garantisi yok | Kısmen destekli — parser/encoded value profile’e bağlı | Kısmen destekli — truck restriction ve edge attributes; tüm physical width coverage garantisi yok |
| OSM `incline` kullanımı | Kısmen destekli — custom preprocess gerekir | Destekli — wheelchair max incline ve steepness output | Kısmen destekli — `average_slope`/custom model | Kısmen destekli — grade/elevation costing; explicit OSM tag coverage doğrulanmadı |
| Eksik OSM verisi davranışı | Kısmen destekli — profile yazarı belirler | Kısmen destekli — profile defaults ve veri confidence ayrıca adapter’da | Kısmen destekli — parser/default davranışı profile bağlı | Kısmen destekli — costing ve tile import davranışı; ürün confidence adapter’a ait |
| Özel profil oluşturma | Kısmen destekli — kod/Lua + ayrı graph | Kısmen destekli — self-host custom model, public API’de yok | Destekli — self-host profile/custom model | Kısmen destekli — custom costing/plugin geliştirme |
| Kullanıcı başına dinamik eşikler | Desteklenmiyor — graph/profile rebuild gerekir | Kısmen destekli — boyutlar ve bounded wheelchair alanları; keyfi alanlar partial | Kısmen destekli — flexible/hybrid + encoded values; cloud doğrulanmadı | Kısmen destekli — truck options; ürün profilleri için custom costing gerekebilir |
| Türkiye kapsamı | Kısmen destekli — extract veya public endpoint veri kapsamına bağlı | Kısmen destekli — global OSM tabanı, Türkiye veri kalitesi ayrıca ölçülmedi | Kısmen destekli — OSM/extract ve hosted coverage şartlarına bağlı | Kısmen destekli — bölgesel extract ve OSM verisine bağlı |
| CORS/browser kullanımı | Doğrulanamadı — public demo ile browser kullanım garantisi yok | Doğrulanamadı — public CORS davranışı bu araştırmada sözleşme olarak doğrulanmadı | Doğrulanamadı — hosted/self-host CORS deployment’a bağlı | Doğrulanamadı — self-host reverse proxy ayarına bağlı |
| API anahtarı güvenliği | Kısmen destekli — public demo anahtarsız olabilir; kota/güvenlik uygulamaya ait | Kısmen destekli — key mekanizması var, browser’da saklanırsa açığa çıkar | Kısmen destekli — hosted key backend’de tutulmalı | Destekli — self-host provider key yok; yine de uygulama API’si korunmalı |
| Ücretsiz plan | Doğrulanamadı — resmi managed plan yok | Destekli — public free service açıklanıyor; rate/distance limitleri var | Destekli — free plan 500 kredi/gün, non-commercial koşullu | Doğrulanamadı — public managed free plan yok |
| Ücretli plan gereksinimi | Doğrulanamadı — managed fiyat yok | Kısmen destekli — public limit aşımı için kendi instance veya ticari görüşme gerekir | Kısmen destekli — ticari/flexible kullanım için paid plan gerekebilir | Doğrulanamadı — managed fiyat yok |
| Kota ve mesafe sınırları | Doğrulanamadı — public demo için üretim quota/SLA yok | Destekli — 6.000 km driving, 300 km constrained wheelchair, 3 alternatif gibi sınırlar yayımlı | Destekli — plan bazında kredi/gün ve request limitleri yayımlı | Doğrulanamadı — public demo kota/SLA yok; self-host limitleri işletmeye ait |
| Self-host RAM ihtiyacı | Doğrulanamadı — sayısal güncel değer ölçülmedi | Destekli — resmi örnekler profile/alan ölçeğine göre 2–4 GB, 8 GB, 100–105 GB seviyeleri verir | Kısmen destekli — CH/hybrid hazırlığı RAM/disk ister; Türkiye sayısı doğrulanmadı | Kısmen destekli — tiled küçük ayak izi hedeflenir; sayısal Türkiye RAM’i doğrulanmadı |
| Grafik oluşturma süresi | Doğrulanamadı — veri/profile/hardware benchmarkı yok | Doğrulanamadı — süre donanım ve graph boyutuna bağlı; sabit Türkiye ölçümü yok | Doğrulanamadı — hazırlık modu ve profile bağlı; sabit ölçüm yok | Doğrulanamadı — extract/tile build ve hardware bağlı |
| Harita güncelleme kolaylığı | Kısmen destekli — yeni extract ve graph preprocessing gerekir | Kısmen destekli — builder/serving instance ayrımı öneriliyor | Kısmen destekli — yeniden import/preparation ve graph swap gerekir | Kısmen destekli — tile extract/partial update güçlü ama operasyon gerekir |
| Docker desteği | Destekli — resmi repository/quickstart akışında | Destekli — resmi Docker Compose | Kısmen destekli — standalone server doğrulandı, resmi Docker akışı bu araştırmada doğrulanmadı | Destekli — resmi Docker image/docs |
| Operasyon karmaşıklığı | Kısmen destekli — self-host graph pipeline uzmanlık ister | Kısmen destekli — managed ile orta, self-host ile yüksek | Kısmen destekli — Java, graph prep ve profile yönetimi | Kısmen destekli — C++/tiles/graph update uzmanlığı gerekir |
| Mevcut SPA’ya entegrasyon zorluğu | Kısmen destekli — doğrudan URL kolay, gerçek constraints için adapter/backend gerekir | Kısmen destekli — JSON POST ve adapter gerekir; backend zorunlu öneri | Kısmen destekli — JSON API kolay, cloud/self-host capability farkı var | Kısmen destekli — JSON API normal, shape/OSRM normalization gerekir |
| Gelecekte mobil uygulamaya uygunluk | Destekli — HTTP API | Destekli — HTTP API | Destekli — HTTP API | Destekli — HTTP API |
| Vendor lock-in riski | Destekli — düşük; açık graph/profile ekosistemi | Kısmen destekli — managed’da orta, adapter/self-host ile azaltılır | Kısmen destekli — hosted’da orta, OSS self-host’ta düşük | Destekli — düşük; MIT ve provider-neutral adapter ile taşınabilir |

Matristeki lisans, custom model, API ve işletim iddiaları için başlıca kaynaklar: [OSRM](https://github.com/Project-OSRM/osrm-backend), [ORS](https://github.com/GIScience/openrouteservice), [GraphHopper](https://github.com/graphhopper/graphhopper), [Valhalla](https://github.com/valhalla/valhalla).

## 7. Mimari Seçenekler

### Seçenek A — Browser’dan doğrudan hosted public rota API’si

```text
Frontend → Routing API
```

**Avantajlar:** En az geliştirme; mevcut SPA fetch modeliyle hızlı PoC; ayrı API sunucusu gerekmez.

**Dezavantajlar:** API key tarayıcıya sızar; CORS ve provider policy belirsizliği vardır; kullanıcı profil değerleri sunucuda doğrulanamaz; IP/key quota abuse ve maliyet kontrolü zayıftır; provider değişiminde frontend provider’a bağlanır; mobil uygulama için aynı secret sorunu tekrar eder.

**Güvenlik:** Public key/domain restriction varsa bile key kullanıcıya görünür. Bu model güvenilir bir secret boundary değildir.

**Geliştirme karmaşıklığı:** Düşük. **Operasyon:** Düşük görünür, fakat quota/abuse operasyonu uygulamanın kontrolü dışındadır.

**MVP:** Sadece anahtarsız, açıkça düşük güvenli bir deneme için uygun. Üretim constrained routing için önerilmez.

### Seçenek B — İnce backend proxy ve hosted public rota API’si

```text
Frontend → Road Analyzer Routing API → Hosted Public Routing API
```

**Avantajlar:** Secret backend’de tutulur; profil, koordinat, mesafe ve alternatif sayısı sunucuda doğrulanır; provider adapter ile motor değişimi kolaylaşır; rate limit, cache, timeout, maliyet ve fallback tek yerde yönetilir; `constraintMode` ve `appliedConstraints` merkezi olarak zorunlu kılınır.

**Dezavantajlar:** Küçük de olsa backend/deployment gerekir; hosted public API kota/maliyet bağımlılığı devam eder; provider’ın desteklemediği alanlar yine gerçek hard constraint’e dönüşmez.

**Güvenlik:** Önerilen boundary. Frontend yalnızca Road Analyzer sözleşmesini görür; raw provider response ve key dışarı çıkmaz.

**Geliştirme karmaşıklığı:** Orta. **Operasyon:** Orta. **MVP:** En uygun seçenek. **Uzun vade:** Adapter ve self-host provider eklenirse güçlü.

### Seçenek C — Kendi rota motorunu barındırmak

```text
Frontend → Road Analyzer API → Self-hosted Routing Engine
```

**Avantajlar:** Provider key/kota bağımlılığı azalır; graph ve profile davranışı kontrol edilir; özel costing, OSM edge attributes ve bölgesel veri politikası uygulanabilir; Valhalla/GraphHopper/ORS arasında taşınabilirlik adapter ile korunur.

**Dezavantajlar:** Türkiye veya bölgesel PBF edinme, graph build, RAM/disk, graph sürümleme, sağlık kontrolü, rolling swap, OSM güncelleme ve yük testi gerekir. Managed servisin SLA’sı yerine ekip sorumluluğu gelir.

**Güvenlik:** Secret provider key sorunu azalır; fakat public API, auth, abuse, CORS, observability ve sunucu patch yönetimi hâlâ uygulamaya aittir.

**Geliştirme karmaşıklığı:** Yüksek; özellikle wheelchair, özel eğim ve bilinmeyen veri semantiği için. **Operasyon:** Yüksek. **MVP:** PoC sonrasına bırakılmalı. **Uzun vade:** Trafik ve maliyet belirli eşiği aşarsa değerlendirilmeli.

### 7.1 Önerilen akış

```mermaid
flowchart LR
    UI[Road Analyzer SPA]
    API[Road Analyzer Routing API]
    V[Provider Adapter]
    CAP[Capability and Profile Validation]
    ORS[HeiGIT-hosted public ORS]
    OSRM[OSRM fallback]
    AUDIT[Constraint audit and confidence]

    UI --> API
    API --> CAP
    CAP --> V
    V --> ORS
    V -. fallback, explicit label .-> OSRM
    ORS --> AUDIT
    OSRM --> AUDIT
    AUDIT --> UI
```

Önerilen backend, primary ORS başarısız olduğunda OSRM’e otomatik geçebilir; ancak bu geçiş yalnız kullanıcı arayüzünde ve API yanıtında `post_analyzed_only` olarak görünür. Sağlayıcı kısıt desteklemiyorsa “kısıtlı route” etiketi üretmek yasaktır.

## 8. Güvenlik

| Kontrol | Öneri |
| --- | --- |
| API secret | ORS/GraphHopper provider key yalnız backend secret store veya deployment secret içinde tutulmalı; frontend bundle, localStorage ve query string’e konmamalı. |
| Rate limit | IP + authenticated user + profile bazlı token bucket; provider quota’sından daha düşük uygulama limiti. Sayısal değerler PoC trafiğiyle belirlenmelidir. |
| Profil doğrulama | `requiredWidthMeters`, `maximumSlopePercent`, yükseklik, uzunluk, ağırlık, axle load, enum ve boolean alanları finite, pozitif ve ürünce tanımlı üst sınırlarda olmalı. |
| Koordinat doğrulama | Latitude `[-90,90]`, longitude `[-180,180]`, finite sayı, iki distinct endpoint ve desteklenen ülke/bbox kontrolü. |
| Maksimum mesafe | Haversine ön kontrol + provider response distance kontrolü. İlk ürün limiti bir ürün varsayımıdır; ORS public limitleri aşmamalıdır. |
| Alternatif sayısı | API sözleşmesinde en fazla 3; sağlayıcı daha az döndürürse warning. |
| Timeout | Provider başına kısa timeout, toplam request deadline ve tek kontrollü retry; süre sayısı PoC p95’e göre belirlenmeli. |
| Request body | Küçük JSON schema; koordinat ve profile dışı alanlar reddedilmeli. Önerilen üst sınır ürün varsayımı olarak 16 KB olabilir. |
| Cache key | Normalize edilmiş start/end, transport mode, canonical profile hash, provider version, graph/data version ve relevant options birlikte kullanılmalı. |
| Loglar | Raw API key, tam kullanıcı profili ve hassas rota çiftleri loglanmamalı; koordinatlar yuvarlanmalı veya hashlenmeli. Constraint kararının nedeni ayrı güvenli audit alanında tutulmalı. |
| Provider hatası | Ham provider mesajı kullanıcıya aktarılmamalı; `ROUTE_NOT_FOUND`, `PROVIDER_TIMEOUT`, `QUOTA_EXCEEDED` gibi normalize kodlar dönmeli. |
| CORS | Sadece Road Analyzer origin’leri; development ve production allowlist ayrılmalı. `*` ile credential kabul edilmemeli. |
| Abuse/bot | Auth veya anonymous quota, burst limiti, provider budget alarmı, captcha/edge protection ihtiyaca göre. |
| Fallback | Fallback, primary constraint durumunu taklit etmemeli; yanıtın `constraintMode` ve warning alanları değişmelidir. |

Mevcut frontend-only Google key saklama davranışı, küçük prototip için çalışsa da secret güvenliği değildir. Build 3 raporu bu davranışı değiştirmemekte; yalnız sonraki backend build’leri için sınırı belirlemektedir.

## 9. Sağlayıcıdan Bağımsız API Sözleşmesi

### 9.1 İstek

```json
{
  "start": { "lat": 41.0, "lng": 29.0 },
  "end": { "lat": 41.1, "lng": 29.1 },
  "transportMode": "driving",
  "profile": {
    "id": "caravan",
    "requiredWidthMeters": 2.8,
    "maximumSlopePercent": 12,
    "vehicleHeightMeters": null,
    "vehicleLengthMeters": null,
    "vehicleWeightTons": null,
    "axleLoadTons": null,
    "surfaceMinimum": null,
    "avoidSteps": false,
    "maximumKerbMeters": null
  },
  "preferences": {
    "avoidHighways": false,
    "avoidFerries": false,
    "avoidTolls": false,
    "avoidUnpaved": false
  },
  "alternatives": 3,
  "language": "tr"
}
```

Validation kuralları:

- `profile` sözleşmedeki alanlarla sınırlıdır; unknown JSON alanları yoksayılmaz.
- `transportMode` ve `profile.id` capability modeline göre eşleştirilir.
- `maximumSlopePercent` bir sağlayıcıda yalnız preference’a çevrilebiliyorsa `unsupportedConstraints` veya `partially_constrained` zorunludur.
- `requiredWidthMeters` ile `maxwidth` karşılaştırması route engine’in anlamına göre yapılır; fiziksel `width` ve tahmini `est_width` response’ta ayrı kalır.
- `alternatives` motor limitine göre clamp edilmez; istenen ve dönen sayılar ayrı raporlanır.

### 9.2 Yanıt

```json
{
  "engine": "openrouteservice",
  "provider": "openrouteservice",
  "providerBaseUrlVersion": "api.heigit.org/openrouteservice/v2",
  "engineProfile": "driving-hgv",
  "constraintMode": "partially_constrained",
  "appliedConstraints": [
    "vehicle.width",
    "vehicle.height",
    "vehicle.length",
    "vehicle.weight"
  ],
  "unsupportedConstraints": [
    "maximumSlopePercent"
  ],
  "routes": [
    {
      "id": "route-0",
      "geometry": { "type": "LineString", "coordinates": [] },
      "distanceMeters": 0,
      "durationSeconds": 0,
      "constraintAudit": {
        "violations": [],
        "unknowns": ["physicalWidth"],
        "observedMaxSlopePercent": null
      }
    }
  ],
  "warnings": ["SLOPE_NOT_APPLIED"],
  "dataConfidence": {
    "width": "mixed",
    "slope": "available",
    "access": "available"
  },
  "providerDataVersion": null
}
```

Normalize response veya provider metadata içinde `provider`, `providerBaseUrlVersion` ve `providerDataVersion` alanları tutulmalıdır. Tam base URL’nin kullanıcıya dönmesi zorunlu değildir; backend log/audit tarafında hangi provider endpoint sürümünün kullanıldığı izlenebilir olmalıdır. Secret veya API key hiçbir yanıta ya da loga yazılmamalıdır.

`constraintMode` değerleri yalnız şunlardır:

| Durum | Anlam | Frontend etiketi |
| --- | --- | --- |
| `generated_with_constraints` | Tüm istenen hard constraint’ler üretimde uygulandı | “Kısıtlarla üretildi” |
| `partially_constrained` | Bazı kısıtlar uygulanamadı veya OSM verisi kritik ölçüde eksik | “Kısmen kısıtlı — şu alanlar eksik” |
| `post_analyzed_only` | Rota kısıtsız üretildi, sonra analiz edildi | “Sonradan analiz edildi; kısıtlı rota değildir” |

Frontend hiçbir zaman `post_analyzed_only` rotasını “dar yollardan kaçınarak üretildi” diye göstermemelidir.

### 9.3 Adapter arayüzü

Dil bağımsız taslak:

```text
RoutingProvider
  capabilities() -> CapabilityModel
  validateProfile(profile, request) -> ValidationResult
  calculateRoutes(request) -> ProviderResponse
  normalizeResponse(response) -> NormalizedRoutes
  healthCheck() -> HealthResult
```

Örnek capability modeli:

```json
{
  "dynamicWidth": true,
  "dynamicSlope": false,
  "vehicleDimensions": true,
  "wheelchair": true,
  "bicycleSlopePreference": true,
  "alternatives": true,
  "elevation": true,
  "maxAlternatives": 3,
  "supportsCustomModel": false
}
```

Provider adapter, her istekte şu sırayı izlemelidir:

1. `capabilities()` ile isteğin karşılanabilir alanlarını çıkar.
2. Desteklenmeyen hard alan varsa açık validation sonucu üret.
3. Desteklenen alanları provider request’e map et.
4. Provider response’undan hangi alanların gerçekten gönderildiğini ve motorun hangi profile ile çalıştığını kaydet.
5. Route geometry ve extra info’yu normalize et.
6. `constraintMode`, `appliedConstraints`, `unsupportedConstraints`, `warnings` ve confidence’ı hesapla.

Önerilen ilk mapping:

| Road Analyzer profili | ORS mapping | Güven durumu |
| --- | --- | --- |
| `caravan` | `driving-hgv`, `vehicle_type=hgv`; width/height/length/weight | Boyutlar generated; keyfi slope varsa partial |
| `deliveryVan` | `driving-hgv`, `vehicle_type=delivery`; dimensions/access | Delivery semantiği ve OSM coverage açıkça audit edilir |
| `wheelchair` | `wheelchair`; minimum width, max incline, surface, smoothness, kerb, avoid steps | ORS alanları generated; unknown OSM data warning |
| `stroller` | Wheelchair capability alt kümesi, ürünce tanımlı translation | Sessiz “wheelchair ile aynıdır” varsayımı yok |
| `bicycle` | Uygun `cycling-*`; `steepness_difficulty` preference | Keyfi yüzde hard slope değilse partial |
| `custom` | Sadece capability’nin kabul ettiği alanlar | Unsupported alanlar validation error/partial |

## 10. Hata ve Fallback Tasarımı

| Durum | Backend kodu | Kullanıcı mesajı | Fallback | Güven etiketi |
| --- | --- | --- | --- | --- |
| Rota bulunamadı | `ROUTE_NOT_FOUND` | “Bu profil ve kısıtlarla rota bulunamadı.” | Otomatik gevşetme yok; kullanıcı isterse açık relaxed retry | `generated_with_constraints` sonucu yok; relaxed sonuç partial |
| Motor kısıtı desteklemiyor | `CONSTRAINT_UNSUPPORTED` | “Seçtiğiniz kısıt bu motor tarafından rota üretiminde uygulanamıyor.” | OSRM’e geçilecekse açık onay/feature flag | `post_analyzed_only` veya `partially_constrained` |
| OSM verisi eksik | `DATA_INCOMPLETE` | “Bazı yol özellikleri harita verisinde bulunamadı.” | Route gösterilebilir; kritik profile göre warning | `partially_constrained` |
| API kotası doldu | `PROVIDER_QUOTA_EXCEEDED` | “Rota sağlayıcı kotası doldu; alternatif analiz kullanılacak.” | OSRM fallback izinliyse | `post_analyzed_only` |
| Sağlayıcı timeout | `PROVIDER_TIMEOUT` | “Rota sağlayıcısı zamanında yanıt vermedi.” | Tek kontrollü retry veya OSRM fallback | Fallback ise `post_analyzed_only` |
| Geçersiz profil | `INVALID_PROFILE` | “Profil değeri izin verilen aralıkta değil.” | Fallback yok | Route yok |
| Motor kısıtı sessizce yok saydı | `PROVIDER_CONSTRAINT_IGNORED` | “Sağlayıcı kısıtın uygulandığını doğrulamadı.” | Güvenli tarafta route generation sonucu reddedilir | `partially_constrained` veya route yok |
| Alternatif desteklenmiyor | `ALTERNATIVES_UNAVAILABLE` | “Yalnızca bir rota döndürüldü.” | Tek route gösterilebilir | Constraints uygulanmışsa mode korunur; warning eklenir |
| Elevation kullanılamıyor | `ELEVATION_UNAVAILABLE` | “Eğim bilgisi hesaplanamadı.” | Width/access constraints korunur; slope kısıtı varsa route partial | `partially_constrained` |
| Provider health başarısız | `PROVIDER_UNHEALTHY` | “Birincil rota sağlayıcısı şu anda kullanılamıyor.” | Fallback health durumuna göre | OSRM ise `post_analyzed_only` |

Fallback ilkeleri:

- OSRM fallback, primary provider’ın uygulamadığı kısıtları uygulamış gibi davranamaz.
- Provider hata mesajı ve API key frontend’e dönmez.
- `post_analyzed_only` route, current Build 2.x analiz motorunu kullanabilir; fakat kısıtlı üretim statüsü alamaz.
- Fallback sonucu, primary constrained route ile aynı cache key altında saklanmaz.
- Kullanıcıya primary ve fallback arasında hangi farkın oluştuğu gösterilir.

## 11. Gözlemlenebilirlik

Ölçüm event’i hassas koordinatları ham olarak taşımadan şu boyutları içermelidir: provider, engine profile, Road Analyzer profile id, transport mode, constraint mode, outcome, data version ve deployment version.

Önerilen metrikler:

- Motor başına istek sayısı.
- Motor ve profil başına başarı oranı.
- `ROUTE_NOT_FOUND` / toplam istek oranı.
- Ortalama, p50 ve p95 gecikme; provider ve fallback ayrımı.
- Kota, 429, 5xx ve timeout oranı.
- Constraint uygulanamama oranı.
- `post_analyzed_only` fallback oranı.
- Profil bazında kullanım ve invalid profile oranı.
- Fiziksel genişlik bilinmeyen rota oranı.
- Slope/elevation bulunmayan rota oranı.
- Route başına provider maliyeti ve günlük bütçe tüketimi.
- Cache hit/miss oranı ve cache yaş dağılımı.
- `providerDataVersion` değişiminden sonra route/reproducibility farkları.

Alarm önerileri: p95’in ürün eşiğini aşması; fallback oranının baseline’ın iki katına çıkması; unsupported constraint oranının ani artması; quota kullanımının günlük bütçenin ürünce belirlenen yüzdesini geçmesi; kritik provider health failure.

## 12. PoC Deney Planı

### 12.1 Alan ve yöntem

İstanbul’da dar, eğimli ve normal yolların birlikte bulunduğu tek bir sınırlı test alanı seçilir. Exact koordinatlar, PoC başlamadan önce OSM tag audit’i ve saha/harita doğrulamasıyla sabitlenir; bu rapor rastgele koordinat uydurmaz.

Her senaryo için aynı start/end noktalarıyla:

1. Mevcut OSRM route’u alınır.
2. Aday ORS route’u aynı profile ve aynı alternatif sayısıyla alınır.
3. Mümkünse GraphHopper ve Valhalla aynı OSM bölgesiyle yan yana çalıştırılır.
4. Distance, duration, route geometry, applied constraints, violated/unknown constraints, OSM source tag’leri ve kullanıcı güven etiketi kaydedilir.
5. Sonuçlar yalnız route uzunluğuna göre değil, hard constraint ihlali ve belirsizlik açıklığına göre değerlendirilir.

### 12.2 Senaryolar

| # | Senaryo | Beklenen kontrol |
| --- | --- | --- |
| 1 | Karavan — geniş yol alternatifi | Dar yol ile biraz uzun ama boyut kısıtlarına uyan alternatif varsa motor onu üretmeli; `appliedConstraints` görünmeli. |
| 2 | Karavan — yalnız dar yol bağlantısı | Kısıtlı route yoksa açık `ROUTE_NOT_FOUND`; otomatik “nasıl olsa geçer” sonucu yok. |
| 3 | Panelvan — `maxwidth` kısıtlı yol | Araç genişliği legal limit ile karşılaştırılmalı; yasak yol route’a girmemeli. |
| 4 | Tekerlekli sandalyesi — dik yokuş | Wheelchair max incline ile uyumsuz segment route generation’da dışlanmalı veya sonuç partial olmalı. |
| 5 | Tekerlekli sandalyesi — basamak | `avoid steps` / profile rule uygulanmalı; route sonradan yalnız analiz edilmemeli. |
| 6 | Bisiklet — kısa ama dik rota | Eğim tercihi etkinse daha uzun ve daha düşük eğimli aday incelenmeli; yüzde hard constraint iddiası yapılmamalı. |
| 7 | Eksik `width` verili yol | `width=unknown` ve güven warning’i görünmeli; profile politikasına göre partial/no route. |
| 8 | `est_width` ile ölçülmüş `width` çelişkisi | Fiziksel `width`, tahmini `est_width` ve kaynak confidence ayrı gösterilmeli; sessiz overwrite yok. |
| 9 | Hiç rota bulunamaması | No route response; relaxed route ancak kullanıcı kararıyla ve partial etiketiyle. |
| 10 | Provider timeout/fallback | OSRM sonucu gelirse `post_analyzed_only`; primary constraint etiketi korunmamalı. |

### 12.3 PoC karşılaştırma tablosu

Her satır için şu alanlar doldurulmalıdır:

| Alan | Açıklama |
| --- | --- |
| Mevcut OSRM rotası | Geometry, mesafe, süre, mevcut post-analysis sonucu |
| Aday motor rotası | Geometry, mesafe, süre, engine/profile |
| Uygulanan kısıt | Provider request’inde gerçekten gönderilen ve engine tarafından kabul edilen alanlar |
| İhlal edilen kısıt | Route audit’inde görülen açık violation |
| Bilinmeyen kısıt | OSM/DEM verisi olmayan alanlar |
| OSM veri kaynağı | `width`, `est_width`, `maxwidth`, `incline`, `surface`, access ve ilgili way ID |
| Güven etiketi | `generated_with_constraints`, `partially_constrained`, `post_analyzed_only` |

### 12.4 Go/no-go

Aşağıdaki sayılar **ürün varsayımıdır**, standart veya motor garantisi değildir:

- 10 senaryonun en az 9’unda explicit hard constraint ihlali olmamalı.
- Unsupported hard constraint’lerin %100’ü yanıt ve UI’da görünür olmalı; sessiz downgrade sıfır olmalı.
- No-route senaryosunda otomatik relaxed route oranı %0 olmalı; kullanıcı onayı olmadan gevşetme yapılmamalı.
- Fallback sonuçlarının %100’ü `post_analyzed_only` olarak işaretlenmeli.
- Constrained PoC isteklerinin p95’i ürün ekibinin onayladığı hedefin altında olmalı; başlangıç önerisi 5 saniyedir ve ölçümden önce kesin kabul kriteri değildir.
- Browser’da provider secret görülmemeli.
- Mevcut OSRM akışı feature flag kapalıyken davranışını korumalı.

## 13. Puanlama

Puanlar 100 üzerinden mimari heuristiktir; canlı benchmark, Türkiye OSM audit’i veya ticari sözleşme yerine geçmez. Kriter ağırlıkları talep edilen biçimde uygulanmıştır.

| Kriter | Ağırlık | OSRM | openrouteservice | GraphHopper | Valhalla |
| --- | ---: | ---: | ---: | ---: | ---: |
| Profil uyumu | 25 | 6 — car/bike/foot var, ürün wheelchair ve araç alanları yok | 21 — HGV ve wheelchair hazır alanları güçlü; stroller/custom sınırlı | 17 — custom model güçlü, native wheelchair açığı var | 17 — truck/bike güçlü, wheelchair ve ürün eğimi custom ister |
| Sorgu bazında dinamik kısıtlar | 20 | 2 — exclude dışında profile rebuild | 15 — boyutlar ve bounded wheelchair alanları; keyfi slope yok | 17 — flexible/hybrid custom model ve encoded values | 16 — runtime costing ve truck options; custom hard slope yok |
| OSM veri/elevation kullanımı | 15 | 6 — profile customization ve external elevation | 14 — extra info, steepness, surface ve elevation | 13 — elevation, path details, slope encoded values | 13 — tiles, elevation ve dynamic costing |
| MVP entegrasyon kolaylığı | 10 | 8 — mevcut URL fetch modeliyle kolay | 8 — JSON adapter ve backend gerekir | 7 — API/profile modu ayrımı daha karmaşık | 6 — JSON/shape normalization ve self-host riski |
| Self-host seçeneği | 10 | 10 — tam açık pipeline | 8 — Docker ve graph build güçlü, RAM yüksek olabilir | 9 — standalone server ve custom model | 10 — MIT, tiled graph, Docker ve plugin mimarisi |
| Operasyon/maliyet | 10 | 9 — managed maliyet doğrulanmadı, self-host ekibi gerekir | 7 — public limitler iyi belgeli, self-host maliyetli | 6 — free limitli, ticari ve self-host operasyonu var | 5 — managed fiyat yok, self-host operasyonu yüksek |
| Güvenlik/sağlayıcı bağımsızlığı | 5 | 4 — düşük vendor lock-in, public endpoint belirsiz | 3 — managed key/quota bağımlılığı adapter ile azaltılır | 4 — OSS ve managed ikili seçenek | 5 — MIT ve self-host lock-in düşük |
| Dokümantasyon/bakım | 5 | 4 — resmi docs ve yaygın profile ekosistemi | 5 — güncel API, Docker ve system requirements belgeli | 4 — güçlü docs, cloud/self-host ayrımı dikkat ister | 4 — güncel API/docs, custom costing daha uzmanlık ister |
| **Toplam** | **100** | **49** | **81** | **77** | **76** |

ORS ile GraphHopper arasındaki dört puanlık fark karar kesinliği değil, hazır wheelchair + HGV alanlarının MVP’deki etkisidir. Valhalla’nın self-host ve runtime costing avantajı uzun vadede büyür; ilk kurulum maliyeti de aynı nedenle yüksektir.

## 14. Nihai Karar

### MVP için önerilen motor

**HeiGIT-hosted public openrouteservice API**, ince bir Road Analyzer backend proxy arkasında.

MVP’nin ilk kapsamı:

- Karavan: `driving-hgv` boyut/ağırlık kısıtları; eğim yalnız motor gerçekten uyguluyorsa generated, aksi halde partial.
- Panelvan/Nakliye: `driving-hgv` + delivery vehicle mapping; HGV/access ve boyutlar.
- Wheelchair: wheelchair minimum width, maximum incline seçenekleri, surface/smoothness/kerb ve steps.
- Bebek arabası: explicit wheelchair-alt-küme çevirisi ve görünür warning.
- Bisiklet: cycling profile + `steepness_difficulty`; hard yüzde eğim iddiası yok.
- Özel Profil: capability-supported alanlar; diğer alanlar reddedilir veya partial açıklanır.

### İkinci tercih

**GraphHopper**, özellikle self-host custom model ile `average_slope`, araç/access encoded values ve profile bazlı weighting ihtiyaçları büyürse. Native wheelchair boşluğu ve hosted cloud’da custom encoded value kapsamının doğrulanmamış olması nedeniyle ORS’nin önünde değildir.

### Mevcut fallback

**OSRM**, `post_analyzed_only` olarak. Mevcut frontend fallback’i korunabilir; fakat response ve UI, OSRM’nin kullanıcı başına genişlik/eğim constraint’i uygulamadığını açıkça söylemelidir.

### Uzun vadeli self-host adayı

**Valhalla.** MIT lisansı, tiled hierarchical graph, bölgesel extract/partial update hedefi ve runtime costing; özel Road Analyzer costing geliştirmesi için en esnek uzun vadeli temel olarak öne çıkıyor. Bu seçim, wheelchair ve keyfi hard slope için ürün-specific costing kodu ve doğrulama graph’ı yazılacağı varsayımına dayanır.

### Önerilen mimari

```text
Road Analyzer SPA
        |
        v
Road Analyzer Routing API
  - schema/profile validation
  - capability negotiation
  - rate limit/cache/timeout
  - constraint audit
        |
        v
Provider Adapter
  - ORS primary
  - OSRM explicit post-analysis fallback
  - future GraphHopper / Valhalla
        |
        v
Normalized route response
  - applied constraints
  - unsupported constraints
  - OSM/elevation confidence
  - generated/partial/post-analysis mode
```

Bu Build’de bu mimarinin backend’i yazılmayacaktır; yalnız karar ve sözleşme belgelenmiştir.

## 15. Aşamalı Yol Haritası

### Build 3.1 — Provider-neutral API sözleşmesi

- **Amaç:** Frontend’i sağlayıcı ayrıntısından ayıran backend sınırını oluşturmak.
- **Kapsam:** Backend iskeleti, JSON schema, koordinat/profile validation, capability modeli, fake provider, normalized response.
- **Çıktı:** `RoutingProvider` arayüzü ve `constraintMode` UI’ye taşınabilecek şekilde test edilmiş response.
- **Test:** Unit validation, unsupported field, invalid coordinate, max alternatives, fake timeout/no-route tests.
- **Go/no-go:** Sessizce yok sayılan unsupported alan sıfır; her hata normalize kodlu.

### Build 3.2 — Seçilen motorla küçük PoC

- **Amaç:** ORS’nin İstanbul test alanında gerçekten kısıt uyguladığını görmek.
- **Kapsam:** Tek bölge; karavan, panelvan, wheelchair ve bisikletin sınırlı alanları; varsayılan `api.heigit.org/openrouteservice/v2` endpoint’i; configurable provider base URL; base URL adapter içinde sabit kodlanmayacak; API key yalnız backend secret; mevcut OSRM ile yan yana.
- **Çıktı:** 10 senaryo matrisi, route geometry, applied/unsupported constraints, provider metadata, data confidence ve p95 ölçümü.
- **Test:** Saha/OSM audit’i, provider response snapshot, route audit, endpoint migration smoke testi, deprecated host kullanılmadığını doğrulayan test, no-route/fallback senaryoları ve public API kullanım koşulu/kota/SLA kontrolü.
- **Go/no-go:** Önerilen 9/10 hard constraint doğruluğu, sıfır silent downgrade, kabul edilebilir p95.

### Build 3.3 — Frontend entegrasyonu

- **Amaç:** Yeni constrained route modunu mevcut davranışı bozmadan açmak.
- **Kapsam:** Feature flag, constraint status card, confidence/fallback labels, route alternative mapping.
- **Çıktı:** Kullanıcı hangi kısıtın üretimde uygulandığını ve hangisinin yalnız analiz olduğunu görür.
- **Test:** Mevcut route/profile regression; stale result temizliği; accessibility ve mobile viewport smoke test.
- **Go/no-go:** Feature flag kapalıyken Build 2 davranışı değişmez; fallback yanlış etiketlenmez.

### Build 3.4 — Üretim güvenliği

- **Amaç:** Managed API key, quota ve kullanıcı trafiğini kontrol etmek.
- **Kapsam:** Rate limit, cache, timeout, auth, log redaction, provider budget alarmı, CORS ve abuse koruması.
- **Çıktı:** Operasyon dashboard’u, normalized errors ve provider cost report.
- **Test:** Load/rate-limit, quota/timeout injection, key exposure scan, CORS negative tests.
- **Go/no-go:** Secret frontend’de yok; limitler provider quota’sının altında; p95 ve fallback alarmı çalışır.

### Build 3.5 — Self-host değerlendirmesi

- **Amaç:** Kullanım hacmi, maliyet ve custom constraint ihtiyacına göre managed’dan self-host’a geçiş kararı.
- **Kapsam:** Valhalla bölgesel graph build; GraphHopper/ORS self-host karşılaştırması; OSM update, blue/green graph swap, load test.
- **Çıktı:** Bölgesel RAM/disk/build süreleri, aylık maliyet, bakım runbook’u ve rollback planı.
- **Test:** Aynı 10 PoC senaryosu, concurrency/p95, graph version swap, data freshness ve failure recovery.
- **Go/no-go:** Self-host toplam maliyet ve operasyon yükü managed alternatifiyle ölçülebilir biçimde gerekçelenir; aksi halde managed primary korunur.

## 16. Riskler

1. **OSM eksikliği:** Motor iyi olsa bile `width`, `maxwidth`, `incline`, `kerb` veya wheelchair etiketleri eksik olabilir. Route “geçer” gibi görünen ama doğrulanmamış olabilir.
2. **Physical/legal karışıklığı:** `width` ve `maxwidth` aynı kabul edilirse güvenlik kararı hatalı olur.
3. **Keyfi eğim açığı:** ORS wheelchair için discrete incline, bisiklet için preference sunar; tüm profillerde keyfi yüzde hard slope yoktur.
4. **Profil çevirisi:** Bebek arabası ile wheelchair aynı fiziksel ihtiyaçlara sahip değildir; otomatik profile reuse yanlış güven üretir.
5. **Sessiz provider downgrade:** Provider bir alanı yok sayarsa status audit edilmeden “kısıtlı rota” denebilir.
6. **Public API kota/maliyet:** ORS ve GraphHopper public planları sınırlandırılmıştır; trafik artınca latency, quota ve maliyet değişir.
7. **Public demo bağımlılığı:** OSRM/Valhalla demo endpoint’lerinin üretim SLA’sı bu araştırmada doğrulanmadı.
8. **Frontend secret:** Browser’dan managed API key çağrısı abuse ve maliyet kontrolünü zayıflatır.
9. **Graph freshness:** OSM güncellemesi route davranışını değiştirir; providerDataVersion ve graph version kaydedilmezse sonuç tekrarlanamaz.
10. **Self-host operasyonu:** Bölgesel PBF, RAM, disk, graph build, blue/green swap ve backup ekip sorumluluğuna geçer.
11. **Elevation farkı:** DEM ve `incline` farklı kaynaklardır; sonradan hesaplanan eğim ile route engine’in edge grade’i aynı olmayabilir.
12. **Yasal/saha garantisi:** Bu sistem OSM ve DEM verisine dayanır; kaza veya gerçek geçiş garantisi sunmamalıdır.

## 17. Açık Sorular

1. Karavan ve Panelvan için gerçek ürün boyutları, ağırlık ve aks yükü varsayılanları nedir?
2. `maximumSlopePercent` her profil için hard constraint mi, yoksa bazı profillerde tercih mi?
3. Wheelchair ve bebek arabası için `width` yol genişliği mi, net kullanılabilir geçiş genişliği mi?
4. `width` bilinmeyen yol hangi profilde route’a alınabilir; hangi profilde yalnız warning veya block olur?
5. `est_width` ile ölçülmüş `width` çelişirse hangi kaynak önceliklidir ve kullanıcıya nasıl gösterilir?
6. ORS public API’nin kabul edilebilir günlük maliyet ve kota bütçesi nedir?
7. HeiGIT-hosted public ORS için resmi kullanım koşulları, attribution ve production SLA’sı hangi planla alınacak?
8. İstanbul PoC alanı ve 10 senaryonun saha doğrulamasını kim yapacak?
9. Backend hangi hosting, auth ve gözlemlenebilirlik standardını kullanacak?
10. Fallback otomatik mi, yoksa kullanıcı onayı ile mi çalışmalı?
11. Provider response’undaki OSM data/graph version hangi süreyle cache’lenebilir?
12. ORS public custom model limitation’ı ürünün özel profil hedefini kabul edilebilir ölçüde kısıtlıyor mu?
13. Trafik belirli bir eşiği aşınca Valhalla self-host’a geçiş için aylık cost/latency eşiği nedir?
14. Son kullanıcıya “güvenli” yerine “harita verisine göre uygun / bilinmeyen” terminolojisiyle gösterim yapılması ürün ve hukuk ekiplerince onaylanacak mı?
15. Build 3.2 ve sonraki ortamlarda ORS base URL geçişi, endpoint sürümleme ve gelecekteki provider URL değişiklikleri nasıl yapılandırılacak?

## 18. Kaynaklar

### Mevcut Road Analyzer mimarisi

- [README.md](../README.md)
- [app.js](../app.js)
- [analysis-utils.js](../analysis-utils.js)
- [index.html](../index.html)
- [sw.js](../sw.js)

### OSRM — resmî

- [OSRM API documentation](https://project-osrm.org/docs/v5.24.0/api/)
- [OSRM profiles and preprocessing](https://github.com/Project-OSRM/osrm-backend/blob/master/docs/profiles.md)
- [OSRM repository](https://github.com/Project-OSRM/osrm-backend)
- [OSRM license text](https://raw.githubusercontent.com/Project-OSRM/osrm-backend/master/LICENSE.TXT)

### openrouteservice — resmî

- [ORS repository and installation](https://github.com/GIScience/openrouteservice)
- [ORS routing options](https://giscience.github.io/openrouteservice/api-reference/endpoints/directions/routing-options)
- [ORS custom models](https://giscience.github.io/openrouteservice/api-reference/endpoints/directions/custom-models)
- [ORS Directions service](https://giscience.github.io/openrouteservice/api-reference/endpoints/directions/)
- [ORS extra info](https://giscience.github.io/openrouteservice/api-reference/endpoints/directions/extra-info/)
- [ORS public services](https://openrouteservice.org/services/)
- [ORS API restrictions](https://openrouteservice.org/restrictions/)
- [ORS Docker](https://giscience.github.io/openrouteservice/run-instance/running-with-docker)
- [ORS system requirements](https://giscience.github.io/openrouteservice/run-instance/system-requirements)
- [ORS self-host infrastructure](https://giscience.github.io/openrouteservice/run-instance/)
- [ORS license](https://raw.githubusercontent.com/GIScience/openrouteservice/main/LICENSE)
- [ORS endpoint migration announcement](https://ask.openrouteservice.org/t/deprecating-api-openrouteservice-org-in-favour-of-api-heigit-org/7912)

### GraphHopper — resmî

- [GraphHopper repository](https://github.com/graphhopper/graphhopper)
- [GraphHopper Web API](https://github.com/graphhopper/graphhopper/blob/master/docs/web/api-doc.md)
- [GraphHopper custom models](https://github.com/graphhopper/graphhopper/blob/master/docs/core/custom-models.md)
- [GraphHopper config example and encoded values](https://github.com/graphhopper/graphhopper/blob/master/config-example.yml)
- [GraphHopper releases/changelog](https://github.com/graphhopper/graphhopper/releases)
- [GraphHopper pricing](https://www.graphhopper.com/pricing/)
- [GraphHopper license](https://raw.githubusercontent.com/graphhopper/graphhopper/master/LICENSE.txt)

### Valhalla — resmî

- [Valhalla repository and architecture](https://github.com/valhalla/valhalla)
- [Valhalla route API](https://valhalla.github.io/valhalla/api/route/api-reference/)
- [Valhalla elevation API](https://valhalla.github.io/valhalla/api/elevation/)
- [Valhalla dynamic costing](https://valhalla.github.io/valhalla/sif/)
- [Valhalla main documentation/Docker guidance](https://valhalla.github.io/valhalla/)
- [Valhalla demo](https://valhalla.github.io/demos/routing/index-internal.html)
- [Valhalla releases](https://github.com/valhalla/valhalla/releases)

### OpenStreetMap Wiki — resmî tag açıklamaları

- [width](https://wiki.openstreetmap.org/wiki/Key%3Awidth)
- [est_width](https://wiki.openstreetmap.org/wiki/Key%3Aest_width)
- [lanes](https://wiki.openstreetmap.org/wiki/Key%3Alanes%3Aforward)
- [maxwidth](https://wiki.openstreetmap.org/wiki/Key%3Amaxwidth)
- [maxheight](https://wiki.openstreetmap.org/wiki/Maxheight)
- [maxweight](https://wiki.openstreetmap.org/wiki/Key%3Amaxweight)
- [incline](https://wiki.openstreetmap.org/wiki/Key%3Aincline)
- [surface](https://wiki.openstreetmap.org/wiki/Key%3Asurface)
- [smoothness](https://wiki.openstreetmap.org/wiki/Smoothness)
- [kerb/sloped curb](https://wiki.openstreetmap.org/wiki/Sloped_curb)
- [wheelchair](https://wiki.openstreetmap.org/wiki/Key%3Awheelchair)
- [access](https://wiki.openstreetmap.org/wiki/Access_tags)
- [motor_vehicle](https://wiki.openstreetmap.org/wiki/Key%3Amotor_vehicle)
- [hgv](https://wiki.openstreetmap.org/wiki/Key%3Ahgv)
- [delivery access](https://wiki.openstreetmap.org/wiki/Tag%3Aaccess%3Ddelivery)
- [delivery service tag](https://wiki.openstreetmap.org/wiki/Key%3Adelivery)
