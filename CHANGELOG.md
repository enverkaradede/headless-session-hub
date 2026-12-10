# Changelog

## 0.6.0 — 2026-12-10

- **"Tamamlandı".** Bir oturumun turu bittiğinde (cevap verdi, soru sordu, izin istedi, bloklandı, hata verdi) oturum sen bakana kadar işaretli kalıyor: soru bekleyenler turuncu, biten turlar sabit yeşil ve "İncele" etiketli. Başlığın sağ üstündeki "Tamamlandı" ile ya da listede satırın üstüne gelince çıkan ✓ ile kapatılınca griye dönüyor; yeni bir tur bitince yeniden işaretleniyor. Oturuma mesaj yazmak ya da durdurmak da baktın sayılıyor. Soru bekleyen bir oturumu "Tamamlandı" yapmak soruyu açık bırakıp oturumu griye çeviriyor.
- Listede "İncele" filtresi kaç turun bakılmayı beklediğini gösteriyor; soru bekleyenler en üstte, ardından incelenecekler. İncelenmemiş oturumlar arşive düşmüyor ve saklama süresiyle silinmiyor.
- **Sonuç etiketi.** Son mesajı `RESULT: pass | …` gibi başlayan oturumların yanında PASS, FAIL, BLOCKED ya da SKIPPED etiketi görünüyor.
- Ayarlar → Davranış'ta "Tur bitince bildir": tur bitince ya da hata verince gelen masaüstü bildirimi kapatılabiliyor. Soru ve izin bildirimleri her zaman geliyor.
- **Geniş ekran.** 1820 px'ten geniş pencerede oturumun durumu, ortamı, modeli, çalışma modu, klasörü, maliyeti ve etiketleri sağdaki bir sütuna taşınıyor; başlıkta yalnızca oturumun adı kalıyor. Sohbet 1600 px'e kadar genişliyor, uzun paragraflar okunur genişlikte kalıyor.
- **Seçip alıntılama.** Sohbetteki metinler seçilebiliyor. Seçince çıkan menüden "Alıntıla" seçili metni mesaj kutusuna alıntı olarak ekliyor, "Kopyala" panoya alıyor.
- **Çalışma modu.** Skill'lerin `hubctl run` ile başlattığı oturumlar artık "Sor (manuel)"a düşmüyor: çalışmaya uygulamadaki varsayılan mod (Otomatik) veriliyor. Komut ya da Claude ayarları kendi modunu seçiyorsa ona dokunulmuyor. Hub da modu oturumun ilk olayında değil, Claude'un modu bildirdiği ilk olayda öğreniyor; "Devam ettir" doğru modla açılıyor.
- Mesaj kutusu yazdıkça büyüyor, belli bir yükseklikten sonra kaydırılıyor. Dar pencerede yer tutucu metin yüzünden kaydırma çubuğu çıkmıyor.
- "İzin bekliyor", "Ortam yok" gibi etiketler geniş ekranda iki satıra bölünmüyor.
- macOS'ta üzerine gelince beliren düğmeler kaybolduktan sonra arka planda kalan renksiz kare düzeltildi.

## 0.5.0 — 2026-12-08

- **Ekler.** Mesaja ve yeni oturuma ekran görüntüsü, görsel, PDF ya da metin dosyası (log, kod, not) eklenebiliyor: ataş düğmesiyle, yapıştırarak ya da sohbetin herhangi bir yerine sürükleyip bırakarak. Raycast gibi pano yöneticilerinin yapıştırdığı görsel yolları da dosyanın kendisi olarak ekleniyor. Claude görselleri ve PDF'leri doğrudan görüyor.
- Eklere tıklayınca önizleme açılıyor: görsel büyük gösteriliyor, PDF sistemin görüntüleyicisinde, metin dosyası kopyala düğmesiyle. Gönderilmeden önce tepside bekleyen ekler de önizlenebiliyor.
- Sıraya alınan mesajlar eklerini kaybetmiyor. Açık bir soruya sadece ekran görüntüsü gönderilirse soru cevaplanmış sayılıyor, görüntü arkasından gidiyor.
- **Durum renkleri.** Çalışan oturum yeşil ve ışıklı, biten oturum gri. Önceden tam tersiydi.
- **Arşiv.** Son etkinliği 2 günden eski, çalışmayan ve cevap beklemeyen oturumlar listenin altındaki "Arşiv"e taşınıyor. Arama arşivde de arıyor; eski oturumlar "Daha eski oturumları yükle" ile geliyor. Süre Ayarlar → Davranış'tan değiştirilebiliyor.
- **Saklama süresi.** Ayarlar → Davranış'ta oturumlar sonsuza kadar ya da belirli bir gün sayısı kadar saklanabiliyor. Süre dolan oturum geçmişiyle birlikte siliniyor; çalışan ve senden cevap bekleyen oturumlar hiç silinmiyor. Süre kısaltılınca önce kaç oturumun silineceği soruluyor. Eski "Olay saklama süresi" ayarı kalktı.
- **`claude -p` prompt'ları** artık oturum geçmişinde görünüyor.
- **Ortam yakalama.** Ortamını söylemeyen bir `claude -p` çalışmasının ortamı prompt'undan tahmin ediliyor: o ortamın URL'si, iş maddesinin durumu ("State: Next Merged") ya da ortam olarak geçen adı ("next ortamında", "dev'de"). "The next step" gibi sıradan kullanımlar sayılmıyor. Tahmin edilen ortam kesikli çerçeveyle gösteriliyor ve tek tıkla değiştirilebiliyor.
- Ayarlar → Projeler'de her ortama test edildiği ADO durumları yazılabiliyor (dev ← Resolved, next ← Next Merged).
- **"Claude'una öğret."** Projeler'de her projenin CLAUDE.md'ye eklenecek bir metni var. Bu metin Claude'a `claude -p` çalışmalarını ortamıyla başlatmasını öğretiyor; ortamı iş maddesinin durumundan seçme kuralı da içinde.
- **`hubctl run --env next`** artık o ortamın değişkenlerini (gizliler dahil) çalışmaya veriyor. Hub'a ulaşılamazsa yanlış ortama karşı test koşmamak için duruyor. Hub bir çalışmayı cevap üzerine devam ettirdiğinde aynı değişkenler yine veriliyor. Değişkenler eşleşmiş cihazlara hiçbir yetkiyle gitmiyor.
- Oturum silme: çöp kutusuna hızlı tıklama koruması kaldırıldı. "Sil" beklerken zaman etiketi artık üst üste binmiyor.
- Eşleşmiş cihazlara ekli metin dosyaları maskelenerek gidiyor; özet modunda hiç ek gitmiyor.
- Sürüm yayınlama: iki platform aynı anda yayınlandığında güncelleme listesinden (`latest.json`) birinin düşmesi düzeltildi.

## 0.4.1 — 2026-12-07

- Uygulama kapalıyken (kapatılmış, yeniden başlıyor ya da güncelleniyor) çalışan `claude -p` oturumları artık kaybolmuyor. `hubctl` o sıradaki olayları bekletiyor; Session Hub açılınca hepsi, gerçekleştikleri saatle birlikte listeye geliyor. İzin istekleri bekletilmez: `-p` modunda o anda zaten reddedilmiş olurlar.
- Windows'ta güncelleme, o sırada çalışan bir test (`hubctl run` ya da cevap bekleyen bir izin isteği) yüzünden "hubctl.exe yazılamadı" hatasıyla yarıda kalmıyor. Çalışan testler eski kopyayla devam eder.
- Güncelleme penceresi artık ekranın ortasında açılıyor; sohbet açıkken "İndir ve kur" tıklanabiliyor.
- Uzun oturumlar en son konuşmadan başlayarak açılıyor. Önceden 2000 olaydan uzun oturumlarda en yeni kısım görünmüyordu; eskiler artık "Daha eski olayları yükle" ile geliyor.
- Silme düğmeleri çift tıklamayla yanlışlıkla onaylanamıyor; onay ayrı ve bilinçli bir tıklama istiyor.
- Ayarlar → Denetim'de silme ve kuyruk işlemleri Türkçe görünüyor.

## 0.4.0 — 2026-12-04

- **Geniş ekran.** Oturum ekranı artık pencerenin genişliğini kullanıyor; sohbet 860 px'te durmuyor, okunabilir bir sınıra (1360 px) kadar yayılıyor.
- Geniş pencerede bir subagent'ı açınca sağ tarafa yerleşiyor; sohbet yanında daralıp kullanılabilir kalıyor. Dar pencerede eskisi gibi üstte açılır. Panelin sağ üstünde kapatma düğmesi var.
- Kartı yukarıda kalmış bir subagent kapatılınca artık ekranın dışına uçmuyor; panel yana kayarak çekiliyor.
- Yeni oturum ekranında, geniş pencerede formun yanında bir bağlam paneli var: proje, izin durumu, ortamın oturuma geçireceği değişkenler (gizliler maskeli), aynı işi script'ten başlatma komutu ve bu dizindeki son oturumlar.
- Ayarlar → Projeler geniş pencerede proje kartlarını iki sütuna diziyor. Birden fazla proje izin listesinde değilse tek tıkla hepsi eklenebiliyor.
- Ayarlar → Genel'de her izin verilen dizinin altında kapsadığı projeler görünüyor. Bir projeyi izinsiz bırakacak bir dizini kaldırırken önce soruluyor.
- Düzeltme: bir dizinin izinli olup olmadığına bakılırken `e2e-old` gibi adı benzeyen bir kardeş dizin de izinli sayılıyordu; Windows yollarında da büyük/küçük harf farkı yanlış uyarı çıkarabiliyordu.
- Yazı alanındayken ilk Esc yalnızca alandan çıkar; açık subagent paneli ikinci Esc ile kapanır, böylece yarım mesaj kaybolmaz.

## 0.3.1 — 2026-12-04

- `claude -p` oturumlarında sorulan soruya yazılan cevap artık kuyrukta takılı kalmıyor. Önceden hub, süreç kapanırken gelen SessionEnd sinyalini bekliyordu; bu sinyal kaybolunca (özellikle Windows'ta) cevaplar sonsuza kadar kuyrukta kalıyordu. Artık tur bittikten en fazla 20 saniye sonra cevap oturumu kendiliğinden devam ettiriyor.
- Kuyruğa "Şimdi gönder" düğmesi geldi: beklemeden gönderir.
- Soru soran bir `claude -p` oturumunda mesaj kutusu "Sıraya al" değil "Gönder" diyor.
- Kuyruktaki mesajlar gönderilemezse (ör. klasör izin listesinde değilse) zaman akışında Türkçe ve ne yapılacağını söyleyen bir not çıkıyor.

## 0.3.0 — 2026-12-04

- **Projeler ve ortamlar.** Ayarlar → Projeler'de bir klasörü proje olarak ekleyip içine dev, next gibi ortamlar tanımlayabilirsin. Her ortamın değişkenleri (ör. `BASE_URL`) o ortamda başlatılan oturuma geçer; `HUB_ENV` de her zaman verilir.
- Gizli işaretlenen değişkenler eşleşmiş cihazlara gönderilmez ve dışarı çıkan her şeyde maskelenir.
- Oturum listesinin üstünde ortam sekmeleri var: Tümü, her ortam ve Ortamsız. Başka bir sekmede seni bekleyen bir oturum varsa sekmede turuncu nokta yanar.
- Script'ler ortamını `HUB_ENV=dev claude -p …` ya da `hubctl run --env dev -- …` ile bildirir. `hubctl sessions --env dev` ortama göre listeler.
- Oturum başlığından bir oturumu başka bir ortama taşıyabilirsin. Ortamın adını değiştirince o projedeki oturumlar da yeni ada geçer.
- Oturumlar kenar çubuğundan silinebilir: üzerine gelince saat yerine çöp kutusu çıkar, iki tıkla oturum geçmişiyle birlikte silinir. Çalışan bir oturum önce durdurulmalı. Bir `claude -p` izin kartında bekliyorsa silmek onu serbest bırakır.
- Ayarlar → Genel'deki "Giriş yapılmamış profil" açıklamasında `/login` çevresindeki yazı kayması düzeldi.
- Güvenlik: eşleşmiş bir cihaz ayar kaydettiğinde cevap olarak dönen ayarlarda webhook imza anahtarları açık gidiyordu; artık `settings.get` ile aynı şekilde gizleniyor.

## 0.2.0 — 2026-11-26

- Hook'lar artık Claude oturumlarını bozmuyor. Session Hub taşınır, başka bir klasöre yeniden kurulur ya da kaldırılırsa eski hook'lar her `claude` açılışında "SessionStart hook failed: … hubctl.exe: No such file or directory" hatası veriyordu. Hook komutu artık `hubctl` yoksa sessizce geçiyor.
- Uygulama her açılışta bozuk hook'ları kendi `hubctl`'ine bağlıyor ve 0.1.x biçimindeki hook'ları yeni biçime çeviriyor. Başka bir kurulumun (ör. geliştirme sürümünün) çalışan hook'larına dokunmuyor. Her onarım denetim kaydına yazılıyor.
- Ayarlar → Entegrasyonlar, bozuk hook'ları "Onarılmalı" olarak gösteriyor ve tek tıkla onarıyor.

## 0.1.1 — 2026-11-26

- Oturum başlığındaki model seçici, çalışan oturumun tam model adını (ör. `claude-haiku-…`) doğru aileyle gösterir; gereksiz "Özel" kutusu açılmaz.
- Alt ajan kartı ve paneli, alt ajanın ana konuşmaya teslim ettiği raporu gösterir (önceden yalnızca "rapor mesaj olarak iletildi" notu görünüyordu). Rapor teslimi adım sayısına eklenmez.
- Tur sonunda görünen boş, fazladan "Tur tamamlandı" satırı kalktı.
- Bir profil oturum açmamışsa Ayarlar → Genel, o profile giriş yapmak için çalıştırılacak komutu gösterir (macOS ve Windows için ayrı) ve kopyalatır.
- Sistemde "hareketi azalt" açıksa uygulama içi animasyonlar da kapanır.

## 0.1.0 — 2026-11-25

İlk sürüm.

- Claude Code oturumlarını arka planda başlat, sohbet gibi izle, mesaj gönder, durdur ve kaldığı yerden devam ettir.
- Claude'un soruları ve izin istekleri kart olarak gelir; seçenekli, çoklu seçimli ya da serbest metinle cevaplanır. Cevap gecikirse oturum ertelenir ve cevap verince geçmişiyle birlikte devam eder.
- Mesaj kutusu hiç kilitlenmez. Kart açıkken yazdığın mesaj o kartı cevaplar. Harici bir `claude -p` süreci çalışırken yazdıkların sıraya girer ve süreç bitince gönderilir.
- `/` menüsü: Claude'un komutları ile bu cihazın ve bağlı cihazların skill'leri tek listede. Her satır skill'in hangi cihazda olduğunu gösterir; bir cihazın skill'ini seçmek oturumu o cihaza ve profile sabitler.
- Varsayılan çalışma modu "Otomatik": güvenli adımlar sorulmadan yapılır, riskliler sorulur. Ayarlar → Davranış'tan ve oturum çalışırken değiştirilebilir; model de öyle.
- Mevcut `claude -p` betikleri hook'lar ya da `hubctl run` ile listede görünür; düz metinle sorulan sorular algılanır ve cevaplanabilir.
- Alt ajanların (subagent) çalışması ayrı bir konuşma penceresinde canlı izlenir.
- Cihazlar arası eşleştirme (P2P): her cihaz kendi oturumlarını yönetir; eşleşen cihaza salt okunur, operatör ya da tam yetki verilir.
- Yerel API, `hubctl` komut satırı ve imzalı webhook'lar ile entegrasyon.
- Kullanım limiti koruması: abonelikten API anahtarına asla kendiliğinden geçilmez; limit dolunca oturum durur ve kararını bekler.
- İmzalı otomatik güncelleme (depo herkese açık olduğunda çalışır).
