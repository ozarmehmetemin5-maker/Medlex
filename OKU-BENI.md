# MEDLEX: kendi başına çalışan sürüm

claude.ai'deki MEDLEX'in aynısı. Arayüz, okuyucu, sözlük, tekrar ve Ortak Kütüphane aynı dosyalardır; claude.ai'nin yerine `server.js` ve `public/kopru.js` geçer.

## Bilgisayarda çalıştırma
Node.js 20 veya üstü gerekir. Paket kurulumu yoktur.

    node server.js

Sonra http://localhost:3000 adresini aç. Google girişi ayarlanmadıysa yalnızca bu bilgisayar yönetici sayılır.

## Klasörler
- `public/` sitenin tamamı (örnek kitap ve çevirisi dahil)
- `public/kopru.js` sitenin `window.claude.use(...)` çağrılarını sunucuya bağlar
- `server.js` giriş, yetki, dosya yükleme, Gemini
- `depo.js` kayıtların ve kitapların saklandığı yer (disk)
- `docs/` mimari, modül sözleşmesi, tasarım kuralları
- `AI-STUDIO-KOMUTU.md` Google AI Studio için baş editör ve 6 ajanlı görev emri
- `kontrol.js` site dosyalarının değişmediğini denetler: `node kontrol.js`

## Ayarlar
`.env.example` içindeki adlar ortam değişkeni olarak verilir. Başlıcaları: `GEMINI_API_KEY`, `GOOGLE_CLIENT_ID`, `ADMIN_EMAILS`, `SESSION_SECRET`, `DATA_DIR`.
Anahtarları koda ya da GitHub'a koyma.

## claude.ai sürümünden farkları
- Çeviri ve açıklamalar Claude yerine Gemini ile yapılır; üslup ve kalite farklı olabilir.
- Sesli okuma tarayıcının kendi sesini kullanır.
- "Claude" geçen birkaç uyarı metni değişti ve Google girişi için hesap düğmesi eklendi.
- claude.ai'deki notlar, ilerleme ve yüklenen kitaplar bu pakette yoktur.

## Bilinmesi gerekenler
- `depo.js` diske yazar. Diski kalıcı olmayan sunucularda (Cloud Run gibi) kayıtlar silinir; orada Firestore ve Cloud Storage kullanılmalıdır.
- Gerçek Gemini ve gerçek Google girişiyle henüz denenmedi; test, taklitleriyle yapıldı.
- Yüklenen dosyalarda virüs taraması yoktur. Yalnızca yöneticiler dosya yükleyebilir.
