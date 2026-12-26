# CTC Master Ledger (ctc-erp) — Handbook

> Bu doküman projenin **ne olduğunu, nasıl çalıştığını ve hangi kurallara göre para/stok hareketi ürettiğini** anlatır. Operasyonel adımlar (kurulum, dağıtım, arıza giderme, veri onarımı) için `docs/RUNBOOK.md` dosyasına bakın.
>
> Kaynak: `781c870 ERP Guncel Ana Omurga ve POS` commit'i üzerinden kodun tamamı okunarak hazırlandı. Repo'da veritabanı şeması (SQL/migration) bulunmadığı için tablo ve kolon bilgileri **koddan tümevarımla** çıkarılmıştır.
>
> **Güncelleme yükümlülüğü:** Bu doküman kodla birlikte yaşar. Tablo, kolon, formül, iş kuralı, ekran veya yan etki değiştiren her commit ilgili bölümü **aynı commit içinde** günceller (kural: `CLAUDE.md › Çalışma kuralları §3`). Son güncelleme: 2026-09-16.

---

## İçindekiler

1. [Proje Özeti](#1-proje-özeti)
2. [Teknoloji Yığını ve Repo Yapısı](#2-teknoloji-yığını-ve-repo-yapısı)
3. [Mimari](#3-mimari)
4. [Temel Kavramlar](#4-temel-kavramlar)
5. [Veri Modeli (Supabase Tabloları)](#5-veri-modeli-supabase-tabloları)
6. [Çekirdek İş Kuralları](#6-çekirdek-iş-kuralları)
7. [Modül Rehberi](#7-modül-rehberi)
8. [Modüller Arası Veri Akışları](#8-modüller-arası-veri-akışları)
9. [Ortak UI Bileşenleri ve Kodlama Kalıpları](#9-ortak-ui-bileşenleri-ve-kodlama-kalıpları)
10. [Bilinen Sorunlar ve Teknik Borç](#10-bilinen-sorunlar-ve-teknik-borç)
11. [Geliştirme Kılavuzu](#11-geliştirme-kılavuzu)
12. [Sözlük](#12-sözlük)

---

## 1. Proje Özeti

**CTC Master Ledger**, tek kullanıcılı (yönetici odaklı) bir **finans + stok + perakende (POS) defter** uygulamasıdır. Bir "holding" yapısındaki birden fazla ticari şirketin ve şahsi masraf merkezlerinin şu kalemlerini tek ekrandan takip eder:

| Alan | Kapsam |
|---|---|
| Nakit | Kasalar, kasa hareketleri, kasa↔banka virman |
| Banka | Hesaplar, hareketler, bekleyen POS provizyonları, komisyon |
| Kredi kartı | Kartlar, harcama/ödeme ekstresi, limit takibi |
| Stok | Depolar, kategoriler, stok kartları, giriş/çıkış hareketleri |
| Hizmet | Stok dışı hizmet kartları (fatura satırı olarak kullanılır) |
| Cari | Tedarikçi (borç) ve müşteri (alacak) hesapları, detaylı faturalar |
| Gider | Kategorili genel giderler, ödeme kaynağına otomatik yansıma |
| Abonelik | Kredi cüzdanları (FIFO maliyet), yıllık lisans satışları, tahsilat |
| POS | Günlük mağaza Z-raporu girişi; kasa/banka/stok/kart modüllerine senkron |
| Rapor | Dönemsel kaynak dağılımı ve dönem başı/sonu mizan tabloları, yazdırma |
| Denetim | Tüm yazma işlemlerinin `audit_logs` tablosuna kaydı |

Arayüz dili **Türkçe**, para birimleri **TRY / USD / EUR**, raporlama para birimi **TRY**'dir.

---

## 2. Teknoloji Yığını ve Repo Yapısı

### 2.1 Yığın

| Katman | Teknoloji | Sürüm |
|---|---|---|
| Framework | Next.js (App Router) | 16.3.4 |
| UI | React | 19.2.8 |
| Stil | Tailwind CSS v4 (`@tailwindcss/postcss`) | 4.x |
| İkon | lucide-react | 1.43 |
| Bildirim | react-hot-toast | 2.6 |
| Veri | Supabase (PostgREST üzerinden doğrudan istemci erişimi) | supabase-js 2.116 |
| Dil | TypeScript (strict) | 5.x |
| Lint | eslint-config-next (core-web-vitals + typescript) | 9.x |

`framer-motion` `package.json`'da bağımlılık olarak listelenmiştir ancak **hiçbir yerde import edilmez** (kaldırılabilir).

> **Dikkat:** Proje kökündeki `AGENTS.md`, Next.js 16'nın eğitim verilerinden farklı, kırıcı değişiklikler içerdiğini belirtir. Kod yazmadan önce `node_modules/next/dist/docs/` altındaki kılavuzlara bakılmalıdır.

### 2.2 Dizin Yapısı

```
ctc-erp/
├── app/
│   ├── layout.tsx              # Kök layout: Sidebar + TopBar + <main>
│   ├── globals.css             # Tailwind import + tema değişkenleri
│   ├── page.tsx                # "/" Genel Durum (Dashboard)
│   ├── components/
│   │   ├── Sidebar.tsx         # Daraltılabilir sol menü
│   │   ├── TopBar.tsx          # Sayfa başlığı, canlı kur, bildirim merkezi, profil
│   │   └── TopBarRates.tsx     # KULLANILMIYOR (TopBar içine gömülü)
│   ├── retail/page.tsx         # Mağaza Satış (POS / Z-Raporu)
│   ├── cash-registers/page.tsx # Nakit Kasalar
│   ├── bank-accounts/page.tsx  # Banka Hesapları
│   ├── credit-cards/page.tsx   # Kredi Kartları
│   ├── stocks/page.tsx         # Stok Yönetimi (depo, kategori, stok kartı, hareket)
│   ├── services/page.tsx       # Hizmet Kartları
│   ├── suppliers/page.tsx      # Satıcılar / Tedarikçiler (borç)
│   ├── customers/page.tsx      # Müşteriler (alacak)
│   ├── expenses/page.tsx       # Genel Giderler
│   ├── subscriptions/page.tsx  # Abonelik / Kredi Cüzdanları
│   ├── reports/page.tsx        # Dönemsel Hareket Raporu (yazdırılabilir)
│   ├── companies/page.tsx      # Şirketler / Masraf Merkezleri
│   └── activity/page.tsx       # Sistem Denetim Günlüğü (audit_logs)
├── lib/
│   ├── supabase.ts             # createClient(NEXT_PUBLIC_SUPABASE_URL, ANON_KEY)
│   └── utils.ts                # formatMoney()
├── public/                     # create-next-app varsayılan SVG'leri (kullanılmıyor)
├── docs/                       # Bu dokümanlar
├── AGENTS.md / CLAUDE.md       # Ajan talimatları (next dev tarafından yeniden üretilir)
├── next.config.ts              # Boş
├── eslint.config.mjs, postcss.config.mjs, tsconfig.json
└── package.json
```

Toplam ~10.700 satır TypeScript/TSX; **tüm iş mantığı 14 sayfa dosyasında** yaşar. Ortak modül, servis katmanı, API route, test veya migration yoktur.

---

## 3. Mimari

### 3.1 Genel Şema

```
┌────────────────────────── Tarayıcı ──────────────────────────┐
│  Next.js App Router (tamamı 'use client' sayfalar)           │
│                                                              │
│  Sidebar ── TopBar (kur + bildirim) ── <main>{page}</main>   │
│                          │                                   │
│   her sayfa kendi useState/useEffect ile:                    │
│   • supabase-js ile doğrudan SELECT/INSERT/UPDATE/DELETE     │
│   • "Mutlak Hesaplama" ile bakiye/stok yeniden toplama       │
│   • logActivity() ile audit_logs'a yazma                     │
│   • open.er-api.com'dan USD/EUR kuru çekme                   │
└──────────────┬───────────────────────────────┬───────────────┘
               │ anon key (RLS?)               │ HTTPS
        ┌──────▼──────┐                 ┌──────▼──────────┐
        │  Supabase   │                 │ open.er-api.com │
        │  Postgres   │                 │ /v6/latest/USD  │
        └─────────────┘                 └─────────────────┘
```

**Önemli mimari özellikler:**

1. **Canlı Üretim & Vercel CI/CD:** Sistem GitHub `main` branch'i üzerinden Vercel canlı ortamına bağlıdır. Gerçek stok, cari ve kasa verileri tutulmaktadır. **Sıfır veri kaybı (Zero Data Loss)** zorunludur; `DROP TABLE`, `TRUNCATE` veya veri düşüren yıkıcı işlemler kesinlikle yasaktır.
2. **Kimlik Doğrulama & Rol Bazlı Yetkilendirme:** Supabase Auth ve `user_profiles` tablosu devrededir (`AuthGuard` ve `lib/auth-context.tsx`). Admin, Ön Muhasebe, Kasiyer ve Depo rolleri ile şirket kısıtlamaları uygulanır. Kullanıcı yönetimi `/users` ve sunucu admin API `/api/admin/users` üzerinden `SUPABASE_SERVICE_ROLE_KEY` ile yürütülür.
3. **Transaction yok.** Çok adımlı işlemler (örn. gider ekle → kasa hareketi ekle → kasa bakiyesi yeniden hesapla → log yaz) ardışık, bağımsız HTTP çağrılarıdır. Ortada hata olursa kısmi kayıt kalır.
4. **"Mutlak Hesaplama" (Absolute Ledger Recalculator) deseni.** Bakiyeler artımlı (`+=`) güncellenmez; her yazma işleminden sonra ilgili varlığın **tüm hareketleri çekilip toplanır** ve `balance`/`quantity`/`current_debt` alanı üzerine yazılır. Bu, kısmi hata durumunda kendini onaran ancak N hareket için O(N) ağ trafiği üreten bir yaklaşımdır.
5. **Denormalize bakiye alanları.** `bank_accounts.balance`, `cash_registers.balance`, `credit_cards.current_debt`, `stocks.quantity`, `suppliers.balance`, `customers.balance`, `credit_wallets.balance` alanları hareket tablolarının türevidir; dashboard ve listeler bunları okur.
6. **Kod tekrarı ile modülerlik.** `logActivity`, `getLocalTodayISO`, `formatDateTR`, `recalculateAbsolute*` fonksiyonları ve onay modalı JSX'i her sayfada kopya olarak bulunur. Ortak `lib/` altında `supabase.ts`, `auth-context.tsx`, `supabase-admin.ts` ve `utils.ts` vardır.
7. **İstemci tarafı durum.** POS ayarları (`ctc_pos_config`) ve kaydedilmemiş gün taslakları (`ctc_pos_draft_<tarih>`) `localStorage`'da tutulur; tarayıcı/cihaz değişince kaybolur.

### 3.2 Render Modeli

- `app/layout.tsx` sunucu bileşenidir; `Sidebar` ve `TopBar` `'use client'`'tır.
- Tüm `page.tsx` dosyaları `'use client'`; veri çekme `useEffect` içinde yapılır, SSR/RSC veri akışı kullanılmaz. İlk render boş liste ile gelir, sonra dolar.
- Tüm sayfalar `h-[calc(100vh-32px)]` yüksekliğinde sabit çerçeve + iç kaydırma kullanır (dashboard ve kredi kartları hariç).

### 3.3 Döviz Kuru Stratejisi

- Kaynak: `https://open.er-api.com/v6/latest/USD` (ücretsiz, anahtarsız).
- `USD/TRY = rates.TRY`, `EUR/TRY = rates.TRY / rates.EUR`.
- Her sayfa kendi başına çeker (TopBar ayrıca saatte bir yeniler).
- **Hata durumunda sabit yedek:** `USD 34.25`, `EUR 37.80` (koda gömülü, güncel değil).
- Kur, **kayıt anında** `exchange_rate` kolonuna yazılır (cari, gider, stok); sonraki raporlar bu sabitlenmiş kuru kullanır. Bakiye alanları (banka/kasa) ise hesabın kendi para birimindedir ve dashboard **anlık kurla** TRY'ye çevirir.

---

## 4. Temel Kavramlar

### 4.1 Şirket / Masraf Merkezi (`companies`)

Sistemin omurgasıdır. Her varlık ve hareket **isteğe bağlı** olarak bir merkeze bağlanır:

| Değer | Anlamı | UI etiketi |
|---|---|---|
| `company_id = <uuid>`, `is_personal = false` | Ticari şirket / departman. Kâr-zarar raporlarına dahil. | 🏢 Ticari Şirketler |
| `company_id = <uuid>`, `is_personal = true` | Şahsi / ev masraf merkezi. Ticari kârı etkilemez. | 🏠 Şahsi Merkezler |
| `company_id = NULL` | Ortak / bağımsız varlık veya işlem. | 🌍 Ortak / Bağımsız |

Formlarda `'common'` string değeri seçildiğinde veritabanına `NULL` yazılır. Dashboard ve raporlardaki filtre `'all' | 'common' | <uuid>` değerlerini alır.

### 4.2 Hareket Yönleri

| Tablo | `tx_type` değerleri | Bakiye etkisi |
|---|---|---|
| `cash_transactions`, `bank_transactions`, `stock_transactions` | `in` / `out` | in: +, out: − |
| `card_transactions` | `expense` / `payment` | expense: borç +, payment: borç − |
| `supplier_transactions`, `customer_transactions` | `debt` / `payment` | debt: bakiye +, payment: bakiye − |
| `credit_card_transactions` (yalnız POS) | `out`/`debt`/`expense` vs `in`/`payment`/`refund` | ilk grup borç +, ikinci grup borç − |

Tedarikçi bakiyesi **bizim borcumuz**, müşteri bakiyesi **bizim alacağımız** anlamındadır; ikisi de pozitifken "açık" demektir.

### 4.3 `transfer_id` Ön Ekleri (Çapraz Modül Bağlantısı)

Kasa/banka/kart hareket tablolarındaki `transfer_id` alanı, hareketin **hangi modülden otomatik yansıdığını** kodlar. Kasa ve banka ekranları bu ön eke göre etiket gösterir ve **silmeyi engeller**:

| Ön ek | Üreten modül | Silinebileceği yer |
|---|---|---|
| `TRF-<ts>-<rnd>` | Kasa/Banka virman (iki bacak aynı id) | Kasa veya Banka ekranı (karşı bacak da silinir) |
| `EXP-<expense_tx_id>` | Genel Giderler | Yalnız Giderler ekranı |
| `SUPP-<supplier_tx_id>` | Tedarikçi ödemesi | Yalnız Tedarikçi ekranı |
| `CUST-<customer_tx_id>` | Müşteri tahsilatı | Yalnız Müşteri ekranı |
| `POS-Z-CASH-IN-<tarih>` | POS nakit ciro | POS günü yeniden kaydedilince otomatik |
| `POS-Z-CASH-OUT-<tarih>` | POS nakit giderler | " |
| `POS-Z-CARD-IN-<tarih>` | POS kart cirosu (banka, `pending`) | " |
| `POS-Z-CARD-COMM-<tarih>` | Bankada provizyon onayında girilen komisyon | " |
| `POS-TRF-CASH-<i>-<tarih>` / `POS-TRF-BANK-<i>-<tarih>` | POS gün içi kasa↔banka | " |
| `LOAN-INST-<loan_id>-<no>` | Banka Kredileri (taksit ödemesi, banka çıkışı) | Yalnız Banka Kredileri ekranı (taksit iptali) |
| `LOAN-EXP-<loan_id>-<no>` | Banka Kredileri (taksit faiz gideri) | Yalnız Banka Kredileri ekranı (taksit iptali) |
| `LOAN-DISBURSE-<loan_id>` | Banka Kredileri (kredi kullandırımı, banka girişi) | Yalnız Banka Kredileri ekranı |
| `PARTNER-PAY-<id>` | Çözüm Ortakları (hakediş ödemesi, kasa/banka çıkışı) | Yalnız Çözüm Ortakları ekranı |
| `PARTNER-INC-<id>` | Çözüm Ortakları (ortak işi müşteri tahsilatı, giriş) | Yalnız Çözüm Ortakları ekranı |
| `SRV-BANK-<ticket_no>` | Teknik Servis (havale/EFT tahsilatı, banka girişi, `status='completed'`, komisyonsuz) | Yalnız Teknik Servis fişi (tahsilat yöntemi değişince veya teslim geri alınınca otomatik silinir); banka ekranı silmeyi reddeder |

Abonelik tahsilatları `transfer_id` **kullanmaz**; açıklama metni (`Abonelik Tahsilatı: <kullanıcı> (<ad>)`) ile eşleştirilir.

### 4.4 "Sihirli" Açıklama Metinleri

Bazı kayıtlar **açıklama string'i ile** tanınır. Bu metinler değiştirilirse ilgili özellik bozulur:

| Metin | Kullanım |
|---|---|
| `Açılış Bakiyesi / Devir` | Kasa, banka, tedarikçi, müşteri açılış bakiyesi. Düzenleme modalında geri okunur; POS ilk gün devri buradan alınır. |
| `Dönem Başı Devir Borcu` | Kredi kartı açılış borcu. |
| `Açılış Stoğu` | Stok kartı ilk giriş hareketi. |
| `Mağaza Satışı: Z-Raporu (POS-<tarih>)` | POS'un ürettiği stok çıkışları; gün yeniden kaydedilince `LIKE` ile silinir. |
| `Mağaza Z-Raporu: Kartlı Giderler (POS-<tarih>)` | POS kartlı gider ekstresi; aynı şekilde silinir. |
| `Mağaza Hizmet Alımı (POS-<tarih>): <açıklama>` | POS servis/maliyet satırlarının tedarikçi borcu; `supplier_transactions` tablosuna `debt` yazılır; gün yeniden kaydedilince `LIKE` ile silinip güncellenir. |
| `Abonelik Tahsilatı: <username> (<full_name>)` | Abonelik silinince ilgili kasa/banka girişini bulup siler. |

### 4.5 Bekleyen Provizyon (`bank_transactions.status`)

- POS kart cirosu bankaya `status = 'pending'` olarak yazılır. **Bakiyeye dahil edilmez** (tüm `recalculateAbsoluteBankBalance` fonksiyonları `status !== 'pending'` filtreler).
- Banka ekranında "Hesaba Geçir & Komisyon Kes" ile `completed` yapılır, valör tarihi güncellenir ve isteğe bağlı komisyon `out` hareketi eklenir.
- Diğer tüm banka hareketleri `status = 'completed'` ile yazılır.

---

## 5. Veri Modeli (Supabase Tabloları)

> Kolonlar kodda okunan/yazılan alanlardan çıkarılmıştır. `id` (uuid) ve `created_at` her tabloda varsayılmıştır. FK/cascade davranışı repo'dan doğrulanamaz; silme akışları cascade'e güvenir (bkz. §10).

### 5.1 Yapısal Tablolar

**`user_profiles`** — `id (uuid, references auth.users)`, `email`, `full_name`, `role (admin|finance|cashier|warehouse|custom)`, `allowed_modules (text[])`, `allowed_companies (text[]?)`, `is_active (bool)`

**`companies`** — `name`, `is_personal (bool)`

**`warehouses`** — `name`, `color` (Tailwind gradient string), `company_id?`

**`stock_categories`** — `name`, `warehouse_id` (kategori depoya özeldir; stoklarda isim olarak saklanır, FK değil). `name` öneki seviyeyi belirtir: önek yok = kategori, `SUB::<kategori>::<alt kategori>` = alt kategori, `SUB2::<kategori>::<alt kategori>::<alt grup>` = 3. seviye alt grup (2026-12-11, `app/stocks/stockSubGroups.ts`). Bu tabloyu okuyan her yer iki öneki de ana kategoriden ayırmalı.

**`stocks`** — `warehouse_id`, `name`, `sku?`, `category?` (string), `sub_category?`, `sub_sub_category?` (text, 3. seviye "Alt Grup"; yalnız `sub_category` doluyken anlamlı; 2026-12-11, `supabase/stocks_sub_sub_category.sql`), `currency`, `unit` (Adet/Kg/Metre/Lt/Paket/Kutu), `quantity` (türev), `unit_price` (net, son giriş fiyatıyla güncellenir), `vat_rate`, `critical_level?` (numeric, NULL = eşik yok; 2026-11-24, `supabase/migration_stocks_critical_level.sql`), `stock_color`, `brand?` (text, serbest marka; 2026-12-02), `retail_price?` (numeric, mağaza satış fiyatı, KDV dahil, **her zaman TRY**; USD karşılığı saklanmaz, ekranda güncel kurla hesaplanır; 2026-12-02, `supabase/migration_stocks_retail_price_brand.sql`), `barcode?` (text, NULL olabilir; EAN-13 / UPC-12 / EAN-8; web sitesi ve pazaryerleri ürün barkodunu buradan okur; sistem genelinde tekil, kısmi tekil index `stocks_barcode_unique`; 2026-12-02, `supabase/migration_stocks_barcode_guard.sql`)

**`retired_barcodes`** — `barcode (text, PK)`, `stock_id`, `stock_name`, `retired_at`. Silinen stok kartlarının barkodları (`trg_stocks_retire_barcode`, depo silmenin cascade'i dahil). Barkod başka bir kartta hâlâ duruyorsa (mükerrer kart silindiyse) arşive alınmaz. `trg_stocks_block_retired_barcode` bu barkodların başka karta yazılmasını DB'de reddeder. İstemci yalnız okur.

**`services`** — `name`, `unit_price`, `vat_rate`, `currency`, `company_id?`

**`expense_categories`** — `name`

**`suppliers`** — `company_name`, `contact_name`, `phone`, `email`, `tax_office`, `tax_id`, `address`, `balance` (türev, TRY), `currency` (her zaman `'TRY'` yazılır)

**`customers`** — `name`, `contact_name`, `phone`, `email`, `tax_office`, `tax_id`, `address`, `balance` (türev, TRY), `currency` (`'TRY'`)

**`credit_wallets`** — `supplier_id`, `company_id?` (ticari işletme), `name`, `balance` (adet, türev), `unit_cost` (sıradaki FIFO lot maliyeti, cüzdan para biriminde), `currency`, `fifo_lots (jsonb[])`
- Lot şekli: `{ qty, original_qty?, price, currency, exRate, is_opening? }`

### 5.2 Hesap ve Hareket Tabloları

**`cash_registers`** — `name`, `balance` (türev), `currency`, `company_id?`
**`cash_transactions`** — `cash_register_id`, `company_id?`, `tx_date`, `description`, `tx_type (in|out)`, `amount`, `currency`, `exchange_rate`, `is_transfer (bool)`, `transfer_id?`

**`bank_accounts`** — `bank_name`, `account_name`, `iban`, `balance` (türev), `kmh_limit` (KMH/Ek Hesap limiti), `currency`, `company_id?`
**`bank_transactions`** — `cash_transactions` ile aynı + `bank_account_id`, `status (pending|completed)`

**`credit_cards`** — `name`, `card_limit`, `cutoff_day (1-31)` (ekstre/kesim günü), `due_day? (1-31)` (son ödeme günü; NULL → kesim + 10 gün, 2026-12-21), `current_debt` (türev), `card_color`, `company_id?`
**`card_transactions`** — `card_id`, `company_id?`, `tx_date`, `description`, `tx_type (expense|payment)`, `amount`, `transfer_id?`
**`credit_card_transactions`** — ⚠️ **Yalnızca `retail/page.tsx` kullanır.** `credit_card_id`, `company_id`, `tx_date`, `description`, `tx_type ('out')`, `amount`. Diğer tüm modüller `card_transactions` kullanır (bkz. §10 KRİTİK-1).

**`bank_loans`** — `loan_name`, `bank_name`, `bank_account_id?`, `company_id?`, `loan_type (commercial|consumer|vehicle|housing|other)`, `principal_amount`, `interest_rate`, `total_installments`, `paid_installments`, `monthly_installment`, `total_payment`, `total_interest`, `remaining_principal`, `remaining_total`, `currency ('TRY')`, `start_date`, `first_due_date`, `status (active|completed|cancelled)`, `notes?`, `installments_plan (jsonb[])`
- `installments_plan` satır şekli: `{ installment_no, due_date, total_amount, principal_amount, interest_amount, remaining_principal_after, status ('pending'|'paid'), payment_date?, bank_account_id?, bank_tx_id?, expense_tx_id?, is_opening_settled? }`

**`partners`** — `name`, `phone?`, `email?`, `company_id?`, `default_tax_rate`, `default_commission_rate`, `balance` (türev), `notes?`
**`partner_settlements`** — `partner_id`, `company_id?`, `job_title`, `job_date`, `job_type (project|service)`, `customer_name?`, `invoice_no?`, `invoice_amount`, `collection_status (collected|pending)`, `collection_source_type?`, `collection_source_id?`, `material_cost_shop`, `material_cost_external`, `tax_rate`, `tax_amount`, `shop_profit_share`, `other_expenses`, `partner_payout`, `payout_status (unpaid|partial|paid)`, `paid_amount`, `remaining_payout`, `notes?`
**`partner_transactions`** — `partner_id`, `settlement_id?`, `tx_type (payment|earning)`, `amount`, `tx_date`, `payment_source_type (bank|cash)`, `payment_source_id`, `transfer_id ('PARTNER-PAY-<uuid>')`, `description`

**`stock_transactions`** — `stock_id`, `company_id?`, `tx_date`, `description`, `tx_type (in|out)`, `quantity`, `unit_price`, `currency`, `vat_rate`

### 5.3 Cari Hareketler

**`supplier_transactions`** / **`customer_transactions`** — `supplier_id|customer_id`, `company_id?`, `tx_date`, `description`, `tx_type (debt|payment)`, `amount`, `currency`, `exchange_rate`, `is_detailed (bool)`, `invoice_lines (jsonb[])`, `payment_source_type (cash|bank|card)?`, `payment_source_id?`

`invoice_lines` satır şekli:
```json
{ "id": "…", "itemType": "product|service", "name": "…", "quantity": "1", "costPrice": "80", "unitPrice": "120",
  "vatRate": "20", "addToStock": true, "warehouseId": "…",
  "selectedStockId": "…", "selectedServiceId": "…",
  "targetStockId": "…", "stockTxId": "…" }
```
`targetStockId` ve `stockTxId` kaydetme sırasında doldurulur; fatura silinirken/düzenlenirken ilgili `stock_transactions` satırı bunlarla bulunur. `costPrice` (Birim Maliyet) stok kartından gelir ve stok çıkışına yazılır; `unitPrice` (Birim Satış Fiyatı) cariye borç olarak yansır. `itemType` yalnızca müşteri faturasında vardır.

### 5.4 Gider

**`expense_transactions`** — `category_id`, `company_id?`, `tx_date`, `description`, `amount`, `currency`, `exchange_rate`, `payment_source_type`, `payment_source_id`, `transfer_id` (`EXP-<ts>` — kasa/banka tarafına yazılan `EXP-<tx_id>` ile **aynı değildir**)
- Dashboard ve raporlar ayrıca eski bir `date` kolonunu da okur (`tx_date || date || created_at`), şema geçişi izi.

### 5.5 Abonelik

**`credit_subscriptions`** — `company_id?`, `wallet_id?`, `username`, `full_name`, `phone`, `reference_note`, `start_date`, `end_date` (= start + 1 yıl), `cost_price`, `sale_price`, `currency`, `exchange_rate?` (satış günü kuru, 1 döviz = ? ₺; TRY'de NULL; 2026-12-24, `supabase/credit_subscriptions_exchange_rate.sql`), `is_active`, `is_paid`, `payment_source_type?`, `payment_source_id?`

### 5.6 POS

**`pos_daily_summaries`** — `date (UNIQUE)`, `opening_cash`, `photo_cash`, `photo_card`, `daily_notes`
**`pos_transactions`** — `date`, `category_id` (aksesuar|oyun_prog|dvd_harici|orjinal|servis|diger|gider|fotokopi), `description`, `cost` (satır toplam maliyeti, TRY), `cash`, `card`, `stock_id?`, `quantity`, `company_id?`
**`pos_bank_transfers`** — `date`, `transfer_type (to_bank|from_bank)`, `bank_id`, `amount`, `description`

### 5.7 Denetim

**`audit_logs`** — `module`, `action (INSERT|UPDATE|DELETE|ROLLBACK)`, `description`, `record_id?`, `amount`, `currency`, `old_data (jsonb)`, `new_data (jsonb)`, `company_id?`

Kullanılan `module` değerleri: `company, service, cash, cash_tx, cash_transfer, bank, bank_tx, bank_transfer, credit_card, card_tx, warehouse, stock, stock_category, stock_tx, supplier, supplier_tx, supplier_invoice, customer, customer_tx, invoice, expense, expense_category, subscription, subscription_wallet, subscription_payment, technical_service`.

### 5.8 Teknik Servis & Cihaz Takip

**`technical_service_tickets`** — `ticket_no (UNIQUE, SRV-YY-xxxx)`, `company_id?`, `customer_id?`, `customer_name`, `customer_phone`, `device_type`, `brand_model`, `serial_no`, `device_password`, `accessories`, `physical_condition`, `problem_description`, `technician_notes`, `status (pending|diagnosing|waiting_approval|waiting_parts|ready|delivered|cancelled)`, `estimated_cost`, `labor_cost`, `parts_cost`, `total_cost`, `used_parts (jsonb[])`, `performed_services (jsonb[])`, `payment_status (unpaid|paid|debt_added)`, `payment_method (cash|card|bank|customer_debt|free)?` (`bank` = Havale/EFT, 2026-11-28), `payment_target_id?`, `received_at`, `completed_at?`, `delivered_at?`

---

## 6. Çekirdek İş Kuralları

### 6.1 Bakiye Hesaplama Formülleri

```
cash_registers.balance   = Σ in.amount − Σ out.amount                    (cash_transactions)
bank_accounts.balance    = Σ in.amount − Σ out.amount  WHERE status≠pending (bank_transactions)
credit_cards.current_debt= Σ expense.amount − Σ payment.amount           (card_transactions)
stocks.quantity          = Σ in.quantity − Σ out.quantity                (stock_transactions)
suppliers.balance (TRY)  = Σ debt.amount×rate − Σ payment.amount×rate    (supplier_transactions)
customers.balance (TRY)  = Σ debt.amount×rate − Σ payment.amount×rate    (customer_transactions)
credit_wallets.balance   = Σ fifo_lots[].qty
```
`rate = exchange_rate || 1`. Kasa/banka bakiyesi **hesabın kendi para birimindedir**; cari bakiyeler **her zaman TRY**'dir.

### 6.2 Çapraz Para Birimi Dönüşümü (ödeme kaynağına yansıtma)

Gider/tedarikçi/müşteri modüllerinde `modifyPaymentSourceBalance`:
```
amountInTry = txCurr==='TRY' ? amount : amount × customRate      (formdaki mutabakat kuru)
converted   = accCurr==='TRY' ? amountInTry
            : accCurr==='USD' ? amountInTry / rates.USD          (anlık API kuru!)
            : amountInTry / rates.EUR
```
Yani TRY→döviz hesaba yansıtmada **formdaki kur değil anlık kur** kullanılır; iki kur farklıysa küçük sapma oluşur.

### 6.3 Stok Değerlemesi & Mutlak Hesaplama Motoru (`lib/stock-ledger.ts`)

- Depo/stok toplam değeri: `quantity × unit_price × (1 + vat_rate/100)` → TRY'ye anlık kurla.
- `stocks.unit_price`, **her `in` hareketinde** hareketin birim fiyatına (stok para birimine çevrilmiş) **üzerine yazılır** (son alış fiyatı yöntemi, ortalama değil).
- Stok kartı düzenlenirken `quantity` alanı formda gösterilir ama **kaydedilmez**; miktar yalnız hareketlerden gelir.
- Düzenleme modalındaki "Açılış Stoğu & Maliyet" bölümü (miktar, Net B.Fiyat, KDV) `Açılış Stoğu` hareketinden okunur ve ona yazılır. Kartın `unit_price`'ı ise kayıttan sonra `recalculateAbsoluteStock` ile son alış fiyatından yeniden hesaplanır; bu yüzden ikisi farklı olabilir (2026-12-03 düzeltmesi: önceden form kart fiyatını gösterdiği için açılış fiyatı değişmiyor gibi görünüyordu).
- **Mutlak Stok Motoru (`recalculateAbsoluteStock`):** Stok hareketlerinde (`stock_transactions`) herhangi bir ekleme, düzenleme veya silme yapıldığında tek merkezden (`lib/stock-ledger.ts`) çalışır:
  1. `quantity = Σ in.quantity − Σ out.quantity` mutlak bakiye olarak toplanır.
  2. Pozitif birim fiyatlı en son `in` hareketi (`tx_date DESC, created_at DESC`) bulunur ve stok para birimine çevrilerek `stocks.unit_price` alanına yazılır.
  3. Böylece fatura silindiğinde veya iptal edildiğinde ürünün birim maliyeti otomatik olarak bir önceki geçerli alış fiyatına (veya açılış stoğuna) geri döner.
- **Kronoloji Kuralı:** Aynı tarihte gerçekleşen hareketlerde `Açılış Stoğu` her zaman günün başlangıcı (en eski taban) olarak sıralanır; servis parça çıkışları veya satışlar açılış stoğunun altında kalamaz.

### 6.4 Detaylı Fatura Kuralları

- Satır toplamı: `qty × unitPrice × (1 + vat/100)`; fatura toplamı KDV dahil brüt; cariye `toplam × exchange_rate` TRY işlenir.
- **Tedarikçi faturası** (`suppliers`): `addToStock` varsayılan olarak seçilidir (`true`). Satırda bağımsız **Ürün Kodu (SKU)** sütunu bulunur. Ürün arama dropdown'unda stok kartlarının adının yanında kategori/alt kategori ve ürün kodları (SKU) `/stocks` sayfasındaki gibi badge olarak gösterilir ve Türkçe karakter destekli arama (`name` ve `sku`) yapılır.
  - **Stokta Olmayan Yeni Ürün Girişi (Modal & Satır İçi):** Listede olmayan yeni bir ürün girilirken iki yöntem sunulur:
    1. **Yeni Stok Kartı Oluşturma Modalı (`+ Stokta Olmayan Yeni Ürün Kartı Oluştur`):** Ürün arama açılır listesinden, satır altındaki `+ Stok Kartı Oluştur` butonundan veya fatura satırlarının altındaki `+ Stokta Olmayan Yeni Ürün Kartı Oluştur` butonundan açılır. Depo, Ürün Adı, Kategori (mevcut depo kategorileri veya `+ Yeni Yaz`), Alt Kategori (mevcut alt kategoriler veya `+ Yeni Yaz`), SKU, Birim (`Adet`, `Kg`, `Metre`, `Lt`, `Paket`, `Kutu`) ve alım miktarı/birim fiyat/KDV girilerek stok kartı anında oluşturulur (`stock_categories` ve `stocks` tablolarına kaydedilir) ve aktif fatura satırına bağlanır.
    2. **Satır İçi (Inline) Hızlı Seçim:** Kullanıcı ürün adını doğrudan satıra yazdığında (`!selectedStockId`), satırın hemen altında açılan `Yeni Stok` barından Kategori, Alt Kategori ve Birim seçebilir (veya yeni kategori/alt kategori yazabilir). Fatura kaydedildiğinde (`handleSaveDetailedInvoice`) yeni stok kartı seçilen kategori, alt kategori, birim ve SKU ile otomatik oluşturulur.
  1. `selectedStockId` varsa o stok (SKU varsa mevcut stoktan gelir),
  2. yoksa aynı depoda `ilike name` ile eşleşen ilk stok (SKU girilmişse ve stokta yoksa SKU güncellenir),
  3. yoksa **yeni stok kartı oluşturulur** (kullanıcının girdiği `sku`, `category`, `sub_category`, `unit`, `quantity:0`, fatura para biriminde),
  ardından `stock_transactions` `in` hareketi eklenir. Modalda seçili olan şirkete (`invCompanyId`) ait depolar (`invoiceWarehouses`) filtrelenerek listelenir; böylece başka bir şirketin/merkezin deposuna yanlışlıkla ürün girişi yapılması engellenir. Modal sabit minimum yükseklik ve padding ile dropdown kırpılmasını önleyecek şekilde tasarlanmıştır.
  - **Fatura Küsürat / Yuvarlama & İskonto (±) Desteği:** Tedarikçinin faturada yaptığı yukarı/aşağı kuruş yuvarlamaları veya fatura altı iskontolar için modal alt toplamında **"Yuvarlama / İskonto (±)"** kutucuğu yer alır. Formül: `Fatura Genel Toplamı = Kalemler Toplamı + Yuvarlama Tutarı`. Cariye yazılan borç (`supplier_transactions.amount`), tedarikçinin kestiği fiili yuvarlanmış net tutar olur; böylece cari hesapta kuruş farkı/hayalet bakiye kalmaz. Stok girişleri (`stock_transactions.unit_price`) ise ürünün gerçek birim maliyeti üzerinden temiz kalmaya devam eder. Fatura düzenlenirken aradaki yuvarlama farkı otomatik algılanıp alana doldurulur.
- **Müşteri faturası** (`customers`): aynı mantık, hareket `out`. Ürün arama dropdown'u yalnız `quantity > 0` stokları listeler. `itemType: 'service'` satırlar stok etkilemez, `services` tablosundan seçilebilir.
- Fatura düzenlenince eski satırların `stockTxId` hareketleri silinir, yeni hareketler yazılır.
- Fatura silinince `stockTxId` hareketleri silinir ve etkilenen stoklar yeniden hesaplanır.

### 6.5 Abonelik FIFO Maliyeti

- Cüzdana kredi yükleme: tedarikçiye `debt` (qty × price, alım dövizi, mutabakat kuru) yazılır; lot listeye **sona** eklenir.
- Yeni abonelik / yenileme: `fifo_lots[0].qty -= 1`; sıfırlanırsa lot çıkarılır. `cost_price` = lot fiyatı, satış para birimine anlık kurla çevrilir.
- Abonelik silme: kredi, satış kuruyla **cüzdanın para birimine** çevrilip lot olarak **başa** eklenir (`refundLot`, 2026-12-24; önceden € maliyet ₺ havuzunda ₺ sayılırdı), tahsilat varsa kasa/banka girişi silinir.
- **Dövizli satış kuru (2026-12-24, `lib/subscription-money.ts`):** satışta kur formdan alınıp `exchange_rate`'e sabitlenir; yenilemede o anki canlı kur yazılır (kur alınamadıysa yenileme durur). Abonelik ekranı, dashboard P&L ve Kapsamlı Analiz ciro ile maliyeti bu kurla ₺'ye çevirir; kolon NULL ise güncel kur kullanılır. Döviz veya kur düzeltilirse kredinin ₺ maliyeti korunur, `cost_price` yeni dövize çevrilir.
- **Bulgaristan görünümü:** ayrı şirket değildir; `currency = 'EUR'` abonelikler Bulgaristan sayılır, aynı kredi cüzdanından düşer ve kârı seçili merkeze (CTC Studio) yazılır.
- `unit_cost` = sıradaki lotun cüzdan para birimine çevrilmiş fiyatı (UI'da "Sıradaki Maliyet").
- Süre: `end_date = start_date + 1 yıl`; yenileme yeni kayıt açar (`start = eski end`), eski kayıt kalır. Liste, aynı `username|wallet_id|reference_note` grubunun **en son bitiş tarihli** kaydını "güncel" sayar.
- Uyarı eşiği: `end_date` bugüne 15 gün veya daha yakınsa "Yaklaşan"; TopBar bildirimi de aynı 15 gün penceresini ve `is_paid=false` kayıtları kullanır.

### 6.6 POS Gün Kapanışı (Z-Raporu)

Gün kaydedilirken sırasıyla:
1. `pos_daily_summaries` upsert (`date` çakışması).
2. O günün `pos_transactions` ve `pos_bank_transfers` **tamamı silinir, yeniden yazılır** (idempotent).
3. Fotokopi N/K girildiyse `category_id='fotokopi'`, `cost = (N+K) × 0.5` satırı eklenir (**%50 maliyet sabiti**).
4. `syncPosToMainSystem`: `POS-%-<tarih>` ön ekli tüm kasa/banka hareketleri, `Mağaza Satışı: Z-Raporu (POS-<tarih>)` stok çıkışları, `Mağaza Hizmet Alımı (POS-<tarih>)` tedarikçi borçları ve kartlı gider ekstresi silinir, sonra:
   - Kasa: `POS-Z-CASH-IN` (nakit ciro = satış nakit + fotokopi nakit), `POS-Z-CASH-OUT` (nakit gider), her transfer için `POS-TRF-CASH-<i>`.
   - Banka: `POS-Z-CARD-IN` **pending** (kart ciro), her transfer için `POS-TRF-BANK-<i>` completed.
   - Stok: `stock_id`'li satırlar için `out` (birim maliyet = cost/qty, TRY, KDV 0).
   - Tedarikçi: Tedarikçi seçilen satırlar için `supplier_transactions`'a `debt` (TRY, exchange_rate 1, `invoice_lines` JSON metadata) yazılır.
   - Kredi kartı: kartlı gider toplamı `credit_card_transactions`'a `out`.
   - Etkilenen tüm kasa/banka/stok/tedarikçi/kart bakiyeleri yeniden hesaplanır (`recalculateAbsoluteSupplierBalance`).
5. `syncForwardBalances`: **tüm** `pos_daily_summaries` günleri kronolojik gezilir; ilk günün `opening_cash`'i bağlı kasanın `Açılış Bakiyesi / Devir` hareketinden alınır, sonraki her günün `opening_cash`'i önceki günün kapanışından (harici nakit giderler ve müşteri cari nakit tahsilatları dahil) yazılır. Ayrıca gün yüklenirken (`fetchDayData`) bir önceki günün kapanış bakiyesi otomatik doğrulanır ve harici kasa hareketi eklendiyse devir bakiyesi senkronize edilir.
6. `localStorage` taslağı silinir.

Kayıt öncesi doğrulamalar: kartlı gider varsa ayarlarda kredi kartı seçili olmalı; `servis` ve `gider` dışındaki kategorilerde satış girilen satırın **maliyeti boş olamaz**.

Günlük kasa formülü (ekranda): `Dünden Devir + Nakit Satış (ciro+fotokopi) + Teslim Edilen Servis Fişleri Nakit Tahsilatı + Harici/Cari Nakit Tahsilatlar (CUST-) − Nakit Gider − Bankaya Yatan + Bankadan Çekilen`.

### 6.7 Dashboard P&L Hesabı (son 6 ay)

```
Ciro    = Σ customer_transactions(debt, açılış ve "Teknik Servis Borcu:" hariç)×rate + Σ subscriptions.sale_price(TRY)
        + Σ pos_transactions(≠gider).cash+card
SMM     = Σ stock_transactions(out) qty×price(TRY) + Σ subscriptions.cost_price(TRY) − Σ stoğa dönen müşteri iadesi maliyeti
        + Σ pos_transactions(≠gider, stock_id IS NULL).cost        ← çift sayım koruması
        + Σ supplier_transactions(debt, "Dış Servis / Fason: …")×rate        ← dış servis maliyeti, borç tarihinde
Gider   = Σ expense_transactions (ticari merkez)×rate
        + Σ pos_transactions(gider, [EXP-]/[SUPP-] hariç).cash+card
        + Σ supplier_transactions(debt, stoksuz hizmet alımı)×rate          ← baskı, çekim, nakliye…
Net Kâr = Ciro − SMM − Gider
```
**Müşteri iadesi (2026-12-26, `lib/return-cost.ts`, AUDIT C-30):** müşteriye verilen para mağaza gideridir; stoğa dönen malın maliyeti (iadeden önceki son satışın kayıtlı maliyeti, yoksa iade girişinin fiyatı) iade gününde SMM'den düşer. Yalnız aynı gün `Müşteri İadesi…` gider satırı olan iadeler sayılır. "Mağaza Kârı" yalnız satışların kârıdır; iade onu değiştirmez.

**Tedarikçi kuralı (2026-12-15, `lib/supplier-pnl.ts`, AUDIT C-25) — tahakkuk esası:** tedarikçiye **ödeme** hiçbir zaman gider değildir (mağaza kasasından yapılan ödemenin `[SUPP-]` POS gider satırı yalnız kasa hesabı içindir). Borç (`debt`) sınıflandırması: `is_detailed` stoklu fatura → satışta SMM (burada sayılmaz); `… Kredi Alımı (N adet)` cüzdan yüklemesi → abonelik `cost_price` (sayılmaz); `Mağaza Hizmet Alımı …` → POS satır maliyeti (sayılmaz); açılış/devir → sayılmaz; `Dış Servis / Fason: …` → SMM; kalan stoksuz borç → Gider. Şahsi merkez kuralı giderlerle aynıdır. Aynı kural Raporlar köprü kartına da uygulanır (§7.12). 2026-12-15 öncesi P&L mağaza kasasından yapılan tedarikçi ödemelerini gider sayıyor, dış servis maliyetini hiç düşmüyordu.
"Mağaza POS Kârı" kartı ise **stok durumuna bakmadan** tüm POS maliyetini düşer. Şahsi merkez giderleri Holding veya ticari şirket görünümlerinde ticari P&L'e girmez, ayrı kartta gösterilir; ancak filtrede doğrudan şahsi merkez (ör. Uğur Durmaz) seçildiğinde o merkezin kendi gelir-gider dengesini ve nakit akışını göstermek üzere P&L grafiğine ve gider toplamlarına dahil edilir.

### 6.8 Raporlar (Dönem Başı / Sonu Mizanı)

Geriye dönük hesaplama: `closing = current − future_in + future_out`, `opening = closing − period_in + period_out`. Yani mevcut bakiyeden dönem sonrası hareketler geri alınır, sonra dönem içi hareketler geri alınır. Tarih aralıkları string karşılaştırmasıyla (`'YYYY-MM-01'`–`'YYYY-MM-31'`) yapılır.

### 6.9 Borçlar / Ödeme Takvimi (`lib/debt-schedule.ts`, 2026-12-14)

Yan etkisiz hesap motoru; hiçbir tabloya yazmaz. Kalemler:
- **Kredi taksiti:** `bank_loans.status='active'` kredilerin `installments_plan` içinde `status!='paid'` taksitleri, kendi `due_date`'iyle.
- **Kredi kartı:** kart başına tek kalem = `card_transactions`'tan hesaplanan güncel toplam borç (taksitli harcamalar dahil; ERP taksit tutmadığı için ekstre tutarı bilinemez). Son ödeme günü = kesimden sonraki ilk `due_day` günü (`cardDueDateForCutoff`); `due_day` boşsa hesap kesimi + 10 gün (tahmini, `CARD_DUE_OFFSET_DAYS`). Son kesimden sonra `payment` kaydı varsa kalem bir sonraki kesimin son ödeme gününe kayar; yoksa ve gün geçtiyse "gecikmiş" görünür.
- **Sabit gider:** `REC_TEMPLATE::` şablonları, geçmiş 3 ay + bu ay + 11 ay. Ödendi eşlemesi ana sayfadaki kuralla aynıdır (`getExpensePeriodKey`; `transfer_id` şablon id'si, açıklamada şablon adı veya aynı merkez + aynı tutar). Tutarı 0 olan şablon "Faturaya göre" görünür, toplama girmez.
- **Vadesiz borçlar:** `suppliers.balance > 0` (merkez `tax_number`'daki uuid'den) ve `bank_accounts.balance < 0` (KMH).
- Merkez filtresi TopBar'daki global seçimdir (`useCompany().matchesCompany`, ortak kalemler dahil). Döviz güncel kurla TRY'ye çevrilir.
- "Toplam Borç Yükü" = kredi taksitleri + kart borçları + tedarikçi + KMH; sabit giderler (henüz doğmamış yükümlülük) dahil değildir.
- Not: sabit gider eşleme kuralı `app/page.tsx` (`currentMonthDuesList`) ile kopyadır; biri değişirse diğeri de güncellenmeli.

---

## 7. Modül Rehberi

Her modül için: **amaç → ekran düzeni → yapılabilen işlemler → tetiklediği yan etkiler**.

### 7.1 Genel Durum `/`
- **Orta (Sol 2 Kolon - Sekmeli Analiz Kartı):**
  - **Sekme 1: `📊 Kâr / Zarar (P&L)`:** Günlük (Ayın günleri), Haftalık (Son 16 Hafta) ve Aylık (Son 12 Ay) P&L bar grafiği + 5 KPI kartı (Ciro, SMM, Gider, POS Kârı, Net Kâr, trend %) + altta Dönemsel Finansal Özet Tablosu (ciro, net kâr, kâr marjı).
  - **Diğer İşler Kârı (2026-12-25, `lib/job-profit.ts`):** Çubuk kutusunda "Abonelik Kârı"nın altında, üzerine gelince iş iş açılan satır: cari satışlar (açılış/devir hariç) + teslim edilen teknik servis fişleri; her işte satış, bağlı maliyet ve kâr. **Yalnız gösterimdir, P&L toplamlarını değiştirmez.** Maliyet bağı: stoklu fatura → `invoice_lines[].stockTxId`; servis → açıklamadaki `SRV-` fiş no; diğer gider/hizmet alımı → açıklamada müşterinin tam adı geçiyorsa aynı merkezin ±31 gün içindeki satışı (en uzun ad kazanır; birden çok satışta açıklaması en benzeyen, sonra en yakın tarihli). Bağ yoksa "Bağlı maliyet yok" yazar. İş, satış/teslim tarihinin döneminde bütün maliyetiyle görünür; maliyet başka dönemdeyse satır toplamı o dönemin netiyle birebir tutmaz. Bir gideri işe bağlamak için açıklamasına müşterinin cari kart adı yazılır. `Teknik Servis Borcu:` cari satırı ciroya ve bu listeye girmez, geliri fişten sayılır (`isServiceTicketDebt`, AUDIT C-28).
  - **Sekme 2: `📦 Stok & Depo Değeri`:** Günlük, Haftalık ve Aylık zaman serisinde envanter varlık değerinin zamansal değişim trendi. Tüm depolar veya seçilen münferit depo bazında dinamik filtreleme (`selectedStockWhId`). 5 KPI kartı (Güncel Stok Değeri, Dönem Başı Değer, Değer Değişimi & Artıyor/Azalıyor Trendi, Dönem İçi Girişler +, Dönem İçi Çıkışlar -). Orta alanda çift sütunlu interaktif envanter değer ve akış grafiği (Envanter Varlık Seviyesi, Dönem Net Akışı, zengin detay popover tooltip'i) ve altta Dönemsel Stok Değer Tablosu.
- **Sağ (1 Kolon):**
  1. **Yaklaşan ve Ay Sonu Vadeleri (Sabit Gider Takibi):** Mevcut ayın sabit gider şablonlarının (kira, aidat, fatura, SGK, BağKur vb.) vadesine kalan gün / ay sonu durumu, ödenen/kalan bütçe; geçmiş dönemlerden ödenmemiş sarkan sabit borçlar için acil uyarı şeridi ve hızlı ödeme yönlendirmesi.
  2. **Cari Borç & Alacak Kıyaslama Widget'ı:**
     - **Sekmeler:** `Müşteri Alacakları` ve `Tedarikçi Borçları` geçişi.
     - **Dönem Kıyaslama Seçicisi:** "Geçen Ay Sonu" veya "Son 30 Gün" eşiklerine göre anlık geriye dönük hesaplama.
     - **Mini KPI Strip:** Toplam açık bakiye, geçmiş döneme göre değişim tutarı ve yüzde artış/azalış/ödendi göstergesi.
     - **Dinamik Liste:** Carilerin güncel bakiyesi, önceki dönem bakiyesi, fark tutarı, yüzdesi ve toplam içindeki pay çubuğu (progress bar), isimle canlı arama.
- **Alt:** Açılır 8 özet kartı (Banka, Kasa, Müşteri, Stok/Depo, Kredi Kartı, Tedarikçi, Ticari Gider; Yönetici için ayrıca Şahsi Gider).
- **Alt Alanın Altı (Tam Genişlik):**
  - **Son İşlem Akışı:** Tüm modüllerden son işlemlerin (Müşteri, Tedarikçi, Gider, Teknik Servis) genişletilmiş detay tablosu; modül filtre hapları (`Tümü`, `Müşteri`, `Tedarikçi`, `Gider`, `Servis`), canlı metin/tutar araması ve renkli işlem türü rozetleri.
- **Rol ve Şirket Bazlı İzolasyon (Multi-Tenant Koruma):**
  - Kısıtlı personel (`allowed_companies` tanımlı kullanıcı, örn. İbrahim Evgilli / Bilgisayar Hastanesi) oturum açtığında:
    - Üst şirket seçici dropdown gizlenir; yerine "🏢 [Şirket Adı] 🔒 Kilitli" rozeti gelir. Filtre personelin şirketine zorunlu kilitlenir.
    - P&L Grafiği, Ciro, SMM, Ticari Gider ve Net Kâr yalnızca personelin şirket hareketlerini (`isMatch`) baz alır.
    - Müşteri Alacakları ve Tedarikçi Borçları: Diğer şirketlerle olan bakiyeler izole edilir; yalnız personelin şirketiyle yapılan `customer_transactions` ve `supplier_transactions` bakiyesi toplanır ve kıyaslanır.
    - Kasa, Banka, Kredi Kartı ve Depo kartlarında yalnızca yetkili şirketin varlıkları listelenir.
    - Şahsi Giderler kartı admin olmayan personele tamamen gizlenir.
- Yan etki yok (salt okunur). 14 tabloyu çeker ve oturum yetkilerine göre süzerek hesaplar.

### 7.2 Mağaza Satış (POS) `/retail`
- Tarih gezgini (◀ ▶ / takvim). Her gün ayrı Z-raporu.
- 6 satış kategorisi kutusu × 7 satır (otomatik genişler): Açıklama/ürün arama, Adet, Nakit, K.Kartı, (gizli) Maliyet.
- Sağ panel: Gider & Masraf kutusu, Günün Notları, Günün Banka Hareketleri.
- Üst şerit: Dünden Devir (salt okunur), Kasa (hesaplanan), Nakit Satış, Kredi Kartı, Toplam Gider, Fotokopi N/K, Ayarlar ⚙, Günü Kaydet.
- **Ayarlar** (`localStorage: ctc_pos_config`): bağlı merkez, satışların düşüleceği depo, nakit kasa, kart cirosu bankası, kartlı gider kredi kartı. Varsayılan olarak "Mağaza" deposu veya ilk aktif depo otomatik seçilir.
- **Ürün Arama & Depodan Seçim**: Açıklama alanına odaklanıldığında veya tıklandığında mağazaya tanımlı depodaki tüm ürünler listelenir; arama kutusuna yazıldıkça Türkçe küçük harf uyumlu olarak filtreleme yapılır. Seçilen ürünün adı, adedi ve döviz kuruna göre hesaplanan TRY maliyeti otomatik doldurulur ve satır stoktan düşüş için 📦 ikonu ile bağlanır. Satış satırının veya açıklamanın üzerine fare ile gelindiğinde (hover) ürünün tam adı ve yanında ürün kodu (`[<SKU>]`) tooltip olarak gösterilir. **Barkod (2026-12-02):** Açıklama alanına barkod rakamları yazılınca liste barkodla da süzülür; el okuyucu barkodu okutup Enter gönderdiğinde mağaza deposunda tam eşleşen ürün satıra bağlanır, eşleşme yoksa uyarı verilir. Hızlı İade ürün araması da barkodla çalışır.
- **Satış fiyatı ipucu (2026-12-23, `lib/retail-price-hint.ts`)**: Ürün listesinde `Satış: X ₺` (`stocks.retail_price`) yazar, fiyat girilmemişse "Fiyat yok"; KDV hariç maliyet yalnız maliyet sütunu açıkken etiketli görünür. Stok bağlı satırda nakit ve kart boşken ikisinin de placeholder'ında `retail_price × adet` soluk görünür; fiyat, açıklama ve tutar kutularının üzerine gelince de yazar. Nakit + kart toplamı bundan %20'den fazla saparsa tutar turuncu olur; kaydı engellemez. Uyarı yalnız bugünün satışlarında çalışır (eski günler güncel fiyatla kıyaslanmaz) ve servis satırlarında kapalıdır (işçilik eklenir). İpucu kayda, kasaya, kâra veya stoğa girmez.
- **Hızlı İade Al (Müşteri Satış İadesi & Kesinti)**: Üst şeritteki `[ ↩ İade Al ]` butonu ile açılır. Müşterinin önceden (nakit veya kredi kartıyla) satın aldığı bir ürünü iade getirmesi senaryosunda kullanılır:
  - *Stoklu Ürün Girişi:* Depodan ürün ve iade adedi seçildiğinde `stock_transactions`'a anında `tx_type = 'in'` hareketi eklenir (`Müşteri Ürün İadesi (POS-<tarih>): ...`) ve `recalculateAbsoluteStock` ile depodaki adet artırılır.
  - *Stoksuz / Serbest Kalem:* Ürün depoda kayıtlı değilse veya hizmet iadesi ise serbest açıklama ile kaydedilir (stok etkilenmez).
  - *Kesinti & Komisyon Hesabı:* Orijinal satış tutarı ve müşteriye iade edilecek tutar girildiğinde aradaki fark mağaza komisyon/kesinti kazancı (`+₺`) olarak canlı hesaplanır ve rozette gösterilir.
  - *Finansal Çıkış:* İade nakit yapıldıysa bugünün `Gider & Masraf` satırına nakit gider olarak eklenir (`stock_id = null`), gün içi hesaplanan kasayı anında düşürür ve gün sonu kapanışında `POS-Z-CASH-OUT` ile kasadan çıkar. Kredi kartı masrafı veya banka hesabı seçildiyse ilgili kanala yansıtılır.
- **Harici Gider & Cari Nakit Tahsilat Senkronizasyonu**: Genel Giderler modülünden (veya Sabit Gider Şablonları / Hızlı Ödeme'den) girilen ödemeler mağaza kasasından yapılmışsa veya mağaza merkezine aitse otomatik olarak POS "Gider & Masraf" listesine `[Genel Gider]` rozetiyle yansıtılır. Kapsam (2026-11-24): (a) bağlı mağaza kasasından yapılan tüm nakit çıkışları; (b) sabit/tekrarlayan gider şablonları; (c) mağaza merkezine (veya ortak, `company_id = NULL`) ait **tek seferlik** giderlerden kredi kartı veya bankadan ödenenler. Kartlı harici gider yalnız `K.KARTI` sütununa yazılır, kasa formülünü etkilemez ve gün sonunda `Kartlı Giderler` kaydından düşülür (karta ikinci kez işlenmez); bankadan ödenen giderin tutarı nakit/kart sütunlarına yazılmaz (kasa ve kart toplamını bozmasın diye); iki sütunun yerinde banka ikonlu, salt okunur mavi bir tutar hücresiyle gösterilir (2026-12-15'e kadar açıklama sonundaki `[Banka: …]` notundaydı, uzun açıklamada kesilip görünmüyordu). Harici gider satırının tutarı ve ödeme türü (nakit / kart / banka hücresi) her açılışta (DB ve taslak yükleme) **canlı gider kaydından** yeniden üretilir (`app/retail/externalExpenseCells.ts`); kayıtlı `pos_transactions` satırı eski ödeme türünü taşısa bile (örn. Giderler'de bankadan karta çevrilen ödeme) tutar doğru sütunda görünür. Bu satırların tutar hücreleri salt okunurdur; değişiklik Giderler sayfasından yapılır. `[EXP-]` etiketi korunduğu için P&L, raporlar ve kasa/kart senkronu bu tutarları çift saymaz (2026-12-15). Başka bir kasadan nakit ödenen tek seferlik giderler mağaza kasasını yanlış düşüreceği için alınmaz. Kasadan çıkış (`cash_transactions`) ve gider kaydı (`expense_transactions`) arasındaki çift kayıt (mükerrerlik) `transfer_id`, `expenseTxId`, tutar ve açıklama eşleşmesiyle tekilleştirilir. Yerel (harici olmayan) gider satırları için çöp kutusu ikonu ile tek tıkla silme desteklenir. Müşteri Carileri (`/customers`) üzerinden mağaza nakit kasasına yapılan cari borç tahsilatları (`CUST-`) da günün kasa hesabına (`calculatedKasa`), üst şerit nakit özetine (`Cari:`), Servis kutusu altındaki *Günün Cari / Harici Nakit Tahsilatları* listesine ve ertesi günün `Dünden Devir` (`opening_cash`) bakiyesine otomatik dahil edilir.
- **Kasalar arası virman (2026-12-07):** Kasalar/Bankalar sayfasından mağaza kasasına giren veya çıkan virmanlar (`is_transfer = true`, `transfer_id` `POS-` ile başlamaz) gün sonu kasa hesabına ve ertesi günün devrine dahil edilir; "Günün Banka / Kasa Hareketleri" kutusunda karşı hesabıyla salt okunur `Virman` satırı olarak listelenir. Gider sayılmaz, kârı etkilemez. Örn. mağaza kasasından ortağın şahsi kasasına nakit aktarımı Kasalar → Transfer ile yapılır.
- Taslak: her değişiklik `ctc_pos_draft_<tarih>`'e yazılır; sayfa açılışında taslak varsa "Sistem kapanması algılandı" uyarısı ile geri yüklenir. Mükerrer veya silinmiş harici giderler taslaktan otomatik ayıklanır. Taslak kayıtlı günle aynıysa silinir; karşılaştırma (`lib/pos-draft.ts`, 2026-12-26) elle girilen giderleri ve müşteri iadelerini de kapsar, yalnız harici giderleri atlar. Nakit/kart iadede stok anında, para çıkışı **gün kaydedilince** işlenir; iade sonrası bildirim bunu hatırlatır.
- Yan etkiler: §6.6.

### 7.3 Nakit Kasalar `/cash-registers`
- Sol: kasa listesi (arama), Yeni Kasa. Sağ: seçili kasa başlığı, hareket formu, Virman/Bankaya butonu, hareket tablosu (yürüyen bakiye).
- Kasa oluştur/düzenle: ad, para birimi (**oluşturulduktan sonra kilitli**), merkez, açılış bakiyesi (`Açılış Bakiyesi / Devir` hareketi olarak yönetilir; 0 girilirse silinir).
- Hareket ekle: tarih, merkez, yön, açıklama, tutar (kasa para biriminde).
- Virman: transfer tarihi (`tx_date`), hedef banka veya başka kasa seçimi; farklı para biriminde kur ve hedef tutar alanları çift yönlü hesaplanır. İki bacak aynı `TRF-` id'siyle yazılır.
- Silme: `SUPP-/CUST-/EXP-/POS-` ön ekli hareketler kaynak modülden silinmelidir; ancak kaynak kayıt sistemde silinmişse (yetim kayıt), ekran kullanıcıya "Yetim Hareketi Sil" onayı sunarak kaydın silinmesine ve bakiyenin düzeltilmesine izin verir. `TRF-` silinirse karşı bacak da silinir.
- Düzenleme (2026-12-15, `app/cash-registers/EditCashTxModal.tsx`): her hareket satırında Sil'in yanında Düzenle (`Edit3`) butonu. Elle girilmiş harekette tarih, merkez, yön, açıklama ve tutar değişir, ardından kasa bakiyesi mutlak olarak yeniden hesaplanır. Transferde (`is_transfer` + `TRF-`) tarih ve tutar karşı bacakla (kasa/banka) birlikte güncellenir, yön kilitlidir, açıklama/merkez yalnız bu bacakta değişir; bacaklar farklı para birimi/kurla yazılmışsa tutar değişikliği reddedilir (sil + yeniden gir). `SUPP-/CUST-/EXP-` (kaynağı duruyorsa), `POS-/PARTNER-/LOAN-/SRV-` hareketleri ve açılış bakiyesi burada düzenlenmez; kullanıcı kaynak modüle / kasa düzenleme butonuna yönlendirilir. Her düzenleme `audit_logs`'a eski/yeni hâliyle `UPDATE` düşer.

### 7.4 Banka Hesapları `/bank-accounts`
- **Açılış / Devir Bakiyesi (±) ve KMH / Ek Hesap Limiti (`kmh_limit`) Desteği**:
  - Yeni banka hesabı açarken veya mevcut hesabı düzenlerken pozitif (`+`) veya negatif (`-` / KMH / Ek Hesap) açılış bakiyesi girilebilir (`Açılış Bakiyesi / Devir` açıklamasıyla pozitifse `tx_type = 'in'`, negatifse `tx_type = 'out'` ve mutlak tutar olarak kaydedilir; `0` girilirse mevcut açılış kaydı silinir).
  - Hesap ekleme/düzenleme modalında **Tanımlı Toplam KMH** ve **Kullanılabilir KMH** alanları çift yönlü senkronize çalışır: kullanıcı ister toplam KMH tavanını, ister banka uygulamasında gördüğü kalan kullanılabilir KMH limitini girdiğinde diğer alan mevcut eksi bakiyeye göre otomatik hesaplanır ve `bank_accounts.kmh_limit` kolonuna kaydedilir.
  - KMH tanımlı hesaplarda sol listede, seçili hesap başlığında ve üst özet barında **Kullanılabilir KMH Limiti** ve **Toplam Kullanılabilir (Bakiye + KMH)** tutarları canlı gösterilir.
- **Vadeli / Yatırım Hesabı Desteği**:
  - Hesap açarken veya düzenlerken **Vadesiz / Ticari** veya **Vadeli / Yatırım** hesabı türü seçilebilir.
  - Vadeli yatırım hesapları sol listede ve hesap başlığında özel `📈 Vadeli Yatırım Hesabı` rozetiyle gösterilir.
- **Günlük Faiz / Getiri Ekleme**:
  - Vadeli yatırım hesaplarında hızlı işlem barında `[ 📈 Günlük Faiz Ekle ]` butonu yer alır.
  - Hesapta duran mevcut bakiyeye göre yıllık faiz oranı (%), gün sayısı (1G / 2G / 3G Hafta Sonu) ve stopaj kesintisi oranıyla canlı net getiri hesaplayan akıllı hesaplayıcı içerir.
  - İstenen net getiri tutarı doğrudan manuel de girilebilir; işlem tarihi, açıklama ve ilgili merkez ile `tx_type = 'in'` (Giriş/Gelir) olarak hesaba işlenir, bakiye mutlak olarak güncellenir ve ekstrede `📈 Faiz Geliri` rozetiyle listelenir.
- **Virman / Transfer**: Transfer modalında transfer tarihi seçilebilir (`tx_date`), çıkış tutarı ve döviz kuru/hedef tutar otomatik senkronize edilir. Hedef olarak **Diğer Banka Hesapları**, **Nakit Kasalar** veya **💳 Kredi Kartları (Ekstre Borç Ödemesi)** seçilebilir. Kredi kartı seçildiğinde kartın güncel borcu canlı gösterilir, "BORCU KAPAT" butonu ile borç tutarı otomatik doldurulabilir; transfer kaydedildiğinde bankadan çıkış (`out`), karta ise anında ekstre ödemesi (`card_transactions`, `payment`, `TRF-` id'si) işlenerek kart borcu düşürülür.
- **Banka Hesap Hareketlerini Düzenleme (Edit)**:
  - Tablodaki her işlem satırında yer alan düzenleme butonu (`Edit3`) ile modal açılır; işlem tarihi (`tx_date`), ilgili merkez (`company_id`), banka hesabı (`bank_account_id` - hareketi başka bir banka hesabına taşıma), işlem yönü (giriş/çıkış), açıklama, tutar ve işlem durumu (`completed` / `pending`) güncellenebilir.
  - **Virman / Transfer Düzenleme**: Düzenlenen hareket bir transfer ise, karşı hesaptaki (diğer banka, kasa veya kredi kartı) eşleşen hareketin tarihi, ilgili merkezi ve tutarı da otomatik güncellenir. Çapraz dövizli transferlerde her iki bacağın tutarı oransal/manuel düzenlenebilir.
  - **Mutlak Bakiye Güncellemesi**: Düzenlenen işlem kaydedildiğinde etkilenen tüm hesapların (`recalculateAbsoluteBankBalance` / `recalculateAbsoluteCashBalance` / `recalculateAbsoluteCardDebt`) bakiyeleri anında yeniden hesaplanır.
  - **Harici Modül Uyumluluğu**: Mağaza (POS), Cari veya Gider kaynaklı banka ekstre hareketleri için bilgilendirme şeridiyle birlikte tarih, açıklama ve tutar düzenleme imkanı sunulur. Silme anında kaynak kayıt yoksa yetim kayıt temizliği sunulur. Transfer silindiğinde karşı hesaptaki bacak da silinir (kredi kartı borcu veya kasa/banka bakiyesi geri alınır).
- Provizyon onayı: valör tarihi (varsayılan işlem tarihi + 1 gün), komisyon (0 ≤ k < tutar). Komisyon `POS-Z-CARD-COMM-<tarih>` id'siyle `out` yazılır; idempotent koruma sayesinde aynı provizyon için komisyon eklenmeden önce varsa mevcut `POS-Z-CARD-COMM-<tarih>` kaydı silinir (veya provizyon tekrar `pending` durumuna çekilirse bağlı komisyonu otomatik temizlenir), böylece çift tıklama ya da yeniden onaylama durumlarında mükerrer komisyon kesintisi oluşmaz.

### 7.5 Kredi Kartları `/credit-cards`
- Üst: kart görselleri (1.586 oran, 14 renk teması), Güncel Borç / Limit / Mevcut.
- Alt: seçili kart ekstresi; hareket formu (tarih, merkez, Harcama/Ödeme, açıklama, tutar ₺).
- Kart oluştur/düzenle: ad, limit, ekstre günü, dönem başı devir borcu (`Dönem Başı Devir Borcu` hareketi), renk, merkez.
- Bakiye sütunu her satırda **kartın güncel borcunu** gösterir (yürüyen bakiye değil).
- Gider/tedarikçi modüllerinden gelen `expense` hareketleri (`[SUPP-]`, `[EXP-]`) ve bankadan virmanla ödenen ekstre kayıtları (`[TRF-]`) korunur; virman iptali banka sayfasından yapılmalıdır. Kaynak kayıt sistemde bulunamazsa (yetim kayıt), kart ekstresinden "Yetim Hareketi Sil" onayıyla temizlenebilir ve kart borcu yeniden hesaplanır.

### 7.5.1 Banka Kredileri `/bank-loans`
- **Amaç:** Bankalardan kullanılan taksitli ticari veya bireysel kredilerin borç bakiyesini, takvimsel amortisman planını ve faiz gideri ayrımını yönetmek.
- **Ekran Düzeni:**
  - **Üst Şerit:** Kalan Anapara Borcu, Bu Ayın Taksit Yükü, Ödenen Anapara ve Çekilen Toplam Kredi KPI sayaçları; merkez filtresi ve "Yeni Kredi Ekle" butonu.
  - **Sol Panel:** Kredi kartları listesi (banka adı, kredi adı, kalan anapara, aylık taksit, ödenen/kalan ilerleme çubuğu, sıradaki taksit vadesi).
  - **Sağ Panel:** Seçili kredinin detaylı amortisman / ödeme planı tablosu (Taksit No, Vade Tarihi, Taksit Tutarı, Anapara Payı, Faiz & Gider Payı, Kalan Anapara, Durum, İşlemler).
- **İş Mantığı ve Çapraz Modül Entegrasyonu:**
  - **Taksit Ödeme:** Seçili taksit için "Taksit Öde" yapıldığında; toplam taksit tutarı kadar banka hesabından para çıkışı (`bank_transactions` tablosuna `out`, `LOAN-INST-<loan_id>-<no>`) yapılır; faiz payı ise kâr/zarar doğruluğu için otomatik olarak finansman gideri (`expense_transactions` tablosuna `LOAN-EXP-<loan_id>-<no>`) olarak işlenir. Kredinin kalan anapara borcu ve taksit sayacı güncellenir.
  - **Ödeme İptali:** Taksit ödemesi geri alındığında banka ve faiz gideri kayıtları silinir, banka bakiyesi iade edilir ve taksit tekrar `pending` olur.
  - **Mevcut Devir Kredileri:** Sistem öncesinden devam eden aktif krediler için "Önceden ödenmiş taksit sayısı" girilerek ilk taksitler devir olarak kapatılabilir; bankadan mükerrer para düşmez.
  - **Dashboard:** Kalan toplam kredi anapara borcu, ana sayfadaki **Net Finansal Durum** formülünden (`Banka + Kasa + Müşteri − Tedarikçi − Kart − Kredi`) otomatik düşülür ve alt özet kartlarında listelenir.

### 7.5.2 Borçlar `/debts` (2026-12-14)
- **Amaç:** TopBar'da seçili merkezin (veya tüm merkezlerin) bütün borçlarını tek bir ödeme takviminde göstermek. Salt okunur; ödeme ilgili modülden yapılır (her satırdaki ok ilgili sayfaya gider).
- **Ekran:** KPI şeridi (Gecikmiş, Bu Ay Kalan, Önümüzdeki 30 Gün, Toplam Borç Yükü) → tür filtresi (Tümü / Kredi Taksiti / Kredi Kartı / Sabit Gider) → 12 aylık yığılmış "Aylık Ödeme Yükü" çubukları (tıklanan ay listeyi daraltır; gecikmişler ayrı kırmızı sütun; bir renk dilimine fareyle gelince türlere göre tutar kartı açılır, gelinen dilim vurgulanır — 2026-12-14) → ay ay gruplu zaman çizelgesi (gün, durum rozeti: gecikti / bugün / yarın / X gün kaldı, tutar, döviz ise ≈TL) → sağda Vadesiz Borçlar (tedarikçi, KMH) ve "Nasıl hesaplanır?" notu.
- **Kurallar:** §6.9. Dosyalar: `app/debts/` (`page.tsx`, `useDebtData.ts`, `DebtMonthBars.tsx`, `DebtTimeline.tsx`, `OpenDebtsPanel.tsx`, `debt-ui.ts`).
- **Yetki:** modül anahtarı `debts` (`types/auth.ts`); admin ve finans rolü varsayılanlarında açık. Mevcut finans kullanıcılarına Kullanıcılar ekranından elle verilmelidir. Şirkete kısıtlı kullanıcı (`allowed_companies` dolu, admin değil) yalnız kendi şirketlerinin kalemlerini görür; Ortak ve diğer şirketler gizlenir (2026-12-14, AUDIT C-23).

### 7.6 Stok Yönetimi `/stocks`
- Üst şerit: Sol tarafta çoklu depo seçim sekmeleri (KDV dahil USD/TRY toplamı, depolar arası hızlı geçiş, düzenle/sil) + "Depo Ekle"; sağ tarafta seçili deponun anlık canlı KPI şeridi (Bağlı Sermaye, Çeşit & Stok, Kritik & Tükenen, Ölü/Uyuyan Stok).
- Sol: seçili deponun stok kartları, kategori filtre çipleri, "Yönet" (kategori CRUD), arama, Ürün Ekle.
- Sağ: İki modlu hibrit panel (`[📊 Kategori & Envanter Analizi]` ve `[📦 Ürün Detay & Hareketler]`):
  - **Ürün Seçili Olduğunda:** Hızlı Arama & İşlem (ürün seçince form otomatik dolar), seçili ürün başlığı, hareket formu (tarih, merkez, Giriş/Çıkış, açıklama, miktar, net fiyat, döviz, KDV), hareket tablosu ve üstte "Analize Dön" butonu.
  - **Kategori & Alt Kategori Analiz Panosu:** Ürün seçilmediğinde veya sekme tıklandığında açılır; 4'lü KPI sayaçları (Toplam Sermaye, 💤 Hareketsiz/Uyuyan Stok Sermayesi, ⚠️ Kritik/Tükenen Seviyeler, 🏷️ Çeşitlilik), oransal görsel sermaye dağılım şeridi ve 3 odak sekmesi sunar:
    1. *Sermaye & Dağılım:* Kategori ve alt kategori hiyerarşik matrisi, KDV dahil bağlı sermaye (TRY/USD), sermaye payı (%), kritik ve hareketsiz ürün rozetleri, sol listeyi filtreleme butonları.
    2. *Kritik & Tükenen Seviyeler:* Acil sipariş/tedarik gerektiren tükenen (≤0) ve kritik ürünlerin (kartta `critical_level` varsa `0 < miktar ≤ critical_level`, yoksa varsayılan `0 < miktar ≤ 2`; kural `lib/stock-status.ts` `isStockCritical`) kategori kırılımı, ürün kartına hızlı geçiş.
    3. *Hareketsiz / Ölü Stok:* Seçilebilir gün eşiğine (30/60/90 gün veya hiç çıkış olmayan) göre son hareket ve çıkış tarihlerini inceleyerek atıl yatan sermaye tutarı ve ürünlerin detaylı dökümü.
- Depo silme: "içindeki stok kartları da silinir" (cascade'e bağlı). Kategori silme: stokların `category` alanı `NULL` yapılır.
- Kategori adı değişince aynı depodaki stokların `category` string'i toplu güncellenir.
- **Sürükle-bırak ile kategori taşıma (2026-12-11):** Sol listedeki ürün satırı fareyle tutulup bir kategori veya alt kategorinin bloğuna (başlığına ya da içindeki ürünlerin üzerine) bırakılır (`app/stocks/useStockCategoryDnd.ts`, HTML5 drag & drop; iç içe hedeflerde en içteki kazanır). Kategori başlığına (veya alt başlıksız ürün grubuna) bırakınca `sub_category = NULL`, alt kategori bloğuna bırakınca ikisi birden yazılır; "Kategorisiz" başlığı `category = NULL`, "Diğer / Genel" alt başlığı `sub_category = NULL` demektir. Sürüklenen ürün işaretli seçimin içindeyse tüm seçili ürünler birlikte taşınır. Kapalı kategori başlığında ~0,6 sn bekletince kategori açılır. Yalnız `stocks.category/sub_category` değişir (web alanları ve `web_updated_at` etkilenmez); işlem `audit_logs`'a eski kategorilerle (`module='stock'`) yazılır. Arama, durum/web filtresi ve alt kategori filtresi yokken tanımlı ama ürünü olmayan kategori, alt kategori ve alt gruplar da listede (0 ürün) görünür ve bırakma hedefi olur (2026-12-11); filtre/arama varken yalnız eşleşen ürünlerin grupları gösterilir. Alt grup bloğuna bırakınca üç seviye birden yazılır; kategori veya alt kategoriye bırakınca `sub_sub_category = NULL` olur.
- **Kategori / alt kategori / alt grup taşıma (2026-12-11):** Sol listede kategori, alt kategori veya alt grup başlığı içindeki ürünlerle birlikte sürüklenir (`app/stocks/stockCategoryMove.ts`, `useStockCategoryDnd.ts` → `nodeDragProps`). Kategori bloğuna bırakılan düğüm o kategorinin alt kategorisi, alt kategori başlığına bırakılan düğüm alt grubu olur; sürükleme sırasında listenin üstünde çıkan "ana kategori olsun" alanına bırakılan düğüm ana kategori olur. Altındaki seviyeler birlikte kayar (yol tabanlı yeniden eşleme: `[...hedef, düğüm, ...kalan]`); sonuç 3 seviyeyi aşarsa taşıma reddedilir. Kendi içine/bulunduğu yere bırakma kabul edilmez. Onay diyaloğundan sonra `stocks.category/sub_category/sub_sub_category` güncellenir, `stock_categories` tanımları yeni öneke yeniden adlandırılır; hedefte aynı ad zaten varsa eski tanım silinip içerik birleşir. Tek `audit_logs` kaydı (`module='stock_category'`) eski yolu ve taşınan ürünlerin eski kategorilerini tutar. Çok adımlı yazmadır (tek işlem değil); hata olursa kısmi uygulama uyarısı verilir. "Kategorisiz" ve "Diğer / Genel" sürüklenemez. Taşınan düğüm ve altındakiler yeni konumda da önceki açık/kapalı akordeon durumunu korur (`carryAccordionState`, localStorage).
- **Alt Grup — 3. seviye kategori (2026-12-11):** Hiyerarşi `category > sub_category > sub_sub_category`. Kategori yöneticisinde her alt kategorinin altında alt grup ekle/yeniden adlandır/sil (`app/stocks/SubGroupManager.tsx`); stok kartı formunda alt kategori seçilince "Alt Grup" alanı çıkar (listeden seçilir veya yeni yazılır). Sol listede alt gruplar alt kategori içinde katlanabilir başlık olarak görünür (alt grubu olmayan ürünler önce). Kategori/alt kategori yeniden adlandırılınca `SUB2::` tanımları da güncellenir; silinince tanımlar silinir ve ürünlerde `sub_sub_category = NULL` yapılır. Alt grup silinince ürünler alt kategoride kalır. Arama alt grup adını da tarar. Tedarikçi faturasından açılan yeni stok kartı alt grup atamaz; web kategorileri (`web_category/web_sub_category`) bundan bağımsızdır.
- **Mağaza satış fiyatı ve marka (2026-12-02):** Stok kartı modalında "Mağaza Satış Fiyatı (KDV Dahil)" (`app/components/RetailPriceField.tsx`): ₺ girilir, yanındaki salt okunur $ kutusu `rates.USD` ile anlık çevrilir (USD saklanmaz, kur değiştikçe değişir). "Marka" (`app/components/BrandField.tsx`): tüm depolardaki kartlarda geçen markalar (tr-TR büyük/küçük harf birleştirilmiş) listeden seçilir, "+ Yeni Yaz" ile yeni marka girilir. Seçili stokun başlığında mağaza fiyatı (₺ ve ≈ $) ve marka gösterilir. Alan 2026-12-22'den beri açılış maliyetinin (KDV dahil maliyet satırının) hemen altındadır; aynı gün 02.12.2026 tarihli mağaza sayım listesindeki el yazısı fiyatlar `retail_price`'a aktarıldı. POS `retail_price`'ı tutara yazmaz, yalnızca ipucu olarak gösterir (bkz. Mağaza → Satış fiyatı ipucu). Açılış miktarı ve hareket miktarı kutuları `step="any"`: oklar 1'er artırır, ondalık giriş serbest.
- **Barkod (2026-12-02):** Stok kartı modalında SKU'dan ayrı "Barkod" alanı (`app/components/BarcodeField.tsx`), boş bırakılabilir. Kural `lib/barcode.ts`: boşluk/tire temizlenir, yalnız rakam, 13/12/8 hane, kontrol hanesi doğrulanır. Doğrulama ve tekillik kontrolü **yalnız barkod değiştiyse** çalışır (eski kartlardaki değerler diğer alanların kaydını engellemez). Tekillik: başka kartta veya `retired_barcodes`'ta varsa "Bu barkod şu üründe kullanılıyor: …" / "silinmiş bir ürüne aitti" uyarısıyla kayıt durur. Okuyucunun gönderdiği Enter formu kaydetmez.
  - Arama: stok listesi, Hızlı Arama ve transfer aramasında barkod rakamları eşleşir. Stok listesi aramasında tam barkod okutulup Enter gelince kart açılır (başka depodaysa o depoya geçilir); Hızlı Arama'da Enter tam eşleşen ürünü işlem formuna seçer.
  - Transfer: hedef depoda ürün önce barkodla aranır. Yeni açılan hedef karta barkod **kopyalanmaz** (tekillik).
  - Web: barkod değişikliği `web_updated_at` tetikleyicisi üzerinden siteye yansır (canlı tanım 2026-12-02'de doğrulandı, repo dosyası eşitlendi).
- **F2 Hızlı Stok Kartı Düzenleme:** ERP standartlarına uygun olarak ürün listesinde, hızlı aramada veya analiz tablolarında herhangi bir ürünün üzerindeyken (fare ile üzerine gelindiğinde `hover` veya ürün seçildiğinde) klavyeden **`F2`** tuşuna basıldığında doğrudan o ürünün "Stok Kartını Düzenle" penceresi açılır. Modal açıkken `Escape` tuşu ile kapatılabilir.
- **Rol ve Depo Yetkilendirmesi:** Kasiyer / Satış personeli sol menüden Stok Yönetimi modülüne erişebilir. Personelin yetkili olduğu şirket kısıtlaması (`allowed_companies`) varsa, ekranda **yalnızca o mağazaya ait depolar** listelenir; başka mağaza veya şirketlerin depoları gizlenir. Personel yalnızca kendi mağazasının deposuna yeni stok kartı açabilir ve **Stok Girişi (`tx_type = 'in'`) / Sayım** yapabilir.
- **Çapraz Modül Stok Hareket Koruması & Yetim Temizliği:**
  - Harici modüllerden yansıyan stok hareketleri (`Alım Faturası`, `Satış Faturası`, `Mağaza POS`, `Teknik Servis`) tabloda renkli modül rozetleri ve kilit simgesi (`🔒`) ile gösterilir.
  - Bu hareketlerin stok ekranından doğrudan düzenlenmesi (fiyat/miktar) cari ve bilet tutarlılığını bozmamak için engellenir; kullanıcı ilgili modüle yönlendirilir.
  - Silme anında: Bağlı kaynak fatura/servis fişi sistemde aktifse silme reddedilir ve kaynak modül adı gösterilir. Ancak kaynak fiş/fatura sistemde bulunamazsa (yetim kayıt), ekran kullanıcıya **"Yetim Stok Hareketini Sil"** onayı sunarak kaydın güvenle temizlenmesine ve stok bakiyesi/son alış maliyetinin onarılmasına izin verir.
- **Hareket Tablosunda Gerçekleşen Satış Fiyatları ve Kâr Gösterimi:**
  - Bir ürün seçildiğinde sağ paneldeki hareketler tablosunda çıkış (`tx_type = 'out'`) hareketleri için ilgili kaynak modüllerle (Müşteri Satış Faturası `invoice_lines`, Mağaza POS Z-Raporu `pos_transactions`, Model 3 Depo Transferi ve Teknik Servis fişleri) akıllı çapraz eşleştirme yapılır.
  - Satış hareketlerinde yalnızca stok çıkış maliyeti değil, müşteriye/mağazaya **gerçekte satıldığı birim satış fiyatı**, **satış cirosu**, **alış maliyeti kıyaslaması** ve **yüzde kâr marjı (+%X)** doğrudan gösterilir.
  - Açıklama altında satışın gerçekleştiği kaynak fiş/fatura rozeti (`Satış Kaynağı: ...`) açıkça listelenir.
- **ctcmarket.com E-Ticaret Entegrasyonu & Toplu İşlemler:**
  - `stocks` tablosundaki e-ticaret alanları (`web_visible`, `web_category`, `web_sub_category`, `web_price`, `web_currency`, `web_updated_at`) ERP üzerinden yönetilir.
  - `web_categories` tablosu ERP tarafından salt okunur (read-only) kullanılır; ana kategoriler (`parent_slug IS NULL`) ve alt kategoriler dinamik hiyerarşiyle sunulur.
  - Ürün Ekle/Düzenle modalında "ctcmarket.com Web Ayarları" kartı: Web'de Göster toggle switch, Web Ana & Alt Kategori seçimi, KDV dahil Web Satış Fiyatı ve ERP alış maliyetiyle canlı kâr marjı kıyaslaması.
  - Validasyon: `web_visible = true` yapıldığında `web_price > 0` ve `web_category` seçilmesi zorunludur.
  - Filtreleme: Stok listesi üstünde hızlı e-ticaret filtreleri (Hepsi, Yayında, Gizli, Kategorisi Eksik, Fiyatı Eksik).
  - Toplu İşlemler (Batch Operations): Çoklu seçim checkbox'ları ile seçilen ürünlerde tek tıkla toplu web yayınına alma / gizleme, toplu web kategori atama modalı ve ERP alış maliyeti üzerine hedef kâr marjı ekleyerek toplu web fiyatı hesaplama modalı.
  - Veritabanı Trigger'ı: `supabase/stocks_web_updated_at_trigger.sql` dosyası ile `stocks` tablosunda web kolonları, `name`, `sku`, `quantity` veya `barcode` değiştikçe `web_updated_at` kolonu otomatik güncellenir.
- **Depolar Arası Ürün Transferi & Fiyatlandırma / Kâr Dağıtımı (Model 3):**
  - Depo çubuğunda `⇄ Transfer Yap` butonu ve ürün detay panelinde `⇄ Transfer` hızlı aksiyon butonu ile açılır.
  - Kaynak ve hedef depo seçimi, aktarılacak ürün seçimi, transfer miktarı ve transfer tarihi girilir.
  - **Fiyatlandırma & Kâr Marjı:** Transfer birim fiyatı varsayılan olarak kaynak depodaki birim maliyetle doldurulur ve serbestçe düzenlenebilir (örn. şubeye kârlı veya indirimli çıkış).
  - Canlı kâr marjı rozeti birim fiyat farkını ve kâr oranını hesaplar.
  - **Model 3 Kâr Kaydı:** `"Fiyat farkını kaynak merkeze kâr / iç satış hasılatı olarak kaydet"` seçeneği işaretlendiğinde, kaynak merkez için transfer kârı ve iç satış hasılatı P&L tablosuna yansıtılır.
  - **İki Taraflı Stok Güncellemesi:**
    - Hedef depoda aynı ürün (SKU veya ad ile) taranır; yoksa hedef depoda otomatik yeni stok kartı açılır.
    - Kaynak depoda `tx_type = 'out'` (kaynak maliyetinden), hedef depoda `tx_type = 'in'` (yeni transfer birim fiyatından) hareket kaydedilir. Her iki işlem `[TRF-XXXXXX]` etiketiyle çapraz bağlanır.
    - Her iki depodaki stok kartlarında `recalculateAbsoluteStock` çalıştırılarak mutlak stok ve son maliyet anında güncellenir.
  - **Çift Taraflı Koruma & Silme:** `[TRF-` etiketli bir hareket silinmek istendiğinde, sistem her iki depodaki transfer bacaklarını (`in` ve `out`) birlikte bularak siler ve her iki depodaki stok miktarlarını eski haline döndürür. Doğrudan düzenleme ise tutarlılık amacıyla kilitlenmiştir (`🔒`).
  - **Dashboard P&L Uyumu:** Standart dahili transferler şirketler arası sahte gider/zarar oluşturmaması için operasyonel maliyetten hariç tutulur; kârlı Model 3 transferlerinde ise kaynak merkeze maliyet ve transfer satış hasılatı tahakkuk ettirilerek net kâr tam olarak yansıtılır.
- **Reçeteli / Montaj Ürünleri & Dinamik Canlı Maliyet (Model C - Hibrit BOM):**
  - **Bileşen & Reçete Yönetimi (BOM - Bill of Materials):**
    - Depodaki ürünlerden (LED panel, trafo, kontrol kartı, alüminyum kasa vb.) birleştirilerek üretilen ürünler (LED kayan yazı tabela, bilgisayar kasası, montajlı hazır setler vb.) için dinamik reçete tanımlanır.
    - Her bileşenin stok kartı referansı (`stock_id`), ürün başına gerekli miktarı (`quantity`) ve birimi tutulur.
    - Stok dışı masraflar (`recipe_additional_cost`): vida, kablo, lehim teli, silikon, montaj işçiliği gibi depoda adetli tutulmayan genel giderler ek masraf olarak reçeteye eklenir.
  - **Dinamik Canlı Maliyet Senkronizasyonu (Otomatik Güncelleme):**
    - Ürün maliyeti: `Σ(Parça Miktarı × Parça Güncel Alış Maliyeti) + Ek Masraflar` formülü ile anlık hesaplanır.
    - Farklı para birimlerindeki parçalar (örn. Trafo $ cinsinden, montaj kablosu ₺ cinsinden) kurlar üzerinden hedef ürünün para birimine otomatik dönüştürülür.
    - Tedarikçi firma fiyat listesini güncellediğinde, alım faturası girildiğinde veya stok kartında bir parçanın birim alış maliyeti değiştirildiğinde; bu parçanın kullanıldığı tüm reçeteli ürünlerin maliyeti (`stocks.unit_price`) hiçbir manuel müdahale gerekmeksizin otomatik olarak yeniden hesaplanır ve veritabanında güncellenir.
  - **Reçete Görüntüleme & Değiştirme:**
    - Ürün detay panelinde "🧩 Reçete Bileşenleri & Dinamik Canlı Maliyet" kartı her zaman görünür. Tüm parçalar, birim maliyetleri, toplam tutarları ve depodaki anlık stok miktarları canlı olarak listelenir.
    - Kullanıcı istediği zaman "✏️ Reçeteyi Düzenle" butonuyla reçeteye yeni parça ekleyebilir, parça çıkarabilir, miktar değiştirebilir veya ek masrafı güncelleyebilir.
  - **Fiziksel Montaj / Üretim (`[ASM-XXXXXX]`):**
    - "🛠️ Montaj / Üretim Yap" butonu ile seçilen ürün için montaj ekranı açılır.
    - Depodaki parçaların stok yeterliliği anlık kontrol edilir (yeterli / yetersiz rozetleri).
    - Montaj tamamlandığında: Kullanılan parçalar depodan otomatik çıkış (`tx_type = 'out'`, `[ASM-XXXXXX] Montaj Çıkışı: ...`), üretilen nihai ürün ise depoya otomatik giriş (`tx_type = 'in'`, `[ASM-XXXXXX] Montaj Girişi: ...`) yapılır.
    - Tüm stokların mutlak bakiyeleri (`recalculateAbsoluteStock`) atomik olarak senkronize edilir.
  - **Montaj İptali & Parça İade Koruması:**
    - `[ASM-XXXXXX]` etiketli bir montaj hareketi silindiğinde sistem montajı algılar; onay sonrasında üretilen ürünü stoktan düşer ve kullanılan tüm parçaları depoya geri iade eder.
  - **Veritabanı Migrasyonu:**
    - `supabase/migration_composite_stock_recipes.sql` dosyası ile `stocks` tablosuna geriye dönük uyumlu `is_composite`, `recipe_components`, `recipe_additional_cost` kolonları eklenir.

### 7.7 Hizmet Yönetimi `/services`
- Kart ızgarası: ad, sahip merkez, net fiyat, KDV, KDV dahil fiyat. Arama, ekle/düzenle/sil.
- Yalnız müşteri detaylı faturasında "Hizmet" satırı olarak kullanılır. Silme, faturada kullanılmışsa DB tarafından reddedilebilir (FK varsa).

### 7.8 Satıcılar (Borç) `/suppliers`
- Sol: tedarikçi listesi (ad/yetkili arama), bakiye "BORCUMUZ". Sağ: kart bilgileri (tel, e-posta, VD/VN, adres), hareket formu, **Detaylı Fatura Gir**, hareket tablosu (TRY yürüyen bakiye, döviz satırlarında kur ve TRY karşılığı).
- Hareket: Borç/Fatura (+) veya Ödeme (−). Ödemede kaynak zorunlu: kasa, banka **veya kredi kartı**. Kaynağa `SUPP-<tx_id>` hareketi yazılır.
- Hareket düzenleme: eski kaynak hareketi silinir, yeni yazılır.
- Tedarikçi silme: Tedarikçi silinmeden önce bağlı tüm ödemelerin karşı bacakları (kasa, banka, kredi kartı) otomatik olarak tersine çevrilerek silinir ve kaynak bakiyeleri mutlak olarak yeniden hesaplanır (yetim kayıt oluşması engellenir).
- Detaylı fatura: §6.4. Açılır ürün arama dropdown'unda stok ürün adının yanında SKU rozeti, depo ve mevcut miktar gösterilir. Arama Türkçe karakter destekli hem ad hem SKU üzerinden yapılır. Stokta olmayan yeni bir ürün girildiğinde tek tıkla yeni stok olarak kaydetme seçeneği, satır bazında `Ürün Kodu (SKU)` alanı ve varsayılan `Stoğa Ekle: Açık` mantığıyla doğrudan depoya yeni stok kartı girişi sağlanır. Depo seçimi ve ürün arama listesi sadece fatura üstünde seçili olan ilgili merkezin/şirketin depoları ile sınırlandırılır (`invoiceWarehouses`). Modal minimum yüksekliği ve genişletilmiş alt boşluğu ile dropdown listesi hiçbir zaman kırpılmaz. Fatura alt toplamında tedarikçinin kuruş yuvarlamaları veya iskontoları için `Yuvarlama / İskonto (±)` alanı yer alır; kalem toplamları ile toplanarak cariye işlenecek nihai tutarı belirler.
- Tedarikçi kartı: açılış bakiyesi + hangi merkeze ait olduğu.
- Abonelik modülü kredi yüklemelerini bu carilere `debt` olarak yazar.

### 7.9 Müşteriler (Alacak) `/customers`
- Tedarikçinin aynası. Tahsilat kaynağı yalnız **kasa veya banka** (kart yok). Kaynağa `CUST-<tx_id>` `in` hareketi yazılır.
- Müşteri silme: Müşteri silinmeden önce bağlı tüm tahsilatların karşı bacakları (kasa, banka) otomatik olarak tersine çevrilerek silinir ve kaynak bakiyeleri mutlak olarak yeniden hesaplanır.
- Detaylı satış faturası: satır türü Ürün/Hizmet; ürün seçimi tıklandığında mevcut stoklu ürünler (`quantity > 0`), depo adı, SKU ve maliyet bilgisiyle listelenir. Her satırda bağımsız **Birim Maliyet** (`costPrice`, stoktan gelir) ve **Birim Satış Fiyatı** (`unitPrice`, cariye borç yazılır) alanları, satır bazında anlık kâr/zarar göstergesi ve fatura altında toplam maliyet, toplam satış ile net kâr/marj özeti bulunur.

### 7.10 Genel Giderler `/expenses`
- Üst: Ticari ve Şahsi gider toplamları (tüm zamanlar).
- Sol: Merkez bazlı dağılım, Sabit Gider Şablonları (CRUD, `REC_TEMPLATE::`, `start_month` takip başlangıç ayı seçimi) ve Gider Kategorileri (`fixed::`, `variable::`).
- Sağ: 
  - **Sabit Gider Takip Şeridi:** Mevcut ayın düzenli kira, aidat, fatura, SGK/BağKur vb. ödeme durumu (`Ödendi`, `Gecikti`, `Bugün`, `X gün kaldı`, `Ay Sonu`); görünüm değiştirici (Yoğun Liste / Kart Izgara); filtreler (`Bu Ay`, `Bekleyenler`, `Ödenenler`, `Geçmişten Kalanlar`). Bir ödemenin kapattığı dönem `lib/expense-months.ts` `getExpensePeriodKey` ile belirlenir: açıklamada ay geçiyorsa ("Kasım 2026" veya `2026-11`) o ay, geçmiyorsa ödeme tarihinin ayı; bir ödeme yalnız tek ayı kapatır (2026-12-05; ana ekrandaki vade kartı da aynı kuralı kullanır, 2026-12-06). Geçmiş ay kontrolü son 3 ayı tarar.
  - **Geçmiş Dönem Ödenmemiş Sabit Giderler (Backlog):** Önceki aylarda ödenmemiş kalan şablonların tespiti (`pastUnpaidList`), acil uyarı şeridi, geçmiş aya özel otomatik açıklamalı Hızlı Ödeme desteği ve 0 TL / faturasız gelen aylar için şablonu silmeden yalnızca o dönemi takipten çıkarma (**Bu Ayki Tekrarı Sil** - `skipped_months`). Silinen aylar şablon düzenleme modalından görüntülenebilir ve istendiğinde tek tıkla geri alınabilir.
  - **Manuel Gider Formu & Tablosu:** Tarih, merkez **zorunlu**, kategori, ödeme kaynağı kasa/banka/kart, açıklama, döviz, kur, tutar, arama ve tablo listesi.
- Gider ekle / düzenle / sil: `expense_transactions` + kaynağa `EXP-<tx_id>` hareketi (kartta `expense`, diğerlerinde `out`). Yönetici (`!isRestricted`) şirket gideri girerken şahsi/ortak kredi kartlarını (`[Mahsuplu]`) da ödeme kaynağı olarak seçebilir ve tablodan `[Virmanla →]` ile mahsuplaştırabilir. Mahsup ("Merkeze Virman Bekliyor") yalnız giderin merkezinin kendi kasası veya bankası varsa beklenir (`lib/card-settlement.ts` `needsCardSettlement`, 2026-12-18); kendi hesabı olmayan merkezin (örn. parası şahsi hesaplarda duran CTC Studio) başka kartla ödenen giderleri uyarı ve vade listesine girmez. Merkeze **₺** hesap açılınca uyarılar kendiliğinden geri gelir; yalnız dövizli kasası olan merkez mahsup beklemez (2026-12-24). Tablodaki `Düzenle` (`Edit3`) butonuyla giderin ödeme kaynağı, tarihi, merkezi, kategorisi, açıklaması ve tutarı güncellenebilir (eski ödeme kaynağındaki hareket otomatik iade edilip yeni kaynağa işlenir ve bakiyeler mutlak olarak yeniden hesaplanır). Silme her ikisini geri alır; ayrıca mağaza POS Z-raporuna yansımış bir `pos_transactions` kaydı varsa onu da otomatik temizler. Düzenlemede de bu kopya `lib/pos-expense-sync.ts` `syncPosExpenseCopy` ile eşitlenir (2026-12-15): tarih aynı ve gider mağazada hâlâ görünüyorsa (kart/banka, mağaza kasasından nakit, mağaza merkezi) açıklama, tutar, nakit/kart sütunu ve merkez güncellenir; `[EXP-]` etiketi korunur. Tarih değiştiyse veya gider artık mağazaya ait değilse kopya silinir, yeni günün satırını mağaza ekranı canlı kayıttan üretir. Eşitleme başarısız olursa gider güncellemesi geri alınmaz, kullanıcıya uyarı gösterilir. Mağaza ekranı da taslak ve DB yüklemesinde kasada karşılığı kalmayan silinmiş harici giderleri otomatik ayıklar.

### 7.11 Abonelik / Kredi `/subscriptions`
- Üst: kredi cüzdanı kartları (bakiye adet, tedarikçi, sıradaki maliyet, Yükle), Yeni Cüzdan.
- KPI: Toplam Maliyet, Toplam Ciro, Bekleyen Tahsilat, Net Kâr (filtreye göre, TRY).
- 3 açılır kart: Aktif (>15 gün), Yaklaşan/Biten (≤15 gün), Ödeme Bekleyen.
- Tablo: kullanıcı/referans, merkez, başlangıç/bitiş (varsayılan olarak **yeniden eskiye doğru** sıralı; üst bardaki buton veya sütun başlığıyla tersine çevrilebilir), kalan süre, maliyet & cüzdan, satış fiyatı, tahsilat durumu (Ödendi rozeti altında **ödenen banka/kasa adı** ve **tahsilat tarihi** (`SUB-<id>` bağlantılı) gösterilir; `✓ Ödendi` rozetine tıklanarak tahsilat yeri veya tarihi sonradan da güncellenebilir / ödenmemişlerde **Tahsil Et**), işlemler (**+1 Yıl Uzat**, düzenle, sil).
- Cüzdan düzenlemede açılış lotu (`is_opening`) miktar/maliyeti değiştirilebilir; "hayalet bakiye" için zorla silme uyarısı vardır.
- **🇧🇬 Bulgaristan (€) düğmesi (2026-12-24):** yalnız € satışları listeler, üst toplamları € ve altında ₺ karşılığıyla gösterir; açıkken yeni satış € ile başlar. € aboneliğin tahsilat penceresinde ilk € kasa hazır seçilir. Cüzdan seçilince merkez "Ortak" ise cüzdanın merkezi yazılır. Bulgaristan harcamaları Genel Giderler'de CTC Studio'nun "Bulgaristan" kategorisiyle ve € kasadan girilir. `SUB-` hareketleri kasa ve banka ekranından silinemez; kasa ekranından düzenlenemez.
- Kurallar: §6.5.

### 7.12 Raporlar (P&L / Nakit Akışı / Mizan) `/reports`
- **Sekmeli Modüler Raporlama Mimarisi:**
  - `🏪 Mağaza Kâr & Perakende Satış Analizi` (Detaylı P&L): Perakende Z-Raporu satış hasılatları, ürün alış maliyetleri, kategori kârlılıkları ve Genel Durum ana ekranı P&L kâr mutabakatı.
  - `📊 Finansal Mizan & Nakit Akışı` (Bilanço & Likidite): Nakit akışı, cari alacak/borç dengesi, banka, kasa, kredi kartı ve depo sermaye mizanı.
- **Filtreler:** Merkez seçimi (şirket kısıtlı personeller için otomatik kilitli), dönem hapları (Son 7 Gün / Son 30 Gün / Bu Ay / Geçen Ay / Bu Yıl / Tüm Zamanlar / Özel İki Tarih Aralığı), **Raporu Yazdır** (A4 dikey tek sayfa optimizasyonu, `#printable-report` dışındaki her şey gizlenir, sıfır siyah ekonomik baskı CSS'i).
- **Kapsamlı Analiz Raporu (`components/ComprehensiveAnalysisReportModal.tsx`) gelir kanalları tablosu:** "Nakit" ve "Kart / Banka / Cari" sütunları her satırda toplam ciroyu tamamlar. Teknik Servis satırında ikinci sütun nakit dışındaki tüm fişlerdir (kart + havale `bank` + veresiye); havale veya cari varsa altında `Kart · Havale · Cari` kırılımı gösterilir (2026-11-28).
- **1. Mağaza Kâr & Perakende Satış Analizi Sekmesi:**
  - **Köprü kartı tedarikçi kuralı (2026-12-15):** 2. Teknik Servis kartı `servis geliri − dış servis / fason maliyeti` gösterir; 5. kart `mağaza kasa harcaması + tedarikçi hizmet alımı`dır, `[SUPP-]` tedarikçi ödemeleri gider sayılmaz (§6.7).
  - **Canlı Hesaplama & P&L Mutabakat Köprüsü:** Genel Durum ekranındaki Mağaza Kârı ile Net Ticari Kâr arasındaki bağlantıyı (`Mağaza Kârı + Teknik Servis Geliri − Sabit/Genel Giderler − Yerel Mağaza Masrafları − POS Komisyon Kesintileri = Net Ticari Kâr`) kuran 6 adımlı köprü kartı.
  - **5'li Yönetici KPI Sayaçları:** Perakende Satış Cirosu (Nakit ve Kart kırılımlı), Satışların Maliyeti (COGS - satılan ürünlerin stok/geliş maliyeti), Net Mağaza Kârı (ve % net kâr marjı), Toplam İşlem/Fiş Adedi (ve sepet ortalaması), En Çok Kâr Getiren Kategori (ve kâr tutarı/marjı).
  - **Kategori Bazlı Satış, Maliyet & Kârlılık Tablosu:** Aksesuar, Oyun & Program, DVD & Hariciye, Orijinal Film/Oyun, Diğer Gelirler, Servis Satışları, Fotokopi kategorilerinin işlem adedi, nakit hasılat, kartlı hasılat, toplam ciro, maliyet, net kâr, kâr marjı (%) ve ciro payı (%).
  - **Günlük Z-Raporu Satış & Kâr Kırılımı (Genişletilebilir Accordion):** Her günün toplam cirosu, maliyeti, net kârı ve satır tıklandığında açılan o güne ait münferit kalem satış dökümü (kalem açıklaması, kategori rozeti, nakit/kart, fiyat, maliyet, net kâr, marj).
  - **Tüm Tekil Kalemler Arama & Filtreleme Tablosu:** Dönem içindeki tüm münferit perakende satış kalemlerinin açıklamaya ve kategoriye göre anlık aranabilmesi ve tekil kârlılıklarının incelenmesi.
- **2. Finansal Mizan & Nakit Akışı Sekmesi:**
  - **Yönetici Özet KPI Kartları:** Toplam Nakit Girişi, Toplam Çıkış & Masraf, Net Nakit Akışı, Günlük Ortalama Hacim, En Yüksek Girişli Zirve Gün.
  - **Cari Mutabakat & Açık Bakiye Dengesi Kartları:** Müşteri Alacakları (Açık bakiye, dönem satış/tahsilat), Tedarikçi Borçları (Açık borç, dönem alış/ödeme), Net Cari Denge (Alacak − Borç).
  - **Günlük İnteraktif Trend Grafiği (Saf SVG):** Seçilen aralıktaki her gün için Yeşil (Giriş) ve Kırmızı (Çıkış) çubukları; Net Nakit Akış eğrisi; canlı hover popover ve tıklanabilir gün drill-down seçimi (varsayılan olarak baskıda gizlidir, üst bardaki "Grafikleri Yazdır" kutusuyla açılabilir).
  - **Kategori & Kanal Analizleri:** Masraf kategorileri dağılımı (yüzdeli barlar) ve Mağaza (POS) Nakit vs. Kredi Kartı satış hasılat oranı.
  - **Günlük İşlem Detay Dökümü (Drill-Down):** Tıklanan güne veya tüm döneme ait tüm fatura, tahsilat, masraf, kasa ve banka hareketlerinin kronolojik listesi ve anlık araması (baskıda gizli).
  - **Bölüm 1 (İşlem Gören Kaynakların Dağılımı):** Ekranda Gider, Tedarikçi Ödemesi, Müşteri Tahsilatı için 3'lü renkli kartlar; baskıda ise dikey alanı koruyan 4 satırlık kompakt mizan matrisi (`Gider/Tedarikçi/Müşteri × Kasa/Banka/Kart/Toplam`).
  - **Maksimum Ekonomik Tek Sayfa A4 Baskı Düzeni:**
    - `@page { size: A4 portrait; margin: 4mm 5mm; }`
    - Baskıda 6'lı üst KPI/Cari strip tek satırda toplanır.
    - Finansal mizan tabloları **dengeli 2 sütunlu ızgara** halinde dizilir (`print:grid print:grid-cols-2 print:gap-2`):
      - **Sol Sütun:** 1. Kaynak Dağılımı Matrisi, 2. Nakit Kasalar, 3. Banka Hesapları, 4. Kredi Kartları, 7. Depo ve Sermaye Durumu (yükseklik dengelemesi için sol sütunda).
      - **Sağ Sütun:** 5. Müşteriler (Alacaklarımız) Mizanı, 6. Tedarikçiler (Borçlarımız) Mizanı.
    - Kompakt yazı boyutu (`6.8px`–`7px`) ve hücre dolguları (`1.2px 2.5px`) ile kesilme veya taşma olmadan tek A4 sayfasına sığar.



### 7.13 Şirketler / Merkezler `/companies`
- İki sütun: Ticari Şirketler & Departmanlar, Şahsi / Ev Masraf Merkezleri. Ekle/düzenle/sil (radyo ile tür seçimi).
- Silme, bağlı kayıt varsa DB hatasıyla reddedilir (FK'ya bağlı).

### 7.14 İşlem Geçmişi (Log) `/activity`
- Son 200 `audit_logs` kaydı; açıklama/modül araması; çoklu modül filtresi.
- Her satırda **Geri Al** butonu → yalnızca `action='ROLLBACK'` etiketli **yeni bir log satırı ekler**; kayıtları **geri almaz** (bkz. §10 KRİTİK-2).
- Modül filtresi seçenekleri (`cash, bank, customer, supplier, stock, subscription, expense`) gerçek `module` değerleriyle **tam eşleşme** arar; `cash_tx`, `bank_tx`, `customer_tx` gibi kayıtlar filtrelenince görünmez.

### 7.15 Ortak Kabuk: Sidebar ve TopBar
- Sidebar: menü listesi `Sidebar.tsx › allMenuItems` (Borçlar `/debts` 2026-12-14 eklendi) + altta "İşlem Geçmişi (Log)". Daralt/genişlet (state, kalıcı değil). `print:hidden`.
- TopBar: rota → başlık eşlemesi (`/activity` için eşleme yok, varsayılan başlık çıkar), tarih, USD/EUR (saatlik yenileme), Bildirim Merkezi (yalnız `critical_level` girilmiş stok kartlarında `miktar ≤ critical_level` → "Kritik Stok"/"Stok Tükendi"; kredi kartı borcu limitin %85'ini aşınca ve hesap kesimine ±2 gün kala uyarı; ödenmemiş abonelikler = "Kritik", 15 gün içinde bitenler = "Uyarı"; her rota değişiminde yenilenir), dinamik profil ve çıkış menüsü.

### 7.16 Teknik Servis & Cihaz Takip `/technical-service`
- **Amaç:** Cihaz kabul (laptop, PC, telefon vb.), arıza teşhisi, aşama takibi, parça & işçilik maliyeti hesaplama, kabul fişi basımı ve teslimat/tahsilat yönetimi.
- **Ekran Düzeni:**
  - Üstte 7 KPI metrik kartı: Sırada Bekleyen, İncelemede, Onay Bekleyen, Parça Bekleyen, Teslime Hazır, Toplam Teslim Edilen, Bu Ayki Servis Cirosu.
  - Arama (fiş no, müşteri, telefon, marka/model, seri no) ve Aşama filtre çipleri.
  - Görünüm Değiştirici: **Kanban Pano (6 aşamalı sütunlar)** veya **Detaylı Liste Tablosu**.
- **İşlemler:**
  - **Yeni Cihaz Kabul:** Müşteri seçimi veya anında yeni müşteri açma, cihaz türü, marka/model, seri no, kilit açma şifresi, teslim alınan aksesuarlar, hasar notu, arıza şikayeti ve ön tahmin.
  - **Müşteriye Verilen Sabit Toplam Fiyat & Otomatik İşçilik Dengeleme:** "Tamir Ücreti Belirleme" kutusuna müşteriye verilen hepsi dahil toplam fiyat girilir (örn: 750 ₺). Yedek parça ve fason onarım (dış servis) maliyetleri bu tutarın içindedir; sistem kalan tutarı otomatik olarak net işçilik (`Cihaz Onarım & Servis Bedeli`) olarak hesaplar (`Netİşçilik = Toplam - Parçalar - DışServis - DiğerHizmetler`). Parça eklendikçe/çıkarıldıkça veya fason maliyeti değiştikçe genel toplam bozulmadan işçilik tutarı canlı dengelenir.
  - **Depodan Hızlı & Filtrelenebilir Yedek Parça Arama:** Yüzlerce ürün arasından seçim yapmayı kolaylaştırmak için anlık isim, model, SKU ve kategori aramalı akıllı combobox; stok adedi rozeti (`📦 X Adet` veya `Tükendi`) ve dövizden TRY çevrimli birim fiyat ile tek tıkla parça seçimi.
  - **Esnek Teslimat & Tahsilat Tarihi:** Cihaz teslim edilirken veya daha önce teslim edilmiş bir cihaz sisteme girilirken `Teslim Tarihi` serbestçe seçilebilir (örn: dün). Seçilen tarih hem `technical_service_tickets.delivered_at`'e hem de oluşturulan/güncellenen `cash_transactions`, `bank_transactions`, `customer_transactions` ve `stock_transactions` kayıtlarına `tx_date` olarak işlenir; böylece geçmişte teslim edilen cihazlar bugünün değil ilgili günün Mağaza (POS) ekranında gösterilir.
  - **Teslimat & Tahsilat:** Cihaz `delivered` durumuna çekilirken nakit kasaya (`cash_transactions`) tahsilat yazma, kredi kartı/POS ile tahsilatı günün mağaza POS provizyonuna (`POS-Z-CARD-IN-<tarih>`, `pending`, gün sonu tek komisyon) ekleme, **Havale / EFT** ile tahsilatı seçilen bankaya doğrudan onaylı giriş (`SRV-BANK-<ticket_no>`, komisyonsuz, bakiyeye hemen girer; mağaza kasası ve kart toplamına karışmaz) olarak yazma veya müşteri carisine (`customer_transactions`) borç kaydetme; kullanılan parçaların depodan otomatik düşülmesi (`stock_transactions (out)`). `Ücretsiz / Garanti Kapsamı (0 ₺)` (`payment_method = 'free'`) seçildiğinde müşteriden tahsil edilen ciro (`total_cost`) `0,00 ₺` olarak kaydedilir (Mağaza Z-Raporu ve P&L cirosuna eklenmez), ancak kullanılan yedek parçalar `parts_cost` ve `stock_transactions (out)` üzerinden stoktan düşülerek SMM maliyetine işlenir.
  - **Yazdırma & WhatsApp:** 80mm termal ve A4/A5 kurumsal cihaz kabul fişi baskısı (`window.print`); tek tıkla müşterinin telefonuna durum güncelleme WhatsApp mesajı iletme.
- **Yetki & İzolasyon:** Kasiyer (İbrahim Bey) ve Ön Muhasebe rollerine açıktır. Personelin bağlı olduğu şirket kısıtlaması varsa yalnızca o şubenin cihazlarını görür.

---

## 8. Modüller Arası Veri Akışları

```
                 ┌──────────────┐  kredi yükle (debt)  ┌────────────┐
                 │ subscriptions├─────────────────────►│ suppliers  │
                 └──────┬───────┘                      └─────┬──────┘
          tahsilat (in) │                    ödeme (SUPP-)   │ fatura satırı (in)
                        ▼                                    ▼
┌──────────┐  EXP-  ┌──────────────┐  CUST- ┌───────────┐  ┌────────┐
│ expenses ├───────►│ cash / bank  │◄───────┤ customers ├─►│ stocks │ (out)
└────┬─────┘        │ transactions │        └───────────┘  └───▲────┘
     │ EXP-(card)   └──────▲───────┘                           │ out (Z-raporu)
     ▼                     │ POS-Z-*, POS-TRF-*                │
┌──────────────────┐       │                             ┌─────┴─────┐
│ card_transactions│◄──────┼── SUPP-(card) ── suppliers  │  retail   │
└──────────────────┘       │                             │   (POS)   │
┌────────────────────────┐ │                             └─────┬─────┘
│credit_card_transactions│◄┼───────────────────────────────────┘ kartlı gider (⚠ farklı tablo)
└────────────────────────┘ │
                           └── retail (POS) nakit/kart ciro, transferler
```

**Tek yönlü yansıma kuralı:** Kaynak modül (gider, cari, POS, abonelik) hedef hesaba hareket yazar ve siler; hedef ekran (kasa, banka) bu hareketleri **salt okunur** gösterir. İstisna: kredi kartı ekranı ön ek kontrolü yapmaz.

---

## 9. Ortak UI Bileşenleri ve Kodlama Kalıpları

### 9.1 Tasarım Sistemi (koda gömülü)
- Arka plan katmanları: `#070b14` (body) → `#0a0f1d` (sidebar/başlıklar) → `#0d1322` (kartlar) → `#0f172a` (modallar).
- Kenarlık: `border-slate-800/80`; vurgu renkleri modül başına: indigo (banka/genel), emerald (kasa), rose (gider/kart), amber (tedarikçi), blue (müşteri), teal (stok), cyan (hizmet), pink (abonelik), purple (POS).
- Tipografi: 9–12 px yoğun bilgi; para `font-mono`; `formatMoney()` → `{integerPart, decimalPart, symbol, formatted}` (`tr-TR`, `1.234,56₺`).
- Animasyon: her sayfada `<style jsx global>` ile tanımlanan `fadeInUp / fadeInDown / fadeSlideRight` keyframe'leri + Tailwind `animate-in` sınıfları. (`custom-scrollbar` sınıfı hiçbir yerde tanımlı değildir.)

### 9.2 Tekrarlayan Kalıplar
- **Onay modalı:** `confirmDialog` state'i `{isOpen, title, message, confirmText, cancelText, isDanger, onConfirm}`; tarayıcı `confirm()` kullanılmaz.
- **Toaster:** her sayfa kendi `<Toaster>` render eder (TopBar çakışmasını önlemek için sabit `bottom-right` pozisyonunda ve `containerStyle={{ zIndex: 99999999 }}` ile render edilir).
- **Merkez seçici:** `<select>` içinde `common` + iki `optgroup` (Ticari / Şahsi).
- **Ödeme kaynağı değeri:** `"cash|<id>"`, `"bank|<id>"`, `"card|<id>"` string'i `split('|')` ile ayrıştırılır.
- **Tarih:** `getLocalTodayISO()` yerel tarih (`YYYY-MM-DD`), `formatDateTR()` → `GG.AA.YYYY`. POS ve abonelik bazı yerlerde `toISOString().split('T')[0]` (UTC) kullanır — gece yarısı civarı gün kayması riski.
- **Yürüyen bakiye:** hareketler tarih desc sıralı gelir; güncel bakiyeden geriye doğru satır bakiyesi hesaplanır.

### 9.3 Veri Çekme
- Her ekran `useEffect(() => {...}, [])` ile paralel değil **ardışık** `await` zinciriyle yükler; ilk seçili kayıt otomatik seçilir (`data[0].id`).
- Her yazma sonrası ilgili `fetch*()` fonksiyonları tekrar çağrılır (optimistic update yok).

---

## 10. Bilinen Sorunlar ve Teknik Borç

### KRİTİK

**KRİTİK-1 — POS kartlı giderler yanlış tabloya yazılıyor ve kart borcunu siliyor.**
`retail/page.tsx` kartlı gider ekstresini `credit_card_transactions` tablosuna `credit_card_id` kolonuyla yazar; diğer tüm modüller `card_transactions` / `card_id` kullanır. Ardından yalnızca `credit_card_transactions` toplamını `credit_cards.current_debt` alanına yazar. Sonuç: POS'ta kartlı gider girilip gün kaydedildiğinde, (a) tablo yoksa insert sessizce başarısız olur, (b) tablo varsa o kartın `card_transactions`'tan gelen gerçek borcu **sıfırlanıp yalnız POS giderine eşitlenir**; kredi kartı ekranındaki bir sonraki işlem ise POS giderini görmeden borcu tekrar üzerine yazar. İki tablo birbirini ezer.

**KRİTİK-2 — "Geri Al (Rollback)" hiçbir şeyi geri almaz.**
`activity/page.tsx › executeRollback` sadece `audit_logs`'a `ROLLBACK` satırı ekler ve "hesaplar dengelendi" mesajı gösterir. Veritabanı tetikleyicisi olmadığı sürece kasa/cari/stok değişmez. UI metni yanıltıcıdır.

**KRİTİK-3 — Kimlik doğrulama ve yetkilendirme yok.**
`anon` anahtar tarayıcıya gömülüdür; RLS politikası repo'da yok. URL'yi bilen herkes tüm finansal veriyi okuyup silebilir.

**KRİTİK-4 — Atomik olmayan çok adımlı yazma.**
Örn. gider ekle → kasa hareketi → bakiye → log: ağ hatası ortada kesilirse gider kaydı var ama kasadan düşmemiş kalır. Hiçbir adım geri alınmaz.

### YÜKSEK

- **Y-1** Kredi kartı ekranı, `EXP-`/`SUPP-` ön ekli hareketleri silmeye izin verir; gider/tedarikçi kaydı ise yerinde kalır → tutarsızlık.
- **Y-2** Varlık silme (kasa, banka, kart, depo, tedarikçi, müşteri) yalnız ana satırı siler; alt hareketlerin temizliği DB cascade'ine bağlı. Cascade yoksa yetim hareket, varsa çapraz modül hareketleri (örn. gider kaydının `EXP-` bacağı) kaybolur ve gider ekranı hâlâ kaynağı gösterir.
- **Y-3** Silinen kasa/banka/kart, `expense_transactions.payment_source_id` gibi alanlarda referans olarak kalır; yeniden "iade" denenince `modifyPaymentSourceBalance` sessizce `return` eder.
- **Y-4** Bank/kasa `recalculate*` fonksiyonları tüm hareketleri çeker; PostgREST varsayılan **1000 satır limiti** aşılırsa bakiye eksik hesaplanır. Dashboard/rapor/liste sorguları 2026-11-24'ten beri `lib/fetch-all.ts` `fetchAllRows` ile sayfalı çekilir (1000'lik sayfalar, `.order('id')` ile kararlı sıra); hesap başı `recalculate*` sorguları hâlâ sayfasız.
- **Y-6** (2026-12-12 düzeltildi) Cari/müşteri sayfasında açık detaylı fatura düzenlemesi, arka plan liste/profil yenilemesiyle sıfırlanıp kaydı **ikinci fatura** olarak ekleyebiliyordu (AUDIT Q-13). Kural: cari seçim efektleri düzenleme sürerken form state'ine dokunmaz; `cancelEditTx` yalnız seçili cari değişince çağrılır.
- **Y-5** Abonelik tahsilatı silinirken hareket **açıklama metniyle** aranır (`limit(1)`, en yeni). Aynı kullanıcı için iki tahsilat varsa yanlış kayıt silinebilir.
- **Y-6** POS `syncForwardBalances` her kayıtta tüm günleri gezer (gün sayısı × 4 sorgu). Bir yıl sonra kayıt süresi ciddi uzar.
- **Y-7** Sabit yedek kur (34.25 / 37.80) güncel değil; API erişilemezse dashboard değerleri fark edilmeden sapar.

### ORTA

- **O-1** `activity` modül filtresi tam eşleşme yapar; `*_tx`, `*_transfer`, `invoice`, `card_tx`, `credit_card`, `warehouse`, `company`, `service` kayıtları hiçbir filtreye düşmez.
- **O-2** TopBar `routeNames` içinde `/activity` yok → başlık "CTC Master Ledger" görünür.
- **O-3** POS `date` alanları `new Date().toISOString()` (UTC) ile üretilir; TR saatiyle 00:00–03:00 arasında bir önceki gün seçilir.
- **O-4** `expense_transactions` için hem `tx_date` hem eski `date` kolonu okunur; şema temizliği gerekiyor.
- **O-5** Rapor tarih aralığı `'-31'` gibi geçersiz gün string'iyle karşılaştırır (string compare çalışır ama kırılgandır).
- **O-6** `stocks.unit_price` her girişte son fiyatla **ezilir**; ortalama maliyet yoktur, KDV dahil değerleme raporları dalgalanır.
- **O-7** Cüzdan `unit_cost`, lot para birimi cüzdanla farklıysa `handleLoadCredit` içinde `exRate` ile, `handleSaveWallet` içinde `exRate || 1` ile hesaplanır; küçük tutarsızlık.
- **O-8** `expenses` formunda `txCompanyId === 'common'` kontrolü var ama seçenek yok; ortak gider girilemez (Dashboard "Ortak" filtresinde gider her zaman boş).
- **O-9** `<style jsx global>` styled-jsx sözdizimi; App Router'da düz `<style>` olarak basılır, `jsx`/`global` boolean attribute uyarıları üretir. 12 sayfada tekrar eden aynı keyframe'ler `globals.css`'e taşınmalı.
- **O-10** `custom-scrollbar` sınıfı tanımsız (görsel etkisi yok, ölü sınıf).
- **O-11** `TopBarRates.tsx` ve `framer-motion` kullanılmıyor; `public/*.svg` şablon artığı.
- **O-12** `README.md` create-next-app şablonu; proje bilgisi içermiyor.

### DÜŞÜK / İYİLEŞTİRME

- Tüm sayfalar `'use client'`; ilk yükte boş ekran + N ardışık istek. Server Component + tek RPC/SQL view ile hız kazanılabilir.
- Tip güvenliği zayıf: `any` yaygın, `invoice_lines` şeması TS ile bağlı değil, Supabase tip üretimi (`supabase gen types`) kullanılmıyor.
- Test yok (unit/e2e), CI yok, lint dışında kalite kapısı yok.
- Erişilebilirlik: 8–10 px yazı, ikon butonlarda `aria-label` yok.

---

## 11. Geliştirme Kılavuzu

### 11.1 Yeni Bir Hareket Türü Eklerken Kontrol Listesi
1. Hareketi ilgili `*_transactions` tablosuna yaz; çapraz modülse hedef tabloya `transfer_id` ön ekiyle ikinci hareketi yaz.
2. Etkilenen her varlık için ilgili `recalculateAbsolute*` fonksiyonunu çağır (bakiye asla elle `+=` yapılmaz).
3. `logActivity(module, action, description, recordId, amount, currency, oldData, newData, companyId)` çağır. `module` adını `activity/page.tsx › MODULE_OPTIONS` ile uyumlu seç.
4. Silme yolunu da yaz: kaynak hareket + `transfer_id` ile hedef hareketler + yeniden hesaplama + log.
5. Kasa/banka ekranlarındaki ön ek etiketleme ve silme koruması listesine yeni ön eki ekle.
6. Dashboard/rapor hesaplarına dahil edilmesi gerekiyorsa `page.tsx` ve `reports/page.tsx` toplamlarını güncelle (çift sayım kontrolü).

### 11.2 Yeni Modül/Sayfa Eklerken
- `app/<route>/page.tsx` oluştur, `'use client'`.
- `Sidebar.tsx › menuItems` ve `TopBar.tsx › routeNames` listelerine ekle.
- Sayfa iskeleti: üst bilgi kartı → içerik → `confirmDialog` modalı → form modalları → keyframe stili. (Uzun vadede ortak bileşene çıkarılması önerilir.)

### 11.3 Veritabanı Değişikliği
- Repo'da migration yok; Supabase SQL Editor'da yapılan değişiklikler **bu dokümana ve `docs/RUNBOOK.md` › Şema bölümüne** işlenmeli.
- Yeni kolon eklenirken kodun `select('*')` kullandığı yerlere dikkat: fazla kolon zararsız, eksik kolon `undefined` üretir ve toplamlarda `NaN` yayar.

### 11.4 Komutlar
```bash
npm install          # bağımlılıklar
npm run dev          # http://localhost:3000
npm run lint         # eslint
npm run build        # üretim derlemesi (tip hataları burada çıkar)
npm start            # derlenmiş uygulamayı çalıştır
```

---

## 12. Sözlük

| Terim | Anlamı |
|---|---|
| Merkez / Masraf Merkezi | `companies` satırı; ticari şirket veya şahsi/ev birimi |
| Ortak / Bağımsız | `company_id = NULL` |
| Cari | Tedarikçi veya müşteri hesabı |
| Borç / Fatura (+) | Cari bakiyeyi artıran hareket (`debt`) |
| Ödeme / Tahsilat (−) | Cari bakiyeyi azaltan ve bir kasa/banka/kart hareketi üreten hareket (`payment`) |
| Detaylı Fatura | `is_detailed = true`, `invoice_lines` içeren cari hareket |
| Virman | Kasa↔kasa, kasa↔banka, banka↔banka transferi (`TRF-`) |
| Provizyon | POS kart cirosunun bankada `pending` beklemesi |
| Valör | Provizyonun fiilen hesaba geçtiği tarih |
| Z-Raporu | POS'ta bir günün kapanış kaydı |
| Fotokopi N/K | POS'ta nakit/kart fotokopi geliri; %50 sabit maliyetle kaydedilir |
| Kredi Cüzdanı | Tedarikçiden toptan alınan lisans kredilerinin FIFO deposu |
| Lot | Cüzdana tek seferde yüklenen kredi partisi (`fifo_lots[i]`) |
| Mutlak Hesaplama | Bakiyenin tüm hareketlerden yeniden toplanması |
| SMM | Satılan Malın Maliyeti (dashboard "SMM & Direkt Mlyt.") |
| Hayalet Bakiye | Cüzdan `balance` ile `fifo_lots` toplamının uyuşmaması |
