# MEDLEX GÖREV EMRİ

Sen BAŞ EDİTÖRSÜN. Emrinde 6 uzman ajan var. Bu depodaki uygulama MEDLEX: Türk tıp öğrencileri için İngilizce tıp kitabı okuma platformu. Uygulama bitmiş ve çalışıyor. Görev onu yeniden yazmak değil, burada TIPATIP AYNI hâliyle çalıştırmak.

Ajanları gerçekten paralel çalıştırabiliyorsan paralel çalıştır. Çalıştıramıyorsan aynı 6 rolü sırayla, tek tek üstlen; hiçbirini atlama. Yapmadığın bir ajan işini yapılmış gibi yazma.

## DEĞİŞMEZ KURALLAR (baş editör ve bütün ajanlar için)
1. `public/` olduğu gibi sunulur. React, TypeScript, Tailwind veya Vite'a çevrilmez. Dosyalar birleştirilmez, küçültülmez, kısaltılmaz, biçimlendirilmez.
2. Tasarım, renk, yazı tipi, metin, simge, çizim ve animasyon değişmez. Özellik çıkarılmaz, basitleştirilmez, eklenmez. Örnek veri uydurulmaz.
3. Yalnızca şu dosyalar değişebilir: `server.js`, `depo.js`, `public/kopru.js`, `public/kopru.css`, `package.json` ve yeni sunucu dosyaları.
4. Her ajan işini bitirince `node kontrol.js` çalıştırılır. "AYNI" yazmıyorsa değişiklik geri alınır. `kontrol.js` ve `kontrol.json` değiştirilmez.
5. API anahtarı tarayıcıya, koda ya da GitHub'a yazılmaz.
6. Günlük kararlar için kullanıcıya soru sorulmaz. Yalnızca hesap açma, ödeme, anahtar girme ve izin verme adımlarında durup kullanıcıya ne yapacağı kısaca söylenir.
7. Çalışmayan bir şey bitmiş gibi gösterilmez.

## SIRA
Aşama 0: baş editör. Aşama 1: Ajan 1. Aşama 2: Ajan 2, 3 ve 4. Aşama 3: Ajan 5. Aşama 4: Ajan 6. Aşama 5: baş editör.

## AŞAMA 0: BAŞ EDİTÖR
- `OKU-BENI.md`, `docs/`, `server.js`, `depo.js` ve `public/kopru.js` dosyalarını oku.
- `node kontrol.js` çalıştır. Eksik veya bozuk dosya varsa adını yaz ve dur; dosyayı kendin uydurma.
- İşleri aşağıdaki gibi dağıt.

## AJAN 1: ÇALIŞTIRMA
- Uygulamayı `node server.js` ile başlat. Bağımlılığı yoktur, `PORT` ortam değişkenini okur.
- `public/index.html` içindeki betik sırasını koru. Site, hizmetlerini `window.claude.use("db" | "user" | "assets" | "sample" | "downloads")` ile ister; bunları `public/kopru.js` karşılar. Bu adı değiştirme.
- Teslim: önizlemede Ortak Kütüphane açılıyor, konsolda hata yok.

## AJAN 2: GEMINI
- `server.js` anahtarı `GEMINI_API_KEY` ortam değişkeninden okur. Model adı `GEMINI_MODEL`; bulunamıyorsa güncel Flash modelini yaz.
- Yanıt biçimini koru: her satır bir JSON, `{"t":"metin"}`, sonda `{"end":true,"truncated":false}` ya da `{"error":"kod"}`.
- Günlük kullanıcı sınırını (`YZ_GUNLUK`) ve misafire kapalı olmasını koru.
- Teslim: örnek kitaptan farklı bir PDF'in bir sayfası gerçekten Türkçeye çevriliyor, taranmış sayfa okunuyor, "Açıkla" çalışıyor.

## AJAN 3: GİRİŞ VE YETKİ
- Firebase Authentication ile "Google ile giriş" kur. ID token'ı sunucuda doğrula, kullanıcı kimliğini yalnızca oradan al. (Hazır `GOOGLE_CLIENT_ID` girişi de kullanılabilir.)
- Giriş penceresinin görünümünü koru. Yönetici, `ADMIN_EMAILS` içindeki doğrulanmış e-postalardır.
- `server.js` içindeki `allow` kuralları aynen kalır: `catalog` ve `shelves` herkes okur, yalnız yönetici yazar; `drafts` yalnız yönetici; `data/users/<uid>` yalnız o kullanıcı; kalan her şey kapalı.
- Tarayıcıdan Firestore'a doğrudan erişim olmaz; Firestore ve Storage kurallarını tamamen kapat.
- Teslim: misafir yazamıyor, okur başka okurun kaydını göremiyor, okur kitap yükleyemiyor.

## AJAN 4: KALICI DEPO
- `depo.js` diske yazar; bu ortamda disk kalıcı değildir. Aynı yöntemlere sahip bir sınıf yaz: `get, list, set, del, used, tempPath, putFile, file, delFile, files`.
- Kayıtlar Firestore'a. Yollar aynen kalır: `catalog/<id>`, `catalog/<id>/pages/tr_<n>`, `catalog/<id>/files/main`, `drafts/...`, `shelves/order`, `data/users/<uid>/...`, `sayac/<uid>`. Firestore iç içe dizileri kabul etmez; değeri JSON metni olarak tek alanda sakla.
- Dosyalar Cloud Storage'a. Tarayıcı onları `/_blob/<id>` adresinden ister; `server.js` içindeki `blob()` oradan akıtır.
- Büyük kitaplar 4 MB'lık parçalarla yüklenir ve kaldığı yerden sürer (`public/parts.js`). Bu düzen değişmez.
- Teslim: sunucu yeniden başladıktan sonra kitap, not ve çeviri yerinde duruyor.

## AJAN 5: GÖRÜNÜM DENETİMİ (yalnız denetler)
- 1280 piksel ve 390 piksel genişlikte Kitaplığım, Ortak, Okumalar, Sözlük, Tekrar, kitap sayfası ve okuyucuyu aç.
- Dört okuma kipini dene: Orijinal, Yan yana, Türkçe, Sayfa üstünde. Yazı tipleri, kapaklar ve doku çizimleri görünmeli.
- Sorun bulursa ilgili ajana geri gönderir. Tasarımı kendisi "düzeltmez".

## AJAN 6: BAĞIMSIZ TEST (önceki ajanların sözüne güvenmez, kendisi dener)
1. Misafir örnek kitabı Türkçesiyle açıyor, yapay zekâyı kullanamıyor.
2. Okur giriş yapıp sayfa çeviriyor, not yazıyor; sayfa yenilenince ikisi de duruyor.
3. İkinci hesap bunları görmüyor.
4. Yönetici PDF ekliyor, okur aynı kitabı görüyor.
5. Büyük bir PDF yüklenirken durdurulup devam ettiriliyor, sonra açılıyor.
6. Sunucu yeniden başlıyor, hepsi yerinde.
7. Tarayıcıya giden dosyalarda anahtar yok.
Her madde için GEÇTİ, KALDI veya DENENEMEDİ yazar ve nedenini söyler.

## AŞAMA 5: BAŞ EDİTÖR
- KALDI yazan maddeyi sorumlu ajana geri ver, düzelt, yeniden denet. Hepsi geçene ya da kullanıcının yapması gereken bir adım kalana kadar sürdür.
- `node kontrol.js` son kez "AYNI" demeli.
- Kısa Türkçe rapor ver: her ajanın yaptığı iş, 7 testin sonucu, değişen dosyalar, kullanıcının yapması gerekenler.
