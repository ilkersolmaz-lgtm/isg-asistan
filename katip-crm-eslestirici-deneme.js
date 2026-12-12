/* Katip–CRM Eşleştirici — İSG ajan ekibi, 4. ajan (1. ve 2. aşama)
 * MyBasicCRM (tr3.mybasiccrm.com) içinde yer işaretinden çalışır. API anahtarı ve token kullanmaz.
 * CRM'deki aktif projeleri okur, İSG Katip Otomasyonu eklentisinin indirdiği Excel'lerle tam SGK sicil
 * numarasıyla eşleştirir ve Excel raporu verir.
 * Hiçbir yere YAZMAZ: CRM'de, Katip'te, e-postada hiçbir şeyi değiştirmez. Excel'ler bilgisayardan çıkmaz.
 * T.C. kimlik numarası okunmaz, saklanmaz; yalnız personel raporunda dosyadaki kolon olduğu gibi
 * İlker'in indirdiği Excel'e geçer.
 * Bu dosyada müşteri, sicil ya da kişi verisi yoktur (depo herkese açık).
 */
(() => {
  "use strict";

  // =====================================================================
  // ÇEKİRDEK: tarayıcı olmadan da çalışır (test: node test/katip-crm-eslestirici.test.js)
  // =====================================================================
  const SURUM = "0.25-deneme";
  const SICIL_UZUNLUK = 26;

  // Tedarikçi ili (İlker, 11 Aralık): Naz Teknik bölgesinde komşu il olarak yalnız Tekirdağ'da bazı projelerde tedarikçi OSGB ile
  // çalışılır. Kural (İlker'in sözü): CRM'de hizmet verilen il Tekirdağ ve atanan uzman ya da doktor adı yazıyorsa biz hizmet veririz,
  // proje normal kontrol edilir; uzman ve doktor alanı boş ya da "Kapsam Dışı" ise tedarikçi hizmet verir. Tedarikçi projesinin sicili
  // bizim Katip'imizde yoksa "Atanacak" sayılmaz, Eşleşmedi'de "tedarikçi ili" olarak görünür.
  const TEDARIKCI_ILLER = ["Tekirdağ"];
  // Yedek liste: tedarikçi ilinde doğrudan bizim uzman ve hekimlerimizin gittiği firmalar (İlker, 11 Aralık). CRM'de uzman/doktor adı
  // boş kalmış olsa da bunlar normal kontrol edilir.
  // CRM müşteri adının ya da proje adının içinde geçen parça yazılır; büyük/küçük harf, Türkçe harf, boşluk ve noktalama farkı yok sayılır.
  // Liste değişince yalnız burası düzeltilir.
  const DOGRUDAN_HIZMET = ["Polifarma", "Aroma İlaç", "YMY Uluslar Arası", "Pusula Sac Metal", "Ne-Saç", "Nero Teknik Tekstil", "Doğuş Tekstil"];

  // Tek kural tablosu: yürürlükteki mevzuat (mevzuat.gov.tr'den 11.12.2026'da okundu). Süre kontrolü, atama süzgeci,
  // atanacaklar, DSP uyarısı ve şantiye raporu yalnız bu tabloyu kullanır. Mevzuat değişirse yalnız burası güncellenir.
  const MEVZUAT = {
    surum: "2026-12-11",
    okunma: "11.12.2026",
    kaynak: "mevzuat.gov.tr: İSG Hizmetleri Yönetmeliği md.5 (RG 29.12.2012/28512, son değişiklik RG 4.2.2024/32450); " +
      "İş Güvenliği Uzmanları Yönetmeliği md.12 (RG 30.4.2015/29342 değişikliğiyle); " +
      "İşyeri Hekimi ve Diğer Sağlık Personeli Yönetmeliği md.12, md.14, md.19 (RG 20.7.2013/28713, RG 18.12.2014/29209 değişikliğiyle)",
    // Çalışan başına aylık asgari dakika.
    dakika: { igu: { az: 10, tehlikeli: 20, cok: 40 }, ih: { az: 5, tehlikeli: 10, cok: 15 } },
    // Her bu kadar çalışan için bir tam zamanlı kişi; artan çalışan dakika kuralıyla.
    tamZamanliBlok: { igu: { az: 1000, tehlikeli: 500, cok: 250 }, ih: { az: 2000, tehlikeli: 1000, cok: 750 } },
    tamZamanliDk: 11700,
    // DSP: yalnız çok tehlikeli, 10 ve üzeri çalışan; tam zamanlı işyeri hekimi gereken işyerinde gerekmez (Hekim Yön. md.14/2, md.19/2).
    dsp: { sinif: "cok", esik: 10, kademe: [{ en: 10, dk: 10 }, { en: 50, dk: 15 }, { en: 250, dk: 20 }] }
  };
  const VARSAYILAN_KURALLAR = {
    surum: MEVZUAT.surum,
    kaynak: MEVZUAT.kaynak,
    dakika_calisan_basina_ay: { igu: MEVZUAT.dakika.igu, ih: MEVZUAT.dakika.ih, dsp: { cok: 10 } },
    dsp_calisan_esigi: MEVZUAT.dsp.esik,
    hekim_tam_zamanli_dk: MEVZUAT.tamZamanliDk,
    mevzuat: MEVZUAT,
    notlar: []
  };
  const mevz = K => (K && K.mevzuat) || MEVZUAT;
  function dspBirim(n, M) { let d = 0; for (const x of (M || MEVZUAT).dsp.kademe) if (n >= x.en) d = x.dk; return d; }
  function dspGerekliMi(sinif, n, M) {
    M = M || MEVZUAT;
    return sinif === M.dsp.sinif && n != null && n >= M.dsp.esik && !(n >= M.tamZamanliBlok.ih[sinif]);
  }
  // Asgari görevlendirme: tam zamanlı kişi sayısı + artan çalışan için dakika. null: hesaplanamaz.
  function asgariGorev(rol, sinif, n, M) {
    M = M || MEVZUAT;
    if (n == null || !sinif) return null;
    if (rol === "dsp") {
      if (!dspGerekliMi(sinif, n, M)) return { gerekmez: true, tam: 0, dk: 0, birim: 0 };
      const b = dspBirim(n, M); return { tam: 0, dk: n * b, birim: b };
    }
    const birim = M.dakika[rol] && M.dakika[rol][sinif];
    if (!birim) return null;
    const blok = M.tamZamanliBlok[rol] && M.tamZamanliBlok[rol][sinif];
    const tam = blok ? Math.floor(n / blok) : 0;
    return { tam, dk: (n - tam * (blok || 0)) * birim, birim };
  }
  const MEVZUAT_OZET = "Uzman: çalışan başına ayda az tehlikeli 10, tehlikeli 20, çok tehlikeli 40 dk; her 1000 / 500 / 250 çalışanda bir tam zamanlı uzman. " +
    "Hekim: 5 / 10 / 15 dk; her 2000 / 1000 / 750 çalışanda bir tam zamanlı hekim. " +
    "DSP: yalnız çok tehlikeli sınıfta 10 ve üzeri çalışanda; 10–49 çalışan 10 dk, 50–249 çalışan 15 dk, 250 ve üzeri 20 dk; tam zamanlı hekim gereken işyerinde gerekmez.";

  const normHam = s => String(s == null ? "" : s).toLocaleLowerCase("tr").replace(/ı/g, "i").replace(/ğ/g, "g").replace(/ü/g, "u")
    .replace(/ş/g, "s").replace(/ö/g, "o").replace(/ç/g, "c").replace(/i̇/g, "i").normalize("NFD").replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, " ").replace(/\s+/g, " ").trim();
  // Büyük listelerde (1600+ proje) aynı metin defalarca normalleşir; sonuç saklanır (rapor süresi ~10 kat kısalır).
  const NORM_ON = new Map();
  // T.C. kimlik no raporlarda yalnız maskeli görünür (İlker, 11 Aralık 22:41: "Maskeli olarak görünebilir sadece"): 123******90.
  const tcMaske = v => { if (/^\d{3}\*{6}\d{2}$/.test(String(v || "").trim())) return String(v).trim(); const d = String(v == null ? "" : v).replace(/\D/g, ""); return d.length === 11 ? d.slice(0, 3) + "******" + d.slice(-2) : ""; };
  const norm = s => { const k = s == null ? "" : String(s); let v = NORM_ON.get(k); if (v === undefined) { v = normHam(k); if (NORM_ON.size > 200000) NORM_ON.clear(); NORM_ON.set(k, v); } return v; };
  const ROLLER = ["igu", "ih", "dsp"];
  const ROL_AD = { igu: "Uzman", ih: "Hekim", dsp: "DSP" };

  // Tam sicil: yalnız boşluk, nokta, tire gibi ayraçlar atılır. Hane bölünmez, hane eklenmez.
  function sicilOku(v) {
    const ham = v == null ? "" : String(v).trim();
    const out = { ham, sicil: ham.replace(/[\s.\-\/_]/g, ""), sorun: "" };
    if (!ham) { out.sorun = "sicil boş"; out.sicil = ""; return out; }
    if (typeof v === "number" || /e\+?\d/i.test(ham)) { out.sorun = "Excel sicili sayı olarak saklamış, haneler kaybolmuş olabilir"; return out; }
    if (/\D/.test(out.sicil)) { out.sorun = "sicilde rakam dışı karakter var"; return out; }
    // Kamu kurumları Katip'te SGK sicili yerine 8 haneli DETSİS numarasıyla geçer; aynı numara CRM'de de yazılıysa eşleşir.
    if (out.sicil.length === 8) { out.detsis = true; return out; }
    if (out.sicil.length !== SICIL_UZUNLUK) out.sorun = `sicil ${out.sicil.length} haneli (beklenen ${SICIL_UZUNLUK})`;
    return out;
  }

  const sayi = v => {
    if (v == null || v === "") return null;
    if (typeof v === "number") return isFinite(v) ? v : null;
    const t = String(v).replace(/\s/g, "").replace(/\.(?=\d{3}(\D|$))/g, "").replace(",", ".").match(/-?\d+(\.\d+)?/);
    return t ? +t[0] : null;
  };

  // Tarih hücresi gg.aa.yyyy metnine çevrilir: Date, Excel seri sayısı ya da metin (saat kısmı atılır).
  const tarihMetni = v => {
    if (v == null || v === "") return "";
    const iki = n => String(n).padStart(2, "0");
    const d = v instanceof Date ? v : typeof v === "number" && v > 20000 && v < 80000 ? new Date(Math.round((v - 25569) * 864e5)) : null;
    if (d && !isNaN(d)) return `${iki(d.getUTCDate())}.${iki(d.getUTCMonth() + 1)}.${d.getUTCFullYear()}`;
    const t = String(v).trim(), m = t.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m) return `${m[3]}.${m[2]}.${m[1]}`;
    return t.replace(/\s+\d{1,2}:\d{2}(:\d{2})?$/, "");
  };

  function tehlikeKodu(v) {
    const t = norm(v);
    if (/cok tehlikeli/.test(t)) return "cok";
    if (/az tehlikeli/.test(t)) return "az";
    if (/tehlikeli/.test(t)) return "tehlikeli";
    return "";
  }
  const TEHLIKE_AD = { cok: "Çok Tehlikeli", tehlikeli: "Tehlikeli", az: "Az Tehlikeli", "": "" };

  function rolKodu(v) {
    const t = norm(v);
    if (/(\bdsp\b|diger sag)/.test(t)) return "dsp";
    if (/(hekim|doktor|\bih\b|\b140\b)/.test(t)) return "ih";
    if (/(\bigu\b|guvenligi|uzman|\b103\b)/.test(t)) return "igu";
    return "";
  }

  // İsim karşılaştırma: kısa olanın bütün kelimeleri diğerinde geçiyorsa aynı kişi sayılır. Büyük/küçük harf, Türkçe harf
  // (İ/I, Ş/S, Ğ/G...), nokta ve tire norm ile zaten yok sayılır. Bitişik/ayrı yazım da yok sayılır (İlker, 11 Aralık 21:42:
  // Katip "FATMA NUR ALPTEKİN", CRM "Fatmanur Alptekin" aynı kişi): yan yana iki kelime diğer taraftaki tek kelimeyle aynıysa birleştirilir.
  function ayniKisi(a, b) {
    let A = norm(a).split(" ").filter(x => x.length > 1), B = norm(b).split(" ").filter(x => x.length > 1);
    if (!A.length || !B.length) return false;
    if (A.join("") === B.join("")) return true;
    const birlestir = (X, Y) => { const o = []; for (let i = 0; i < X.length; i++) { if (i + 1 < X.length && !Y.includes(X[i]) && Y.includes(X[i] + X[i + 1])) { o.push(X[i] + X[i + 1]); i++; } else o.push(X[i]); } return o; };
    A = birlestir(A, B); B = birlestir(B, A);
    return A.every(t => B.includes(t)) || B.every(t => A.includes(t));
  }
  const temizIsim = v => {
    const s = String(v == null ? "" : v).replace(/\s+/g, " ").trim();
    return /^(kapsam disi|gerekli degil|yok|-|atanmadi|secilmedi)$/.test(norm(s)) ? "" : s;
  };

  // ---------- Excel başlık satırı ve kolon eşleştirme ----------
  function baslikSatiri(aoa, anahtar) {
    let en = -1, puan = -1;
    for (let r = 0; r < Math.min(aoa.length, 15); r++) {
      const satir = aoa[r] || [];
      const dolu = satir.filter(c => c != null && String(c).trim() && isNaN(+c)).length;
      const p = dolu + (satir.some(c => anahtar.test(norm(c))) ? 100 : 0);
      if (p > puan) { puan = p; en = r; }
    }
    return en;
  }

  const TC = /(\btc\b|\bt c\b|kimlik|tckn|\btcno\b)/;
  // Katip "Hizmet Alan İşyerleri İSG Sözleşme Durumu" Excel'i için alanlar.
  const KATIP_ALANLAR = [
    { k: "sicil", ad: "SGK sicil no", zorunlu: true, re: /(sicil|sgk.*\bno\b|detsis)/ },
    { k: "firma", ad: "İşyeri / firma adı", re: /^(isyeri|firma|sirket|isveren|unvan|isyeri unvani|isyeri adi|firma adi|firma unvani|sirket adi|isveren adi|isveren unvani)$|(isyeri|firma|sirket|isveren) (adi|unvani)/ },
    { k: "calisan", ad: "Çalışan sayısı", re: /calisan/, haric: TC },
    { k: "tehlike", ad: "Tehlike sınıfı", re: /tehlike/ },
    { k: "rol", ad: "Sözleşme tipi / rol (satır başına bir sözleşme ise)", re: /(sozlesme (tip|tur|surec|sureci)|surec id|gorev (tip|tur)|meslek|profesyonel (tip|tur)|personel (tip|tur|unvan))/ },
    { k: "kisi", ad: "Personel adı (satır başına bir sözleşme ise)", re: /(ad soyad|adi soyadi|personel|profesyonel)/, haric: /(sure|dakika|\bdk\b|durum|tip|tur|tc|kimlik|tarih)/ },
    { k: "sure", ad: "Süre dk (satır başına bir sözleşme ise)", re: /(sure|dakika|\bdk\b)/, haric: /(tarih|bitis|baslangic|uzman|hekim|doktor|dsp|igu)/ },
    { k: "durum", ad: "Sözleşme durumu (satır başına bir sözleşme ise)", re: /durum/, haric: /(uzman|hekim|doktor|dsp|igu)/ },
    { k: "igu_kisi", ad: "Uzman adı", re: /(\bigu\b|is guvenligi|uzman)/, haric: /(sure|dakika|\bdk\b|durum|tarih|tc|kimlik|sinif)/ },
    { k: "igu_sure", ad: "Uzman süresi (dk)", re: /(\bigu\b|is guvenligi|uzman).*(sure|dakika|\bdk\b)|(sure|dakika|\bdk\b).*(\bigu\b|uzman)/ },
    { k: "igu_durum", ad: "Uzman sözleşme durumu", re: /(\bigu\b|is guvenligi|uzman).*durum|durum.*(\bigu\b|uzman)/ },
    { k: "ih_kisi", ad: "Hekim adı", re: /(\bih\b|hekim|doktor)/, haric: /(sure|dakika|\bdk\b|durum|tarih|tc|kimlik)/ },
    { k: "ih_sure", ad: "Hekim süresi (dk)", re: /(\bih\b|hekim|doktor).*(sure|dakika|\bdk\b)|(sure|dakika|\bdk\b).*(\bih\b|hekim|doktor)/ },
    { k: "ih_durum", ad: "Hekim sözleşme durumu", re: /(\bih\b|hekim|doktor).*durum|durum.*(\bih\b|hekim|doktor)/ },
    { k: "dsp_kisi", ad: "DSP adı", re: /(\bdsp\b|diger sag)/, haric: /(sure|dakika|\bdk\b|durum|tarih|tc|kimlik)/ },
    { k: "dsp_sure", ad: "DSP süresi (dk)", re: /(\bdsp\b|diger sag).*(sure|dakika|\bdk\b)|(sure|dakika|\bdk\b).*(\bdsp\b|diger sag)/ },
    { k: "dsp_durum", ad: "DSP sözleşme durumu", re: /(\bdsp\b|diger sag).*durum|durum.*(\bdsp\b|diger sag)/ },
    { k: "igu_bas", ad: "Uzman sözleşme başlangıcı", re: /(\bigu\b|is guvenligi|uzman).*baslangic/ },
    { k: "ih_bas", ad: "Hekim sözleşme başlangıcı", re: /(\bih\b|hekim|doktor).*baslangic/ },
    { k: "dsp_bas", ad: "DSP sözleşme başlangıcı", re: /(\bdsp\b|diger sag).*baslangic/ },
    { k: "bas", ad: "Sözleşme başlangıcı (satır başına bir sözleşme ise)", re: /baslangic/, haric: /(\bigu\b|\bih\b|\bdsp\b|uzman|hekim|doktor)/ },
    { k: "bitis", ad: "Sözleşme bitiş / sonlanma tarihi", re: /(bitis|sonlanma|sona erme|fesih)/, haric: /(\bigu\b|\bih\b|\bdsp\b|uzman|hekim)/ },
    { k: "neden", ad: "Sonlanma nedeni / açıklama", re: /(neden|sebep|aciklama)/ }
  ];

  // Katip "Personel Kalan Dakikalar" Excel'i için alanlar.
  const PERSONEL_ALANLAR = [
    { k: "ad", ad: "Ad soyad", zorunlu: true, re: /(ad soyad|adi soyadi|personel adi|^personel$|^ad$|isim)/ },
    { k: "rol", ad: "Görev / unvan (uzman, hekim, DSP)", re: /(gorev|unvan|meslek|personel (tip|tur)|^tip$|^tur$|rol)/ },
    { k: "sinif", ad: "Uzman sınıfı (A/B/C)", re: /(sinif|belge)/, haric: /tehlike/ },
    { k: "toplam", ad: "Toplam dk", re: /toplam/, haric: /(tehlike|kalan)/ },
    { k: "devam", ad: "Devam eden dk", re: /devam/ },
    { k: "isgBek", ad: "İSG profesyoneli onayında bekleyen dk", re: /(profesyonel|isg).*(onay|bekle)/, haric: /isveren|isyeri/ },
    { k: "isvBek", ad: "İşveren onayında bekleyen dk", re: /(isveren|isyeri).*(onay|bekle)/ },
    { k: "bloke", ad: "Bloke dk", re: /bloke/ },
    { k: "kalan", ad: "Kalan dk", re: /kalan/ },
    { k: "onerilen", ad: "Önerilen atanabilir dk", re: /(onerilen|atanabilir)/ },
    { k: "vize", ad: "Vize geçerlilik tarihi", re: /(vize|gecerlilik)/ },
    { k: "cokT", ad: "Çok tehlikeli dk", re: /cok tehlikeli/ },
    { k: "tehT", ad: "Tehlikeli dk", re: /^tehlikeli|tehlikeli (dk|dakika|sure)$/, haric: /(cok|az)/ },
    { k: "azT", ad: "Az tehlikeli dk", re: /az tehlikeli/ },
    { k: "tc", ad: "T.C. kimlik no (raporda maskeli: 123******90)", re: TC }
  ];

  // Başlıkları alanlara eşler. Bir kolon yalnız bir alana gider; daha özel alanlar önce seçilir.
  function kolonEsle(basliklar, alanlar, kayitli) {
    const N = basliklar.map(norm), esl = {}, kullanildi = new Set();
    if (kayitli) for (const a of alanlar) {
      // Kayıtlı eşleştirme yalnız o başlık bu dosyada varsa kullanılır. Elle seçilmemiş (otomatik) kayıt, başlık alanın adına
      // uymuyorsa kullanılmaz: ör. "Çalışan sayısı"na "Tehlike Sınıfı" kolonu yazılmasın (İlker, 11 Aralık).
      const i = !kayitli[a.k] ? -1 : N.indexOf(norm(kayitli[a.k]));
      const elle = Array.isArray(kayitli.__elle) && kayitli.__elle.includes(a.k);
      const uyar = i >= 0 && a.re.test(N[i]) && !(a.haric && a.haric.test(N[i])) && !(TC.test(N[i]) && a.k !== "tc");
      if (i >= 0 && !kullanildi.has(i) && (elle || uyar)) { esl[a.k] = i; kullanildi.add(i); }
    }
    const sira = alanlar.slice().sort((x, y) => (/_/.test(y.k) ? 1 : 0) - (/_/.test(x.k) ? 1 : 0));
    // Önce kurallı alanlar (rol etiketli kolonlar), sonra genel alanlar.
    for (const a of sira) {
      if (esl[a.k] != null) continue;
      const i = N.findIndex((h, j) => h && !kullanildi.has(j) && !(TC.test(h) && a.k !== "tc") && a.re.test(h) && !(a.haric && a.haric.test(h)));
      esl[a.k] = i; if (i >= 0) kullanildi.add(i);
    }
    return esl;
  }

  function durumSinifi(v) {
    const t = norm(v);
    if (!t) return "";
    if (/(gerekli degil|kapsam disi)/.test(t)) return "gereksiz";
    if (/(sonlan|iptal|fesih|feshed|bitti|sona er|reddedil|red edil|gecersiz)/.test(t)) return "sonlanmis";
    // CRM'de "Planlanıyor": atama henüz yapılmamış, onaylı değildir (İlker'in 11 Aralık raporunda 142 DSP satırı yanlışlıkla onaylı sayılmıştı).
    if (/planla/.test(t)) return "planli";
    if (/(bekle|onay bek|onayinda|onaya gonder)/.test(t)) return "bekliyor";
    // Boş anlamındaki değerler onaylı sayılmaz (İlker, 11 Aralık: "DSP onaylı görünüyor ama CRM'de DSP adı yok" hatası).
    if (/^(-+|yok|hayir|bos|secin(iz)?|secilmedi|atanmadi|atama yok|sozlesme(si)? yok|belirsiz|bilinmiyor|0)$/.test(t)) return "";
    return "aktif";
  }

  // Katip "Atama Durumu" Excel'inde sözleşme durumu yazı olarak yok; İGU / İH / DSP isim hücresinin rengiyle verilir
  // (sayfadaki "Renk Göstergeleri"). Gösterge okunamazsa Katip'in bugünkü renkleri kullanılır.
  const RENK_DURUM_VARSAYILAN = {
    FF0000: { tip: "yok", metin: "Sözleşmesi yok (Katip: kırmızı)" },
    FFFFFF: { tip: "bekliyor", metin: "İSG profesyoneli onayı bekleniyor (Katip: beyaz)" },
    FFFF00: { tip: "bekliyor", metin: "İşyeri onayı bekleniyor (Katip: sarı)" },
    "00FF00": { tip: "aktif", metin: "Onaylı (Katip: yeşil)" }
  };
  function renkGostergesi(aoa, renk) {
    const sozluk = {};
    (aoa || []).forEach((row, r) => (row || []).forEach((v, c) => {
      const t = norm(v);
      const m = t.match(/^(kirmizi|beyaz|sari|yesil)\b/); if (!m) return;
      // Gösterge karesi metnin solundaki hücrededir.
      const rgb = renk && renk[r] ? (renk[r][c - 1] || renk[r][c]) : "";
      if (!rgb) return;
      const tip = /sozlesmesi yok/.test(t) ? "yok" : /(bekleniyor)/.test(t) ? "bekliyor" : /onaylandi/.test(t) ? "aktif" : "";
      if (!tip) return;
      const ad = { kirmizi: "kırmızı", beyaz: "beyaz", sari: "sarı", yesil: "yeşil" }[m[1]];
      const metin = tip === "yok" ? "Sözleşmesi yok" : tip === "aktif" ? "Onaylı" : /isyeri(nin)? sozlesme onayi bekleniyor/.test(t) ? "İşyeri onayı bekleniyor" : "İSG profesyoneli onayı bekleniyor";
      sozluk[rgb] = { tip, metin: `${metin} (Katip: ${ad})` };
    }));
    return Object.keys(sozluk).length >= 2 ? sozluk : RENK_DURUM_VARSAYILAN;
  }

  // Katip Excel satırlarını sicil bazında birleştirir. TC kolonu hiç okunmaz, rapora da geçmez.
  // o.renk: hücre dolgu renkleri (aoa ile aynı satırlar); o.basliklar: başlık satırı (Katip düzeninde Atanacaklar sayfası için).
  function katipKayitlari(aoa, esl, o) {
    o = o || {};
    const kayit = new Map(), sorunlu = [];
    const sozluk = o.sozluk || RENK_DURUM_VARSAYILAN;
    const B = (o.basliklar || []).map(x => x == null ? "" : String(x).trim());
    // Katip düzeninde kopyalanacak kolonlar: adı olan, T.C. olmayan, renk göstergesi olmayan kolonlar.
    const hamKolon = B.map((b, i) => i).filter(i => B[i] && !TC.test(norm(B[i])) && !/renk gosterge/.test(norm(B[i])));
    const hamIdx = {}; for (const r of ROLLER) { const i = esl[r + "_kisi"]; hamIdx[r] = i != null && i >= 0 ? hamKolon.indexOf(i) : -1; }
    const sicilHam = hamKolon.indexOf(esl.sicil);
    const al = (row, k) => (esl[k] != null && esl[k] >= 0 ? row[esl[k]] : undefined);
    const satirlarModu = esl.rol >= 0 && (esl.kisi >= 0 || esl.sure >= 0);
    aoa.forEach((row, idx) => {
      if (!row || !row.some(c => c != null && String(c).trim())) return;
      const s = sicilOku(al(row, "sicil"));
      if (!s.sicil) return;
      let k = kayit.get(s.sicil);
      if (!k) {
        k = { sicil: s.sicil, sicilHam: s.ham, sicilSorun: s.sorun, firma: "", calisan: null, tehlike: "", satirlar: [],
          roller: { igu: [], ih: [], dsp: [] }, sonlanan: [], kirmizi: {}, ham: hamKolon.length ? hamKolon.map(i => row[i] == null ? "" : row[i]) : null };
        kayit.set(s.sicil, k);
      }
      k.satirlar.push(idx + 1);
      const f = al(row, "firma"); if (f && !k.firma) k.firma = String(f).trim();
      const c = sayi(al(row, "calisan")); if (c != null) k.calisan = c;
      const t = al(row, "tehlike"); if (t && !k.tehlike) k.tehlike = tehlikeKodu(t);
      const ekle = (rol, kisi, sure, durum, bas) => {
        kisi = temizIsim(kisi); sure = sayi(sure); durum = durum == null ? "" : String(durum).trim(); bas = tarihMetni(bas);
        // Durum kolonu yoksa isim hücresinin rengi okunur. Kırmızı = sözleşme yok; boş hücrenin diğer renkleri (satır zemini) durum değildir.
        const ki = esl[rol + "_kisi"];
        const rgb = !durum && o.renk && ki != null && ki >= 0 && o.renk[idx] ? o.renk[idx][ki] : "";
        const rd = rgb ? sozluk[rgb] : null;
        if (rd && rd.tip === "yok") { k.kirmizi[rol] = true; if (!kisi) return; }
        if (rd && kisi && rd.tip !== "yok") durum = rd.metin;
        if (!kisi && sure == null && !durum) return;
        const ds = durumSinifi(durum);
        const g = { kisi, sure, durum, ds, bas };
        if (ds === "sonlanmis") k.sonlanan.push(Object.assign({ rol, bitis: al(row, "bitis") || "", neden: al(row, "neden") || "" }, g));
        else k.roller[rol].push(g);
      };
      if (satirlarModu) {
        const rol = rolKodu(al(row, "rol"));
        if (rol) ekle(rol, al(row, "kisi"), al(row, "sure"), al(row, "durum"), al(row, "bas"));
      } else {
        for (const r of ROLLER) ekle(r, al(row, r + "_kisi"), al(row, r + "_sure"), al(row, r + "_durum"), al(row, r + "_bas"));
        const genelDurum = al(row, "durum");
        if (durumSinifi(genelDurum) === "sonlanmis" && !k.sonlanan.length)
          k.sonlanan.push({ rol: "", kisi: "", sure: null, durum: String(genelDurum), ds: "sonlanmis", bitis: al(row, "bitis") || "", neden: al(row, "neden") || "" });
      }
      if (s.sorun) sorunlu.push({ satir: idx + 1, ham: s.ham, sorun: s.sorun });
    });
    return { kayitlar: [...kayit.values()], sorunlu, satirlarModu, hamBaslik: hamKolon.map(i => B[i]), hamIdx, sicilHam,
      durumKolonuVar: ["durum", "igu_durum", "ih_durum", "dsp_durum"].some(x => esl[x] >= 0) || !!(o.renk && o.renk.length) };
  }

  // Katip Excel'inin ek sayfaları: "Tamamlanmayan Sözleşmeler" (süresi içinde onaylanmadığı için düşenler) ve
  // "Çalışan Sayısı Sıfıra Düşenler". Kayıtlar ks.kayitlar'a eklenir; sicil Atama Durumu'nda yoksa yeni kayıt açılır.
  function katipEkSayfalar(sayfalar, ks) {
    const map = new Map(ks.kayitlar.map(k => [k.sicil, k]));
    const ozet = { tamamlanmayan: 0, sifir: 0 };
    const yeni = (s, firma) => { const k = { sicil: s.sicil, sicilHam: s.ham, sicilSorun: s.sorun, firma: firma || "", calisan: null, tehlike: "", satirlar: [],
      roller: { igu: [], ih: [], dsp: [] }, sonlanan: [], kirmizi: {}, ham: null, yalnizEkSayfa: true }; ks.kayitlar.push(k); map.set(s.sicil, k); return k; };
    for (const sf of sayfalar || []) {
      const ad = norm(sf.ad), tamam = /tamamlanmayan/.test(ad), sifir = /sifir/.test(ad);
      if (!tamam && !sifir) continue;
      const bi = baslikSatiri(sf.aoa, /(sicil|sgk|detsis)/);
      const B = (sf.aoa[bi] || []).map(norm);
      const kol = re => B.findIndex(h => h && !TC.test(h) && re.test(h));
      const iS = kol(/(sicil|sgk|detsis)/), iF = kol(/unvan/), iT = kol(/tehlike/), iC = kol(/calisan/);
      if (iS < 0) continue;
      for (const row of sf.aoa.slice(bi + 1)) {
        if (!row) continue;
        const s = sicilOku(row[iS]); if (!s.sicil) continue;
        const k = map.get(s.sicil) || yeni(s, row[iF] ? String(row[iF]).trim() : "");
        if (!k.tehlike && iT >= 0) k.tehlike = tehlikeKodu(row[iT]);
        if (tamam) {
          for (const r of ROLLER) {
            const etk = { igu: /\bigu\b/, ih: /\bih\b/, dsp: /\bdsp\b/ }[r];
            const iK = B.findIndex(h => etk.test(h) && !/(sure|tarih|tc)/.test(h)), iSu = B.findIndex(h => etk.test(h) && /sure/.test(h)), iB = B.findIndex(h => etk.test(h) && /bitis/.test(h));
            const kisi = iK >= 0 ? temizIsim(row[iK]) : "";
            if (!kisi) continue;
            ozet.tamamlanmayan++;
            k.sonlanan.push({ rol: r, kisi, sure: iSu >= 0 ? sayi(row[iSu]) : null, ds: "sonlanmis", durum: "Süresi içinde onaylanmadığı için sonlandı (Katip: Tamamlanmayan Sözleşmeler)",
              neden: "", bitis: iB >= 0 && row[iB] != null ? String(row[iB]).trim() : "", kaynak: "tamamlanmayan" });
          }
          if (iC >= 0 && k.calisan == null) k.calisan = sayi(row[iC]);
        } else {
          ozet.sifir++;
          const iB = kol(/bitis/), iN = kol(/neden/);
          k.calisan = 0;
          k.sifir = { bitis: iB >= 0 && row[iB] != null ? String(row[iB]).trim() : "", neden: iN >= 0 && row[iN] != null ? String(row[iN]).trim() : "" };
        }
      }
    }
    return ozet;
  }
  // Katip sözleşme başlangıç tarihi (İlker, 11 Aralık: kaynağı İSG Katip). Birden çok sözleşme varsa hepsi yazılır.
  const rolBaslangic = (k, r) => (k ? [...new Set(k.roller[r].map(g => g.bas).filter(Boolean))].join("; ") : "");
  const rolKisi = (k, r) => (k ? k.roller[r].map(g => g.kisi).filter(Boolean).join("; ") : "");
  const rolSure = (k, r) => { if (!k) return null; const v = k.roller[r].map(g => g.sure).filter(x => x != null); return v.length ? v.reduce((a, b) => a + b, 0) : null; };
  const rolDurum = (k, r) => (k ? [...new Set(k.roller[r].map(g => g.durum).filter(Boolean))].join("; ") : "");
  const rolVar = (k, r) => !!(k && k.roller[r].some(g => g.kisi || g.sure));

  // ---------- CRM proje kaydı ----------
  function alanBul(alanlar, re, haric) {
    for (const [e, v] of Object.entries(alanlar || {})) { const n = norm(e); if (re.test(n) && !(haric && haric.test(n))) return { etiket: e, deger: v }; }
    return null;
  }
  // Bayi referans kanalı (İlker, 11 Aralık): bu alanı dolu olan proje Atanacaklar listesine hiç gelmez.
  // Alan adı CRM'de "Bayi ..." ya da "Referans Kanalı" olabilir: adında "bayi" geçen alan doluysa, ya da referans kanalı değerinde "bayi" geçiyorsa bayi projesidir.
  const BAYI_RE = /(bayi|referans kanal|referans kaynag|satis kanal)/;
  // "Bayi referans kanalı" kolonu (İlker, 11 Aralık 21:29): alanın değeri olduğu gibi yazılır, bayi olsun olmasın.
  function kanalMetni(c) {
    if (!c) return "";
    const v = String(c.kanal || "").trim();
    if (v && !BOS_DEGER.test(norm(v))) return v;
    if (c.kanalEtiket) return "Boş";
    return c.bayiOkundu ? "" : "Okunmadı";
  }
  const BOS_DEGER = /^(-+|yok|hayir|bos|secin(iz)?|secilmedi|0)$/;
  // Şirket kartındaki "Bayi-Referans Kanalı" değeri: doluysa (boş/yok/seçiniz değilse) proje bayi projesidir.
  function sirketBayi(sk) {
    if (!sk || !sk.etiket) return null;
    const n = norm(sk.deger);
    return n && !BOS_DEGER.test(n) ? { bayi: true, etiket: "Şirket kartı: " + sk.etiket, deger: String(sk.deger).trim(), alanVar: true }
      : { bayi: false, etiket: "Şirket kartı: " + sk.etiket, deger: "", alanVar: true };
  }
  function bayiBilgisi(alanlar) {
    const bulunan = Object.entries(alanlar || {}).filter(([e]) => BAYI_RE.test(norm(e)));
    for (const [e, v] of bulunan) {
      const n = norm(v);
      if (!n || BOS_DEGER.test(n)) continue;
      if (/bayi/.test(norm(e)) || /bayi/.test(n)) return { bayi: true, etiket: e, deger: String(v).trim(), alanVar: true };
    }
    return { bayi: false, etiket: bulunan.length ? bulunan[0][0] : "", deger: "", alanVar: bulunan.length > 0 };
  }
  // Tedarikçi illeri (İlker, 11 Aralık): komşu il olarak bölgemize giren ama tedarikçi OSGB ile çalışılan iller. Bu illerdeki
  // projenin sicili bizim Katip'imizde yoktur; "Atanacak" sayılmaz, Eşleşmedi'de "CRM'de var, Katip'te yok (tedarikçi ili)" olarak görünür.
  const tedarikciListesi = v => (v == null ? TEDARIKCI_ILLER : Array.isArray(v) ? v : String(v).split(",")).map(x => norm(x)).filter(Boolean);
  const sikis = v => norm(v).replace(/[^a-z0-9]/g, "");
  const dogrudanMi = (c, liste) => { const ad = sikis((c && c.musteri) + " " + (c && c.proje)); return (liste || DOGRUDAN_HIZMET).some(x => sikis(x) && ad.includes(sikis(x))); };
  const bizimAtama = c => !!c && ["igu", "ih"].some(r => { const v = (c.kisi || {})[r]; return !!v && !BOS_DEGER.test(norm(v)) && !/kapsam disi/.test(norm(v)); });
  const tedarikciIli = (c, liste, dogrudan) => { const n = norm(c && c.il); return !!n && liste.some(x => n.includes(x)) && !bizimAtama(c) && !dogrudanMi(c, dogrudan); };
  function crmKaydi(p) {
    const A = p.alanlar || {};
    const d = (re, haric) => { const x = alanBul(A, re, haric); return x ? String(x.deger || "").trim() : ""; };
    const etiket = (re, haric) => { const x = alanBul(A, re, haric); return x ? x.etiket : ""; };
    const sic = sicilOku(d(/sgk sicil/, /tur/));
    const dspEt0 = etiket(/(atanan (dsp|diger sag)|^dsp\b|^diger sag(lik)? per(sonel(i)?)?$)/, /(sure|dakika|\bdk\b|gorev durum)/), dspGizli = !!dspEt0 && (p.gizli || []).includes(dspEt0);
    const uzmanHam = d(/^atanan uzman/), doktorHam = d(/^atanan (doktor|hekim)/), dspHam = dspGizli ? "" : d(/(atanan (dsp|diger sag)|^dsp\b|^diger sag(lik)? per(sonel(i)?)?$)/, /(sure|dakika|\bdk\b|gorev durum)/);
    // CRM'de süre alanları "Uzman Görev Saati" ve "Doktor Görev Saati". DSP için CRM'de süre alanı yok (İlker, 11 Aralık); yalnız isim okunur.
    const sureEt = { igu: etiket(/(uzman).*(gorev saat|sure|dakika|\bdk\b)/, /durum/), ih: etiket(/(doktor|hekim).*(gorev saat|sure|dakika|\bdk\b)/, /durum/), dsp: "" };
    // CRM'de DSP alanı "Atanan Diğer Sağ. Per." ("İSG Profesyoneli Atama ve Hizmet Süreleri" başlığı altında) yalnız DSP atanacak projede açılır.
    return {
      pid: p.pid, sonOkuma: p._t || 0, projeNo: p.projeNo || (p.pid ? "S" + p.pid : ""), proje: p.proje || "", musteri: p.musteri || "",
      sicil: sic.sicil, sicilHam: sic.ham, sicilSorun: sic.sorun,
      calisan: sayi(d(/calisan sayisi/)), tehlike: tehlikeKodu(d(/tehlike sinifi/)), tehlikeHam: d(/tehlike sinifi/),
      atamaTuru: d(/osgb atama turu/), projeTuru: d(/^proje turu/), birlestirme: d(/hizmet birlestirme/),
      // CRM "Hizmet Kapsam Alanı": İlker yalnız NAZTEKNİK bölgesini izler, diğer bölgeler raporda ayrı sayfada (11 Aralık).
      bolge: d(KAPSAM_RE), bolgeEtiket: etiket(KAPSAM_RE),
      kisi: { igu: temizIsim(uzmanHam), ih: temizIsim(doktorHam), dsp: temizIsim(dspHam) },
      ham: { igu: uzmanHam, ih: doktorHam, dsp: dspHam },
      sure: { igu: sureEt.igu ? sayi(A[sureEt.igu]) : null, ih: sureEt.ih ? sayi(A[sureEt.ih]) : null, dsp: sureEt.dsp ? sayi(A[sureEt.dsp]) : null },
      // CRM'de "İsg Katip Uzman/Hekim/Dsp Onay Durumu" alanları (Onaylı / Gerekli Değil / Firma Onayında), İlker'in 25 Kasım raporu.
      katipOnay: { igu: d(/katip.*uzman.*onay|katip.*onay.*uzman/), ih: d(/katip.*(hekim|doktor).*onay|katip.*onay.*(hekim|doktor)/), dsp: d(/katip.*(dsp|diger sag).*onay|katip.*onay.*(dsp|diger sag)/) },
      // DSP alanı yalnız içinde bir isim (ya da "Planlanıyor") yazıyorsa DSP beklenir. Alan neredeyse her projede boş duruyor;
      // boş alan DSP gereği sayılınca Atama Süzgeci her projeye "DSP atanacak" diyordu (İlker, 11 Aralık). "Gerekli Değil" de beklenmez.
      dspAcik: !!etiket(/(atanan (dsp|diger sag)|^dsp\b|^diger sag(lik)? per(sonel(i)?)?$)/, /(sure|dakika|\bdk\b|gorev durum)/) && !/(gerekli degil|kapsam disi)/.test(norm(dspHam)) && !BOS_DEGER.test(norm(dspHam)) && !!norm(dspHam),
      // bk 2: 0.23'ten beri bayi/kanal alanı sayfanın tamamında da aranır, adres ve il okunur; eski kayıt bir kez yeniden okunur.
      // bk 4: "Bayi-Referans Kanalı" şirket kartından okunur (İlker, 11 Aralık 22:20); şirket kartında alan varsa o esas alınır.
      bayi: sirketBayi(p.sirket) || bayiBilgisi(A), bayiOkundu: (p.bk || 0) >= 4,
      kanal: p.sirket && p.sirket.etiket ? p.sirket.deger : d(BAYI_RE), kanalEtiket: p.sirket && p.sirket.etiket ? "Şirket kartı: " + p.sirket.etiket : etiket(BAYI_RE),
      sirketYok: !!(p.sirket && p.sirket.yok),
      // CRM'deki adres ve il: Katip listesinde sicili olmayan Atanacaklar satırında ünvan ve adres boş kalmasın diye (İlker, 11 Aralık).
      adres: d(/adres/, /(e ?posta|mail|web|fatura)/), il: d(/(^(il|sehir|proje ili|isyeri ili)$|verilen il|hizmet ili)/),
      dspGizli, sureEtiket: sureEt, dspEtiket: etiket(/(atanan (dsp|diger sag)|^dsp\b|^diger sag(lik)? per(sonel(i)?)?$)/, /(sure|dakika|\bdk\b|gorev durum)/)
    };
  }

  // Bölge ayrımı (İlker, 11 Aralık): Hizmet Kapsam Alanı'nda anahtar (varsayılan NAZTEKNİK) geçen proje "ic", başka değer "dis",
  // alan boş ya da yok "bos". Büyük/küçük harf, İ/I ve boşluk farkı yok sayılır. Boş olan elenmez, ana raporda işaretlenir.
  const BOLGE_VARSAYILAN = "NAZTEKNİK";
  // CRM'de alan adı kısaltılmış olabilir: "Hiz Kapsama Alanı" (İlker'in yazdığı) ya da "Hizmet Kapsam Alanı".
  const KAPSAM_RE = /\bhiz(met)? kapsam/;
  // İlker'in yazdığı bölge değeri; bölgedeki bir proje bulunamazsa süzgeç bu değerle denenir.
  const BOLGE_DEGER_ORNEK = "Naz Teknik Bölgesi";
  const bolgeAnahtarlari = a => String(a == null ? "" : a).split(",").map(x => norm(x).replace(/\s+/g, "")).filter(Boolean);
  function bolgeDurumu(c, anahtar) {
    const v = norm(c && c.bolge).replace(/\s+/g, "");
    if (!v) return "bos";
    const an = bolgeAnahtarlari(anahtar);
    return an.some(a => v.includes(a)) ? "ic" : "dis";
  }
  function bolgeAyir(crmList, anahtar) {
    const ic = [], dis = [], bos = [];
    for (const c of crmList) { const d = bolgeDurumu(c, anahtar); (d === "ic" ? ic : d === "dis" ? dis : bos).push(c); }
    const alanVar = crmList.some(c => c.bolgeEtiket || c.bolge);
    const ana = crmList.filter(c => bolgeDurumu(c, anahtar) !== "dis");
    const anaSicil = new Set(ana.map(c => c.sicil).filter(Boolean));
    const disSicil = new Set(dis.map(c => c.sicil).filter(s => s && !anaSicil.has(s)));
    return { ic, dis, bos, ana, disSicil, alanVar };
  }
  function bolgeDagilimi(crmList) {
    const m = new Map();
    for (const c of crmList) { const v = String(c.bolge || "").trim() || "(boş)"; m.set(v, (m.get(v) || 0) + 1); }
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }

  // OSGB = uzman + hekim; çok tehlikeli ve eşik üstü çalışanda DSP de. Yalnız İSG = uzman, yalnız hekim = hekim.
  function gerekliRoller(c, katipCalisan, kurallar, katipTehlike) {
    const K = kurallar || VARSAYILAN_KURALLAR;
    // CRM "Proje Türü": OSGB = uzman + hekim; İş Güvenliği Uzmanı = uzman; İşyeri Hekimi = hekim; Diğer Sağlık Personeli = yalnız DSP (İlker, 11 Aralık).
    const t = norm(c.atamaTuru), pt = norm(c.projeTuru);
    let igu = false, ih = false, yalnizDsp = false, kaynak = "";
    if (pt && /(osgb|guvenlik|uzman|hekim|doktor|diger sag)/.test(pt)) {
      if (/osgb/.test(pt)) { igu = ih = true; } else if (/(guvenlik|uzman)/.test(pt)) igu = true; else if (/(hekim|doktor)/.test(pt)) ih = true; else yalnizDsp = true;
      kaynak = "Proje Türü";
    } else if (t) { igu = /(\bigu\b|guvenlik|uzman|osgb)/.test(t); ih = /(hekim|doktor|\bih\b|osgb)/.test(t); kaynak = "OSGB Atama Türü"; }
    if (/(kapsam disi|gerekli degil)/.test(norm(c.ham && c.ham.igu))) igu = false;
    if (/(kapsam disi|gerekli degil)/.test(norm(c.ham && c.ham.ih))) ih = false;
    const n = katipCalisan != null ? katipCalisan : c.calisan;
    // DSP: yalnız DSP projesi; ya da hekim hizmeti alan işyerinde mevzuat DSP istiyorsa (çok tehlikeli, 10 ve üzeri çalışan, tam zamanlı hekim gerekmiyor).
    // İlker (11 Aralık): "DSP sadece çok tehlikeli sınıf 10 kişi ve üzeri firmalarda atama yapılıyor." CRM'de DSP alanının açık olması tek başına DSP gerektirmez.
    // Tehlike sınıfı: Katip'teki; Katip'te yoksa CRM'deki. Çok tehlikeli projenin taşeronu (CRM çok, Katip daha düşük) proje sınıfıyla değerlendirilir.
    const sinif = (c.tehlike === "cok" ? "cok" : "") || katipTehlike || c.tehlike || "";
    // CRM DSP alanındaki "Gerekli Değil" mevzuatı geçmez: çok tehlikeli sınıfta 10 ve üzeri çalışan varsa DSP yine beklenir (DSP Uyarısı).
    const dsp = yalnizDsp || (ih && dspGerekliMi(sinif, n, mevz(K)));
    return { igu, ih, dsp, kaynak };
  }
  // DSP dışı (İlker, 11 Aralık 21:48: "burası DSP olmamalı ki zaten"): Katip'te DSP ataması yoksa ve DSP beklenmiyorsa
  // (mevzuat istemiyor: çok tehlikeli sınıfta 10 ve üzeri çalışan yok; CRM'deki "Gerekli Değil" de bu durumda) DSP rolü hiçbir sayfada satır ya da uyarı üretmez.
  const dspDisi = (k, ger) => !(k && rolVar(k, "dsp")) && !ger.dsp;

  // Sonlanma nedeni: Katip Excel'indeki durum ve neden metninden okunur (İlker, 11 Aralık).
  // "onay" = süresi içinde onaylanmadığı için düştü (yeniden atama adayı); "iptal" = OSGB ya da işveren iptal etti (öneri yok); "" = okunamadı.
  function sonlanmaNedeni(x) {
    const t = norm((x.durum || "") + " " + (x.neden || ""));
    if (/(onaylanmad|onay(lama)? sure|surede onay|suresi icinde onay|onay vermed|onaylamad)/.test(t)) return "onay";
    if (/(iptal|fesih|feshed|vazgec|istifa|is akdi)/.test(t)) return "iptal";
    return "";
  }

  // Katip "Süreç Yönetimi › İSG Hizmet Sözleşmeleri" sekmelerinin Dışa aktar Excel'leri (İlker, 11 Aralık: Katip Otomasyonu
  // aşağı çekmeyi bu canlı verilerden yapıyor). Satır başına bir görevlendirme; "Otomatik Güncelleme Onay İzni Var Mı" kolonu
  // aşağı çekmenin karşı taraf onayı beklemeden işleyip işlemeyeceğini söyler. T.C. kolonu okunmaz.
  function otoOnayOku(v) {
    if (v === true) return true; if (v === false) return false;
    const ham = v == null ? "" : String(v).trim();
    if (/^[✓✔☑]$/.test(ham)) return true; if (/^[✗✘×☒]$/.test(ham)) return false;
    const t = norm(ham);
    if (/^(evet|var|true|1|izin var|onay var|onayli|e)$/.test(t)) return true;
    if (/^(hayir|yok|false|0|izin yok|onay yok|h|x)$/.test(t)) return false;
    return null;
  }
  function sertifikaRol(v) {
    const t = norm(v);
    if (!t) return "";
    if (/(diger saglik|\bdsp\b)/.test(t)) return "dsp";
    if (/hekim/.test(t)) return "ih";
    if (/(guvenligi uzman|guvenlik uzman|\bigu\b|uzman)/.test(t)) return "igu";
    return "";
  }
  function hizmetSozlesmeOku(sayfalar) {
    const kayit = new Map(), sekmeler = [], gorulen = new Set();
    let satir = 0, otoVar = 0, otoYok = 0;
    for (const sf of sayfalar || []) {
      const aoa = sf.aoa || [];
      const bi = baslikSatiri(aoa, /(otomatik guncelleme|sozlesme surec id)/);
      if (bi < 0) continue;
      const B = (aoa[bi] || []).map(norm);
      if (!B.some(h => /otomatik guncelleme/.test(h) || /sozlesme surec id/.test(h))) continue;
      const kol = (re, haric) => B.findIndex(h => h && !TC.test(h) && re.test(h) && !(haric && haric.test(h)));
      const iS = kol(/hizmet alan.*(sgk|detsis)/), iO = kol(/otomatik guncelleme/), iK = kol(/gorevlendirilen.*ad soyad/),
        iSt = kol(/sertifika tip/), iTip = kol(/sozlesme tip/), iSu = kol(/calisma suresi/), iF = kol(/hizmet alan.*unvan/),
        iC = kol(/hizmet alan.*calisan/), iStat = kol(/sozlesme statu/), iOn = kol(/sozlesme onay durum/), iM = kol(/mevzuata uygun/),
        iT = kol(/tehlike sinif/), iId = kol(/^sozlesme id$/), iB = kol(/bitis tarih/), iBa = kol(/baslangic tarih/);
      if (iS < 0) continue;
      sekmeler.push(sf.ad);
      for (const row of aoa.slice(bi + 1)) {
        if (!row) continue;
        const s = sicilOku(row[iS]); if (!s.sicil) continue;
        // Aynı sözleşme birden çok sekmede çıkar (Devam Eden ve Asgari Süreden Fazla Atanan): sözleşme ID'siyle bir kez sayılır.
        const id = iId >= 0 && row[iId] != null ? String(row[iId]).trim() : "";
        if (id && gorulen.has(id)) continue;
        if (id) gorulen.add(id);
        const rol = sertifikaRol(iSt >= 0 ? row[iSt] : "") || sertifikaRol(iTip >= 0 ? row[iTip] : "");
        const oto = iO >= 0 ? otoOnayOku(row[iO]) : null;
        const g = { rol, kisi: iK >= 0 ? temizIsim(row[iK]) : "", sure: iSu >= 0 ? sayi(row[iSu]) : null, oto,
          firma: iF >= 0 && row[iF] != null ? String(row[iF]).trim() : "", calisan: iC >= 0 ? sayi(row[iC]) : null,
          statu: iStat >= 0 && row[iStat] != null ? String(row[iStat]).trim() : "", onay: iOn >= 0 && row[iOn] != null ? String(row[iOn]).trim() : "",
          mevzuat: iM >= 0 && row[iM] != null ? String(row[iM]).trim() : "", sekme: sf.ad, id,
          tehlike: iT >= 0 ? tehlikeKodu(row[iT]) : "", bitis: iB >= 0 && row[iB] != null ? String(row[iB]).trim() : "", bas: iBa >= 0 ? tarihMetni(row[iBa]) : "", sicilHam: s.ham, sicilSorun: s.sorun };
        if (!kayit.has(s.sicil)) kayit.set(s.sicil, []);
        kayit.get(s.sicil).push(g);
        satir++; if (oto === true) otoVar++; else if (oto === false) otoYok++;
      }
    }
    return { kayit, satir, otoVar, otoYok, sekmeler };
  }
  // Hizmet sözleşmeleri dışa aktarımından eşleştiricinin Katip kayıtları (Atama Durumu yerine canlı veri; İlker, 11 Aralık:
  // "sicil başına çalışan sayısı, atalı uzman, hekim, DSP; CRM siciliyle eşleştirip olması gerekenle olanı karşılaştırmak").
  // Durum: sözleşme statüsü sonlanmışsa sonlanmış; değilse sözleşme onay durumu (Onaylandı / Onay Bekleniyor).
  function hizmetKayitlari(hz) {
    const kayitlar = [];
    for (const [sicil, l] of hz.kayit) {
      const k = { sicil, sicilHam: l[0].sicilHam, sicilSorun: l[0].sicilSorun, firma: "", calisan: null, tehlike: "", satirlar: [],
        roller: { igu: [], ih: [], dsp: [] }, sonlanan: [], kirmizi: {}, ham: null, hizmet: true };
      for (const g of l) {
        if (!k.firma && g.firma) k.firma = g.firma;
        if (g.calisan != null) k.calisan = g.calisan;
        if (!k.tehlike && g.tehlike) k.tehlike = g.tehlike;
        if (!g.rol) continue;
        const stat = durumSinifi(g.statu);
        const durum = stat === "sonlanmis" ? g.statu : (g.onay || g.statu);
        const ds = stat === "sonlanmis" ? "sonlanmis" : durumSinifi(durum);
        const e = { kisi: g.kisi, sure: g.sure, durum, ds, oto: g.oto, bas: g.bas, id: g.id };
        if (ds === "sonlanmis") k.sonlanan.push(Object.assign({ rol: g.rol, bitis: g.bitis, neden: "" }, e));
        else k.roller[g.rol].push(e);
      }
      kayitlar.push(k);
    }
    const sorunlu = kayitlar.filter(k => k.sicilSorun).map(k => ({ satir: "", ham: k.sicilHam, sorun: k.sicilSorun }));
    return { kayitlar, sorunlu, satirlarModu: true, hamBaslik: [], hamIdx: { igu: -1, ih: -1, dsp: -1 }, sicilHam: -1, durumKolonuVar: true, kaynak: "hizmet" };
  }
  // Atama Durumu'ndaki rolün görevlendirmesini hizmet sözleşmeleri listesinde bulur: aynı rol, önce aynı kişi, sonra aynı süre.
  function hizmetBul(hz, k, r) {
    const l = hz && hz.kayit.get(k.sicil); if (!l) return null;
    const rl = l.filter(g => g.rol === r); if (!rl.length) return null;
    const kisiler = k.roller[r].map(g => g.kisi).filter(Boolean), ks = rolSure(k, r);
    return rl.find(g => g.kisi && kisiler.some(x => ayniKisi(x, g.kisi))) || rl.find(g => g.sure != null && g.sure === ks) || (rl.length === 1 ? rl[0] : null);
  }

  // SGK sicilinin son 3 hanesi aracı (alt işveren) numarasıdır; ilk 23 hane aynı şantiyedir. 000 = ana işveren.
  const sicilKok = s => (s && s.length === SICIL_UZUNLUK ? s.slice(0, 23) : "");
  const araciNo = s => (s && s.length === SICIL_UZUNLUK ? s.slice(23) : "");
  // Rolün onay durumu: Katip Excel'inde varsa oradan, yoksa CRM'deki "İsg Katip ... Onay Durumu" alanından.
  function onayDurumu(c, k, r) {
    const kat = k ? k.roller[r].filter(g => g.ds) : [];
    if (kat.length) {
      const ds = kat.some(g => g.ds === "aktif") ? "aktif" : kat.some(g => g.ds === "bekliyor") ? "bekliyor" : kat[0].ds;
      return { ds, metin: [...new Set(kat.map(g => g.durum))].join("; "), kaynak: "Katip Excel" };
    }
    const v = c && c.katipOnay ? c.katipOnay[r] : "";
    if (v) return { ds: durumSinifi(v), metin: v, kaynak: "CRM" };
    if (k && rolVar(k, r)) return { ds: "", metin: "", kaynak: "Katip Excel (durum kolonu yok)" };
    return { ds: "", metin: "", kaynak: "" };
  }

  // ---------- eşleştirme (tam sicil) ----------
  function eslestir(crmList, katipList) {
    const kMap = new Map(katipList.map(k => [k.sicil, k]));
    const sayac = new Map();
    crmList.forEach(c => { if (c.sicil) sayac.set(c.sicil, (sayac.get(c.sicil) || 0) + 1); });
    const eslesen = [], crmYalniz = [], kullanilan = new Set();
    for (const c of crmList) {
      const k = c.sicil && !c.sicilSorun ? kMap.get(c.sicil) : null;
      if (k) { eslesen.push({ c, k, ayniSicil: sayac.get(c.sicil) }); kullanilan.add(k.sicil); } else crmYalniz.push(c);
    }
    const katipYalniz = katipList.filter(k => !kullanilan.has(k.sicil));
    return { eslesen, crmYalniz, katipYalniz };
  }

  // Eşleşmeyen sicil için öneri: aynı uzunlukta, yalnız 2.–5. haneleri farklı Katip sicili; ya da 1–2 hane farklı olan.
  // Bu yalnız ipucudur; eşleştirme yapılmaz, İlker'e sorulur.
  const BOS_KELIME = /^(ltd|sti|as|a s|san|tic|ve|insaat|turizm|gida|ins|taah|limited|sirketi|anonim|ortakligi|is|org|paz|hiz|hizmetleri|sanayi|ticaret)$/;
  const anlamliKelime = a => norm(a).split(" ").filter(x => x.length >= 3 && !BOS_KELIME.test(x));
  function sicilOnerisi(s, katipList, ad) {
    if (!s) return "";
    const kendi = anlamliKelime(ad);
    const isimBenzer = x => kendi.length && anlamliKelime(x).some(w => kendi.includes(w));
    const nace = [], yakin = [];
    for (const k of katipList) {
      const t = k.sicil, kad = k.firma || k.musteri || "";
      if (!t || t.length !== s.length || t === s) continue;
      const fark = []; for (let i = 0; i < s.length; i++) if (s[i] !== t[i]) fark.push(i + 1);
      if (fark.every(i => i >= 2 && i <= 5)) nace.push(`yalnız ${fark.join(",")}. hanesi farklı (işkolu kodu bölümü): ${kad || t}`);
      else if (fark.length <= 2 && isimBenzer(kad)) yakin.push(`${fark.length} hane farklı, adı benzer: ${kad}`);
    }
    const oneriler = nace.concat(yakin).slice(0, 2);
    if (!oneriler.length && s.length < SICIL_UZUNLUK) {
      const k = katipList.find(x => x.sicil && x.sicil.length === SICIL_UZUNLUK && x.sicil.startsWith(s.slice(0, 12)) && isimBenzer(x.firma || x.musteri));
      if (k) oneriler.push(`CRM sicili eksik haneli; Katip'te aynı başlangıçlı ve adı benzer sicil var: ${k.firma || k.musteri}`);
    }
    return oneriler.join(" · ");
  }

  // ---------- geçmiş (M2 ve M10 için; yalnız bu tarayıcıda) ----------
  const gun = d => (d instanceof Date ? d : new Date(d)).toISOString().slice(0, 10);
  function gecmisOnceki(g, sicil, tarih) {
    const x = g.s[sicil]; if (!x) return null;
    const once = (arr) => { let v = null; for (const [d, n] of arr || []) if (d < tarih) v = n; return v; };
    return { c: once(x.c), r: once(x.r) };
  }
  function gecmisGuncelle(g, katipList, tarih) {
    g = g || { gunler: [], s: {} };
    if (!g.gunler.includes(tarih)) g.gunler.push(tarih);
    g.gunler.sort();
    const bugun = new Set();
    for (const k of katipList) {
      bugun.add(k.sicil);
      const x = g.s[k.sicil] || (g.s[k.sicil] = { a: "", c: [], r: [] });
      if (k.firma) x.a = k.firma;
      const roller = ROLLER.filter(r => rolVar(k, r)).join("|");
      const koy = (arr, v) => {
        const i = arr.findIndex(e => e[0] === tarih);
        if (i >= 0) arr[i][1] = v;
        else { const son = arr.length ? arr[arr.length - 1][1] : undefined; if (son !== v) arr.push([tarih, v]); }
      };
      if (k.calisan != null) koy(x.c, k.calisan);
      koy(x.r, roller);
    }
    for (const [s, x] of Object.entries(g.s)) if (!bugun.has(s)) {
      const son = x.r.length ? x.r[x.r.length - 1] : null;
      if (son && son[1] !== "YOK" && son[0] <= tarih) { if (son[0] === tarih) son[1] = "YOK"; else x.r.push([tarih, "YOK"]); }
    }
    // 400 günden eski kayıtlar silinir.
    const sinir = gun(new Date(new Date(tarih).getTime() - 400 * 864e5));
    g.gunler = g.gunler.filter(d => d >= sinir);
    return g;
  }
  function sifirTarihi(g, sicil) {
    const x = g && g.s[sicil]; if (!x || !x.c.length) return null;
    let d = null; for (let i = x.c.length - 1; i >= 0; i--) { if (x.c[i][1] === 0) d = x.c[i][0]; else break; }
    return d ? { tarih: d, ilkKayit: x.c[0][1] === 0 && x.c[0][0] === d } : null;
  }

  // ---------- rapor sayfaları ----------
  const M1_BASLIK = ["CRM müşteri adı", "İSG Katip müşteri adı", "Proje sipariş no", "Proje adı", "Sicil no", "CRM çalışan sayısı",
    "Katip çalışan sayısı", "Katip'te atanan kişi", "CRM'de atanan kişi", "Katip'teki süre", "CRM'deki süre", "Katip sözleşme başlangıcı", "Bayi referans kanalı", "CRM son okuma"];

  function raporHazirla(crmList, katipSonuc, opts) {
    const o = opts || {};
    const K = o.kurallar || VARSAYILAN_KURALLAR, tarih = o.tarih || gun(new Date()), g = o.gecmis || null;
    // Bölge (İlker, 11 Aralık): yalnız Hizmet Kapsam Alanı bu bölge olan projeler raporlanır; alanı boş olan raporda kalır
    // ve işaretlenir, başka bölgenin projesi rapora alınmaz. Katip zaten yalnız kendi bölgemizi gösterir, Katip satırları ayıklanmaz.
    let bolge = null;
    if (o.bolge) {
      const b = bolgeAyir(crmList, o.bolge);
      if (b.alanVar) { bolge = b; crmList = b.ana; }
    }
    // CRM görev saati saat olarak yazılır (İlker, 11 Aralık); panel varsayılanı "saat". Birim verilmezse fark işaretlenmez.
    const birim = o.crmSureBirim === "dk" || o.crmSureBirim === "saat" ? o.crmSureBirim : "";
    const crmDk = v => v == null ? null : birim === "saat" ? Math.round(v * 60) : birim === "dk" ? v : null;
    const katipList = katipSonuc.kayitlar;
    const E = eslestir(crmList, katipList);
    const sayfalar = [], vurgu = {};
    // Bayi referans kanalı dolu projeler atanacak sayılmaz (İlker, 11 Aralık); Haftalık Kontrol'de ayrı listelenir.
    const bayiMi = c => !!(c && c.bayi && c.bayi.bayi);
    const bayiDisi = [];
    const tedIller = tedarikciListesi(o.tedarikciIller), tedMi = c => tedarikciIli(c, tedIller, o.dogrudanHizmet);
    const isaret = (sayfa, r, c, renk) => { (vurgu[sayfa] = vurgu[sayfa] || []).push([r, c, renk || "sari"]); };
    const fmtTarih = d => d ? d.split("-").reverse().join(".") : "";
    const okumaZamani = t => t ? new Date(t).toLocaleString("tr-TR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "";

    // M1: Uzman / Hekim / DSP
    const m1 = {};
    for (const r of ROLLER) {
      const ad = ROL_AD[r];
      const rows = [M1_BASLIK.map(h => h === "Katip çalışan sayısı" ? `Katip çalışan sayısı (${fmtTarih(tarih)})` :
        h === "Katip'teki süre" ? "Katip'teki süre (dk)" :
        h === "CRM'deki süre" ? (r === "dsp" ? "CRM'deki süre (CRM'de DSP süre alanı yok)" : birim === "saat" ? "CRM'deki süre (dk; CRM'de saat, ×60)" : birim === "dk" ? "CRM'deki süre (dk)" : "CRM'deki süre (birimi seçilmedi, karşılaştırılmadı)") : h)];
      for (const { c, k } of E.eslesen) {
        const ger = gerekliRoller(c, k.calisan, K, k.tehlike);
        if (!ger[r] && !rolVar(k, r) && !c.kisi[r]) continue;
        if (r === "dsp" && dspDisi(k, ger)) continue;
        const kk = rolKisi(k, r), ck = c.kisi[r], ks = rolSure(k, r), cs = c.sure[r];
        rows.push([c.musteri, k.firma, c.projeNo, c.proje, c.sicilHam || c.sicil, c.calisan, k.calisan,
          // Süreler dakika olarak yazılır (İlker, 11 Aralık): CRM'deki saat 60 ile çarpılır.
          kk || (ger[r] ? "ATAMA YOK" : ""), ck || (ger[r] ? "CRM'de isim yok" : ""), ks, birim ? crmDk(cs) : cs, rolBaslangic(k, r), kanalMetni(c), okumaZamani(c.sonOkuma)]);
        const i = rows.length - 1;
        if (c.calisan != null && k.calisan != null && c.calisan !== k.calisan) { isaret(ad, i, 5); isaret(ad, i, 6); }
        if (!kk && ger[r]) isaret(ad, i, 7, "kirmizi");
        else if (kk && ck && !ayniKisi(kk, ck)) { isaret(ad, i, 7); isaret(ad, i, 8); }
        const csDk = crmDk(cs);
        if (ks != null && csDk != null && ks !== csDk) { isaret(ad, i, 9); isaret(ad, i, 10); }
      }
      m1[r] = rows;
      sayfalar.push({ ad, satirlar: rows });
    }

    // Eşleşmedi
    const es = [["Taraf", "CRM müşteri adı", "İSG Katip müşteri adı", "Proje sipariş no", "Proje adı", "Sicil no", "Neden", "Olası düzeltme (öneri, onaysız uygulanmaz)", "CRM son okuma"]];
    for (const c of E.crmYalniz) {
      const ted = !c.sicilSorun && tedMi(c);
      const neden = c.sicilSorun ? "CRM sicili: " + c.sicilSorun : ted ? `Hizmet verilen il ${c.il}, CRM'de atanan uzman ve doktor yok: tedarikçi hizmet veriyor, sicilin bizim Katip'imizde olmaması beklenir. Atanacak sayılmadı.`
        : "Bu sicil Katip Excel'inde yok (NACE değişmiş, atama yok ya da sicil hatalı olabilir)";
      es.push([ted ? "CRM'de var, Katip'te yok (tedarikçi ili)" : "CRM'de var, Katip'te yok", c.musteri, "", c.projeNo, c.proje, c.sicilHam, neden, sicilOnerisi(c.sicil, katipList, c.musteri + " " + c.proje), okumaZamani(c.sonOkuma)]);
    }
    for (const k of E.katipYalniz) {
      const ozet = ROLLER.filter(r => rolVar(k, r)).map(r => ROL_AD[r] + ": " + (rolKisi(k, r) || "?")).join(" · ");
      const kir = k.calisan === 0 ? [] : ROLLER.filter(r => (k.kirmizi || {})[r] && !rolVar(k, r));
      es.push(["Katip'te var, CRM'de aktif proje yok", "", k.firma, "", "", k.sicilHam || k.sicil,
        (k.sicilSorun ? "Katip sicili: " + k.sicilSorun + ". " : "") + (ozet ? "Katip'te atama: " + ozet : "Katip'te atama yok") +
        (kir.length ? `. Katip ${kir.map(r => ROL_AD[r]).join(" ve ")} sözleşmesini kırmızı (yok) gösteriyor: CRM'de projeyi ya da sicili kontrol edin` : ""), sicilOnerisi(k.sicil, crmList.filter(c => c.sicil), k.firma)]);
    }
    sayfalar.push({ ad: "Eşleşmedi", satirlar: es });

    // Uyuşmazlıklar (İlker, 11 Aralık): Katip ile CRM arasında atanan kişi ya da görev süresi farklı olan projeler ayrı sayfada, renkli uyarı olarak.
    // İsim: farklı kişi ya da bir tarafta kişi yok → kırmızı. Süre: bir tarafta yok ya da fark büyük (30 dk ve üstü ya da büyük sürenin %20'si ve üstü)
    // → kırmızı, küçük fark → sarı. DSP için CRM'de süre alanı yok, yalnız isim karşılaştırılır. CRM görev saati birimi seçilmemişse süre karşılaştırılmaz.
    const SU = "Uyuşmazlıklar";
    const su = [["Uyarı", "Alan", "Rol", "CRM müşteri adı", "İSG Katip müşteri adı", "Proje sipariş no", "Proje adı", "Sicil no",
      "Katip'teki değer", "CRM'deki değer", "Süre farkı (dk, Katip − CRM)", "CRM son okuma"]];
    const suSatir = [];
    for (const { c, k } of E.eslesen) {
      const ger = gerekliRoller(c, k.calisan, K, k.tehlike);
      const ortak = [c.musteri, k.firma, c.projeNo, c.proje, c.sicilHam || c.sicil];
      for (const r of ROLLER) {
        const kk = rolKisi(k, r) || "", ck = c.kisi[r] || "";
        if (kk || ck) {
          let uyari = "";
          if (kk && ck && !ayniKisi(kk, ck)) uyari = "Farklı kişi atanmış";
          // DSP (İlker, 11 Aralık 21:42): mevzuat DSP istemiyorsa (çok tehlikeli sınıfta 10 ve üzeri çalışan yoksa) Katip'te DSP olmaması
          // uyuşmazlık değildir. CRM'deki DSP değeri o zaman çoğunlukla proje sayfasında gizli kalmış eski bir değerdir; CRM Uyarıları'nda bilgi olarak geçer.
          else if (!kk && ck && !(r === "dsp" && dspDisi(k, ger))) uyari = "Katip'te atama yok";
          else if (kk && !ck) uyari = "CRM'de kişi yazılı değil";
          if (uyari) suSatir.push([1, true, [uyari, "İsim", ROL_AD[r], ...ortak, kk || "(yok)", ck || "(yok)", "", okumaZamani(c.sonOkuma)]]);
        } else if (ger[r]) suSatir.push([1, true, ["İki tarafta da atama yok", "İsim", ROL_AD[r], ...ortak, "(yok)", "(yok)", "", okumaZamani(c.sonOkuma)]]);
        if (r === "dsp" || !birim) continue;
        const ks = rolSure(k, r), csDk = crmDk(c.sure[r]);
        if ((ks == null && csDk == null) || (ks != null && csDk != null && ks === csDk)) continue;
        if (!kk && !ck && ks == null) continue;
        let uyari, kirmizi = true, sira = 2;
        if (csDk == null) uyari = "CRM'de süre yok";
        else if (ks == null) uyari = "Katip'te süre yok";
        else {
          const fark = ks - csDk, buyuk = Math.abs(fark) >= 30 || Math.abs(fark) >= 0.2 * Math.max(ks, csDk);
          uyari = (fark < 0 ? "Katip'te süre eksik" : "Katip'te süre fazla") + (buyuk ? " (büyük fark)" : " (küçük fark)");
          kirmizi = buyuk; sira = buyuk ? 2 : 3;
        }
        suSatir.push([sira, kirmizi, [uyari, "Süre", ROL_AD[r], ...ortak, ks == null ? "(yok)" : ks + " dk", csDk == null ? "(yok)" : csDk + " dk",
          ks != null && csDk != null ? ks - csDk : "", okumaZamani(c.sonOkuma)]]);
      }
    }
    suSatir.sort((x, y) => x[0] - y[0] || Math.abs(Number(y[2][10]) || 0) - Math.abs(Number(x[2][10]) || 0));
    suSatir.forEach(([, kir, row]) => { su.push(row); const renk = kir ? "kirmizi" : "sari"; [0, 8, 9].forEach(col => isaret(SU, su.length - 1, col, renk)); });
    if (!suSatir.length) su.push(["Eşleşen projelerde Katip ile CRM arasında isim ya da süre farkı yok."]);
    if (!birim) su.push(["Not: CRM görev saati birimi seçilmediği için süreler karşılaştırılmadı (saat ya da dakika seçin); yalnız isimler karşılaştırıldı."]);
    sayfalar.push({ ad: SU, satirlar: su });

    // M2: haftalık kontrol
    const hk = [["Liste", "CRM müşteri adı", "İSG Katip müşteri adı", "Proje sipariş no", "Sicil no", "Rol", "Ayrıntı"]];
    const bolum = t => hk.push([t, "", "", "", "", "", ""]);
    bolum("1. CRM'de var, Katip'te ataması yok");
    let n1 = 0;
    for (const { c, k } of E.eslesen) {
      if (bayiMi(c)) continue;
      const ger = gerekliRoller(c, k.calisan, K, k.tehlike);
      for (const r of ROLLER) if (ger[r] && !rolVar(k, r)) {
        n1++;
        const bek = k.sonlanan.filter(s => s.rol === r).length ? "Bu rolde sonlanmış sözleşme var" : "";
        const dspAlanYok = r === "dsp" && !c.dspAcik ? (c.dspEtiket ? (/(gerekli degil|kapsam disi)/.test(norm(c.ham.dsp)) ? "CRM'de DSP alanında \"Gerekli Değil\" yazıyor" : "CRM'de DSP alanı (Atanan Diğer Sağ. Per.) boş") : "CRM'de DSP alanı (Atanan Diğer Sağ. Per.) açılmamış") : "";
        hk.push(["", c.musteri, k.firma, c.projeNo, c.sicilHam, ROL_AD[r], [`CRM'e göre gerekli (${ger.kaynak || "kural"})`, dspAlanYok, bek].filter(Boolean).join(". ")]);
      }
    }
    if (!n1) hk.push(["", "Yok", "", "", "", "", ""]);
    bolum("2. Ataması düşmüş yerler (önceki çalışmaya göre)");
    let n2 = 0;
    if (g && g.gunler.some(d => d < tarih)) {
      const kMap = new Map(katipList.map(k => [k.sicil, k]));
      const crmBySicil = new Map(crmList.map(c => [c.sicil, c]));
      for (const [s, x] of Object.entries(g.s)) {
        const once = gecmisOnceki(g, s, tarih); if (!once || !once.r || once.r === "YOK") continue;
        const k = kMap.get(s); const simdi = k ? ROLLER.filter(r => rolVar(k, r)) : [];
        const dusen = once.r.split("|").filter(r => r && !simdi.includes(r));
        const c = crmBySicil.get(s);
        for (const r of dusen) {
          n2++;
          hk.push(["", c ? c.musteri : "", (k && k.firma) || x.a, c ? c.projeNo : "", s, ROL_AD[r],
            k ? "Önceki çalışmada atama vardı, bugün yok" : "Sicil bugünkü Katip Excel'inde hiç yok"]);
        }
      }
      if (!n2) hk.push(["", "Yok", "", "", "", "", ""]);
    } else hk.push(["", "İlk çalışma: karşılaştırma bir sonraki çalışmadan itibaren yapılır", "", "", "", "", ""]);
    bolum("3. Zamanında onaylanmadığı için sonlanan sözleşmeler");
    let n3 = 0;
    const crmBySicil2 = new Map(crmList.map(c => [c.sicil, c]));
    const iptal = [];
    for (const k of katipList) for (const s of k.sonlanan) {
      const ned = sonlanmaNedeni(s);
      if (ned !== "onay") { iptal.push({ k, s, ned }); continue; }
      n3++;
      const c = crmBySicil2.get(k.sicil);
      hk.push(["", c ? c.musteri : "", k.firma, c ? c.projeNo : "", k.sicilHam || k.sicil, s.rol ? ROL_AD[s.rol] : "",
        [s.kisi, s.durum, s.neden, s.bitis ? "Bitiş: " + s.bitis : ""].filter(Boolean).join(" · ")]);
    }
    if (!n3) hk.push(["", katipSonuc.durumKolonuVar === false ? "Excel'de sözleşme durumu kolonu bulunamadı" : "Yok", "", "", "", "", ""]);
    if (iptal.length) {
      bolum("3b. Başka nedenle sonlanan sözleşmeler (OSGB ya da işveren iptali; yeniden atama önerilmez)");
      for (const { k, s, ned } of iptal) {
        const c = crmBySicil2.get(k.sicil);
        hk.push(["", c ? c.musteri : "", k.firma, c ? c.projeNo : "", k.sicilHam || k.sicil, s.rol ? ROL_AD[s.rol] : "",
          [ned === "iptal" ? "İptal" : "Neden okunamadı, kontrol edin", s.kisi, s.durum, s.neden, s.bitis ? "Bitiş: " + s.bitis : ""].filter(Boolean).join(" · ")]);
      }
    }
    bolum("4. Çalışan sayısı sıfır olanlar (atamaları otomatik düşer; sözleşme çekilmez, sözleşme taslağına girmez)");
    let n4 = 0;
    const gunFark = (a, b) => Math.round((new Date(b) - new Date(a)) / 864e5);
    for (const k of katipList) if (k.calisan === 0) {
      n4++;
      const c = crmBySicil2.get(k.sicil);
      const z = g ? sifirTarihi(g, k.sicil) : null;
      let ay = "Bugün ilk kez görüldü (daha eski olabilir)";
      if (k.sifir && k.sifir.bitis) ay = `Katip'e göre sözleşmeler ${k.sifir.bitis} tarihinde sonlandı` + (k.sifir.neden ? ` (${k.sifir.neden})` : "");
      else if (z) { const f = gunFark(z.tarih, tarih); const kova = f >= 180 ? "180 günden fazla" : f >= 60 ? "60–180 gün" : f >= 30 ? "30–60 gün" : "30 günden az"; ay = `${kova} (${fmtTarih(z.tarih)}${z.ilkKayit ? " veya daha önce" : ""} tarihinden beri)`; }
      hk.push(["", c ? c.musteri : "", k.firma, c ? c.projeNo : "", k.sicilHam || k.sicil, ROLLER.filter(r => rolVar(k, r)).map(r => ROL_AD[r]).join(", "), ay]);
    }
    if (!n4) hk.push(["", "Yok", "", "", "", "", ""]);
    sayfalar.push({ ad: "Haftalık Kontrol", satirlar: hk, bolumler: true });

    // M3: süre kontrolü (2. aşama). Asgari süre koddaki MEVZUAT tablosundan: çalışan × dakika, büyük işyerinde tam zamanlı kişi.
    const sk = [["Durum", "CRM müşteri adı", "İSG Katip müşteri adı", "Proje sipariş no", "Sicil no", "Rol", "CRM proje sınıfı", "Katip sınıfı",
      "Katip çalışan", "Asgari süre (dk)", "Katip'teki süre (dk)", "Süreye denk gelen çalışan", "Fark (dk)", "Not", "Katip sözleşme durumu", "Otomatik onay izni", "Katip sözleşme başlangıcı"]];
    const M = mevz(K);
    const skSatir = [], cekSay = { satir: 0, igu: 0, ih: 0, dsp: 0, otoVar: 0, otoYok: 0 };
    for (const { c, k } of E.eslesen) {
      const ger = gerekliRoller(c, k.calisan, K, k.tehlike);
      for (const r of ROLLER) {
        if (!rolVar(k, r)) continue;
        // Çok tehlikeli projenin taşeronu proje sınıfıyla; diğerleri Katip sınıfıyla (Katip'te yoksa CRM).
        const sinif = (c.tehlike === "cok" ? "cok" : "") || k.tehlike || c.tehlike;
        const a = asgariGorev(r, sinif, k.calisan, M);
        const ks = rolSure(k, r);
        const ham = [c.musteri, k.firma, c.projeNo, c.sicilHam, ROL_AD[r], TEHLIKE_AD[c.tehlike], TEHLIKE_AD[k.tehlike], k.calisan];
        const od = onayDurumu(null, k, r);
        const onayMetin = od.ds === "aktif" ? "Onaylı" : od.ds === "bekliyor" ? "Onay bekliyor" : od.ds === "sonlanmis" ? "Sonlanmış" : "Bilinmiyor";
        // Otomatik güncelleme onay izni: Katip İSG Hizmet Sözleşmeleri dışa aktarımından (yüklendiyse). Yoksa bilinmiyor.
        const otoR = k.roller[r].map(g => g.oto).filter(x => x === true || x === false);
        const hb = otoR.length ? null : hizmetBul(o.hizmet, k, r);
        const oto = otoR.length ? otoR.every(Boolean) : hb ? hb.oto : null;
        const otoMetin = oto === true ? "Var" : oto === false ? "Yok" : "";
        if (k.calisan == null || !a || ks == null) {
          if (ger[r]) skSatir.push([9, "Hesaplanamadı", ...ham, "", ks, "", "",
            [k.calisan == null ? "çalışan sayısı yok" : "", !a ? "tehlike sınıfı yok ya da bu rol için kural yok" : "", ks == null ? "Katip süresi yok" : ""].filter(Boolean).join(", ")]);
          continue;
        }
        if (a.gerekmez) {
          skSatir.push([3, "Kontrol et: mevzuat DSP istemiyor", ...ham, 0, ks, "", "",
            "DSP yalnız çok tehlikeli sınıfta 10 ve üzeri çalışanda gerekir (tam zamanlı hekim gerekiyorsa gerekmez). Katip'teki DSP ataması gerekli mi, kontrol edin"]);
          continue;
        }
        if (a.tam > 0) {
          skSatir.push([3, "Tam zamanlı gerekli: elle kontrol", ...ham, `${a.tam} tam zamanlı + ${a.dk} dk`, ks, "", "",
            `Bu çalışan sayısında ${a.tam} tam zamanlı ${ROL_AD[r].toLocaleLowerCase("tr")} gerekir${a.dk ? ", artan çalışan için " + a.dk + " dk" : ""}. Katip Excel'inde tek sözleşmenin süresi görünür; diğer görevlendirmeleri Katip'te kontrol edin`]);
          continue;
        }
        const asgari = a.dk, fark = ks - asgari;
        const denk = a.birim ? Math.round(ks / a.birim * 10) / 10 : "";
        const cokTaseron = c.tehlike === "cok" && k.tehlike && k.tehlike !== "cok";
        let durum, sira, not = "";
        if (fark < 0) {
          durum = cokTaseron ? "Yetersiz: çok tehlikeli proje taşeronu, süre çok tehlikeli sınıfa göre yukarı güncellenmeli" : "Yetersiz: yukarı güncellenecek"; sira = 1;
          not = (denk !== "" && denk < k.calisan
            ? `Sözleşmedeki süre ${denk} çalışana göre, Katip'te bugün ${k.calisan} çalışan var: çalışan sayısı artmış, süre ${asgari} dk'ya yükseltilmeli. `
            : "") + "Katip Otomasyonu çalışan sayısını gecikmeli alabilir; Otomasyon listede göstermese de süre yetersiz.";
          if (cokTaseron) not = `Katip'te ${TEHLIKE_AD[k.tehlike]} görünüyor ama CRM'de çok tehlikeli projeye bağlı: gerekli ${asgari} dk (çok tehlikeli), Katip'te ${ks} dk. Aşağı çekme listesinden çıkarın, süreyi yukarı güncelleyin.`;
        }
        else if (fark > 0 && cokTaseron) { durum = "Fazla ama aşağı çekilmez"; sira = 4; not = "CRM'de çok tehlikeli proje; Katip'te " + TEHLIKE_AD[k.tehlike] + ". Süre proje sınıfına göre kalır. Katip Otomasyonu'nun aşağı çekme listesinde bu firmanın seçimini kaldırın."; }
        // Aşağı çekme (İlker, 11 Aralık): Katip'te proje proje, sicil üzerinden; yalnız sözleşmesi onaylı ve otomatik güncelleme onayı olanlar.
        // Otomatik onay izni yoksa çekilen süre "Süre Güncellemesi Onayı Bekleyen"de karşı tarafın onayını bekler (İlker: "genelde yapamıyorlar").
        else if (fark > 0 && od.ds === "aktif" && oto === false) { durum = "Fazla ama otomatik onay izni yok: şimdilik çekmeyin"; sira = 4; not = `Onaylı sözleşme, ${ks} dk → ${asgari} dk inebilir ama Katip'te otomatik güncelleme onay izni yok: çekilirse karşı taraf onaylayana kadar "Süre Güncellemesi Onayı Bekleyen"de kalır.`; }
        else if (fark > 0 && od.ds === "aktif") { durum = "Fazla: asgariye çekilebilir"; sira = 2; not = oto === true
          ? `Onaylı sözleşme, otomatik güncelleme onay izni var: ${ks} dk → ${asgari} dk (${fark} dk iner). Katip'te satırı seçip "Seçilenleri Asgari Süreye Çek".`
          : `Onaylı sözleşme: ${ks} dk → ${asgari} dk (${fark} dk iner). Katip'te otomatik güncelleme onayı varsa "Asgari süreye çek"; onayı yoksa işyeri de onaylamalı, şimdilik dokunmayın.`; }
        else if (fark > 0) { durum = "Fazla ama sözleşme onaylı değil: şimdilik çekmeyin"; sira = 4; not = `Katip'te sözleşme durumu: ${onayMetin}. Sözleşme onaylanınca ${asgari} dk'ya çekilebilir.`; }
        else { durum = "Uygun"; sira = 5; if (cokTaseron) not = "Çok tehlikeli proje taşeronu: süre proje sınıfına göre hesaplandı"; }
        skSatir.push([sira, durum, ...ham, asgari, ks, denk, fark, not, onayMetin, otoMetin, rolBaslangic(k, r)]);
        if (sira === 2) { cekSay.satir++; cekSay[r] += fark; if (oto === true) cekSay.otoVar++; }
        if (/otomatik onay izni yok/.test(durum)) cekSay.otoYok++;
      }
    }
    // Çekilebilirler sicil sırasıyla: İlker Katip'te sicil sicil ilerliyor.
    skSatir.sort((a, b) => a[0] - b[0] || (a[0] === 2 ? String(a[5]).localeCompare(String(b[5])) : 0)).forEach(s => sk.push(s.slice(1)));
    sk.forEach((s, i) => { if (i && /^Yetersiz/.test(s[0])) isaret("Süre Kontrolü", i, 0, "kirmizi"); else if (i && /aşağı çekilmez|onaylı değil|onay izni yok/.test(s[0])) isaret("Süre Kontrolü", i, 0); else if (i && /çekilebilir/.test(s[0])) isaret("Süre Kontrolü", i, 0, "gri"); });
    sayfalar.push({ ad: "Süre Kontrolü", satirlar: sk });

    // Çoklu atama (İlker, 11 Aralık): bir işyerinde her rolde en fazla bir devam eden sözleşme olmalı. CRM'de kişi değiştirilip
    // Katip'te eski kişinin sözleşmesi sonlandırılmamışsa aynı rolde iki kişi görünür. Sonlandırmayı İlker Katip'te yapar.
    const CA = "Çoklu Atama";
    const ca = [["Rol", "Sicil no", "İSG Katip müşteri adı", "CRM müşteri adı", "Proje sipariş no", "Katip'te atanan kişi", "Katip sözleşme durumu",
      "Katip sözleşme başlangıcı", "Süre (dk)", "Katip sözleşme ID", "CRM'de atanan kişi", "Ne yapılmalı"]];
    const crmBySicilCa = new Map(E.eslesen.map(x => [x.k.sicil, x.c]));
    // Katip Otomasyonu Excel'i her rolde tek kişi gösterir; çoklu atama ancak İSG Hizmet Sözleşmeleri dışa aktarımıyla görülür.
    const cokluKaynak = !!(o.hizmet || katipSonuc.kaynak === "hizmet");
    const cokluSay = { sicil: 0, satir: 0, igu: 0, ih: 0, dsp: 0, kaynak: cokluKaynak };
    for (const k of katipList) {
      const c = crmBySicilCa.get(k.sicil) || null;
      const hzL = o.hizmet && o.hizmet.kayit ? (o.hizmet.kayit.get(k.sicil) || []) : [];
      let sicilVar = false;
      for (const r of ROLLER) {
        // İSG Hizmet Sözleşmeleri dışa aktarımı yüklendiyse tam sözleşme listesi oradan; yoksa Katip Excel'indeki atamalar.
        const hzR = hzL.filter(g => g.rol === r && durumSinifi(g.statu) !== "sonlanmis")
          .map(g => ({ kisi: g.kisi, sure: g.sure, durum: g.onay || g.statu, bas: g.bas, id: g.id }));
        const liste = (hzR.length ? hzR : k.roller[r]).filter(g => g.kisi);
        const kisiler = [];
        for (const g of liste) if (!kisiler.some(x => ayniKisi(x.kisi, g.kisi))) kisiler.push(g);
        if (kisiler.length < 2) continue;
        sicilVar = true; cokluSay[r]++;
        const ck = c ? c.kisi[r] : "";
        for (const g of kisiler) {
          const id = g.id || ((hzL.find(h => h.rol === r && h.kisi && ayniKisi(h.kisi, g.kisi)) || {}).id || "");
          const bas = g.bas || ((hzL.find(h => h.rol === r && h.kisi && ayniKisi(h.kisi, g.kisi)) || {}).bas || "");
          const crmdeki = ck && ayniKisi(ck, g.kisi);
          const ne = !c ? "Sicil CRM'de eşleşmedi: hangi sözleşmenin kalacağını kontrol edin."
            : !ck ? "CRM'de bu rolde kişi yok: hangi sözleşmenin kalacağını kontrol edin."
            : crmdeki ? "CRM'deki kişi: kalır."
            : "CRM'de atanan kişi bu değil: eski atama olabilir. Kontrol edip Katip'te sözleşmesini sonlandırın.";
          ca.push([ROL_AD[r], k.sicilHam || k.sicil, k.firma, c ? c.musteri : "", c ? c.projeNo : "", g.kisi, g.durum || "", bas,
            g.sure == null ? "" : g.sure, id, ck || "", ne]);
          cokluSay.satir++;
          if (c && ck && !crmdeki) { isaret(CA, ca.length - 1, 5, "kirmizi"); isaret(CA, ca.length - 1, 11, "kirmizi"); }
          else if (!crmdeki) isaret(CA, ca.length - 1, 11);
        }
      }
      if (sicilVar) cokluSay.sicil++;
    }
    if (ca.length === 1) ca.push(cokluKaynak ? ["Yok", "", "", "", "", "", "", "", "", "", "", ""]
      : ["Bu kontrol canlı Katip panelinde yapılır: Katip › İSG Hizmet Sözleşmeleri › Devam Eden sayfasında paneli açın, aynı işyerinde aynı rolde birden fazla devam eden sözleşme orada listelenir. (Katip Otomasyonu Excel'i her rolde tek kişi gösterir.)", "", "", "", "", "", "", "", "", "", "", ""]);
    sayfalar.push({ ad: CA, satirlar: ca });

    // M5: atama süzgeci (2. aşama)
    const az = [["Sonuç", "CRM müşteri adı", "İSG Katip müşteri adı", "Proje sipariş no", "Sicil no", "Rol", "CRM'de atanan kişi", "Katip çalışan", "Dayanak"]];
    const azS = [];
    for (const { c, k } of E.eslesen) {
      // İlker (11 Aralık): çalışan sayısı 0'a düşen firmanın ataması otomatik düşer, sözleşmesi çekilmez; atama önerilmez.
      if (k.calisan === 0) { azS.push([4, "Çalışan sayısı 0: atama ve sözleşme yok", c.musteri, k.firma, c.projeNo, c.sicilHam, "", "", 0, "Haftalık Kontrol 4. bölüm"]); continue; }
      const ger = gerekliRoller(c, k.calisan, K, k.tehlike);
      for (const r of ROLLER) {
        const var_ = rolVar(k, r);
        if (ger[r] && !var_ && !bayiMi(c)) {
          // Sözleşmesi sonlanmış (ör. belirlenen sürede onaylanmadığı için) rol yeniden atama adayıdır.
          // Yalnız süresi içinde onaylanmadığı için düşen sözleşme yeniden atama adayıdır; iptal edilenler değil (İlker, 11 Aralık).
          const son = k.sonlanan.filter(x => (x.rol === r || !x.rol) && sonlanmaNedeni(x) === "onay");
          const sonNot = son.length ? ". Süresi içinde onaylanmadığı için düşmüş: yeniden atama" : "";
          azS.push([1, "Atanacak", c.musteri, k.firma, c.projeNo, c.sicilHam, ROL_AD[r], c.kisi[r] || "CRM'de isim yok", k.calisan, ger.kaynak + ": " + (c.atamaTuru || c.projeTuru) + sonNot]);
        }
        else if (!ger[r] && var_) azS.push([2, "Hizmet alınmıyor görünüyor ama Katip'te atama var", c.musteri, k.firma, c.projeNo, c.sicilHam, ROL_AD[r], c.kisi[r], k.calisan, (ger.kaynak || "CRM") + ": " + (c.atamaTuru || c.projeTuru || "boş")]);
      }
    }
    for (const k of E.katipYalniz) azS.push([3, "Listeden çıkar: CRM'de aktif proje yok", "", k.firma, "", k.sicilHam || k.sicil, "", "", k.calisan, "Eşleşmedi sayfasına bakın"]);
    azS.sort((a, b) => a[0] - b[0]).forEach(s => az.push(s.slice(1)));
    sayfalar.push({ ad: "Atama Süzgeci", satirlar: az });

    // Atanacaklar (İlker, 11 Aralık): gün aralığından bağımsız ana kontrol. CRM'deki her aktif projede Proje Türü'nün gerektirdiği
    // her rol Katip "Atama Durumu"nda atanmış mı? Katip'in kırmızısına tek başına güvenilmez: yalnız hekim alan yerde uzman da kırmızıdır.
    // Satırlar Katip dosyasının düzenindedir (T.C. kolonları yok); sonuna atanacak rol ve açıklama eklenir.
    const hb = katipSonuc.hamBaslik && katipSonuc.hamBaslik.length ? katipSonuc.hamBaslik : ["Hizmet Alan İşyeri Unvanı", "Hizmet Alan İşyeri SGK/DETSİS No", "Çalışan Sayısı", "Tehlike Sınıfı"];
    const hIdx = katipSonuc.hamBaslik && katipSonuc.hamBaslik.length ? katipSonuc.hamIdx : { igu: -1, ih: -1, dsp: -1 };
    const hSicil = katipSonuc.hamBaslik && katipSonuc.hamBaslik.length ? katipSonuc.sicilHam : 1;
    const EK = ["Atanacak rol", "Ne zamandan beri boş", "CRM müşteri adı", "Proje sipariş no", "CRM Proje Türü", "Hizmet kapsam alanı", "Bayi referans kanalı", "Açıklama"];
    // Ünvan ve adres kaynağına göre ayrı kolonda (İlker, 11 Aralık 21:37): Katip kolonu yalnız Katip'ten dolar, sicil Katip'te
    // yoksa "Katip'te yok" yazar; CRM'deki müşteri adı ve adres hemen yanındaki "(CRM)" kolonundadır.
    const iUnvan = hb.findIndex(h => /unvan/.test(norm(h))), iAdres = hb.findIndex(h => /adres/.test(norm(h)));
    const hbY = [], kolY = [];
    hb.forEach((h, i) => {
      kolY[i] = hbY.length;
      if (i === iUnvan) hbY.push(h + " (Katip)", h + " (CRM)");
      else if (i === iAdres) hbY.push(h + " (Katip)", h + " (CRM)");
      else hbY.push(h);
    });
    const genislet = (r, k, c) => {
      const y = [];
      r.forEach((v, i) => {
        if (i === iUnvan) y.push(k ? v : "Katip'te yok", c ? c.musteri : "");
        else if (i === iAdres) y.push(k ? v : "Katip'te yok", c ? [c.adres, c.il].filter(Boolean).join(", ") : "");
        else y.push(v);
      });
      return y;
    };
    const at = [["Sonuç", ...hbY, ...EK]];
    const atS = [];
    const kMapA = new Map(katipList.map(k => [k.sicil, k]));
    const katipSatir = (k, c) => {
      if (k && k.ham) return genislet(k.ham.slice(), k, c);
      const r = hb.map(() => "");
      if (!katipSonuc.hamBaslik || !katipSonuc.hamBaslik.length) { r[0] = k ? k.firma : ""; r[2] = k && k.calisan != null ? k.calisan : ""; r[3] = k ? TEHLIKE_AD[k.tehlike] : ""; }
      else if (k) { const iF = hb.findIndex(h => /unvan/.test(norm(h))); if (iF >= 0) r[iF] = k.firma; }
      if (hSicil >= 0) r[hSicil] = k ? (k.sicilHam || k.sicil) : (c ? c.sicilHam : "");
      return genislet(r, k, c);
    };
    const bosSure = (k, r) => {
      const son = k ? (k.sonlanan || []).filter(x => x.rol === r && x.bitis) : [];
      if (son.length) return `Son sözleşme ${son[son.length - 1].bitis} tarihinde bitti (${sonlanmaNedeni(son[son.length - 1]) === "onay" ? "süresi içinde onaylanmadı" : "sonlandı"})`;
      if (g && k && g.s[k.sicil]) {
        const x = g.s[k.sicil]; let vardi = "", dustu = "";
        for (const [d, v] of x.r || []) { if (d >= tarih) break; if (String(v).split("|").includes(r)) { vardi = d; dustu = ""; } else if (vardi && !dustu) dustu = d; }
        if (dustu) return `${fmtTarih(dustu)} çalıştırmasından beri yok (en son ${fmtTarih(vardi)} günü vardı)`;
        if (g.gunler.some(d => d < tarih)) return `Araç ilk çalıştığı ${fmtTarih(g.gunler[0])} gününden beri boş`;
      }
      return "Bilinmiyor (Katip tarih vermiyor; araç bundan sonra izler)";
    };
    const atSay = { firma: 0, igu: 0, ih: 0, dsp: 0, kontrol: 0, bolgeBos: 0 };
    const ekle = (sira, sonuc, k, c, roller, ne, aciklama) => {
      const satir = katipSatir(k, c);
      atS.push({ sira, ad: k ? k.firma : c ? c.musteri : "", sicil: k ? k.sicil : c ? c.sicil : "", roller,
        // Katip'teki çoklu atama planı için (İlker, 11 Aralık 22:42): firma, sicil, gerekli roller ve CRM'de yazan kişiler. T.C. yok.
        plan: sonuc === "Atanacak" ? { sicil: k ? k.sicil : c ? c.sicil : "", firma: k ? k.firma : c ? c.musteri : "", musteri: c ? c.musteri : "", projeNo: c ? c.projeNo : "",
          calisan: k && k.calisan != null ? k.calisan : c ? c.calisan : null, tehlike: (c && c.tehlike === "cok" ? "cok" : "") || (k && k.tehlike) || (c && c.tehlike) || "",
          roller: roller.slice(), crmKisi: Object.fromEntries(roller.map(r => [r, c && c.kisi ? c.kisi[r] || "" : ""])) } : null, bolgeBos: !!(bolge && c && bolgeDurumu(c, o.bolge) === "bos"), satir: [sonuc, ...satir, roller.map(r => ROL_AD[r]).join(" + "), ne, c ? c.musteri : "", c ? c.projeNo : "", c ? (c.projeTuru || c.atamaTuru) : "", c ? (c.bolge || (bolge ? "Boş: CRM'de doldurun" : "")) : "", kanalMetni(c), aciklama] });
    };
    const crmGoruldu = new Set();
    let tedSay = 0;
    for (const c of crmList) {
      const k = c.sicil && !c.sicilSorun ? kMapA.get(c.sicil) || null : null;
      if (k) crmGoruldu.add(k.sicil);
      const n = k && k.calisan != null ? k.calisan : c.calisan;
      if (n === 0) continue; // çalışanı 0 olan firmanın ataması düşer; atama ve sözleşme yok (Haftalık Kontrol 4. bölüm)
      if (bayiMi(c)) {
        const gerB = gerekliRoller(c, n, K, k && k.tehlike);
        const eksikB = ROLLER.filter(r => gerB[r] && !(k && rolVar(k, r)));
        if (eksikB.length) bayiDisi.push({ c, k, eksik: eksikB });
        continue;
      }
      // Atanacaklar'da yalnız gerçekten atama bekleyen roller kalır (İlker, 11 Aralık: "kontrol et listesi hepsi uzun zamandır
      // atamaları devam eden yerler"). Sicili okunamayan ya da Proje Türü boş projeler yalnız CRM Uyarıları'nda görünür.
      if (!c.sicil || c.sicilSorun) continue;
      const ger = gerekliRoller(c, n, K, k && k.tehlike);
      if (!ger.kaynak && !ger.dsp) continue;
      if (!k) {
        if (tedMi(c)) { tedSay++; continue; }
        const roller = ROLLER.filter(r => ger[r]);
        const oneri = sicilOnerisi(c.sicil, katipList, c.musteri + " " + c.proje);
        ekle(2, "Atanacak", null, c, roller, "Bilinmiyor: sicil Katip listesinde hiç yok",
          "Bu sicil Katip'in Atama Durumu listesinde yok: atama hiç yapılmamış ya da CRM sicili hatalı. Önce sicili kontrol edin" + (oneri ? ". Öneri: " + oneri : "") +
          (c.adres || c.il ? "" : ". CRM proje sayfasında adres alanı okunamadı"));
        continue;
      }
      let eksik = ROLLER.filter(r => ger[r] && !rolVar(k, r));
      // CRM'de DSP adı yazılı ama mevzuat DSP istemiyor: atama beklenmez, CRM Uyarıları'nda "DSP alanı gereksiz dolu" olarak çıkar.
      if (eksik.length) {
        const bs = eksik.map(r => bosSure(k, r));
        const ne = new Set(bs).size === 1 ? bs[0] : eksik.map((r, i) => ROL_AD[r] + ": " + bs[i]).join(" · ");
        const dspNot = eksik.includes("dsp") ? `DSP gerekçesi: ${/diger sag/.test(norm(c.projeTuru)) ? "proje türü Diğer Sağlık Personeli" : "çok tehlikeli sınıf ve " + n + " çalışan (mevzuat: 10 ve üzeri çalışanda DSP gerekir)"}. ` : "";
        const crmAd = eksik.filter(r => c.kisi[r]).map(r => `CRM'de ${ROL_AD[r]}: ${c.kisi[r]}`);
        ekle(1, "Atanacak", k, c, eksik, ne, `${ger.kaynak}: ${c.projeTuru || c.atamaTuru}. Katip'te ${eksik.map(r => ROL_AD[r]).join(" ve ")} yok. ` + dspNot +
          (crmAd.length ? crmAd.join(", ") + " yazıyor; Katip'te atanmamış ya da düşmüş, CRM'i de kontrol edin." : ""));
      }
      // Katip kırmızı gösteriyor ama CRM bu rolü istemiyor: yalnız DSP için sor (Katip DSP'yi yalnız gerekince kırmızı yapar).
    }
    // Katip'te kırmızı rol olup CRM'de aktif projesi olmayan siciller Atanacaklar'a girmez; Eşleşmedi sayfasında "kırmızı rol" notuyla görünür.
    atS.sort((a, b) => a.sira - b.sira || String(a.ad || "").localeCompare(String(b.ad || ""), "tr"));
    for (const x of atS) {
      at.push(x.satir); const i = at.length - 1;
      if (x.satir[0] === "Atanacak") {
        atSay.firma++; for (const r of x.roller) atSay[r]++;
        isaret("Atanacaklar", i, 0, "kirmizi");
        for (const r of x.roller) if (hIdx[r] >= 0) isaret("Atanacaklar", i, kolY[hIdx[r]] + 1, "kirmizi");
      } else { atSay.kontrol++; isaret("Atanacaklar", i, 0); }
      if (x.bolgeBos) { atSay.bolgeBos++; isaret("Atanacaklar", i, 1 + hbY.length + EK.indexOf("Hizmet kapsam alanı")); }
    }
    if (at.length === 1) at.push(["Atanacak rol yok", ...hbY.map(() => ""), ...EK.map(() => "")]);
    const atanacakSayfa = { ad: "Atanacaklar", satirlar: at };
    hk.push(["5. Bayi referans kanalı olan projeler (Atanacaklar listesine alınmadı)", "", "", "", "", "", ""]);
    for (const { c, k, eksik } of bayiDisi) hk.push(["", c.musteri, k ? k.firma : "", c.projeNo, c.sicilHam, eksik.map(r => ROL_AD[r]).join(", "),
      `${c.bayi.etiket}: ${c.bayi.deger}. Katip'te ${eksik.map(r => ROL_AD[r]).join(" ve ")} yok; bayi projesi olduğu için atanacak sayılmadı.`]);
    if (!bayiDisi.length) hk.push(["", crmList.some(c => c.bayi && c.bayi.alanVar) ? "Yok" : "CRM'de bayi / referans kanalı alanı okunamadı", "", "", "", "", ""]);
    const bayiEtiketler = [...new Set(crmList.map(c => c.bayi && c.bayi.etiket).filter(Boolean))];

    // DSP uyarısı: mevzuat (İSG Hizmetleri Yön. md.5) çok tehlikeli sınıfta 10 ve üzeri çalışanda DSP ister; tam zamanlı hekim gerekiyorsa istemez.
    const esik = mevz(K).dsp.esik;
    const kMapT = new Map(katipList.map(k => [k.sicil, k]));
    const du = [["Durum", "CRM müşteri adı", "İSG Katip müşteri adı", "Proje sipariş no", "Proje adı", "Sicil no", "Tehlike sınıfı", "Çalışan sayısı (şimdi)",
      "Önceki çalıştırmadaki sayı", "CRM'de DSP", "DSP onay durumu", "Not"]];
    const duS = [];
    for (const c of crmList) {
      const k = kMapT.get(c.sicil) || null;
      const n = k && k.calisan != null ? k.calisan : c.calisan;
      if (n == null || n < esik) continue;
      const sinif = (c.tehlike === "cok" ? "cok" : "") || (k && k.tehlike) || c.tehlike || "";
      const gerD = gerekliRoller(c, n, K, k && k.tehlike);
      if (sinif && !gerD.dsp) continue;
      if (!sinif && !gerD.ih) continue;
      if (bayiMi(c)) continue;
      const od = onayDurumu(c, k, "dsp");
      const adYok = !c.kisi.dsp;
      if (od.ds === "aktif" && !adYok) continue;
      const once = g && k ? gecmisOnceki(g, k.sicil, tarih) : null;
      const onceN = once && once.c != null ? once.c : null;
      const artis = onceN != null && onceN < esik ? `Çalışan sayısı önceki çalıştırmada ${onceN} idi, şimdi ${n}. ` : onceN != null ? "" : "Önceki çalıştırma verisi yok. ";
      const dayanak = `Dayanak: İSG Hizmetleri Yönetmeliği md.5 (çok tehlikeli, ${esik} ve üzeri çalışan); süre ${dspBirim(n, mevz(K))} dk/çalışan.`;
      let durum, sira;
      if (!sinif) { durum = "Kontrol et: tehlike sınıfı yok"; sira = 2; }
      // Onay Katip'ten geliyorsa Katip'te DSP atanmış, CRM'de adı yok: uyuşmazlık (kırmızı). Onay yalnız CRM'in onay alanından geliyorsa CRM kendi içinde tutarsız.
      else if (od.ds === "aktif" && /^Katip/.test(od.kaynak)) { durum = "Uyuşmazlık: Katip'te DSP onaylı, CRM'de DSP adı yok"; sira = 2; }
      else if (od.ds === "aktif") { durum = "Uyuşmazlık: CRM'de DSP onay alanı dolu, DSP adı yok"; sira = 2; }
      else if (od.ds === "bekliyor") { durum = "DSP ataması onay bekliyor"; sira = 3; }
      else { durum = "DSP ataması gerekiyor"; sira = 1; }
      duS.push([sira, durum, c.musteri, k ? k.firma : "", c.projeNo, c.proje, c.sicilHam, TEHLIKE_AD[sinif] || "", n, onceN == null ? "" : onceN,
        c.kisi.dsp || (c.ham.dsp || "boş"), od.metin ? od.metin + " (" + od.kaynak + ")" : "yok",
        od.ds === "aktif" && /^Katip/.test(od.kaynak) ? `Katip'te DSP: ${rolKisi(k, "dsp") || "adı okunamadı"} (onaylı). CRM'deki DSP alanı ${c.ham.dsp ? "\"" + c.ham.dsp + "\"" : "boş"}: CRM'e DSP adını yazın.` :
        od.ds === "aktif" ? `CRM'deki "İsg Katip Dsp Onay Durumu" alanı "${od.metin}" diyor ama DSP adı ${c.ham.dsp ? "\"" + c.ham.dsp + "\"" : "boş"} ve Katip'te DSP ${k && rolVar(k, "dsp") ? "var" : "yok"}. CRM'deki onay alanını ya da DSP adını düzeltin.` :
        artis + (sinif ? "Çok tehlikeli sınıf, DSP ataması gerekiyor. " : "") + dayanak]);
    }
    duS.sort((a, b) => a[0] - b[0]).forEach(x => du.push(x.slice(1)));
    du.forEach((x, i) => { if (i && /^(DSP ataması gerekiyor|Uyuşmazlık)/.test(x[0])) isaret("DSP Uyarısı", i, 0, "kirmizi"); });
    if (du.length === 1) du.push(["Yok", "", "", "", "", "", "", "", "", "", "", ""]);
    sayfalar.push({ ad: "DSP Uyarısı", satirlar: du });

    // Sözleşme durumu ve şantiye (sicil kökü) grupları. Sözleşme yalnız onaylı atamada ve çalışanı olan firmada çekilir (İlker, 11 Aralık).
    const gruplar = new Map();
    for (const c of crmList) { const kk = sicilKok(c.sicil); if (!kk) continue; if (!gruplar.has(kk)) gruplar.set(kk, []); gruplar.get(kk).push(c); }
    const cogunluk = arr => { const m = new Map(); for (const c of arr) { const a = norm(c.musteri); if (a) m.set(a, (m.get(a) || 0) + 1); } let en = "", n = 0; for (const [a, v] of m) if (v > n) { en = a; n = v; } return en; };
    const grupMusteri = new Map([...gruplar].map(([kk, arr]) => [kk, cogunluk(arr)]));
    const sd = [["Sonuç", "Şantiye (sicil kökü)", "Aracı no", "Şantiye ana işveren (000)", "CRM müşteri adı", "Proje sipariş no", "Proje adı", "Sicil no", "Çalışan",
      "Rol", "Onay durumu", "Not"]];
    const sdS = [];
    for (const [kk, arr] of gruplar) {
      const ana = arr.find(c => araciNo(c.sicil) === "000");
      for (const c of arr) {
        const k = kMapT.get(c.sicil) || null;
        const n = k && k.calisan != null ? k.calisan : c.calisan;
        const baska = [...grupMusteri].find(([kk2, m]) => kk2 !== kk && m && m === norm(c.musteri) && m !== grupMusteri.get(kk));
        const adNot = baska ? "Müşteri adı başka bir şantiyenin adı; sicil bu şantiyede. İlker'e sor." : "";
        for (const r of ROLLER) {
          // Sözleşme Katip'ten çekilir: sicil ya da rol Katip'te yoksa satır üretilmez (İlker, 11 Aralık 21:48: Katip'te olmayan
          // sicil için yalnız CRM'deki onay alanına bakıp "Sözleşme çekilebilir" deniyordu). Bu siciller Eşleşmedi sayfasında.
          if (!k || !rolVar(k, r)) continue;
          const od = onayDurumu(c, k, r);
          if (!od.ds || od.ds === "gereksiz" || od.ds === "sonlanmis" || od.ds === "planli") continue;
          let sonuc, sira;
          if (od.ds === "aktif" && n === 0) { sonuc = "Kontrol et: çalışan 0 ama onaylı"; sira = 1; }
          else if (od.ds === "aktif" && n == null) { sonuc = "Kontrol et: çalışan sayısı yok"; sira = 2; }
          else if (od.ds === "aktif") { sonuc = "Sözleşme çekilebilir"; sira = 4; }
          else { sonuc = "Sözleşme yok: atama onay bekliyor"; sira = 3; }
          sdS.push([kk, araciNo(c.sicil), sira, sonuc, ana ? (ana.proje || ana.musteri) : "CRM'de 000 kaydı yok", c.musteri, c.projeNo, c.proje, c.sicilHam, n == null ? "" : n,
            ROL_AD[r], od.metin + (od.kaynak ? " (" + od.kaynak + ")" : ""), [od.ds === "aktif" && !c.kisi[r] ? (/^Katip/.test(od.kaynak) ? `Uyuşmazlık: Katip'te ${ROL_AD[r]} onaylı (${rolKisi(k, r) || "adı okunamadı"}), CRM'de ${ROL_AD[r]} adı yok. CRM'e yazın.` : `Uyuşmazlık: CRM'deki onay alanı "${od.metin}" diyor ama ${ROL_AD[r]} adı yok. CRM'i düzeltin.`) : "", adNot].filter(Boolean).join(" ")]);
        }
      }
    }
    sdS.sort((a, b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0);
    sdS.forEach(x => sd.push([x[3], x[0], x[1], ...x.slice(4)]));
    sd.forEach((x, i) => { if (!i) return; if (/^Kontrol et/.test(x[0])) isaret("Sözleşme Durumu", i, 0); if (/^Uyuşmazlık/.test(x[11])) isaret("Sözleşme Durumu", i, 11, "kirmizi"); else if (x[11]) isaret("Sözleşme Durumu", i, 4); });
    sayfalar.push({ ad: "Sözleşme Durumu", satirlar: sd });

    // CRM Uyarıları (İlker, 11 Aralık): eskiden eksik ya da yanlış girilmiş CRM kayıtları; her satırda ne düzeltileceği yazar. Araç CRM'e yazmaz.
    const cu = [["CRM müşteri adı", "Proje sipariş no", "Proje adı", "Sicil no", "Alan", "CRM'deki değer", "Katip'teki değer", "Ne yapılmalı"]];
    const cuS = [];
    const uy = (c, alan, crmV, katV, ne) => cuS.push([c.musteri, c.projeNo, c.proje, c.sicilHam, alan, crmV == null ? "" : crmV, katV == null ? "" : katV, ne]);
    for (const c of crmList) {
      const k = c.sicil ? kMapT.get(c.sicil) || null : null;
      if (c.sicilSorun) uy(c, "Proje SGK Sicil No", c.sicilHam, "", "Sicili 26 hane olarak düzeltin (" + c.sicilSorun + ")");
      else if (!k && !tedMi(c)) uy(c, "Proje SGK Sicil No", c.sicilHam, "yok", "Bu sicil Katip Excel'inde yok: sicili ya da projenin aktifliğini kontrol edin (Eşleşmedi sayfası)");
      if (!norm(c.projeTuru) && !norm(c.atamaTuru)) uy(c, "Proje Türü", "", "", "Proje Türünü seçin (OSGB / İş Güvenliği Uzmanı / İşyeri Hekimi / Diğer Sağlık Personeli)");
      if (!c.tehlike) uy(c, "Tehlike Sınıfı", c.tehlikeHam, k ? TEHLIKE_AD[k.tehlike] : "", (norm(c.tehlikeHam) ? `CRM'de "${c.tehlikeHam}" yazıyor, bu bir tehlike sınıfı değil. ` : "") + "CRM'de tehlike sınıfını seçin" + (k && k.tehlike ? ` (Katip'te ${TEHLIKE_AD[k.tehlike]}; rapor şimdilik Katip'tekini kullandı)` : ""));
      else if (k && k.tehlike && k.tehlike !== c.tehlike && c.tehlike !== "cok") uy(c, "Tehlike Sınıfı", TEHLIKE_AD[c.tehlike], TEHLIKE_AD[k.tehlike], "Sınıfı kontrol edin; Katip'teki sınıf farklı");
      if (c.calisan == null) uy(c, "Çalışan Sayısı", "", k ? k.calisan : "", "Çalışan sayısını girin");
      else if (k && k.calisan != null && k.calisan !== c.calisan) uy(c, "Çalışan Sayısı", c.calisan, k.calisan, "Katip'teki sayıyla güncelleyin");
      const n = k && k.calisan != null ? k.calisan : c.calisan;
      if (n === 0) continue; // çalışanı 0 olan firmada atama alanları beklenmez
      const ger = gerekliRoller(c, n, K, k && k.tehlike);
      for (const r of ROLLER) {
        if (r === "dsp" && dspDisi(k, ger)) continue;
        const od = onayDurumu(c, k, r);
        if (ger[r] && r !== "dsp" && !c.kisi[r]) uy(c, r === "igu" ? "Atanan Uzman" : "Atanan Doktor", c.ham[r], rolKisi(k, r), "Atanan kişiyi yazın (" + (ger.kaynak || "kural") + " bu rolü gerektiriyor)");
        if (ger[r] && r !== "dsp" && c.kisi[r] && c.sureEtiket[r] && c.sure[r] == null) uy(c, c.sureEtiket[r], "", rolSure(k, r), "Görev saatini girin");
        if (r === "dsp" && c.kisi.dsp && !ger.dsp && !(k && rolVar(k, "dsp"))) {
          const sinifU = (c.tehlike === "cok" ? "cok" : "") || (k && k.tehlike) || c.tehlike;
          uy(c, "Atanan Diğer Sağ. Per.", c.kisi.dsp, "DSP yok", `Bilgi: CRM'de DSP alanında bir ad kayıtlı ama mevzuat bu projede DSP istemiyor (${TEHLIKE_AD[sinifU] || "sınıf yok"}, ${n == null ? "çalışan sayısı yok" : n + " çalışan"}; DSP yalnız çok tehlikeli sınıfta 10 ve üzeri çalışanda gerekir). Alan proje sayfasında görünmüyorsa gizlenmiş eski bir değerdir, uyuşmazlık sayılmadı`);
        }
        if (r === "dsp" && od.ds === "aktif" && !c.kisi.dsp) uy(c, "Atanan Diğer Sağ. Per.", c.ham.dsp || "boş", rolKisi(k, "dsp") || od.metin, "DSP onaylı görünüyor: DSP adını yazın ya da onay durumunu düzeltin");
        if (k && c.kisi[r] && rolKisi(k, r) && !k.roller[r].some(g => ayniKisi(g.kisi, c.kisi[r]))) uy(c, "Atanan " + ROL_AD[r], c.kisi[r], rolKisi(k, r), "Atanan kişi Katip'tekiyle aynı değil: CRM'i güncelleyin");
        const cv = c.katipOnay && c.katipOnay[r], kat = k ? k.roller[r].filter(g => g.ds) : [];
        if (cv && kat.length && durumSinifi(cv) !== od.ds) uy(c, "İsg Katip " + ROL_AD[r] + " Onay Durumu", cv, od.metin, "Onay durumunu Katip'tekiyle güncelleyin");
      }
      const kk = sicilKok(c.sicil);
      if (kk) { const baska = [...grupMusteri].find(([kk2, m]) => kk2 !== kk && m && m === norm(c.musteri) && m !== grupMusteri.get(kk)); if (baska) uy(c, "Müşteri Adı", c.musteri, "", "Müşteri adı başka bir şantiyenin; sicil bu şantiyede. Müşteri adını ya da sicili kontrol edin"); }
    }
    cuS.sort((a, b) => String(a[0]).localeCompare(String(b[0]), "tr") || String(a[1]).localeCompare(String(b[1])));
    cuS.forEach(x => cu.push(x));
    if (cu.length === 1) cu.push(["Uyarı yok", "", "", "", "", "", "", ""]);
    sayfalar.push({ ad: "CRM Uyarıları", satirlar: cu });

    // M6 (parça): sicil kontrolü
    const sc = [["Taraf", "Ad", "Proje sipariş no", "Sicil (olduğu gibi)", "Sorun", "Olası düzeltme (öneri)"]];
    for (const c of crmList) if (c.sicilSorun) sc.push(["CRM", c.musteri + (c.proje ? " / " + c.proje : ""), c.projeNo, c.sicilHam, c.sicilSorun, sicilOnerisi(c.sicil, katipList, c.musteri + " " + c.proje)]);
    for (const s of katipSonuc.sorunlu) sc.push(["Katip Excel", "satır " + s.satir, "", s.ham, s.sorun, ""]);
    sayfalar.push({ ad: "Sicil Kontrolü", satirlar: sc });

    // Özet (ilk sayfa)
    const say = r => m1[r].length - 1;
    const oz = [
      ["Katip–CRM Eşleştirme Raporu", ""],
      ["Rapor tarihi", fmtTarih(tarih)],
      ["Eşleştirme", "Tam SGK sicil numarası (yalnız boşluk/nokta/tire ayraçları atılır)"],
      ["CRM'de okunan proje", crmList.length],
      ["Katip Excel'indeki sicil", katipList.length],
      ["Katip kaynağı", katipSonuc.kaynak === "hizmet" ? "Katip › İSG Hizmet Sözleşmeleri dışa aktarımı (canlı veri)" : "Katip Otomasyonu Excel'i" + (o.hizmet ? " + İSG Hizmet Sözleşmeleri dışa aktarımı (otomatik onay izni için)" : "")],
      ["Eşleşen proje", E.eslesen.length],
      ["Atanacaklar (firma)", `${atSay.firma} firma: ${atSay.igu} uzman, ${atSay.ih} hekim, ${atSay.dsp} DSP ataması`],
      ["Eşleşmedi (CRM tarafı)", E.crmYalniz.length],
      ["Eşleşmedi (Katip tarafı)", E.katipYalniz.length],
      ["Uzman / Hekim / DSP sayfası satırı", `${say("igu")} / ${say("ih")} / ${say("dsp")}`],
      ["Katip'te ataması yok (gerekli rol)", n1],
      ["Ataması düşmüş", n2],
      ["Sonlanan sözleşme", n3],
      ["Çalışan sayısı sıfır", n4],
      ["CRM uyarısı (düzeltilecek alan)", cuS.length],
      ["DSP uyarısı (çok tehlikeli, " + esik + "+ çalışan, DSP onaylı değil)", du.filter((x, i) => i && /^DSP ataması gerekiyor/.test(x[0])).length + " gerekiyor, " + du.filter((x, i) => i && x[0] !== "Yok" && !/^DSP ataması gerekiyor/.test(x[0])).length + " kontrol / onay bekliyor"],
      ["Mevzuat tablosu", `${mevz(K).kaynak}. Okunma tarihi: ${mevz(K).okunma}.`],
      ["Mevzuat kuralları", MEVZUAT_OZET],
      ["", ""],
      ["Renkler", "Sarı: CRM ile Katip farklı. Kırmızı: gerekli rolde Katip ataması yok / süre yetersiz."],
      ["CRM görev saati birimi", birim === "saat" ? "Saat (Katip dakikasıyla karşılaştırırken 60 ile çarpıldı)" : birim === "dk" ? "Dakika" : "Seçilmedi: CRM süresi olduğu gibi yazıldı, Katip ile farkı işaretlenmedi"],
      ["DSP süresi", "CRM'de DSP süre alanı yok; DSP için yalnız isim karşılaştırılır"],
      ["Not", "Araç hiçbir yere yazmaz. Eşleşmeyenler tahmin edilmez; Eşleşmedi sayfasındaki öneriler yalnız ipucudur."]
    ];
    if (bolge) {
      oz.splice(4, 0,
        ["Bölge (Hizmet Kapsam Alanı)", `Yalnız "${o.bolge}" projeleri: ${bolge.ic.length} proje.` + (bolge.bos.length ? ` Alanı boş ${bolge.bos.length} proje de bu raporda, Atanacaklar'da sarı işaretli.` : "") + (bolge.dis.length ? ` Başka bölgedeki ${bolge.dis.length} proje rapora alınmadı.` : "")],
        ["Bölge notu", "Katip'te olup CRM'de bulunamayan sicil, CRM'de Hizmet Kapsam Alanı boş ya da farklı girilmiş bir proje olabilir; Eşleşmedi sayfasından CRM'de kontrol edin."]);
    } else if (o.bolge) oz.splice(4, 0, ["Bölge (Hizmet Kapsam Alanı)", "CRM'de Hizmet Kapsam Alanı bulunamadı: bölge ayrımı yapılmadı, tüm projeler bu raporda"]);
    (o.uyarilar || []).forEach(u => oz.push(["Uyarı", u]));
    sayfalar.unshift(atanacakSayfa);
    sayfalar.unshift({ ad: "Özet", satirlar: oz, ozet: true });

    return { sayfalar, vurgu, E, atama: atS.filter(x => x.plan).map(x => x.plan), sayilar: { uyusmaz: suSatir.length, uyusmazKirmizi: suSatir.filter(x => x[1]).length,
      bayi: { cikarilan: bayiDisi.length, projeler: crmList.filter(bayiMi).length, etiketler: bayiEtiketler, okunmamis: crmList.filter(c => !c.bayiOkundu).length, sirketYok: crmList.filter(c => c.bayiOkundu && c.sirketYok).length, crmEtiketler: (o.crmEtiketler || []).filter(e => !TC.test(norm(e))) },
      cuSay: cuS.length, tedarikci: { proje: tedSay, iller: tedIller.length ? (o.tedarikciIller == null ? TEDARIKCI_ILLER : tedarikciListesi(o.tedarikciIller).length ? String(o.tedarikciIller) : "") : "", ilOkunan: crmList.filter(c => c.il).length }, eslesen: E.eslesen.length, crmYalniz: E.crmYalniz.length, katipYalniz: E.katipYalniz.length, n1, n2, n3, n4, atanacak: atSay, asagiCek: cekSay, coklu: cokluSay, katipKaynak: katipSonuc.kaynak || "otomasyon",
      bolge: bolge ? { ic: bolge.ic.length, dis: bolge.dis.length, bos: bolge.bos.length, alanVar: true } : o.bolge ? { alanVar: false } : null } };
  }


  // ---------- Sade rapor (İlker, 11 Aralık: "altta çok sheet var, hiç profesyonel değil") ----------
  // raporHazirla'nın ayrıntılı sayfaları 9 sayfada toplanır: tekrar edenler atılır, küçükler Haftalık Kontrol'e bölüm olarak girer.
  // Her sayfanın üstünde ne olduğu ve renklerin anlamı yazar (İlker: "renklerin açıklaması görünür bir yerde olsun").
  const SAYFA_REHBER = {
    "Özet": { renk: "FF1F3864", aciklama: "Raporun kısa özeti ve sayfaların ne işe yaradığı." },
    "Atanacaklar": { renk: "FFC00000", aciklama: "Yalnız atama bekleyen roller: CRM'e ve mevzuata göre gerekli olup Katip'te sözleşmesi olmayan roller. Satırlar Katip dosyasının düzeninde, sonda açıklama var. CRM'de düzeltilecek alanlar (sicil, Proje Türü, gereksiz DSP adı) CRM Uyarıları sayfasındadır.",
      lejant: [["kirmizi", "Atanacak: gerekli rol Katip'te yok (rol kolonu da kırmızı)"], ["sari", "Hizmet kapsam alanı CRM'de boş"]] },
    "Uyuşmazlıklar": { renk: "FFED7D31", aciklama: "Katip ile CRM'de atanan kişi ya da görev süresi farklı olan projeler.",
      lejant: [["kirmizi", "Farklı kişi, bir tarafta kişi yok ya da süre farkı büyük (30 dk ve üstü ya da %20 ve üstü)"], ["sari", "Süre farkı küçük"]] },
    "Çoklu Atama": { renk: "FFC00000", aciklama: "Aynı işyerinde aynı rolde (uzman, hekim ya da DSP) birden fazla devam eden sözleşme. Her rolde en fazla bir sözleşme olmalı. CRM'de kişi değiştirilip Katip'te eski sözleşme sonlandırılmadıysa burada görünür. Araç Katip'te hiçbir şeyi sonlandırmaz.",
      lejant: [["kirmizi", "CRM'de atanan kişi bu değil: eski atama olabilir, kontrol edip sonlandırın"], ["sari", "CRM'de kişi yok ya da sicil eşleşmedi: hangisinin kalacağını kontrol edin"]] },
    "CRM Uyarıları": { renk: "FFBF8F00", aciklama: "CRM'de düzeltilecek alanların listesi. Her satır bir projede bir alandır: CRM'de ne yazıyor, Katip'te ne yazıyor ve CRM'de ne yapılmalı. Örnek: çalışan sayısı Katip'tekinden farklıysa CRM'deki sayıyı güncelleyin. Araç CRM'e yazmaz, düzeltmeyi siz yaparsınız." },
    "Sözleşme Durumu": { renk: "FF2F5597", aciklama: "Onaylı atamalar şantiye sırasıyla: sözleşme çekilebilir mi, onay mı bekliyor.",
      lejant: [["kirmizi", "Not kolonunda: uyuşmazlık, Katip'te onaylı ama CRM'de kişi adı yok"], ["sari", "Sonuçta: kontrol et. CRM müşteri adında: ad başka şantiyenin"]] },
    "Süre Kontrolü": { renk: "FF2F5597", aciklama: "Katip'teki görev süresi mevzuattaki asgari süreyle karşılaştırılır (çalışan sayısı × dakika; tablo Özet sayfasında). \"Süreye denk gelen çalışan\": sözleşmedeki süre kaç çalışana göre yapılmış. Bu sayı Katip'teki çalışandan azsa çalışan sayısı artmış, süre yükseltilmeli.",
      lejant: [["kirmizi", "Yetersiz: Katip'te süre asgarinin altında, yukarı güncellenecek"], ["gri", "Fazla: asgariye çekilebilir (sözleşme onaylı; sicil sırasıyla)"], ["sari", "Fazla ama çekilmez: çok tehlikeli proje taşeronu, sözleşme onaylı değil ya da otomatik onay izni yok"]] },
    "Haftalık Kontrol": { renk: "FF548235", aciklama: "Bu hafta yapılacaklar, proje başına tek satır. Üstteki tablo kaç projede ne yapılacağını rol bazında sayar.",
      lejant: [["kirmizi", "Yapılacak atama: atama yap, düşen ya da sonlanan atamayı yeniden yap"], ["sari", "Kontrol et: CRM ile Katip farklı"], ["gri", "Bilgi: işlem gerekmez"]] },
    "Tüm Atamalar": { renk: "FF7F7F7F", aciklama: "Eşleşen her projede Uzman, Hekim ve DSP için Katip ile CRM yan yana (başvuru listesi).",
      lejant: [["kirmizi", "Gerekli rolde Katip ataması yok"], ["sari", "Katip ile CRM farklı (çalışan sayısı, kişi ya da süre)"]] },
    "Eşleşmedi": { renk: "FF7F7F7F", aciklama: "Sicil numarasıyla eşleşemeyen CRM projeleri ve Katip sicilleri; öneriler yalnız ipucudur." }
  };

  // Haftalık Kontrol şablonu (İlker, 11 Aralık: "daha anlaşılır, güzel bir Excel tablosu şablonu"). Bölümlü listeden
  // proje (sicil) başına tek satır: ne yapılacak, Uzman / Hekim / DSP kolonlarında rol bazında durum. Üstte sayım tablosu.
  const HK_TUR = [
    { re: /^1\./, ad: "Atama yap", renk: "kirmizi", rol: "Ata" },
    { re: /^2\./, ad: "Ataması düşmüş: yeniden ata", renk: "kirmizi", rol: "Düştü" },
    { re: /^3\./, ad: "Onaylanmadığı için sonlanmış: yeniden ata", renk: "kirmizi", rol: "Sonlandı" },
    { re: /^3b\./, ad: "İptal edilmiş: atama önerilmez", renk: "gri", rol: "İptal" },
    { re: /^4\./, ad: "Çalışan sayısı 0: işlem yok", renk: "gri", rol: "Atamalıydı" },
    { re: /^5\./, ad: "Bayi projesi: atama listesine alınmadı", renk: "gri", rol: "Eksik" },
    { re: /^6\./, ad: "DSP", renk: "sari", rol: "Kontrol" },
    { re: /^7\./, ad: "Hizmet alınmıyor ama Katip'te ataması var: kontrol et", renk: "sari", rol: "Atamalı" },
    { re: /^8\./, ad: "CRM proje listesi değişti: bilgi", renk: "gri", rol: "" }
  ];
  function haftalikSablon(bolumlu) {
    const turlar = [], satirMap = new Map(), not = [];
    let tur = null;
    const rolleri = t => { const x = norm(t); return ROLLER.filter(r => r === "igu" ? /uzman|igu/.test(x) : r === "ih" ? /hekim|\bih\b/.test(x) : /dsp|diger sag/.test(x)); };
    for (let i = 1; i < bolumlu.length; i++) {
      const r = bolumlu[i];
      if (r[0]) { const t = String(r[0]); tur = HK_TUR.find(x => x.re.test(t.replace(/^3b/, "3b"))) || null; if (/^3b\./.test(t)) tur = HK_TUR[3]; continue; }
      if (!tur) continue;
      if (!r[2] && !r[3] && !r[4] && !r[5] && !r[6]) { if (r[1] && r[1] !== "Yok") not.push(tur.ad + ": " + r[1]); continue; }
      let t = tur, rolDeger = tur.rol;
      const ayr = String(r[6] || "");
      if (tur.ad === "DSP") {
        if (/^DSP ataması gerekiyor/.test(ayr)) { t = HK_TUR[0]; rolDeger = "Ata"; }
        else if (/^DSP ataması onay bekliyor/.test(ayr)) { t = { ad: "DSP onay bekliyor", renk: "gri", rol: "Onay bekliyor" }; rolDeger = t.rol; }
        else { t = { ad: "DSP: CRM ile Katip farklı, kontrol et", renk: "sari", rol: "Kontrol" }; rolDeger = t.rol; }
      }
      if (!turlar.some(x => x.ad === t.ad)) turlar.push(t);
      const anahtar = t.ad + "|" + (r[4] || "") + "|" + (r[3] || "") + "|" + (r[1] || r[2] || "");
      let sat = satirMap.get(anahtar);
      if (!sat) { sat = { tur: t, ad: [r[1] || "", r[2] || "", r[3] || "", r[4] || ""], rol: {}, ayr: [] }; satirMap.set(anahtar, sat); }
      for (const ro of rolleri(r[5])) sat.rol[ro] = rolDeger;
      if (ayr && !sat.ayr.includes(ayr)) sat.ayr.push((rolleri(r[5]).length === 1 && t.ad === "Atama yap" ? ROL_AD[rolleri(r[5])[0]] + ": " : "") + ayr);
    }
    const sira = new Map(HK_TUR.map((x, i) => [x.ad, i]));
    const liste = [...satirMap.values()].sort((a, b) => (sira.has(a.tur.ad) ? sira.get(a.tur.ad) : 6.5) - (sira.has(b.tur.ad) ? sira.get(b.tur.ad) : 6.5)
      || String(a.ad[0]).localeCompare(String(b.ad[0]), "tr"));
    const satirlar = [["Yapılacak", "CRM müşteri adı", "İSG Katip müşteri adı", "Proje sipariş no", "Sicil no", "Uzman", "Hekim", "DSP", "Ayrıntı"]];
    const vurgu = [];
    for (const x of liste) {
      satirlar.push([x.tur.ad, ...x.ad, ...ROLLER.map(r => x.rol[r] || ""), x.ayr.join(" | ")]);
      const i = satirlar.length - 1;
      vurgu.push([i, 0, x.tur.renk]);
      ROLLER.forEach((r, j) => { if (x.rol[r] && x.tur.renk !== "gri") vurgu.push([i, 5 + j, x.tur.renk]); });
    }
    if (satirlar.length === 1) satirlar.push(["Bu hafta yapılacak bir şey yok", "", "", "", "", "", "", "", ""]);
    const say = ad => { const l = liste.filter(x => x.tur.ad === ad); return [l.length, ...ROLLER.map(r => l.filter(x => x.rol[r]).length)]; };
    const ustTablo = [["Yapılacak", "Proje (satır)", "Uzman", "Hekim", "DSP"]];
    const sirali = [...turlar].sort((a, b) => (sira.has(a.ad) ? sira.get(a.ad) : 6.5) - (sira.has(b.ad) ? sira.get(b.ad) : 6.5));
    for (const t of sirali) ustTablo.push([t.ad, ...say(t.ad)]);
    const yap = liste.filter(x => x.tur.renk === "kirmizi");
    ustTablo.push(["Toplam yapılacak atama (kırmızı)", yap.length, ...ROLLER.map(r => yap.filter(x => x.rol[r]).length)]);
    const aciklama = [
      "Nasıl okunur: her satır bir projedir (sicil). Bir projede birden fazla rol eksikse aynı satırda Uzman, Hekim ve DSP kolonlarında görünür. Bu yüzden rol sayılarının toplamı proje sayısından büyük olabilir.",
      "Rol kolonlarında: Ata = atama yapılacak, Düştü = ataması düşmüş, Sonlandı = onaylanmadığı için sonlanmış, Kontrol = CRM ile Katip farklı.",
      "DSP yalnız hekim hizmeti alınan, çok tehlikeli sınıfta 10 ve üzeri çalışanı olan projede sayılır (mevzuat tablosu Özet sayfasında). CRM'de DSP alanının açık olması tek başına DSP ataması sayılmaz.",
      ...not
    ];
    return { satirlar, vurgu, ustTablo, ustNot: aciklama };
  }
  function sadelestir(sonuc) {
    const kaynak = new Map(sonuc.sayfalar.map(s => [s.ad, s]));
    const V = sonuc.vurgu || {}, vurgu = {}, sayfalar = [];
    const al = ad => kaynak.get(ad);
    const kopya = (ad, yeniAd) => {
      const s = al(ad); if (!s) return null;
      const y = Object.assign({}, s, { ad: yeniAd || ad, satirlar: s.satirlar.map(r => r.slice()) });
      if (V[ad]) vurgu[y.ad] = V[ad].map(v => v.slice());
      sayfalar.push(y); return y;
    };
    kopya("Atanacaklar");
    kopya("Uyuşmazlıklar");
    kopya("Çoklu Atama");
    kopya("CRM Uyarıları");
    kopya("Sözleşme Durumu");
    kopya("Süre Kontrolü");
    // Haftalık Kontrol + DSP uyarısı + hizmet alınmıyor + CRM liste değişimi
    const hk = kopya("Haftalık Kontrol");
    if (hk) {
      const b = t => hk.satirlar.push([t, "", "", "", "", "", ""]);
      const du = al("DSP Uyarısı");
      if (du) {
        b("6. DSP uyarısı (çok tehlikeli sınıf, eşik ve üzeri çalışan, DSP onaylı değil ya da CRM ile uyuşmuyor)");
        const kirmizi = new Set((V["DSP Uyarısı"] || []).map(v => v[0]));
        let n = 0;
        du.satirlar.forEach((x, i) => {
          if (!i || x[0] === "Yok") return;
          n++;
          hk.satirlar.push(["", x[1], x[2], x[3], x[5], "DSP", [x[0] + ".", `${x[7]} çalışan` + (x[8] !== "" && x[8] != null ? ` (önceki çalıştırmada ${x[8]})` : "") + (x[6] ? `, ${x[6]}.` : "."), `CRM'de DSP: ${x[9]}.`, `Onay: ${x[10]}.`, x[11]].filter(Boolean).join(" ")]);
          if (kirmizi.has(i)) (vurgu[hk.ad] = vurgu[hk.ad] || []).push([hk.satirlar.length - 1, 6, "kirmizi"]);
        });
        if (!n) hk.satirlar.push(["", "Yok", "", "", "", "", ""]);
      }
      const az = al("Atama Süzgeci");
      if (az) {
        b("7. CRM'e göre hizmet alınmıyor ama Katip'te ataması var");
        const sat = az.satirlar.filter((x, i) => i && /^Hizmet alınmıyor/.test(x[0]));
        sat.forEach(x => hk.satirlar.push(["", x[1], x[2], x[3], x[4], x[5], `Katip'te ${x[5]} ataması var, CRM'e göre bu hizmet alınmıyor (${x[8]}). CRM'de kişi: ${x[6] || "yok"}. Katip çalışan: ${x[7]}.`]));
        if (!sat.length) hk.satirlar.push(["", "Yok", "", "", "", "", ""]);
      }
      const ld = al("CRM liste değişimi");
      if (ld) {
        b("8. CRM proje listesindeki değişim (" + String(ld.satirlar[0][0]).replace(/^Durum \(|\)$/g, "") + ")");
        ld.satirlar.slice(1).forEach(r => hk.satirlar.push(["", r[3], "", r[1], "", "", `${r[0]}: ${r[2]}`]));
      }
      const hs = haftalikSablon(hk.satirlar);
      hk.satirlar = hs.satirlar; hk.bolumler = false; hk.ustTablo = hs.ustTablo; hk.ustNot = hs.ustNot;
      vurgu[hk.ad] = hs.vurgu;
    }
    // Uzman / Hekim / DSP → Tüm Atamalar (başa Rol kolonu)
    const m1 = ROLLER.map(r => al(ROL_AD[r])).filter(Boolean);
    if (m1.length) {
      const ta = { ad: "Tüm Atamalar", satirlar: [["Rol", ...m1[0].satirlar[0]]] };
      for (const s of m1) s.satirlar.forEach((r, i) => {
        if (!i) return;
        ta.satirlar.push([s.ad, ...r]);
        for (const v of V[s.ad] || []) if (v[0] === i) (vurgu[ta.ad] = vurgu[ta.ad] || []).push([ta.satirlar.length - 1, v[1] + 1, v[2]]);
      });
      sayfalar.push(ta);
    }
    // Eşleşmedi + Katip tarafındaki sicil hataları (CRM sicil hataları zaten Eşleşmedi'de)
    const es = kopya("Eşleşmedi");
    const sc = al("Sicil Kontrolü");
    if (es && sc) sc.satirlar.forEach((x, i) => { if (i && x[0] === "Katip Excel") es.satirlar.push(["Katip Excel'inde sicil hatalı", "", x[1], "", "", x[3], x[4], x[5] || "", ""]); });
    // Özet
    const eski = (al("Özet") || { satirlar: [] }).satirlar;
    const bul = re => eski.filter(r => re.test(String(r[0])));
    const n = sonuc.sayilar || {}, a = n.atanacak || {}, by = n.bayi || {};
    const bayiMetin = by.etiketler && by.etiketler.length
      ? `${by.cikarilan || 0} proje bayi referans kanalı dolu olduğu için Atanacaklar'a alınmadı (CRM alanı: ${by.etiketler.join(", ")}). Liste: Haftalık Kontrol, "Bayi projesi" satırları.` +
        (by.okunmamis ? ` ${by.okunmamis} projenin şirket kartı henüz okunmadı.` : "") + (by.sirketYok ? ` ${by.sirketYok} projede şirket kartına bağlantı bulunamadı.` : "")
      : "CRM'de bayi / referans kanalı alanı bulunamadı" + (by.okunmamis ? ` (${by.okunmamis} projede bu alan henüz okunmadı; bir sonraki okumalarda gelir)` : "") + "." +
        (by.sirketYok ? ` ${by.sirketYok} projede şirket kartına bağlantı bulunamadı.` : "") +
        (by.crmEtiketler && by.crmEtiketler.length ? " Okunan proje sayfalarında adında bayi, referans ya da satış kanalı geçen alan yok; alan müşteri kartında ya da başka adla olabilir. Proje sayfasındaki alan adları Özet'in sonunda." : "");
    const oz = [
      ["Katip–CRM Eşleştirme Raporu", ""],
      ...bul(/^Rapor tarihi/), ...bul(/^Bölge \(/),
      ["", ""],
      ["ÖNE ÇIKANLAR", ""],
      ["Atanacak", `${a.firma || 0} firma: ${a.igu || 0} uzman, ${a.ih || 0} hekim, ${a.dsp || 0} DSP ataması`],
      ["Katip–CRM uyuşmazlığı", `${n.uyusmaz || 0} satır, ${n.uyusmazKirmizi || 0} tanesi kırmızı`],
      ...(n.coklu ? [["Çoklu atama", !n.coklu.kaynak && !n.coklu.sicil
        ? "Denetlenemedi: Katip Otomasyonu Excel'i her rolde tek kişi gösterir. 2. adımda Katip › İSG Hizmet Sözleşmeleri › Devam Eden dışa aktarımını da seçin."
        : n.coklu.sicil
        ? `${n.coklu.sicil} işyerinde aynı rolde birden fazla devam eden sözleşme (uzman ${n.coklu.igu}, hekim ${n.coklu.ih}, DSP ${n.coklu.dsp}). CRM'deki kişi olmayan satırlar kırmızı: Çoklu Atama sayfası.`
        : "Yok: her işyerinde her rolde en fazla bir devam eden sözleşme var."]] : []),
      ...(n.asagiCek ? [["Asgariye çekilebilir", n.asagiCek.otoVar + n.asagiCek.otoYok
        ? `${n.asagiCek.satir} onaylı sözleşme, otomatik onay izni var (Süre Kontrolü, sicil sırasıyla); inecek süre: uzman ${n.asagiCek.igu} dk, hekim ${n.asagiCek.ih} dk, DSP ${n.asagiCek.dsp} dk. Otomatik onay izni olmayan ${n.asagiCek.otoYok} sözleşme listede sarı: şimdilik çekilmez. Çok tehlikeli proje taşeronları bu sayıda yok.`
        : `${n.asagiCek.satir} onaylı sözleşme (Süre Kontrolü, sicil sırasıyla); inecek süre: uzman ${n.asagiCek.igu} dk, hekim ${n.asagiCek.ih} dk, DSP ${n.asagiCek.dsp} dk. Yalnız otomatik güncelleme onayı olanlar çekilir; çok tehlikeli proje taşeronları bu sayıda yok.`]] : []),
      ["CRM'de düzeltilecek alan", n.cuSay != null ? n.cuSay : ""],
      ["Bayi referans kanalı", bayiMetin],
      ...(n.tedarikci ? [["Tedarikçi ili", n.tedarikci.ilOkunan
        ? `${n.tedarikci.proje} proje hizmet verilen ili ${n.tedarikci.iller} ve CRM'de atanan uzman ve doktor olmadığı için Atanacak sayılmadı: tedarikçi hizmet veriyor, sicilin Katip'te olmaması beklenir. Uzman ya da doktor adı yazan Tekirdağ projeleri normal kontrol edildi. Eşleşmedi sayfasında "tedarikçi ili" satırları.`
        : `CRM'de hizmet verilen il alanı okunamadı; ${n.tedarikci.iller} projeleri ayrılamadı. Bir sonraki CRM okumasında gelir.`]] : []),
      ["Eşleşmeyen", `${n.crmYalniz || 0} CRM projesi Katip'te yok, ${n.katipYalniz || 0} Katip sicili CRM'de yok`],
      ...bul(/^(CRM'de okunan proje|Katip Excel'indeki sicil|Katip kaynağı|Eşleşen proje)$/),
      ["", ""],
      ["SAYFALAR", ""],
      ...sayfalar.map(s => [s.ad, (SAYFA_REHBER[s.ad] || {}).aciklama || ""]),
      ["", ""],
      ["NOTLAR", ""],
      ["Renkler", "Her sayfanın üstünde o sayfadaki renklerin anlamı yazar. Koyu mavi satır kolon başlıklarıdır, oklarla süzülür."],
      ...bul(/^(CRM görev saati birimi|DSP süresi|Süre kuralları|Bölge notu|Not|Uyarı)$/),
      // Bayi alanı bulunamadıysa proje sayfasında okunan alan adları yazılır: alanın CRM'deki adı buradan seçilir (değer yazılmaz).
      ...(!(by.etiketler && by.etiketler.length) && by.crmEtiketler && by.crmEtiketler.length
        ? [["CRM proje sayfasındaki alan adları", by.crmEtiketler.slice(0, 150).join(", ")]] : [])
    ];
    sayfalar.unshift({ ad: "Özet", satirlar: oz, ozet: true });
    for (const s of sayfalar) { const r = SAYFA_REHBER[s.ad]; if (r) Object.assign(s, { sekmeRenk: r.renk, aciklama: s.ozet ? "" : r.aciklama, lejant: r.lejant || null }); }
    return Object.assign({}, sonuc, { sayfalar, vurgu });
  }

  // ---------- Firma grubu raporu (İlker'in 25 Kasım Fuzul Excel'i biçiminde) ----------
  // Grup: müşteri ya da proje adı verilen adlardan birini içeren CRM projeleri + aynı sicil kökünü (şantiyeyi) paylaşan tüm kayıtlar.
  // Her şantiye (sicil kökü) ayrı sayfa. Çalışan sayısı Katip Excel'inden (güncel), proje ve şirket adı CRM'den.
  const GRUP_BASLIK = ["Müşteri Adı", "Sipariş Adı/No", "Atanan Diğer Sağ. Per.", "Atanan Doktor", "Atanan Uzman", "Çalışan Sayısı",
    "İsg Katip Dsp Onay Durumu", "İsg Katip Hekim Onay Durumu", "İsg Katip Uzman Onay Durumu", "Proje SGK Sicil No-1", "Tehlike Sınıfı", "AÇIKLAMA"];
  // İlker'in önceki Fuzul Excel'inden şantiye sayfa adlarını öğrenir: her sayfadaki sicillerin kökü → sayfa adı.
  function sayfaAdlariOku(sayfalar) {
    const m = {};
    for (const s of sayfalar || []) for (const r of s.aoa || []) for (const v of r || []) {
      const x = sicilOku(v); if (x.sicil && !x.sorun) { const kk = sicilKok(x.sicil); if (kk && !m[kk]) m[kk] = s.ad; }
    }
    return m;
  }
  function grupRaporu(crmList, katipSonuc, opts) {
    const o = opts || {}, K = o.kurallar || VARSAYILAN_KURALLAR, tarih = o.tarih || gun(new Date());
    const esik = mevz(K).dsp.esik;
    const adlar = (o.adlar || []).map(norm).filter(Boolean);
    if (!adlar.length) throw new Error("Firma adı verilmedi");
    const adRe = new RegExp("(^|\\s)(" + adlar.map(a => a.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|") + ")");
    const katipList = (katipSonuc && katipSonuc.kayitlar) || [];
    const kMap = new Map(katipList.map(k => [k.sicil, k]));
    const kokler = new Set(crmList.filter(c => adRe.test(norm(c.musteri)) || adRe.test(norm(c.proje))).map(c => sicilKok(c.sicil)).filter(Boolean));
    const gruplar = new Map([...kokler].map(kk => [kk, { crm: [], katip: [] }]));
    for (const c of crmList) { const g = gruplar.get(sicilKok(c.sicil)); if (g) g.crm.push(c); }
    const crmSicil = new Set(crmList.map(c => c.sicil));
    for (const k of katipList) { const g = gruplar.get(sicilKok(k.sicil)); if (g && !crmSicil.has(k.sicil)) g.katip.push(k); }
    // Şantiye adı: CRM'de o kökte en çok geçen müşteri adı (İlker sayfa adını sonra değiştirebilir).
    const cogu = arr => { const m = new Map(); for (const c of arr) if (c.musteri) m.set(c.musteri, (m.get(c.musteri) || 0) + 1); return [...m].sort((a, b) => b[1] - a[1])[0]?.[0] || ""; };
    const grupAdi = new Map([...gruplar].map(([kk, g]) => [kk, cogu(g.crm)]));
    const sayfalar = [], vurgu = {}, kullanilan = new Set();
    const ozet = [["Şantiye (sayfa)", "Sicil kökü", "Kayıt", "Toplam çalışan (Katip)", "İşaretli satır"]];
    const sonuclar = [...gruplar].sort((a, b) => (grupAdi.get(a[0]) || "").localeCompare(grupAdi.get(b[0]) || "", "tr"));
    for (const [kk, g] of sonuclar) {
      const ad0 = (o.sayfaAdlari && o.sayfaAdlari[kk]) || grupAdi.get(kk) || kk;
      let ad = ad0.replace(/[\\/?*\[\]:]/g, " ").slice(0, 31).trim(), i = 2;
      while (kullanilan.has(ad)) ad = ad0.slice(0, 27).trim() + " (" + i++ + ")";
      kullanilan.add(ad);
      const satirlar = [GRUP_BASLIK]; let toplam = 0, isaretli = 0;
      const kayit = [...g.crm.map(c => ({ c, k: kMap.get(c.sicil) || null })), ...g.katip.map(k => ({ c: null, k }))]
        .sort((a, b) => araciNo((a.c || a.k).sicil).localeCompare(araciNo((b.c || b.k).sicil)));
      for (const { c, k } of kayit) {
        const n = k && k.calisan != null ? k.calisan : c ? c.calisan : null;
        if (k && k.calisan != null) toplam += k.calisan;
        const od = r => onayDurumu(c, k, r);
        const not = [], renk = [];
        if (!c) not.push("CRM'de bu sicilde aktif proje yok; ad Katip'ten");
        if (c && !k) not.push("Katip Excel'inde bu sicil yok; çalışan sayısı CRM'den");
        if (c && k && c.calisan != null && k.calisan != null && c.calisan !== k.calisan) not.push(`CRM'de çalışan ${c.calisan}`);
        if (c) { const baska = [...grupAdi].find(([kk2, m]) => kk2 !== kk && m && norm(m) === norm(c.musteri) && norm(m) !== norm(grupAdi.get(kk))); if (baska) { not.push("Müşteri adı başka şantiyenin; sicil bu şantiyede, kontrol edin"); renk.push(0); } }
        const aktif = ROLLER.some(r => od(r).ds === "aktif");
        if (n === 0 && aktif) { not.push("Çalışan 0 ama onaylı atama var: kontrol edin"); renk.push(5); }
        const sinif = (c && c.tehlike) || (k && k.tehlike) || "";
        const dspOd = od("dsp");
        if (dspGerekliMi(sinif, n, mevz(K)) && (!c || gerekliRoller(c, n, K, k && k.tehlike).dsp) && dspOd.ds !== "aktif") { not.push(`Çok tehlikeli, çalışan ${n}: DSP ataması gerekiyor (mevzuat: ${esik} ve üzeri çalışan)`); renk.push(6, "k"); }
        if (c && k) for (const r of ROLLER) { const kat = k.roller[r].filter(x => x.ds); const cv = c.katipOnay && c.katipOnay[r]; if (kat.length && cv && durumSinifi(cv) !== od(r).ds) not.push(`CRM'de ${ROL_AD[r]} onay durumu: ${cv}`); }
        const sat = [c ? c.musteri : (k.firma || ""), c ? c.proje : "", c ? c.ham.dsp : rolKisi(k, "dsp"), c ? c.ham.ih : rolKisi(k, "ih"), c ? c.ham.igu : rolKisi(k, "igu"),
          n == null ? "" : n, od("dsp").metin, od("ih").metin, od("igu").metin, (c ? c.sicilHam : k.sicilHam) || (c || k).sicil,
          (c && c.tehlikeHam) || TEHLIKE_AD[sinif] || "", not.join(". ")];
        satirlar.push(sat);
        const ri = satirlar.length - 1;
        if (not.length) { isaretli++; (vurgu[ad] = vurgu[ad] || []).push([ri, 11, renk.includes("k") ? "kirmizi" : "sari"]); }
        renk.filter(x => x !== "k").forEach(ci => (vurgu[ad] = vurgu[ad] || []).push([ri, ci, renk.includes("k") && ci === 6 ? "kirmizi" : "sari"]));
      }
      sayfalar.push({ ad, satirlar, baslik: `${grupAdi.get(kk) || ad} · sicil kökü ${kk} · çalışan sayıları Katip ${tarih.split("-").reverse().join(".")}` });
      ozet.push([ad, kk, satirlar.length - 1, toplam, isaretli]);
    }
    ozet.push([], ["Not", "Şantiye = SGK sicilinin ilk 23 hanesi (son 3 hane aracı no; 000 ana işveren). Proje ve şirket adları CRM'den. Araç hiçbir yere yazmaz."]);
    sayfalar.unshift({ ad: "Özet", satirlar: ozet });
    // Renk açıklaması her şantiye sayfasının üstünde (İlker, 11 Aralık).
    sayfalar.forEach(s => { if (s.baslik) s.lejant = [["kirmizi", "DSP ataması gerekiyor (çok tehlikeli, eşik ve üzeri çalışan)"], ["sari", "Kontrol edilecek hücre; nedeni Not kolonunda"]]; });
    return { sayfalar, vurgu };
  }

  // ---------- M10: aylık çalışan sayısı ----------
  function aylikSayfa(g, yilAy) {
    const [y, m] = yilAy.split("-").map(Number);
    const gunSay = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const calisti = new Set((g.gunler || []).filter(d => d.startsWith(yilAy)));
    const bas = ["Sicil no", "Firma"]; for (let d = 1; d <= gunSay; d++) bas.push(String(d)); bas.push("Aylık ortalama", "Son gün sayısı");
    const rows = [bas];
    for (const [s, x] of Object.entries(g.s || {})) {
      const deger = d => { let v = null; for (const [t, n] of x.c) if (t <= d) v = n; return v; };
      const satir = [s, x.a]; const vals = [];
      for (let d = 1; d <= gunSay; d++) {
        const t = `${yilAy}-${String(d).padStart(2, "0")}`;
        const v = calisti.has(t) ? deger(t) : null; satir.push(v); if (v != null) vals.push(v);
      }
      if (!vals.length) continue;
      satir.push(Math.round(vals.reduce((a, b) => a + b, 0) / vals.length * 10) / 10, vals[vals.length - 1]);
      rows.push(satir);
    }
    rows.push([]); rows.push(["Not", "Boş gün: araç o gün çalıştırılmadı. Değerler yalnız aracın çalıştığı günlerin Katip verisinden gelir."]);
    return rows;
  }

  // ---------- M4: personel kalan süre raporu ----------
  function tarihOku(v) {
    if (v == null || v === "") return null;
    if (v instanceof Date) return v;
    if (typeof v === "number" && v > 20000 && v < 80000) return new Date(Date.UTC(1899, 11, 30) + v * 864e5);
    const m = String(v).match(/(\d{1,2})[./-](\d{1,2})[./-](\d{4})/); if (m) return new Date(Date.UTC(+m[3], +m[2] - 1, +m[1]));
    const m2 = String(v).match(/(\d{4})-(\d{2})-(\d{2})/); if (m2) return new Date(Date.UTC(+m2[1], +m2[2] - 1, +m2[3]));
    return null;
  }
  // Sertifika vizesi: bitmesine 1 ay ya da daha az kaldıysa "sari", bitmişse "kirmizi", değilse "".
  function vizeRenk(v, bugun) {
    const d = tarihOku(v); if (!d) return "";
    const b = bugun ? new Date(bugun) : new Date(), g = Date.UTC(b.getFullYear(), b.getMonth(), b.getDate());
    if (d.getTime() < g) return "kirmizi";
    const ay = new Date(g); ay.setUTCMonth(ay.getUTCMonth() + 1);
    return d.getTime() <= ay.getTime() ? "sari" : "";
  }
  function personelRaporu(aoa, esl, opts) {
    const o = opts || {}, K = o.kurallar || VARSAYILAN_KURALLAR, bugun = o.bugun ? new Date(o.bugun) : new Date();
    const al = (row, k) => (esl[k] != null && esl[k] >= 0 ? row[esl[k]] : undefined);
    const kisiler = [];
    aoa.forEach(row => {
      const ad = al(row, "ad"); if (!ad || !String(ad).trim()) return;
      const rolHam = norm(al(row, "rol")), sinif = String(al(row, "sinif") || "").trim().toUpperCase().replace(/[^ABC]/g, "").slice(0, 1);
      let rol = /(\bdsp\b|diger sag|hemsire|saglik memuru|saglik teknisyen)/.test(rolHam) ? "dsp" : /(hekim|doktor)/.test(rolHam) ? "ih" : /(uzman|guvenlik|igu)/.test(rolHam) ? "igu" : "";
      if (!rol) rol = sinif ? "igu" : (o.varsayilanRol || "");
      const n = k => sayi(al(row, k));
      kisiler.push({ ad: String(ad).trim(), rol, sinif, toplam: n("toplam"), devam: n("devam"), isgBek: n("isgBek"), isvBek: n("isvBek"), bloke: n("bloke"),
        kalan: n("kalan"), onerilen: n("onerilen"), vize: tarihOku(al(row, "vize")), cokT: n("cokT"), tehT: n("tehT"), azT: n("azT"), tc: tcMaske(al(row, "tc")) });
    });
    // Tüm süreler dakika (İlker, 11 Aralık: kalan süreler dakika olarak görünmeli).
    const bas = ["Ad soyad", "Sınıf", "Toplam (dk)", "Devam eden (dk)", "İSG prof. onayında bekleyen (dk)", "İşveren onayında bekleyen (dk)", "Bloke (dk)",
      "Kalan dk (yalnız onaylılar düşülmüş)", "Kalan dk (onay bekleyenler de düşülmüş)", "Önerilen atanabilir (dk, eklenti)", "Formül tutuyor mu", "Vize geçerlilik", "T.C. kimlik no (maskeli)"];
    const vurgu = {};
    const satir = p => {
      const bek = (p.isgBek || 0) + (p.isvBek || 0);
      const kalan2 = p.kalan == null ? null : p.kalan - bek;
      const tutar = p.onerilen == null || kalan2 == null ? "" : (p.onerilen === kalan2 ? "Evet" : "Hayır");
      return [p.ad, p.sinif, p.toplam, p.devam, p.isgBek, p.isvBek, p.bloke, p.kalan, kalan2, p.onerilen, tutar, p.vize ? p.vize.toISOString().slice(0, 10).split("-").reverse().join(".") : "", p.tc];
    };
    // Vize (İlker, 12 Aralık 07:35): bitmesine 1 ay ya da daha az kalan sarı, süresi geçmiş kırmızı.
    const vizeKirmizi = (ad, rows, p) => { const r = vizeRenk(p.vize, bugun); if (r) (vurgu[ad] = vurgu[ad] || []).push([rows.length - 1, 11, r], [rows.length - 1, 0, r]); };
    const sayfalar = [];
    const uz = [bas];
    for (const s of ["A", "B", "C", ""]) {
      const grup = kisiler.filter(p => p.rol === "igu" && p.sinif === s); if (!grup.length) continue;
      uz.push([s ? s + " sınıfı" : "Sınıfı okunamayan"]);
      grup.sort((a, b) => (b.kalan || 0) - (a.kalan || 0)).forEach(p => { uz.push(satir(p)); vizeKirmizi("İş Güvenliği Uzmanları", uz, p); });
    }
    sayfalar.push({ ad: "İş Güvenliği Uzmanları", satirlar: uz, bolumler: true });
    const hk = [bas]; const tam = K.hekim_tam_zamanli_dk || 11700;
    for (const [baslik, f] of [["Tam zamanlı (toplam " + tam + " dk ve üzeri)", p => (p.toplam || 0) >= tam], ["Part-time", p => (p.toplam || 0) < tam]]) {
      const grup = kisiler.filter(p => p.rol === "ih" && f(p)); if (!grup.length) continue;
      hk.push([baslik]); grup.forEach(p => { hk.push(satir(p)); vizeKirmizi("İşyeri Hekimleri", hk, p); });
    }
    sayfalar.push({ ad: "İşyeri Hekimleri", satirlar: hk, bolumler: true });
    const ds = [bas]; kisiler.filter(p => p.rol === "dsp").forEach(p => { ds.push(satir(p)); vizeKirmizi("DSP", ds, p); });
    sayfalar.push({ ad: "DSP", satirlar: ds });
    const st = [["Grup", "Kişi", "Çok tehlikeli dk", "Tehlikeli dk", "Az tehlikeli dk", "Önerilen atanabilir dk", "Kalan dk (onaylılar düşülmüş)"]];
    const topla = (grup, k) => grup.reduce((a, p) => a + (p[k] || 0), 0);
    const gruplar = [["A sınıfı uzman", p => p.rol === "igu" && p.sinif === "A"], ["B sınıfı uzman", p => p.rol === "igu" && p.sinif === "B"], ["C sınıfı uzman", p => p.rol === "igu" && p.sinif === "C"],
      ["İşyeri hekimi", p => p.rol === "ih"], ["DSP", p => p.rol === "dsp"], ["Rolü okunamayan", p => !p.rol]];
    for (const [ad, f] of gruplar) { const g = kisiler.filter(f); if (!g.length && ad === "Rolü okunamayan") continue; st.push([ad, g.length, topla(g, "cokT"), topla(g, "tehT"), topla(g, "azT"), topla(g, "onerilen"), topla(g, "kalan")]); }
    sayfalar.push({ ad: "İstatistik", satirlar: st });
    sayfalar.forEach(s => { if (s.ad !== "İstatistik") s.lejant = [["sari", "Sertifika vizesinin bitmesine 1 ay ya da daha az kaldı"], ["kirmizi", "Sertifika vizesi bitmiş"], ["gri", "Gri satır: bölüm başlığı"]]; });
    return { sayfalar, vurgu, kisiSayisi: kisiler.length, rolsuz: kisiler.filter(p => !p.rol).length };
  }

  // ---------- Personel kalan süre raporu, Katip içinden (İlker, 11 Aralık 21:57–22:00) ----------
  // Ayrı dosya istenmez: Katip'in personel listesindeki toplam / devam eden / onayda bekleyen / bloke süreler okunur.
  // Biçim İlker'in örneği "personel-kalan-dk-raporu" ile aynıdır: İSG Uzmanları, İşyeri Hekimleri, Diğer Sağlık Personelleri, İstatistikler.
  // Kullanılabilir Kalan = Toplam − Devam Eden − Bloke; Önerilen Atanabilir = Kullanılabilir − İSG profesyoneli onayında − işyeri onayında bekleyen.
  // Risk dağılımı (çok tehlikeli / tehlikeli / az tehlikeli dk, sicil sayısı) İSG Hizmet Sözleşmeleri sayfalarından toplanan sözleşmelerden hesaplanır.
  const PK_BASLIK = ["Ad Soyad", "T.C. Kimlik No (maskeli)", "Toplam Çalışma Süresi (dk)", "Devam Eden Çalışma Süresi", "İSG Profesyoneli Onayında Bekleyen Çalışma Süresi",
    "Hizmet Alan İşyeri Onayında Bekleyen Çalışma Süresi", "Bloke Edilen Çalışma Süresi", "Kullanılabilir Kalan Çalışma Süresi (dk)", "Önerilen Atanabilir Süre",
    "Sertifika No", "Vize Geçerlilik Tarihi", "Sözleşme Tipi"];
  const PK_ALAN = [["ad", /(ad soyad|adi soyadi|personel adi)/], ["tc", TC], ["toplam", /toplam calisma/], ["devam", /devam eden/],
    ["isgBek", /profesyonel.*(onay|bekle)/], ["isvBek", /(hizmet alan|isyeri|isveren).*(onay|bekle)/], ["bloke", /bloke/], ["kalan", /(kullanilabilir|kalan)/],
    ["sertNo", /sertifika (no|numara)/], ["sertTip", /(sertifika tip|unvan|gorev tur|meslek)/], ["sinif", /sinif/], ["vize", /vize/], ["stip", /sozlesme tip/]];
  function pkKolonlar(B) {
    const N = (B || []).map(norm), k = {}, kul = new Set();
    for (const [ad, re] of PK_ALAN) {
      const i = N.findIndex((h, j) => h && !kul.has(j) && re.test(h) && (ad === "tc" || !TC.test(h)) && !(ad === "sinif" && /tehlike/.test(h)));
      k[ad] = i; if (i >= 0) kul.add(i);
    }
    return k;
  }
  const pkVize = v => { const d = tarihOku(v); return d ? d.toISOString().slice(0, 10) : (v == null ? "" : String(v).trim()); };
  // Personel tablosu (başlık + satırlar, hücreler metin) → kişiler. Tablo personel listesi değilse null.
  function pkKisiler(B, satirlar) {
    const k = pkKolonlar(B); if (k.ad < 0 || k.toplam < 0 || k.devam < 0) return null;
    const h = (r, a) => k[a] >= 0 && r[k[a]] != null ? String(r[k[a]]).replace(/\s+/g, " ").trim() : "";
    const l = [];
    for (const r of satirlar || []) {
      const ad = h(r, "ad"), toplam = sayi(h(r, "toplam"));
      if (!ad || toplam == null || norm(ad) === norm(B[k.ad])) continue;
      const sertNo = h(r, "sertNo"), tip = h(r, "sertTip"), ns = norm(sertNo);
      const rol = /^i?gu\b/.test(ns) ? "igu" : /^ih\b/.test(ns) ? "ih" : /^dsp\b/.test(ns) ? "dsp" : sertifikaRol(tip) || (k.sinif >= 0 && /^[abc]\b/.test(norm(h(r, "sinif"))) ? "igu" : "");
      const sm = norm(h(r, "sinif")).match(/^([abc])\b/) || norm(tip).match(/\b([abc]) sinif/);
      const n = a => sayi(h(r, a)) || 0;
      const p = { ad, tc: tcMaske(h(r, "tc")), rol, sinif: sm ? sm[1].toUpperCase() : "", toplam, devam: n("devam"), isgBek: n("isgBek"), isvBek: n("isvBek"),
        bloke: n("bloke"), katipKalan: sayi(h(r, "kalan")), sertNo, vize: pkVize(h(r, "vize")), stip: h(r, "stip") };
      p.kalan = p.toplam - p.devam - p.bloke; p.onerilen = p.kalan - p.isgBek - p.isvBek;
      l.push(p);
    }
    return l;
  }
  // İSG Hizmet Sözleşmeleri tablosu → sözleşmeler (kişi, rol, sicil, süre, tehlike, durum). Sonlanmış / iptal olanlar alınmaz. T.C. okunmaz.
  function pkSozlesmeler(B, satirlar) {
    const N = (B || []).map(norm), f = (re, haric) => N.findIndex(h => h && !TC.test(h) && re.test(h) && !(haric && haric.test(h)));
    const ilk = (...l) => { for (const x of l) if (x >= 0) return x; return -1; };
    const iK = ilk(f(/gorevlendirilen.*ad soyad/), f(/ad soyad/, /(tanimlayan|sonlandiran|onaylayan)/)), iSu = f(/calisma suresi/), iT = f(/tehlike sinif/),
      iS = ilk(f(/hizmet alan.*(sgk|detsis)/), f(/(sgk|detsis|sicil)/)), iSt = f(/sozlesme statu/), iOn = f(/onay durum/),
      iId = f(/^sozlesme id$/), iR = f(/sertifika tip/), iR2 = f(/sozlesme tip/), iBa = f(/baslangic tarih/), iNa = ilk(f(/nace/), f(/(iskolu|faaliyet) kod/)),
      iU = f(/user ?id/);
    // Tehlike sınıfı kolonu yoksa da okunur; risk dağılımı o sözleşmede boş kalır.
    if (iK < 0 || iSu < 0) return null;
    const l = [];
    for (const r of satirlar || []) {
      const c = i => i >= 0 && r[i] != null ? String(r[i]).replace(/\s+/g, " ").trim() : "";
      const kisi = c(iK), sure = sayi(c(iSu)); if (!kisi || sure == null || norm(kisi) === N[iK]) continue;
      const d = norm(c(iSt) + " " + c(iOn));
      // Taslakta ya da başarısız kalmış başvurular kalan süreden düşülmez (İlker, 12 Aralık 07:35).
      if (/(sonlan|iptal|redd|taslak|basarisiz)/.test(d)) continue;
      // Katip API'si "Onay Bekliyor", tablo "Onay Bekleniyor" yazar: ikisi de /bekl/ ile yakalanır.
      const dur = /bekl/.test(d) && !/onaylandi/.test(norm(c(iOn))) ? (/profesyonel/.test(d) ? "isgBek" : /(isyeri|isveren|hizmet alan)/.test(d) ? "isvBek" : "bek") : "devam";
      const rol = sertifikaRol(c(iR)) || sertifikaRol(c(iR2)) || { Uzman: "igu", Hekim: "ih", DSP: "dsp" }[satirRolu(r.join(" "))] || "";
      const sicil = c(iS).replace(/\D/g, "");
      const x = { id: c(iId), kisi, rol, sicil, sure, teh: iT >= 0 ? tehlikeKodu(c(iT)) : null, dur };
      // Başlangıç tarihi ve NACE kodu çoklu hizmet sözleşmesi listesi için (İlker, 11 Aralık 23:07); kolon yoksa alan eklenmez.
      if (c(iBa)) x.bas = c(iBa); if (c(iNa)) x.nace = c(iNa); if (c(iU)) x.uid = c(iU);
      l.push(x);
    }
    return l;
  }
  // Katip ekranındaki tablonun türü (başlıklara göre): "hizmet" (İSG Hizmet Sözleşmeleri), "personel" (İSG Personel Sözleşme Süreci),
  // "ozet" (personel kalan süre özeti) ya da "".
  function ktTabloTuru(B) {
    const N = (B || []).map(norm);
    // Onayda Bekleyen sekmesinde süre kolonu olmayabilir: hizmet alan kolonu ile süre, çalışan sayısı ya da görevlendirilen kişi yeter.
    if (N.some(h => /hizmet alan/.test(h)) && N.some(h => /(calisma suresi|calisan sayisi|gorevlendirilen.*ad soyad)/.test(h))) return "hizmet";
    if (N.some(h => /sozlesme yapilan kisi ad soyad/.test(h)) && N.some(h => /calisma suresi/.test(h))) return "personel";
    const k = pkKolonlar(B); if (k.ad >= 0 && k.toplam >= 0 && k.devam >= 0) return "ozet";
    return "";
  }
  // İSG Hizmet Sözleşmeleri (Onayda Bekleyen ve Devam Eden) satırlarından sicil başına çalışan sayısı (İlker, 11 Aralık 22:05).
  // Aynı sicil birden çok satırda (uzman, hekim, DSP; iki sekme) görünür, bir kez sayılır. Sonlanmış / iptal satırlar alınmaz.
  function ktCalisanlar(B, satirlar) {
    const N = (B || []).map(norm), f = re => N.findIndex(h => h && !TC.test(h) && re.test(h));
    const ilk = (...l) => { for (const x of l) if (x >= 0) return x; return -1; };
    const iS = ilk(f(/hizmet alan.*(sgk|detsis)/), f(/(sgk|detsis)/)), iC = ilk(f(/hizmet alan.*calisan/), f(/calisan sayisi/)),
      iF = ilk(f(/hizmet alan.*unvan/), f(/unvan/)), iSt = f(/sozlesme statu/), iOn = f(/onay durum/);
    if (iS < 0 || iC < 0) return null;
    const m = new Map();
    for (const r of satirlar || []) {
      const c = i => i >= 0 && r[i] != null ? String(r[i]).replace(/\s+/g, " ").trim() : "";
      const sicil = c(iS).replace(/\D/g, ""), n = sayi(c(iC)); if (!sicil || n == null) continue;
      if (/(sonlan|iptal|redd)/.test(norm(c(iSt) + " " + c(iOn)))) continue;
      m.set(sicil, { sicil, firma: c(iF), calisan: n });
    }
    return [...m.values()];
  }
  // Günlük çalışan sayısı geçmişi (aylikSayfa ile aynı biçim). Aynı gün yeniden okunursa son değer yazılır.
  function calisanGecmis(g, kayitlar, tarih) {
    g = g || { gunler: [], s: {} };
    if (!g.gunler.includes(tarih)) { g.gunler.push(tarih); g.gunler.sort(); }
    for (const k of kayitlar || []) {
      const x = g.s[k.sicil] || (g.s[k.sicil] = { a: "", c: [], r: [] });
      if (k.firma) x.a = k.firma;
      const i = x.c.findIndex(e => e[0] === tarih);
      if (i >= 0) x.c[i][1] = k.calisan; else { const son = x.c.length ? x.c[x.c.length - 1][1] : undefined; if (son !== k.calisan) x.c.push([tarih, k.calisan]); }
    }
    return g;
  }
  // Katip › İSG Personel Sözleşme Süreci tablosu (OSGB ile personel arasındaki sözleşmeler). Toplam görevlendirme süresi =
  // "Sözleşme Devam Ediyor" satırlarının çalışma süresi toplamı (İlker'in 11 Aralık dosyasında 24 kişide örnek raporla birebir tuttu).
  // T.C. yalnız tc alanında döner; çağıran saklamaz.
  function pkPersonelSozlesmeleri(B, satirlar) {
    const N = (B || []).map(norm), f = (re, haric) => N.findIndex(h => h && re.test(h) && !(haric && haric.test(h)));
    const iK = f(/sozlesme yapilan kisi ad soyad/), iTc = f(/sozlesme yapilan kisi.*(tc|kimlik)/), iTip = f(/sertifika tip/), iNo = f(/sertifika no/), iV = f(/vize/),
      iSt = f(/^sozlesme tip/), iSu = f(/calisma suresi/), iStat = f(/sozlesme statu/), iOn = f(/onay durum/), iId = f(/^sozlesme id$/), iBa = f(/baslangic tarih/), iU = f(/user ?id/);
    if (iK < 0 || iSu < 0 || iStat < 0) return null;
    const l = [];
    for (const r of satirlar || []) {
      const c = i => i >= 0 && r[i] != null ? String(r[i]).replace(/\s+/g, " ").trim() : "";
      const kisi = c(iK), sure = sayi(c(iSu)); if (!kisi || norm(kisi) === N[iK]) continue;
      const d = norm(c(iStat)), on = norm(c(iOn));
      const durum = /(iptal|redd|basarisiz)/.test(d) ? "iptal" : /sonlan/.test(d) ? "sonlanmis" : /devam/.test(d) && !/bekl/.test(on) ? "devam" : "bekliyor";
      const tip = c(iTip), no = c(iNo), ns = norm(no);
      const rol = /^i?gu\b/.test(ns) ? "igu" : /^ih\b/.test(ns) ? "ih" : /^dsp\b/.test(ns) ? "dsp" : sertifikaRol(tip) || sertifikaRol(r.join(" "));
      const sm = norm(tip).match(/\b([abc]) sinifi/);
      l.push({ id: c(iId), kisi, tc: tcMaske(c(iTc)), rol, sinif: sm ? sm[1].toUpperCase() : "", sertNo: no, vize: c(iV) ? pkVize(c(iV)) : "",
        stip: c(iSt), sure: sure || 0, durum, bas: c(iBa), uid: c(iU) });
    }
    return l;
  }
  // Personel sözleşmeleri + hizmet sözleşmeleri → rapor kişileri. Bloke süre Katip'in bu iki listesinde yok: 0 alınır.
  function pkBirlestir(ps, hs) {
    const kisiler = [];
    // Katip'in kullanıcı kimliği (userId) varsa kişiler onunla eşlenir, yoksa adla (İlker, 12 Aralık 07:35).
    const bul = (ad, rol, uid) => kisiler.find(p => (!rol || !p.rol || p.rol === rol) && (uid && p.uid ? p.uid === uid : ayniKisi(p.ad, ad)));
    for (const s of (ps || []).filter(x => x.durum === "devam")) {
      let p = bul(s.kisi, s.rol, s.uid);
      if (!p) kisiler.push(p = { ad: s.kisi, uid: s.uid || "", tc: "", rol: s.rol, sinif: "", toplam: 0, devam: 0, isgBek: 0, isvBek: 0, bloke: 0, sertNo: "", vize: "", stip: "", katipKalan: null, kaynak: "ps" });
      p.toplam += s.sure; if (!p.rol) p.rol = s.rol;
      for (const k of ["tc", "sinif", "sertNo", "vize", "stip"]) if (s[k]) p[k] = s[k];
    }
    let bekSahipsiz = 0;
    for (const s of hs || []) {
      const p = bul(s.kisi, s.rol, s.uid); if (!p) continue;
      if (s.dur === "devam") p.devam += s.sure; else if (s.dur === "isgBek") p.isgBek += s.sure; else { p.isvBek += s.sure; if (s.dur === "bek") bekSahipsiz++; }
    }
    kisiler.forEach(p => { p.kalan = p.toplam - p.devam - p.bloke; p.onerilen = p.kalan - p.isgBek - p.isvBek; });
    const eslesmeyen = (hs || []).filter(s => !bul(s.kisi, s.rol, s.uid));
    return { kisiler, bekSahipsiz, eslesmeyen: [...new Set(eslesmeyen.map(s => s.kisi))] };
  }
  const pkAnahtar = s => s.id || [s.sicil, s.rol, norm(s.kisi), s.sure].join("|");
  const pkDurum = v => v < 0 ? "Dakika Aşıldı" : v < 250 ? "Kritik" : v < 1000 ? "Dikkat" : "Normal";
  const PK_DURUM_RENK = { "Dakika Aşıldı": "FF9C27B0", Kritik: "FFFF6B6B", Dikkat: "FFFFA500", Normal: "FF90EE90" };
  const pkOlcek = v => v < 0 ? (v > -250 ? "FFFFEBEE" : v > -500 ? "FFFFCCCB" : v > -750 ? "FFFFAB91" : v > -1000 ? "FFEF5350" : "FFE57373")
    : (v < 250 ? "FFE8F5E8" : v < 500 ? "FFC8E6C9" : v < 750 ? "FFA5D6A7" : v < 1000 ? "FF81C784" : "FF66BB6A");
  const pkSirala = l => l.slice().sort((a, b) => a.ad.localeCompare(b.ad, "tr"));
  // Kişinin sözleşmeleri: aynı rol (biliniyorsa) ve aynı kişi (yazım farkı tolere edilir).
  function pkDagilim(p, sozlesmeler) {
    const l = (sozlesmeler || []).filter(s => (!s.rol || !p.rol || s.rol === p.rol) && (s.uid && p.uid ? s.uid === p.uid : ayniKisi(s.kisi, p.ad)));
    const t = { cok: 0, tehlikeli: 0, az: 0 }; l.forEach(s => { if (t[s.teh] != null) t[s.teh] += s.sure || 0; });
    return { sicil: new Set(l.map(s => s.sicil || pkAnahtar(s))).size, cok: t.cok, teh: t.tehlikeli, az: t.az, var: l.length > 0 };
  }
  // ExcelJS çalışma kitabına raporu yazar (tarayıcıda ve testte aynı kod).
  function pkExcelYaz(wb, kisiler, sozlesmeler, opts) {
    const o = opts || {};
    const dolgu = argb => ({ type: "pattern", pattern: "solid", fgColor: { argb } });
    const baslikYaz = (ws, B, gen) => {
      ws.addRow(B); ws.getRow(1).height = 60;
      ws.getRow(1).eachCell(c => { c.fill = dolgu("FFE0E0E0"); c.font = { bold: true }; c.alignment = { horizontal: "center", vertical: "top", wrapText: true }; });
      gen.forEach((g, i) => { ws.getColumn(i + 1).width = g; });
    };
    const veri = p => [p.ad, tcMaske(p.tc), p.toplam, p.devam, p.isgBek, p.isvBek, p.bloke, p.kalan, p.onerilen, p.sertNo, p.vize, p.stip];
    const toplamYaz = (ws, satirlar) => { ws.addRow([]); satirlar.forEach(t => { const r = ws.addRow([t]); r.getCell(1).font = { bold: true }; }); };
    const top = l => l.reduce((a, p) => a + p.kalan, 0);
    const SINIF_RENK = { A: "FFFF0000", B: "FFFFA500", C: "FF008000" };
    const VIZE_RENK = { sari: "FFFFFF00", kirmizi: "FFFF4D4D" };
    // Vize (İlker, 12 Aralık 07:35): bitmesine 1 ay ya da daha az kalan kişinin adı ve vize hücresi sarı, vizesi bitmiş olanınki kırmızı.
    const vizeBoya = (r, p, adS, vizeS) => { const k = vizeRenk(p.vize, o.bugun); if (!k) return; [adS, vizeS].forEach(i => { r.getCell(i).fill = dolgu(VIZE_RENK[k]); }); };
    const vizeNot = "Sarı: sertifika vizesinin bitmesine 1 ay ya da daha az kaldı. Kırmızı: sertifika vizesi bitmiş.";
    // İSG Uzmanları
    const uz = pkSirala(kisiler.filter(p => p.rol === "igu")).sort((a, b) => (a.sinif || "Z").localeCompare(b.sinif || "Z"));
    let ws = wb.addWorksheet("İSG Uzmanları");
    baslikYaz(ws, ["Uzmanlık Sınıfı"].concat(PK_BASLIK), [11.17, 26.17, 13.17, 14.17, 14.17, 14.17, 14.17, 14.17, 14.17, 14.17, 11.17, 11.17, 13.17]);
    uz.forEach(p => { const r = ws.addRow([p.sinif || "?"].concat(veri(p))); const a = r.getCell(1);
      if (SINIF_RENK[p.sinif]) { a.fill = dolgu(SINIF_RENK[p.sinif]); a.font = { color: { argb: "FFFFFFFF" } }; } a.alignment = { horizontal: "center" };
      r.getCell(10).fill = dolgu(pkOlcek(p.onerilen)); vizeBoya(r, p, 2, 12); });
    toplamYaz(ws, [`Grup Toplam Kullanılabilir Kalan Süre: ${top(uz)} dk`].concat(["A", "B", "C"].filter(s => uz.some(p => p.sinif === s)).map(s => `${s} Sınıfı Kalan Süre: ${top(uz.filter(p => p.sinif === s))} dk`), [vizeNot]));
    // Hekim ve DSP
    for (const [ad, rol, g0] of [["İşyeri Hekimleri", "ih", 24.17], ["Diğer Sağlık Personelleri", "dsp", 18.17]]) {
      const l = pkSirala(kisiler.filter(p => p.rol === rol));
      ws = wb.addWorksheet(ad); baslikYaz(ws, PK_BASLIK, [g0, 13.17, 14.17, 14.17, 14.17, 14.17, 14.17, 14.17, 14.17, 11.17, 11.17, 13.17]);
      l.forEach(p => { const r = ws.addRow(veri(p)); r.getCell(9).fill = dolgu(pkOlcek(p.onerilen)); vizeBoya(r, p, 1, 11); });
      toplamYaz(ws, [`Grup Toplam Kullanılabilir Kalan Süre: ${top(l)} dk`, vizeNot]);
    }
    const rolsuz = kisiler.filter(p => !p.rol);
    if (rolsuz.length) { ws = wb.addWorksheet("Rolü Okunamayan"); baslikYaz(ws, PK_BASLIK, [24.17, 13.17, 14.17, 14.17, 14.17, 14.17, 14.17, 14.17, 14.17, 11.17, 11.17, 13.17]); pkSirala(rolsuz).forEach(p => ws.addRow(veri(p))); }
    // İstatistikler
    ws = wb.addWorksheet("İstatistikler");
    [24.17, 15.17, 15.17, 15.17, 17.17, 19.17, 17.17, 14.17, 14.17].forEach((g, i) => { ws.getColumn(i + 1).width = g; });
    const birlesik = (metin, renk, beyaz) => { const r = ws.addRow([metin]); ws.mergeCells(r.number, 1, r.number, 9);
      for (let c = 1; c <= 9; c++) { const h = r.getCell(c); if (renk) h.fill = dolgu(renk); h.font = { bold: true, color: beyaz ? { argb: "FFFFFFFF" } : undefined }; h.alignment = { horizontal: "center" }; } };
    const yuzde = (v, t) => `${v} dk (${t ? (v / t * 100).toFixed(1) : "0.0"}%)`;
    const SB = ["Personel Adı", "Toplam Sicil Sayısı", "Çok Tehlikeli", "Tehlikeli", "Az Tehlikeli", "Toplam Dakika", "Toplam Atanan Dakikalar", "Önerilen Atanabilir", "Durum"];
    const tablo = (l, sayiMetni) => {
      const b = ws.addRow(SB); b.eachCell(c => { c.fill = dolgu("FFE0E0E0"); c.font = { bold: true }; c.alignment = { horizontal: "center" }; });
      const T = { sicil: 0, cok: 0, teh: 0, az: 0, toplam: 0, atanan: 0, onerilen: 0 };
      for (const p of l) {
        const d = pkDagilim(p, sozlesmeler), atanan = p.devam + p.isgBek + p.isvBek, durum = pkDurum(p.onerilen);
        const r = ws.addRow([p.ad, d.var ? d.sicil : "-", d.var ? yuzde(d.cok, p.toplam) : "-", d.var ? yuzde(d.teh, p.toplam) : "-", d.var ? yuzde(d.az, p.toplam) : "-",
          `${p.toplam} dk`, `${atanan} dk`, yuzde(p.onerilen, p.toplam), durum]);
        if (d.cok > 0) r.getCell(3).fill = dolgu("FFFFE0E0"); if (d.teh > 0) r.getCell(4).fill = dolgu("FFFFF0E0"); if (d.az > 0) r.getCell(5).fill = dolgu("FFE0E0FF");
        r.getCell(7).fill = dolgu("FFE6F3FF"); r.getCell(8).fill = dolgu(pkOlcek(p.onerilen)); r.getCell(9).fill = dolgu(PK_DURUM_RENK[durum]);
        if (durum === "Dakika Aşıldı") r.getCell(9).font = { color: { argb: "FFFFFFFF" } };
        T.sicil += d.var ? d.sicil : 0; T.cok += d.cok; T.teh += d.teh; T.az += d.az; T.toplam += p.toplam; T.atanan += atanan; T.onerilen += p.onerilen;
      }
      const t = ws.addRow(["TOPLAM", T.sicil, `${T.cok} dk`, `${T.teh} dk`, `${T.az} dk`, `${T.toplam} dk`, `${T.atanan} dk`, `${T.onerilen} dk`, "-"]);
      t.eachCell(c => { c.fill = dolgu("FFCCCCCC"); c.font = { bold: true }; });
      birlesik(`Toplam Personel Sayısı: ${l.length} kişi`, "FFE6F3FF");
    };
    birlesik("Personel Risk Seviyesi Dağılım İstatistikleri", "FF4472C4", true);
    ws.addRow([o.not || ""]);
    birlesik("İş Sağlığı ve Güvenliği Uzmanları", "FF70AD47", true);
    ["A", "B", "C"].forEach((s, i) => { const l = uz.filter(p => p.sinif === s); if (!l.length) return; if (i) ws.addRow([]); birlesik(`${s} Sınıfı İSG Uzmanları`, "FFB7DEE8"); tablo(l); });
    for (const [ad, rol] of [["İşyeri Hekimleri", "ih"], ["Diğer Sağlık Personelleri", "dsp"]]) {
      const l = pkSirala(kisiler.filter(p => p.rol === rol)); if (!l.length) continue;
      ws.addRow([]); ws.addRow([]); birlesik(ad, "FF70AD47", true); ws.addRow([]); tablo(l);
    }
    ws.addRow([]); ws.addRow([]); ws.addRow([]); ws.addRow([]);
    birlesik("Durum Göstergeleri", "FF4472C4", true); ws.addRow([]);
    const gosterge = (a, b, renk, beyaz, sonSutun) => { const r = ws.addRow([a, b]); ws.mergeCells(r.number, 2, r.number, sonSutun || 8);
      r.getCell(1).fill = dolgu(renk); r.getCell(1).font = { bold: true, color: beyaz ? { argb: "FFFFFFFF" } : undefined }; r.getCell(1).alignment = { horizontal: "center" }; r.getCell(2).alignment = { horizontal: "left" }; };
    gosterge("Dakika Aşıldı", "Önerilen atanabilir süre negatif (< 0 dk)", "FF9C27B0", true);
    gosterge("Kritik", "Önerilen atanabilir süre 0-249 dk arası", "FFFF6B6B");
    gosterge("Dikkat", "Önerilen atanabilir süre 250-999 dk arası", "FFFFA500");
    gosterge("Normal", "Önerilen atanabilir süre 1000+ dk", "FF90EE90");
    ws.addRow([]);
    birlesik("Önerilen Atanabilir Süre Renk Ölçeği (250 dk aralıklarla)"); { const r = ws.lastRow; for (let c = 1; c <= 9; c++) r.getCell(c).alignment = { horizontal: "left" }; }
    birlesik("Pozitif Değerler (Yeşil Tonları):");
    [["0-249 dk", 0], ["250-499 dk", 250], ["500-749 dk", 500], ["750-999 dk", 750], ["1000+ dk", 1000]].forEach(([a, v]) => gosterge(a, "Atanabilir kapasite mevcut", pkOlcek(v)));
    ws.addRow([]);
    birlesik("Negatif Değerler (Kırmızı Tonları):");
    [["-1 to -249 dk", -1], ["-250 to -499 dk", -250], ["-500 to -749 dk", -500], ["-750 to -999 dk", -750], ["-1000+ dk", -1000]].forEach(([a, v]) => gosterge(a, "Kapasite aşıldı - iş yükü azaltılmalı", pkOlcek(v), false, 9));
    return wb;
  }

  // ---------- Katip içi aşağı çekme listesi (deneme) ----------
  // CRM panelindeki rapordan, Katip sayfasında kullanılacak liste: yalnız "Fazla: asgariye çekilebilir" ve "otomatik onay izni yok"
  // satırları; T.C. yok. Katip'e pano üzerinden (kopyala / yapıştır) taşınır, çünkü Katip sayfası CRM verisini okuyamaz.
  const CEK_ISARET = "KATIPCRM-CEK-1";
  function cekListesi(sonuc) {
    const sk = (sonuc.sayfalar.find(s => s.ad === "Süre Kontrolü") || { satirlar: [] }).satirlar;
    const B = sk[0] || [], i = ad => B.indexOf(ad);
    const iD = i("Durum"), iF = i("İSG Katip müşteri adı"), iC = i("CRM müşteri adı"), iS = i("Sicil no"), iR = i("Rol"), iA = i("Asgari süre (dk)"),
      iK = i("Katip'teki süre (dk)"), iFk = i("Fark (dk)"), iO = i("Otomatik onay izni");
    const l = [];
    for (const r of sk.slice(1)) {
      const d = String(r[iD] || "");
      const cek = /^Fazla: asgariye çekilebilir/.test(d), izinYok = /otomatik onay izni yok/.test(d);
      if (!cek && !izinYok) continue;
      l.push({ sicil: String(r[iS] || ""), firma: String(r[iF] || r[iC] || ""), rol: String(r[iR] || ""), simdi: r[iK], asgari: r[iA], fark: r[iFk],
        oto: iO >= 0 ? String(r[iO] || "") : "", cek });
    }
    l.sort((a, b) => a.sicil.localeCompare(b.sicil) || a.rol.localeCompare(b.rol));
    return l;
  }
  // Çoklu atama listesi (İlker, 11 Aralık): Katip'teki panel aynı rolde iki sözleşmesi olan sicilleri gösterir; CRM'deki kişi olmayan kırmızı.
  function cokluListesi(sonuc) {
    const ca = (sonuc.sayfalar.find(s => s.ad === "Çoklu Atama") || { satirlar: [] }).satirlar;
    const B = ca[0] || [], i = ad => B.indexOf(ad);
    const iR = i("Rol"), iS = i("Sicil no"), iF = i("İSG Katip müşteri adı"), iC = i("CRM müşteri adı"), iK = i("Katip'te atanan kişi"),
      iD = i("Katip sözleşme durumu"), iB = i("Katip sözleşme başlangıcı"), iId = i("Katip sözleşme ID"), iCk = i("CRM'de atanan kişi"), iN = i("Ne yapılmalı");
    const l = [];
    for (const r of ca.slice(1)) {
      if (!r[iK]) continue;
      const ne = String(r[iN] || "");
      l.push({ sicil: String(r[iS] || ""), firma: String(r[iF] || r[iC] || ""), rol: String(r[iR] || ""), kisi: String(r[iK]), durum: String(r[iD] || ""),
        bas: String(r[iB] || ""), id: String(r[iId] || ""), crmKisi: String(r[iCk] || ""), ne, eski: /eski atama olabilir/.test(ne), crmdeki: /^CRM'deki kişi/.test(ne) });
    }
    l.sort((a, b) => a.sicil.localeCompare(b.sicil) || a.rol.localeCompare(b.rol));
    return l;
  }
  const cekMetni = (l, tarih, coklu, atama, aktif) => CEK_ISARET + "\n" + JSON.stringify({ tarih, liste: l, coklu: coklu || [], atama: atama || [], aktif: aktif || [] });
  // Çoklu atamada "Bu sicil CRM'de aktif olarak var" uyarısı için (İlker, 12 Aralık 08:56): okunan CRM projeleri aktif projelerdir;
  // ayrıca proje türü ya da adı iptal / askı diyen proje alınmaz. Yalnız sicil, proje no ve müşteri adı taşınır.
  const aktifListesi = crm => (crm || []).filter(c => c && c.sicil && !/(iptal|aski|askida|pasif)/.test(norm([c.projeTuru, c.proje, c.atamaTuru].join(" "))))
    .map(c => ({ sicil: String(c.sicil), projeNo: c.projeNo || "", musteri: c.musteri || c.proje || "",
      // CRM'deki atanan kişiler (İlker, 12 Aralık 10:19): Katip kartında "CRM'de uzman: X, hekim: Y" gösterilir. Yalnız ad soyad.
      kisi: c.kisi ? { igu: c.kisi.igu || "", ih: c.kisi.ih || "", dsp: c.kisi.dsp || "" } : null }));
  function cekOku(metin) {
    const t = String(metin || "").trim();
    const j = t.indexOf(CEK_ISARET); if (j < 0) throw new Error("Bu metin eşleştiricinin aşağı çekme listesi değil. CRM'deki panelde \"Katip için listeyi kopyala\"ya basıp buraya yapıştırın");
    const v = JSON.parse(t.slice(j + CEK_ISARET.length).trim());
    if (!v || !Array.isArray(v.liste)) throw new Error("Liste okunamadı");
    if (!Array.isArray(v.coklu)) v.coklu = [];
    if (!Array.isArray(v.atama)) v.atama = [];
    if (!Array.isArray(v.aktif)) v.aktif = null; // eski kopyada yok: CRM kontrolü yapılamaz
    return v;
  }
  // Katip tablosunda satır seçimi için: satır metninde sicil (ayraçsız) ve rol geçiyor mu. Sertifika tipinden rol okunur.
  const satirSicilVar = (metin, sicil) => String(metin || "").replace(/[^0-9]/g, "").includes(sicil);
  function satirRolu(metin) {
    const t = norm(metin);
    if (/diger saglik/.test(t)) return "DSP";
    if (/isyeri hekimi|is yeri hekimi/.test(t)) return "Hekim";
    if (/guvenligi uzmani/.test(t)) return "Uzman";
    return "";
  }

  const CEKIRDEK = { SURUM, MEVZUAT, haftalikSablon, asgariGorev, dspGerekliMi, norm, sicilOku, sayi, tehlikeKodu, rolKodu, ayniKisi, baslikSatiri, kolonEsle, KATIP_ALANLAR, PERSONEL_ALANLAR,
    katipKayitlari, crmKaydi, gerekliRoller, eslestir, sicilOnerisi, gecmisGuncelle, sifirTarihi, raporHazirla, aylikSayfa, personelRaporu, VARSAYILAN_KURALLAR,
    durumSinifi, cekListesi, cokluListesi, cekMetni, cekOku, aktifListesi, satirSicilVar, satirRolu, hizmetSozlesmeOku, hizmetKayitlari, otoOnayOku, sertifikaRol, sicilKok, araciNo, grupRaporu, sadelestir, SAYFA_REHBER, sayfaAdlariOku, renkGostergesi, katipEkSayfalar, bolgeDurumu, bolgeAyir, bolgeDagilimi, pkKisiler, pkSozlesmeler, pkPersonelSozlesmeleri, pkBirlestir, pkExcelYaz, pkDurum, pkAnahtar, ktTabloTuru, ktCalisanlar, calisanGecmis };
  if (typeof window === "undefined") { if (typeof module !== "undefined") module.exports = CEKIRDEK; return; }

  // =====================================================================
  // TARAYICI: CRM okuma, Excel okuma/yazma, panel
  // =====================================================================
  // Aynı sürüm açıksa gösterilir; başka sürüm açıksa (ör. deneme yer imi) eski panel kaldırılıp bu sürüm açılır.
  // Deneme sürüm numarası artırılmadan güncellenir: aynı sayfada yer imine yeniden basınca eski kod gösterilmesin diye yüklenen
  // dosyanın adresi (commit) de karşılaştırılır (İlker'in 11 Aralık 22:16 raporu, sayfa yenilenmeden önceki kodla üretilmişti).
  const KAYNAK = (() => { try { return (document.currentScript && document.currentScript.src) || ""; } catch (e) { return ""; } })();
  // Panelde hangi kodun açık olduğu görünsün (11 Aralık 22:21): yükleyicinin çektiği commit'in ilk 7 hanesi.
  const DERLEME = (KAYNAK.match(/@([0-9a-f]{7})[0-9a-f]*\//) || [])[1] || (KAYNAK ? "dal" : "yerel");
  const esc0 = v => String(v == null ? "" : v).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  if (window.__katipCrm) {
    if (window.__katipCrm.surum === SURUM && (window.__katipCrm.kaynak || "") === KAYNAK) { window.__katipCrm.goster(); return; }
    if (window.__katipCrm.okunuyor && window.__katipCrm.okunuyor()) { alert("Eşleştiricinin yeni sürümü var, ama açık panelde CRM okuması sürüyor. Okuma bitince sayfayı yenileyip yer imine yeniden basın."); window.__katipCrm.goster(); return; }
    if (window.__katipCrm.kapat) try { window.__katipCrm.kapat(); } catch (e) { /* */ }
    for (const id of ["katip-crm-host", "katip-crm-katip-host"]) { const eski = document.getElementById(id); if (eski) eski.remove(); }
  }
  // ---------- Katip sayfasında çalışan kısım (deneme) ----------
  // İlker, 11 Aralık: aşağı çekme Katip'in içinden, sicil sicil yapılır; "Seçilenleri Asgari Süreye Çek"e İlker basar.
  // Bu panel hiçbir Katip tuşuna basmaz, form doldurmaz, kayıt değiştirmez: CRM'de hazırlanan listeyi gösterir, sicili panoya kopyalar
  // ve sayfadaki tabloda o sicilin satırlarını renkle gösterir. T.C. okunmaz, saklanmaz.
  // Panel deposu (İlker, 12 Aralık 11:40): öğrenilen adımlar ve okunan Katip bilgileri büyüyünce localStorage dolup yazma sessizce
  // başarısız oluyordu; yenileyince ya da yeni sürümde kayboluyordu. Artık her şey IndexedDB'de (büyük kota) tutulur, panel açılmadan önce
  // oradan yüklenir; localStorage yalnız yedek. Sayfa yenilense, yeni sürüm gelse de kalır (tarayıcı verisi silinmedikçe).
  const PD_AD = "katipCrm_v1_panel", PD_DEPO = "depo";
  let pdDb = null;
  function pdAc() {
    if (pdDb) return pdDb;
    pdDb = new Promise((ok, red) => { if (!window.indexedDB) return red(new Error("IndexedDB yok")); const r = window.indexedDB.open(PD_AD, 1);
      r.onupgradeneeded = () => { if (!r.result.objectStoreNames.contains(PD_DEPO)) r.result.createObjectStore(PD_DEPO); };
      r.onsuccess = () => ok(r.result); r.onerror = () => red(r.error); });
    pdDb.catch(() => { pdDb = null; });
    return pdDb;
  }
  function pdYukle() {
    return Promise.race([new Promise(ok => setTimeout(() => ok(new Map()), 3000)), pdAc().then(db => new Promise(ok => {
      const m = new Map(), t = db.transaction(PD_DEPO), st = t.objectStore(PD_DEPO), rq = st.openCursor();
      rq.onsuccess = () => { const c = rq.result; if (c) { if (typeof c.value === "string") m.set(String(c.key), c.value); c.continue(); } else ok(m); };
      rq.onerror = () => ok(m); })).catch(() => new Map())]);
  }
  function katipSayfasiAc() { if (!window.indexedDB) return katipSayfasi(new Map()); pdYukle().then(m => katipSayfasi(m), () => katipSayfasi(new Map())); }
  function katipSayfasi(depo) {
    depo = depo instanceof Map ? depo : new Map();
    const A_CEK = "katipCrm_v1_cekListe", A_YAPILDI = "katipCrm_v1_cekYapildi";
    let depoHata = "";
    const oku = k => { try { return JSON.parse((depo.has(k) ? depo.get(k) : localStorage.getItem(k)) || "null"); } catch (e) { return null; } };
    const yaz = (k, v) => { let sv; try { sv = JSON.stringify(v); } catch (e) { return; } depo.set(k, sv);
      pdAc().then(db => { const t = db.transaction(PD_DEPO, "readwrite"); t.objectStore(PD_DEPO).put(sv, k); t.onerror = t.onabort = () => { depoHata = "Tarayıcı deposuna yazılamadı (" + k + ")"; }; }).catch(() => { depoHata = "Tarayıcı deposu (IndexedDB) açılamadı; bilgiler yenileyince kaybolabilir"; });
      try { localStorage.setItem(k, sv); } catch (e) { try { localStorage.removeItem(k); } catch (x) { /* */ } } };
    const eski = document.getElementById("katip-crm-katip-host"); if (eski) eski.remove();
    const host = document.createElement("div"); host.id = "katip-crm-katip-host";
    host.style.cssText = "position:fixed;right:16px;bottom:16px;z-index:2147483646";
    const kok = host.attachShadow({ mode: "open" });
    kok.innerHTML = `<style>
      .p{width:min(540px,96vw);height:min(640px,80vh);min-width:320px;min-height:160px;resize:both;overflow:hidden;display:flex;flex-direction:column;background:#fff;border:1px solid #CFE3DF;border-radius:14px;box-shadow:0 8px 28px rgba(0,0,0,.18);font:13px/1.4 system-ui,-apple-system,"Segoe UI",sans-serif;color:#24323F}
      .b{display:flex;align-items:center;gap:8px;padding:10px 12px;background:#F2FAF8;border-bottom:1px solid #CFE3DF;border-radius:14px 14px 0 0}
      .b b{flex:1}.chip{font-size:11px;background:#fff;border:1px solid #CFE3DF;border-radius:9px;padding:1px 7px}
      .x{border:0;background:none;font-size:18px;cursor:pointer;color:#3F5060}
      .i{padding:10px 12px;overflow:auto}.not{color:#5B6B78;font-size:12px;margin:4px 0}
      textarea{width:100%;height:90px;box-sizing:border-box;font:12px monospace}
      button.d{height:30px;padding:0 10px;border-radius:8px;border:1px solid #9FC9C2;background:#F2FAF8;color:#226E65;font:inherit;font-weight:600;cursor:pointer;margin:4px 4px 0 0}
      .s{border:1px solid #E3ECEA;border-radius:10px;padding:8px;margin:8px 0}.s.y{opacity:.5}
      .s .f{font-weight:600}.s .n{font:12px monospace;color:#3F5060}.r{margin:2px 0}.uy{color:#B4232A}.ok{color:#1E7A3C}
      .sek{display:flex;gap:6px;margin:6px 0}.sek button{flex:1}.sek button.a{background:#226E65;color:#fff}
      .g{flex:1;overflow:auto}.bh{display:flex;align-items:center;gap:6px;width:100%;border:0;border-bottom:1px solid #E3ECEA;background:#FAFCFC;padding:7px 12px;font:inherit;font-weight:600;color:#226E65;cursor:pointer;text-align:left}
      .bh .ok2{flex:1}.bh .oz{font-weight:400;color:#5B6B78;font-size:12px}.kap .i{display:none}.bl{border-bottom:1px solid #E3ECEA}
      .v[hidden]{display:none}.mn{padding:10px 12px;display:flex;flex-direction:column;gap:8px}
      button.is{display:flex;align-items:center;gap:10px;width:100%;text-align:left;padding:9px 11px;background:#fff;border:1px solid #E3EBED;border-radius:12px;cursor:pointer;font:inherit;color:inherit}
      button.is:hover{border-color:#9FD3CB;background:#F7FCFB}
      button.is i{font-style:normal;width:28px;height:28px;border-radius:9px;background:#E2F1EE;color:#226E65;font-weight:700;display:flex;align-items:center;justify-content:center;flex:none}
      button.is b{display:block;font-size:13px;font-weight:600}button.is small{display:block;font-size:12px;color:#5D6C7A;margin-top:1px}
      button.is::after{content:"›";margin-left:auto;padding-left:6px;font-size:20px;color:#8A97A3}
      button.is.ikincil{background:transparent;border-style:dashed}button.is.baska{opacity:.75}
      .isbas{display:flex;align-items:center;gap:10px;padding:8px 12px;border-bottom:1px solid #E3ECEA}.isbas b{font-size:14px}
      button.geri{height:30px;padding:0 10px;border:1px solid #D5DFE2;border-radius:9px;background:#fff;color:#3F5060;font:inherit;font-size:12px;cursor:pointer;flex:none}
      .mesaj{margin:0 12px 10px;padding:8px 10px;border-radius:10px;background:#FFF8E1;color:#5B4A00;font-size:12px}.mesaj:empty{display:none}
      .fk{border:1px solid #E3ECEA;border-radius:10px;padding:8px;margin:8px 0}.fk .f{font-weight:600}.fk .n{font:12px monospace;color:#5B6B78}
      .dk{display:inline-block;border:1px solid #E3ECEA;border-left-width:3px;border-radius:6px;padding:0 6px;margin:2px 4px 2px 0;font-size:12px}
      .rk{border:1px solid #E3ECEA;border-radius:8px;padding:6px 8px;margin:6px 0;background:#FAFCFC}.rk.var{background:#EEF8F1;border-color:#BFE3CA}.rk.bkl{background:#FFF4EA;border-color:#F3C9A2}.rk.yok{color:#5B6B78}
      .rk select{width:100%;margin:4px 0;font:inherit}.pl{border:2px solid #9FC9C2;border-radius:12px;padding:8px;margin:8px 0;background:#F7FCFB}
      button.d.kir{border-color:#E3A6A6;background:#FDECEC;color:#B4232A}button.d.ana{background:#226E65;color:#fff}button.d[disabled]{opacity:.45;cursor:default}
      .szk{border:2px solid #7CC48E;border-radius:12px;padding:8px;margin:8px 0;background:#F1FAF3}.szk>.f{color:#2E7D46;font-weight:700}
      .szyuz{position:sticky;bottom:0;text-align:right;padding:6px 0;background:linear-gradient(transparent,#fff 40%)}
      input[data-k="szara"]{width:100%;box-sizing:border-box;font:inherit;padding:6px 8px;border:2px solid #22303A;border-radius:8px;margin:4px 0}
      table.ot{width:100%;border-collapse:collapse;font-size:12px}table.ot td,table.ot th{border:1px solid #E3ECEA;padding:3px 5px;text-align:left;vertical-align:top}
    </style><div class="p"><div class="b"><b>Katip–CRM Eşleştirici<br><span class="not" style="font-weight:400">Yalnız okur; çoklu atamada Katip'e yalnız "Başla: atamaları gerçekleştir"e siz basınca gider</span></b><span class="chip" title="Açık olan kod">v${SURUM} · ${esc0(DERLEME)}</span><button class="x" data-k="kucult" title="Küçült">–</button><button class="x" data-k="kapat" title="Kapat">×</button></div>
      <div class="g" data-k="govde">
      <div class="v" data-k="v-menu"><div class="mn">
        <div class="not">Yapacağınız işi seçin. Menü CRM'de ve Katip'te aynıdır; öteki sitede çalışan bir işe basınca hangi sitede açılacağı yazar.</div>
        <button class="is" data-git="esles"><i>1</i><span><b>Atama kontrolü (CRM ↔ Katip)</b><small>Rapor CRM'de alınır; burada aşağı çekme listesi <span data-oz="ic"></span></small></span></button>
        <button class="is baska" data-git="firma"><i>2</i><span><b>Firma raporu (Fuzul, Rossmann…)</b><small>CRM'de çalışır</small></span></button>
        <button class="is" data-git="pers"><i>3</i><span><b>Personel kalan süreleri (dakika)</b><small>Uzman, hekim ve DSP kalan dakikaları, vize uyarısı</small></span></button>
        <button class="is" data-git="ay"><i>4</i><span><b>Aylık çalışan sayısı</b><small>Firma başına günlük çalışan sayıları ve aylık ortalama</small></span></button>
        <button class="is" data-git="oku"><i>5</i><span><b>Katip'i oku (sekmeler ve tüm sayfalar)</b><small>Devam Eden, Onay Bekleyen, Güncellenmesi Gereken <span data-oz="kt"></span></small></span></button>
        <button class="is" data-git="plan"><i>6</i><span><b>Çoklu atama yap</b><small>Firma altında kişi seç, plana ekle, sonra hepsini birden <span data-oz="plan"></span></small></span></button>
        <button class="is" data-git="canli"><i>7</i><span><b>Aynı rolde birden fazla sözleşme</b><small>Bir işyerinde aynı görevde iki kişi <span data-oz="canli"></span></small></span></button>
        <button class="is" data-git="soz"><i>8</i><span><b>Çoklu hizmet sözleşmesi</b><small>Firmaları arayın, sözleşmeleri seçin, topluca indirin <span data-oz="soz"></span></small></span></button>
        <button class="is" data-git="psz"><i>10</i><span><b>Çoklu personel sözleşmesi</b><small>Personel sözleşmelerini seçip PDF olarak, listeyi Excel olarak indirin</small></span></button>
        <button class="is" data-git="gunc"><i>9</i><span><b>Toplu sözleşme güncelle</b><small>Güncellenmesi Gereken sözleşmeleri asgari süreye topluca güncelleyin <span data-oz="gunc"></span></small></span></button>
        <button class="is ikincil" data-git="ayar"><i>⚙</i><span><b>Ayarlar</b><small>Sayfa geçme, okunan satırları temizleme</small></span></button>
      </div><div class="mesaj" data-k="menumesaj"></div></div>
      <div class="v" data-k="v-is" hidden><div class="isbas"><button class="geri" data-k="anamenu">← Ana menü</button><b data-k="isad"></b></div>
        <div class="i" data-k="kt" data-is="kt"></div>
        <div class="i" data-k="plan" data-is="plan"></div>
        <div class="i" data-k="canli" data-is="canli"></div>
        <div class="i" data-k="soz" data-is="soz"></div>
        <div class="i" data-k="gunc" data-is="gunc"></div>
        <div class="i" data-k="ic" data-is="ic"></div>
      </div>
      </div></div>`;
    document.documentElement.appendChild(host);
    const $ = k => kok.querySelector(`[data-k="${k}"]`);
    $("kapat").onclick = () => { gozcu.disconnect(); gozcuC.disconnect(); temizle(); host.remove(); };
    $("kucult").onclick = () => { const g = $("govde"), p = kok.querySelector(".p"); const ac = g.style.display === "none";
      g.style.display = ac ? "" : "none"; p.style.height = ac ? (kAyar.h ? kAyar.h + "px" : "") : "auto"; p.style.minHeight = ac ? "" : "0"; };
    // Sürükleme (İlker, 11 Aralık 22:17: "taşıyamıyorum"): başlık çubuğundan tutulup taşınır; konum bu tarayıcıda hatırlanır.
    const A_KPANEL = "katipCrm_v1_katipPanel";
    const kYerlestir = (x, y) => {
      const w = host.offsetWidth || 380, vw = window.innerWidth || 1200, vh = window.innerHeight || 800;
      host.style.left = Math.max(0, Math.min(x, vw - Math.min(w, vw))) + "px"; host.style.top = Math.max(0, Math.min(y, vh - 50)) + "px";
      host.style.right = "auto"; host.style.bottom = "auto";
    };
    // Panel ayarları: konum, boyut (sağ alt köşeden büyütülür) ve kapalı bölümler bu tarayıcıda hatırlanır.
    const kAyar = Object.assign({ kapali: {} }, oku(A_KPANEL) || {}); kAyar.kapali = kAyar.kapali || {};
    if (typeof kAyar.x === "number") kYerlestir(kAyar.x, kAyar.y);
    (() => { const p = kok.querySelector(".p");
      if (kAyar.w) p.style.width = Math.min(kAyar.w, (window.innerWidth || 1200) - 8) + "px";
      if (kAyar.h) p.style.height = Math.min(kAyar.h, (window.innerHeight || 800) - 8) + "px";
      if (typeof ResizeObserver === "function") { let z = null; new ResizeObserver(() => { clearTimeout(z); z = setTimeout(() => {
        const w = Math.round(p.offsetWidth), h = Math.round(p.offsetHeight); if (!w || !h || $("govde").style.display === "none") return;
        if (w !== kAyar.w || h !== kAyar.h) { kAyar.w = w; kAyar.h = h; yaz(A_KPANEL, kAyar); } }, 300); }).observe(p); }
    })();
    // Tek menü (İlker, 11 Aralık 22:39: "tek menü olsun… Kafa karışıklığı olmasın"): CRM'deki menünün aynısı, Katip işleri ayrı satırlarda.
    // Öteki sitede çalışan satır da görünür; basınca hangi sitede açılacağı yazar. Açık iş bu tarayıcıda hatırlanır.
    const IS_AD = { esles: "Atama kontrolü: aşağı çekme listesi", pers: "Personel kalan süreleri", ay: "Aylık çalışan sayısı", oku: "Katip'i oku",
      plan: "Çoklu atama yap", canli: "Aynı rolde birden fazla sözleşme", soz: "Çoklu hizmet sözleşmesi", gunc: "Toplu sözleşme güncelle", ayar: "Ayarlar", psz: "Çoklu personel sözleşmesi" };
    const IS_KUTU = { esles: "ic", pers: "kt", ay: "kt", oku: "kt", ayar: "kt", plan: "plan", canli: "canli", soz: "soz", gunc: "gunc", psz: "kt" };
    let acikIs = null;
    const git = ad => {
      $("menumesaj").textContent = "";
      if (ad === "firma") { $("menumesaj").textContent = "Firma raporu CRM'de çalışır: MyBasicCRM'i açıp aynı yer imine basın; aynı menü orada da açılır ve 2. satırdan rapor alınır."; return; }
      acikIs = IS_AD[ad] ? ad : null; kAyar.is = acikIs; yaz(A_KPANEL, kAyar);
      $("v-menu").hidden = !!acikIs; $("v-is").hidden = !acikIs;
      if (!acikIs) return;
      $("isad").textContent = IS_AD[acikIs];
      kok.querySelectorAll("[data-is]").forEach(e => { e.hidden = e.getAttribute("data-is") !== IS_KUTU[acikIs]; e.style.display = e.hidden ? "none" : ""; });
      if (IS_KUTU[acikIs] === "kt") { ktMod = { pers: "pers", ay: "ay", ayar: "ayar", psz: "psz" }[acikIs] || "oku"; if (ktMod === "psz") psCiz(); else ktCiz(); }
      if (acikIs === "plan") planCiz();
      if (acikIs === "soz") sozCiz();
      if (acikIs === "gunc") ggCiz();
    };
    kok.querySelectorAll("[data-git]").forEach(b => b.onclick = () => git(b.getAttribute("data-git")));
    $("anamenu").onclick = () => git(null);
    let ktMod = "oku";
    const ozet = (k, m) => { const e = kok.querySelector(`[data-oz="${k}"]`); if (e) e.textContent = m || ""; };
    const kBar = kok.querySelector(".b"); kBar.style.cursor = "move"; kBar.title = "Tutup sürükleyerek taşıyın";
    kBar.addEventListener("pointerdown", e => {
      if (e.button !== 0 || (e.target.closest && e.target.closest("button"))) return;
      const r = host.getBoundingClientRect(), dx = e.clientX - r.left, dy = e.clientY - r.top;
      const tasi = ev => kYerlestir(ev.clientX - dx, ev.clientY - dy);
      const birak = () => { document.removeEventListener("pointermove", tasi); document.removeEventListener("pointerup", birak);
        if (host.style.left) { kAyar.x = Math.round(parseFloat(host.style.left)); kAyar.y = Math.round(parseFloat(host.style.top)); yaz(A_KPANEL, kAyar); } };
      document.addEventListener("pointermove", tasi); document.addEventListener("pointerup", birak);
      e.preventDefault();
    });
    let veri = oku(A_CEK), yapildi = oku(A_YAPILDI) || {}, sekme = "cek", aktif = null, isaretli = [];
    const esc = s => String(s == null ? "" : s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

    // Sayfadaki tablolar: satırları ve başlık sırası. Panelin kendisi taranmaz.
    const basliklar = tablo => {
      const tr = (tablo.tHead && tablo.tHead.rows.length ? tablo.tHead.rows[tablo.tHead.rows.length - 1] : null) || [...tablo.rows].find(r => r.querySelector("th"));
      return tr ? [...tr.cells].map(c => norm(c.textContent)) : [];
    };
    function temizle() { for (const e of isaretli) { e.el.style.outline = e.o; e.el.style.backgroundColor = e.bg; e.el.removeAttribute("data-katipcrm"); } isaretli = []; }
    const RENK = { yesil: ["3px solid #1E7A3C", "#E7F6EC"], sari: ["2px dashed #B98B00", "#FFF8E1"], kirmizi: ["3px solid #B4232A", "#FDECEC"] };
    function sayfadaGoster(sicil, ilk) {
      temizle(); aktif = sicil;
      const hedef = veri.liste.filter(x => x.sicil === sicil), cokH = (veri.coklu || []).filter(x => x.sicil === sicil);
      const sonuc = [], canli = {};
      for (const tablo of document.querySelectorAll("table")) {
        const B = basliklar(tablo), iSure = B.findIndex(h => /calisma suresi/.test(h)), iOto = B.findIndex(h => /otomatik guncelleme/.test(h)),
          iAd = B.findIndex(h => /ad soyad/.test(h) && !/\btc\b/.test(h)), iStat = B.findIndex(h => /sozlesme statu/.test(h));
        for (const tr of tablo.rows) {
          if (tr.querySelector("th")) continue;
          const hucre = [...tr.cells];
          if (!hucre.some(td => td.textContent.replace(/[^0-9]/g, "") === sicil)) continue;
          const rol = satirRolu(tr.textContent), h = hedef.find(x => x.rol === rol);
          const sure = iSure >= 0 && hucre[iSure] ? sayi(hucre[iSure].textContent) : null;
          const otoHam = iOto >= 0 && hucre[iOto] ? hucre[iOto].textContent.trim() : "";
          const metin = norm(tr.textContent), kisiHam = iAd >= 0 && hucre[iAd] ? hucre[iAd].textContent.trim() : "";
          const statu = iStat >= 0 && hucre[iStat] ? norm(hucre[iStat].textContent) : metin;
          const devam = !/(sonlan|iptal)/.test(statu);
          // Sayfada aynı rolde birden fazla devam eden kişi: listede olmasa da uyarılır.
          if (devam && rol && kisiHam) { (canli[rol] = canli[rol] || []); if (!canli[rol].some(x => ayniKisi(x, kisiHam))) canli[rol].push(kisiHam); }
          const ck = cokH.find(x => x.rol === rol && (kisiHam ? ayniKisi(x.kisi, kisiHam) : metin.includes(norm(x.kisi))));
          // Aynı rolde birden çok satır varsa yalnız listedeki süreyle aynı olan yeşil olur.
          const hedefMi = !!(h && h.cek && (sure == null || h.simdi == null || sure === +h.simdi));
          const renk = sekme === "coklu" ? (ck ? (ck.eski ? "kirmizi" : ck.crmdeki ? "yesil" : "sari") : "sari") : (hedefMi ? "yesil" : "sari");
          sonuc.push({ rol, hedef: hedefMi, sure, oto: otoHam, h, ck, kisi: kisiHam, renk, devam });
          isaretli.push({ el: tr, o: tr.style.outline, bg: tr.style.backgroundColor });
          tr.setAttribute("data-katipcrm", "1");
          tr.style.outline = RENK[renk][0]; tr.style.backgroundColor = RENK[renk][1];
        }
      }
      if (ilk && isaretli[0]) isaretli[0].el.scrollIntoView({ block: "center" });
      const kutu = kok.querySelector(`[data-sonuc="${sicil}"]`); if (!kutu) return;
      if (!sonuc.length) { kutu.innerHTML = `<span class="uy">Bu sicil sayfada görünmüyor.</span> Katip'te "Hizmet Alan İşyeri SGK/DETSİS No" filtresine sicili yapıştırıp Filtrele'ye basın; satırlar kendiliğinden renklenir.`; return; }
      const cokCanli = Object.entries(canli).filter(([, l]) => l.length > 1)
        .map(([r, l]) => `<div class="r uy">Sayfada ${esc(r)} rolünde ${l.length} devam eden sözleşme var: ${l.map(esc).join(", ")}. En fazla bir olmalı.</div>`).join("");
      if (sekme === "coklu") {
        kutu.innerHTML = cokCanli + sonuc.map(s => `<div class="r">${s.renk === "kirmizi" ? '<span class="uy">Kırmızı satır</span>' : s.renk === "yesil" ? '<span class="ok">Yeşil satır</span>' : "Sarı satır"}: ${esc(s.rol || "rol okunamadı")}${s.kisi ? ", " + esc(s.kisi) : ""}${s.devam ? "" : " (sonlanmış)"}${s.ck ? " → " + esc(s.ck.ne) : ""}</div>`).join("")
          + `<div class="not">Kırmızı satır CRM'de atanan kişi değil. Kontrol edip sözleşmeyi Katip'te kendiniz sonlandırın; araç hiçbir tuşa basmaz.</div>`;
        return;
      }
      kutu.innerHTML = cokCanli + sonuc.map(s => {
        const sd = s.h && s.sure != null && s.h.simdi != null && s.sure !== +s.h.simdi ? ` <span class="uy">Katip'te şimdi ${s.sure} dk (listede ${esc(s.h.simdi)} dk): listeyi yenileyin</span>` : "";
        return `<div class="r">${s.hedef ? '<span class="ok">Yeşil satır</span>' : "Sarı satır"}: ${esc(s.rol || "rol okunamadı")}${s.sure != null ? ", " + s.sure + " dk" : ""}${s.oto ? ", otomatik onay: " + esc(s.oto) : ""}${s.hedef ? " → çekilecek" : ""}${sd}</div>`;
      }).join("") + `<div class="not">Yeşil satırı seçin, "1 Öğe Seçildi" yazısını ve asgari süreyi kontrol edip "Seçilenleri Asgari Süreye Çek"e kendiniz basın.</div>`;
    }
    // Çoklu atama, canlı sayfada (İlker, 11 Aralık 21:45: "canlı Katip sayfasında paneli açınca yapması daha doğru"): panel açılınca
    // sayfadaki tablolar taranır; aynı sicilde aynı rolde birden fazla devam eden sözleşme (farklı kişi) listelenir. Yalnız okunur,
    // hiçbir tuşa basılmaz; sonlandırmayı İlker yapar. Katip sayfalı gösteriyorsa yalnız ekrandaki satırlar görülür. T.C. okunmaz.
    function canliCoklu() {
      const g = new Map();
      for (const tablo of document.querySelectorAll("table")) {
        if (host.contains(tablo)) continue;
        // Yalnız İSG Hizmet Sözleşmeleri tablosu (İlker, 11 Aralık 22:18): Personel Sözleşme Süreci tablosunda sicil OSGB'nin kendi
        // sicilidir ve bütün uzmanlar orada görünür; o tablo çoklu atama sayılırsa NAZ TEKNİK'e "10 uzman" uyarısı çıkıyordu.
        // Sicil ve ünvan "Hizmet Alan İşyeri" kolonlarından alınır; OSGB'nin kendi "İşyeri SGK" kolonu kullanılmaz.
        const B = basliklar(tablo); if (ktTabloTuru(B) !== "hizmet") continue;
        const ilkI = (...l) => { for (const x of l) if (x >= 0) return x; return -1; };
        const iSic = ilkI(B.findIndex(h => /hizmet alan.*(sgk|detsis|sicil)/.test(h)), B.findIndex(h => /(sgk|detsis|sicil)/.test(h) && !/(osgb|hizmet veren|isg birim)/.test(h))),
          iAd = ilkI(B.findIndex(h => /gorevlendirilen.*ad soyad/.test(h) && !/\btc\b/.test(h)), B.findIndex(h => /ad soyad/.test(h) && !/(\btc\b|tanimlayan|sonlandiran|onaylayan)/.test(h))),
          iStat = B.findIndex(h => /sozlesme statu/.test(h)), iFirma = ilkI(B.findIndex(h => /hizmet alan.*(unvan|ad)/.test(h)), B.findIndex(h => /(unvan|isyeri adi|firma)/.test(h)));
        if (iAd < 0) continue;
        for (const tr of tablo.rows) {
          if (tr.querySelector("th")) continue;
          const hucre = [...tr.cells], rol = satirRolu(tr.textContent), kisi = hucre[iAd] ? hucre[iAd].textContent.replace(/\s+/g, " ").trim() : "";
          if (!rol || !kisi) continue;
          const sicH = iSic >= 0 && hucre[iSic] ? hucre[iSic] : hucre.find(td => /^\d{26}$/.test(td.textContent.replace(/[\s.\-]/g, "")));
          const sicil = sicH ? sicH.textContent.replace(/\D/g, "") : "";
          if (!sicil) continue;
          const statu = norm(iStat >= 0 && hucre[iStat] ? hucre[iStat].textContent : tr.textContent);
          if (/(sonlan|iptal)/.test(statu)) continue;
          const a = sicil + "|" + rol; let x = g.get(a);
          if (!x) g.set(a, x = { sicil, rol, firma: iFirma >= 0 && hucre[iFirma] ? hucre[iFirma].textContent.replace(/\s+/g, " ").trim() : "", kisiler: [] });
          const bekliyor = /bekl/.test(statu) && !/onaylandi/.test(statu);
          if (!x.kisiler.some(k => ayniKisi(k.replace(/ \(onay bekliyor\)$/, ""), kisi))) x.kisiler.push(kisi + (bekliyor ? " (onay bekliyor)" : ""));
        }
      }
      // Okunan bütün sayfalardaki hizmet sözleşmeleri de katılır ("Tüm sayfaları oku" sonrası yalnız ekrandaki sayfa değil).
      const ROL = { igu: "Uzman", ih: "Hekim", dsp: "DSP" };
      for (const x of Object.values(kt.hs || {})) {
        const rol = ROL[x.rol]; if (!rol || !x.sicil || !x.kisi) continue;
        const a = x.sicil + "|" + rol; let y = g.get(a);
        if (!y) g.set(a, y = { sicil: x.sicil, rol, firma: (ktG.s[x.sicil] && ktG.s[x.sicil].a) || "", kisiler: [] });
        if (!y.firma && ktG.s[x.sicil]) y.firma = ktG.s[x.sicil].a || "";
        if (!y.kisiler.some(k => ayniKisi(k.replace(/ \(onay bekliyor\)$/, ""), x.kisi))) y.kisiler.push(x.kisi + (x.dur !== "devam" ? " (onay bekliyor)" : ""));
      }
      const cok = [...g.values()].filter(x => x.kisiler.length > 1), el = $("canli");
      if (!el) return;
      ozet("canli", cok.length ? `${cok.length} işyerinde uyarı` : g.size ? "uyarı yok" : "");
      el.innerHTML = !g.size ? `<div class="not">Çoklu atama: bu sayfada hizmet sözleşmesi tablosu görünmüyor. Katip › İSG Hizmet Sözleşmeleri › Devam Eden sayfasında bakılır.</div>`
        : !cok.length ? `<div class="not ok">Çoklu atama: okunan ${g.size} işyeri ve rolde birden fazla devam eden sözleşme yok.</div>`
        : `<div class="f uy">Çoklu atama: ${cok.length} işyerinde aynı rolde birden fazla devam eden sözleşme</div>` + cok.map(x =>
          `<div class="r"><b>${esc(x.firma || "İşyeri")}</b> <span class="n">${esc(x.sicil)}</span> · ${esc(x.rol)}: ${x.kisiler.map(esc).join(", ")}</div>`).join("")
          + `<div class="not">Hangi sözleşmenin kalacağını kontrol edip fazlasını Katip'te kendiniz sonlandırın; panel hiçbir tuşa basmaz. Ekrandaki sayfa ile "Tüm sayfaları oku"da okunan hizmet sözleşmeleri tarandı.</div>`;
    }
    let bekle = null, bekleC = null;
    const gozcuC = new MutationObserver(m => { if (m.every(x => host.contains(x.target) || (x.target.closest && x.target.closest("[data-katipcrm]") && x.type === "attributes"))) return;
      clearTimeout(bekleC); bekleC = setTimeout(() => { if (!ktTara().degisti) canliCoklu(); }, 600); });
    gozcuC.observe(document.body, { childList: true, subtree: true });
    const gozcu = new MutationObserver(m => { if (!aktif || m.every(x => host.contains(x.target) || (x.target.closest && x.target.closest("[data-katipcrm]") && x.type === "attributes"))) return;
      clearTimeout(bekle); bekle = setTimeout(() => sayfadaGoster(aktif, false), 400); });
    gozcu.observe(document.body, { childList: true, subtree: true });

    function ciz() {
      const ic = $("ic");
      ozet("ic", veri ? `${veri.liste.filter(x => x.cek).length} çekilecek` : "liste yüklenmedi");
      if (!veri) {
        ic.innerHTML = `<div class="not">CRM'deki eşleştiricide "CRM projelerini oku" (ya da rapor) bittikten sonra "Katip için listeyi kopyala"ya basın, sonra buraya yapıştırın (Ctrl+V).</div>
          <textarea data-k="yapistir" placeholder="Listeyi buraya yapıştırın"></textarea><button class="d" data-k="yukle">Listeyi yükle</button><div class="not uy" data-k="hata"></div>`;
        $("yukle").onclick = () => { try { const y = cekOku($("yapistir").value), es = oku(A_CEK);
          // Yalnız CRM aktif listesi geldiyse (rapor alınmadan) Katip'teki mevcut listeler korunur, sadece aktif liste yenilenir.
          if (es && Array.isArray(es.liste) && !y.liste.length && !(y.coklu || []).length && !(y.atama || []).length) { veri = Object.assign({}, es, { aktif: y.aktif }); yaz(A_CEK, veri); ciz(); return; }
          veri = y; yaz(A_CEK, veri); yapildi = {}; yaz(A_YAPILDI, yapildi); ciz(); } catch (e) { $("hata").textContent = e.message; } };
        return;
      }
      const cekL = veri.liste.filter(x => x.cek), yokL = veri.liste.filter(x => !x.cek), cokL = veri.coklu || [];
      const gosterL = sekme === "cek" ? cekL : sekme === "coklu" ? cokL : yokL;
      const gruplar = []; for (const x of gosterL) { let g = gruplar.find(y => y.sicil === x.sicil); if (!g) gruplar.push(g = { sicil: x.sicil, firma: x.firma, l: [] }); g.l.push(x); }
      const cokSicil = new Set(cokL.map(x => x.sicil)).size;
      const yk = sicil => (sekme === "coklu" ? "c:" : "") + sicil;
      const satirMetni = x => sekme === "coklu"
        ? `<div class="r ${x.eski ? "uy" : x.crmdeki ? "ok" : ""}">${esc(x.rol)}: ${esc(x.kisi)}${x.bas ? ", başlangıç " + esc(x.bas) : ""}${x.durum ? ", " + esc(x.durum) : ""}${x.id ? ", sözleşme " + esc(x.id) : ""}. ${esc(x.ne)}</div>`
        : `<div class="r">${esc(x.rol)}: ${esc(x.simdi)} dk → ${esc(x.asgari)} dk (${esc(x.fark)} dk iner)${x.oto ? ", otomatik onay izni " + esc(x.oto.toLocaleLowerCase("tr")) : ""}</div>`;
      const biten = gruplar.filter(g => yapildi[yk(g.sicil)]).length;
      ic.innerHTML = `<div class="not">Liste ${esc(veri.tarih || "")} raporundan. Araç Katip'te hiçbir tuşa basmaz; seçimi ve "Seçilenleri Asgari Süreye Çek"i siz yaparsınız.</div>
        <div class="sek"><button class="d ${sekme === "cek" ? "a" : ""}" data-k="s1">Çekilecek (${cekL.length})</button><button class="d ${sekme === "yok" ? "a" : ""}" data-k="s2">Onay izni yok (${yokL.length})</button><button class="d ${sekme === "coklu" ? "a" : ""}" data-k="s3">Çoklu atama (${cokSicil})</button></div>
        <div class="not">${sekme === "cek" ? `${gruplar.length} sicil, ${biten} tanesi yapıldı olarak işaretli.` : sekme === "coklu" ? "Aynı rolde birden fazla devam eden sözleşme. Kırmızı: CRM'de atanan kişi değil, eski atama olabilir. Sonlandırmayı siz yaparsınız." : "Otomatik onay izni olmayanlar: çekilirse karşı taraf onaylayana kadar bekler. Şimdilik çekmeyin."}</div>
        ${gruplar.map(g => `<div class="s ${yapildi[yk(g.sicil)] ? "y" : ""}"><div class="f">${esc(g.firma)}</div><div class="n">${esc(g.sicil)}</div>
          ${g.l.map(satirMetni).join("")}
          <button class="d" data-kopya="${esc(g.sicil)}">Sicili kopyala</button><button class="d" data-goster="${esc(g.sicil)}">Sayfada göster</button>
          ${sekme !== "yok" ? `<label><input type="checkbox" data-yapildi="${esc(yk(g.sicil))}" ${yapildi[yk(g.sicil)] ? "checked" : ""}> Yapıldı</label>` : ""}
          <div data-sonuc="${esc(g.sicil)}"></div></div>`).join("") || '<div class="not">Liste boş.</div>'}
        <button class="d" data-k="degistir">Listeyi değiştir</button>`;
      $("s1").onclick = () => { sekme = "cek"; ciz(); }; $("s2").onclick = () => { sekme = "yok"; ciz(); }; $("s3").onclick = () => { sekme = "coklu"; ciz(); };
      $("degistir").onclick = () => { veri = null; aktif = null; temizle(); ciz(); };
      ic.querySelectorAll("[data-kopya]").forEach(b => b.onclick = async () => {
        const s = b.getAttribute("data-kopya");
        try { await navigator.clipboard.writeText(s); b.textContent = "Kopyalandı"; } catch (e) { b.textContent = "Kopyalanamadı: elle seçin"; }
        setTimeout(() => { b.textContent = "Sicili kopyala"; }, 1500);
      });
      ic.querySelectorAll("[data-goster]").forEach(b => b.onclick = () => sayfadaGoster(b.getAttribute("data-goster"), true));
      ic.querySelectorAll("[data-yapildi]").forEach(c => c.onchange = () => { const s = c.getAttribute("data-yapildi"); if (c.checked) yapildi[s] = new Date().toISOString(); else delete yapildi[s]; yaz(A_YAPILDI, yapildi); ciz(); });
      if (aktif) sayfadaGoster(aktif, false);
    }
    // ---------- Katip'ten raporlar (İlker, 11 Aralık 21:57–22:06) ----------
    // Personel kalan süre ve aylık çalışan sayısı, dosya seçmeden Katip ekranındaki tablolardan toplanır. İlker Katip'te sayfaları
    // (Personel Sözleşme Süreci; İSG Hizmet Sözleşmeleri › Onayda Bekleyen ve Devam Eden) gezdikçe panel her sayfanın satırlarını ekler.
    // Panel Katip'te hiçbir tuşa basmaz, sayfa değiştirmez. T.C. yalnız bu sekmenin belleğinde tutulur, kaydedilmez; inen Excel'e geçer.
    const A_KT = "katipCrm_v1_ktTopla", A_KTG = "katipCrm_v1_ktGecmis";
    let kt = oku(A_KT) || { ps: {}, hs: {}, oz: {}, t: {} }, ktG = oku(A_KTG) || { gunler: [], s: {} };
    for (const k of ["ps", "hs", "oz", "t", "gg"]) kt[k] = kt[k] || {};
    // T.C. yalnız bu sekmenin belleğinde (çoklu atamada Katip "Bul" için); hiçbir yere yazılmaz.
    function tcDogru(d) { if (!/^[1-9]\d{10}$/.test(d)) return false; const n = [...d].map(Number);
      const o = (n[0] + n[2] + n[4] + n[6] + n[8]) * 7 - (n[1] + n[3] + n[5] + n[7]); return ((o % 10) + 10) % 10 === n[9] && n.slice(0, 10).reduce((a, b) => a + b, 0) % 10 === n[10]; }
    function tcTopla(B, satirlar) { const N = B.map(norm), iTc = N.findIndex(h => /(^|\s)(tc|t c)(\s|$)|kimlik/.test(h)), iAd = N.findIndex(h => /ad(i)? soyad/.test(h) && !/(isyeri|unvan)/.test(h));
      if (iTc < 0 || iAd < 0) return; for (const r of satirlar) { const d = String(r[iTc] || "").replace(/\D/g, ""); if (tcDogru(d) && r[iAd]) tcBellek.set(norm(r[iAd]), d); } }
    const tcBellek = new Map(), ktGun = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
    const ktSaat = t => { if (!t) return ""; const d = new Date(t); return `${String(d.getDate()).padStart(2, "0")}.${String(d.getMonth() + 1).padStart(2, "0")} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`; };
    const tcsiz = o => { const c = Object.assign({}, o); c.tc = tcMaske(c.tc); return c; };
    function ktTara() {
      let degisti = false; const simdi = Date.now(), ozt = { devam: [], bek: [], ps: [], oz: [], gg: [] };
      let sk; const sekmeSimdi = () => (sk === undefined ? (sk = aktifSekme()) : sk);
      for (const tablo of document.querySelectorAll("table")) {
        if (host.contains(tablo)) continue;
        const B = basliklar(tablo); if (!B.length) continue;
        const tur = ktTabloTuru(B); if (!tur) continue;
        const satirlar = [...tablo.rows].filter(tr => !tr.querySelector("th")).map(tr => [...tr.cells].map(td => td.textContent.replace(/\s+/g, " ").trim()));
        try { tcTopla(B, satirlar); } catch (e) {}
        if (tur === "personel") {
          for (const x of pkPersonelSozlesmeleri(B, satirlar) || []) {
            const a = x.id || [norm(x.kisi), x.sertNo, x.sure, x.bas].join("|"); ozt.ps.push(a);
            kt.ps[a] = tcsiz(x); kt.t.ps = simdi; degisti = true;
          }
        } else if (tur === "hizmet") {
          // Tüm Sözleşmeler okunmaz; Güncellenmesi Gereken satırları ayrı sayılır, aylık sayıma ve sözleşme listesine katılmaz
          // (İlker'e soruluyor). Satır anahtarlarında T.C. tutulmaz.
          const sek = sekmeSimdi();
          if (sek === "tum") continue;
          if (sek === "guncel") { satirlar.forEach(r => ozt.gg.push(norm(r.join(" ")).replace(/\b\d{11}\b/g, "#").slice(0, 300)));
            // Toplu sözleşme güncelleme için satırlar ayrıca tutulur (T.C. yok); aylık sayıma ve sözleşme listesine katılmaz.
            const gs = pkSozlesmeler(B, satirlar);
            if (gs && gs.length) { const N = B.map(norm), iU = N.findIndex(h => /hizmet alan.*unvan/.test(h)), iS = N.findIndex(h => /hizmet alan.*(sgk|detsis)/.test(h)), un = {};
              if (iU >= 0 && iS >= 0) satirlar.forEach(r => { const sc = String(r[iS] || "").replace(/\D/g, ""); if (sc && r[iU]) un[sc] = r[iU]; });
              for (const x of gs) { const a = pkAnahtar(x), g = ktG.s[x.sicil], esk = kt.gg[a] || {};
                kt.gg[a] = Object.assign(x, { firma: un[x.sicil] || (g && g.a) || esk.firma || "", t: simdi, key: esk.key || "", bitti: esk.bitti || null }); }
              kt.t.gg = simdi; degisti = true; }
            continue; }
          const sz = pkSozlesmeler(B, satirlar);
          if (sz) for (const x of sz) { kt.hs[pkAnahtar(x)] = x; kt.t.hs = simdi; degisti = true; ozt[x.dur === "devam" ? "devam" : "bek"].push(pkAnahtar(x)); }
          // Süre kolonu yoksa satırlar yine sayılır (sekme ve tam okuma için); sözleşme kaydı tutulmaz.
          else satirlar.forEach(r => { const m = norm(r.join(" ")); if (!/(sonlan|iptal|redd)/.test(m)) ozt[/bekle/.test(m) && !/onaylandi/.test(m) ? "bek" : "devam"].push(m.slice(0, 300)); });
          const cl = ktCalisanlar(B, satirlar);
          if (cl && cl.length) { ktG = calisanGecmis(ktG, cl, ktGun()); kt.t.cal = simdi; yaz(A_KTG, ktG); degisti = true; }
        } else if (tur === "ozet") {
          for (const x of pkKisiler(B, satirlar) || []) { ozt.oz.push(norm(x.ad) + "|" + x.rol); kt.oz[norm(x.ad) + "|" + x.rol] = tcsiz(x); kt.t.oz = simdi; degisti = true; }
        }
      }
      if (degisti) { yaz(A_KT, kt); ktCiz(); canliCoklu(); if (acikIs === "soz") sozListe(); if (acikIs === "gunc") ggCiz(); }
      ozt.degisti = degisti; return ozt;
    }
    const exceljsYukle = () => window.ExcelJS ? Promise.resolve(window.ExcelJS) : new Promise((ok, no) => {
      const sc = document.createElement("script"); sc.integrity = "sha384-Pqp51FUN2/qzfxZxBCtF0stpc9ONI6MYZpVqmo8m20SoaQCzf+arZvACkLkirlPz"; sc.crossOrigin = "anonymous"; sc.src = "https://cdn.jsdelivr.net/npm/exceljs@4.4.0/dist/exceljs.min.js";
      sc.onload = () => window.ExcelJS ? ok(window.ExcelJS) : no(new Error("Excel kütüphanesi yüklenemedi"));
      sc.onerror = () => no(new Error("Excel kütüphanesi yüklenemedi (Katip sayfası dış betiğe izin vermiyor olabilir)")); document.head.appendChild(sc);
    });
    async function ktIndir(ad, wb) {
      const buf = await wb.xlsx.writeBuffer(), url = URL.createObjectURL(new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
      const a = document.createElement("a"); a.href = url; a.download = ad; kok.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 5000);
    }
    function ktKisiler() {
      const oz = Object.values(kt.oz), hs = Object.values(kt.hs), ps = Object.values(kt.ps);
      const tcEkle = p => tcsiz(p);
      if (oz.length) return { kisiler: oz.map(tcEkle), kaynak: "Katip personel kalan süre listesi", bek: 0, esl: [] };
      const b = pkBirlestir(ps, hs);
      return { kisiler: b.kisiler.map(tcEkle), kaynak: "Katip İSG Personel Sözleşme Süreci ve İSG Hizmet Sözleşmeleri sayfaları", bek: b.bekSahipsiz, esl: b.eslesmeyen };
    }
    // Otomatik sayfa geçişi (İlker, 11 Aralık 22:12: "Kendisi geçsin"). Yalnız tablonun "sonraki sayfa" tuşuna basılır; başka hiçbir
    // Katip tuşuna dokunulmaz. Son sayfada (tuş yok ya da pasif) ya da sayfa değişmezse durur. Durdur tuşuyla kesilebilir.
    // Tuş şöyle aranır (22:19, "sonraki sayfa tuşu bulunamadı"): 1) İlker'in bir kez kendi bastığı ve panelin öğrendiği tuş;
    // 2) bilinen sayfalama kitaplıklarının "sonraki" tuşu; 3) tablonun yakınında "Sonraki/İleri/Next" yazan, "›" ya da sağ ok simgeli tuş;
    // 4) bunlar yoksa etkin sayfa numarasının bir fazlası. "Son sayfa", "»", "Önceki", "İlk" gibi tuşlar hiçbir zaman seçilmez.
    const A_KSONRAKI = "katipCrm_v1_katipSonraki";
    const SONRAKI_SEC = [".p-paginator-next", ".ui-paginator-next", ".mat-mdc-paginator-navigation-next", ".mat-paginator-navigation-next", ".dx-next-button",
      ".k-pager-nav.k-pager-next", ".ant-pagination-next", ".el-pagination .btn-next", ".v-pagination__next button", ".MuiTablePagination-actions button:last-child",
      "li.next > a", "li.page-next > a", ".paginate_button.next", "a.next", "button.next", ".page-item.next > a", ".page-item.next > button"];
    const sinifMetni = e => { const c = e && e.className; return c == null ? "" : typeof c === "string" ? c : (c.baseVal || ""); };
    const pasifMi = e => { if (!e) return true; if (e.disabled || e.getAttribute("aria-disabled") === "true" || e.hasAttribute("disabled")) return true;
      for (let k = e, n = 0; k && n < 3; k = k.parentElement, n++) { if (/(^|\s|-|_)disabled(\s|$)|(^|\s)disabled-/.test(sinifMetni(k)) || (n && k.getAttribute && k.getAttribute("aria-disabled") === "true")) return true; }
      return false; };
    const okunanTablo = () => [...document.querySelectorAll("table")].find(t => !host.contains(t) && /^(hizmet|personel|ozet)$/.test(ktTabloTuru(basliklar(t)) || ""));
    const tusEtiketi = e => norm([e.getAttribute("aria-label"), e.getAttribute("title"), e.getAttribute("data-original-title"), e.textContent].filter(Boolean).join(" "));
    const YASAK = /(onceki|previous|prev\b|ilk sayfa|^ilk$|\bfirst\b|son sayfa|^son$|\blast\b|geri)/;
    const IKON = /(chevron|angle|arrow|caret|triangle)[-_ ]?(right|next|forward)|icon[-_]next|fa-forward|step-forward|navigate[-_]next|keyboard[-_]arrow[-_]right|pi-angle-right|pi-chevron-right/i;
    // Tıklanacak öğe: önce tuş ya da bağlantı (olay yukarı kabarır), yoksa içindeki tuş, en son liste öğesi.
    const tikla = e => e.closest("button,a,[role=button]") || (e.querySelector && e.querySelector("button,a,[role=button]")) || e.closest("li,span[onclick],div[onclick]") || e;
    const kisaTanim = e => { const t = e.tagName.toLowerCase(), l = (e.getAttribute("aria-label") || e.getAttribute("title") || e.textContent || "").replace(/\s+/g, " ").trim().slice(0, 30);
      return `${t}${l ? ' "' + l + '"' : ""}`; };
    function yakinlik(e, tablo) { let k = e, n = 0; while (k && n < 16) { if (k.contains(tablo)) return n; k = k.parentElement; n++; } return 99; }
    // Eski öğretme kaydı tek bir öğeyi metniyle tutuyordu; metin bir sayfa numarasıysa ("4") panel hep o numaraya basıyordu (İlker, 11 Aralık 22:35).
    // Böyle kayıtlar artık yok sayılır ve silinir; numaralı sayfalama öğretilince yalnız sayfalama kutusu hatırlanır.
    function ogrenilenTus() {
      const o = oku(A_KSONRAKI); if (!o || !o.tag || o.numara) return [];
      if (/^\d+$/.test(o.metin || "")) { yaz(A_KSONRAKI, null); return []; }
      return [...document.querySelectorAll(o.tag)].filter(e => !host.contains(e)
        && (!o.aria || e.getAttribute("aria-label") === o.aria) && (!o.title || e.getAttribute("title") === o.title)
        && (o.cls || []).every(c => e.classList.contains(c)) && (!o.metin || e.textContent.replace(/\s+/g, " ").trim() === o.metin));
    }
    // ---- Numaralı sayfalama (Katip: en altta 1 2 3 4 5 ve oklar; İlker, 11 Aralık 22:33) ----
    // Her adımda açık sayfanın numarası okunur ve bir fazlasına basılır. O numara görünmüyorsa "…" ya da sonraki oka basılır;
    // hiçbiri yoksa son sayfadır. Sayfa boyutu seçimi gibi ardışık olmayan sayılar sayfalama sayılmaz.
    const SAYI_RE = /^\d{1,4}$/, UC_RE = /^(\.{2,3}|…)$/;
    const gizli = e => !!e.closest("[hidden],[style*='display: none'],[style*='display:none'],[style*='visibility: hidden']");
    const metinOf = e => (e.textContent || "").replace(/\s+/g, " ").trim();
    // Veri satırındaki sayı hücresi (ör. çalışan sayısı) sayfa numarası değildir: satırda yazı içeren en az iki hücre varsa veri satırıdır.
    function veriHucresi(e) { const td = e.closest("td,th"); if (!td) return false; const tr = td.parentElement; if (!tr || !tr.cells || tr.cells.length < 3) return false;
      return [...tr.cells].filter(c => /[a-zA-ZçğıöşüÇĞİÖŞÜ]/.test(c.textContent || "")).length >= 2; }
    function tiklanir(x, sinir) { for (let k = x; k && k !== sinir; k = k.parentElement) if (k.matches && k.matches("a[href],a[onclick],button,[onclick],[role=button],[role=link],input[type=button],input[type=submit]")) return !k.disabled; return false; }
    function aktifIsaret(x, sinir) { for (let k = x, n = 0; k && n < 3 && k !== sinir; k = k.parentElement, n++) { const ac = k.getAttribute("aria-current");
      if ((ac && ac !== "false") || k.getAttribute("aria-selected") === "true" || k.getAttribute("aria-pressed") === "true"
        || /(^|[\s_-])(active|current|selected|highlight|highlighted|secili|aktif|cur|curr|is-active|is-current)([\s_-]|$)|dxp-current|p-highlight|ui-state-active|ui-state-highlight/i.test(sinifMetni(k))) return true; } return false; }
    const kutuIzi = k => ({ tag: k.tagName.toLowerCase(), cls: [...k.classList].filter(c => !/(active|disabled|focus|hover|selected|highlight|current)/i.test(c)).slice(0, 3) });
    const kutuUyar = (k, iz) => !iz || (k.tagName.toLowerCase() === iz.tag && (iz.cls || []).every(c => k.classList.contains(c)));
    function numaraGruplari() {
      const og = [...document.querySelectorAll("a,button,span,li,td,b,strong,em,div,label,[role=button]")].filter(e => {
        if (host.contains(e)) return false; const t = metinOf(e); if (!SAYI_RE.test(t)) return false;
        if ([...e.children].some(c => metinOf(c) === t)) return false;
        return !gizli(e) && !veriHucresi(e) && !e.closest("select,option,thead,th");
      });
      const kutular = new Set();
      for (const e of og) { let k = e.parentElement; for (let n = 0; k && n < 4; k = k.parentElement, n++) if (og.some(x => x !== e && k.contains(x))) { kutular.add(k); break; } }
      const gr = [];
      for (const k of kutular) {
        if ([...kutular].some(b => b !== k && k.contains(b) && og.filter(x => b.contains(x)).length === og.filter(x => k.contains(x)).length)) continue;
        const l = og.filter(x => k.contains(x)), s = l.map(x => +metinOf(x)), sr = [...new Set(s)].sort((a, b) => a - b);
        if (l.length < 2 || sr.length !== l.length || l.length > 60) continue;
        let bir = 0, diger = 0; for (let i = 1; i < sr.length; i++) (sr[i] - sr[i - 1] === 1 ? bir++ : diger++);
        if (!bir || diger > 2) continue;
        gr.push({ kap: k, l });
      }
      return gr;
    }
    function aktifNumara(l, kap) {
      const a = l.filter(x => aktifIsaret(x, kap)); if (a.length === 1) return a[0];
      const t = l.map(x => tiklanir(x, kap)); if (t.filter(v => !v).length === 1 && t.some(v => v)) return l[t.indexOf(false)];
      const p = l.filter(x => pasifMi(x) && !pasifMi(kap)); if (p.length === 1) return p[0];
      if (l.length >= 3) { const st = l.map(x => { const s = getComputedStyle(x), u = x.parentElement ? getComputedStyle(x.parentElement) : {};
          return [s.fontWeight, s.color, s.backgroundColor, u.backgroundColor, s.textDecorationLine, s.borderColor].join("|"); });
        const say = {}; st.forEach(v => { say[v] = (say[v] || 0) + 1; }); const tek = st.filter(v => say[v] === 1);
        if (tek.length === 1) return l[st.indexOf(tek[0])]; }
      return null;
    }
    // Okunan tabloya en yakın numaralı sayfalama ve açık sayfa. iz: öğretilen sayfalama kutusu.
    function numaraDurumu(tablo) {
      const o = oku(A_KSONRAKI), iz = o && o.numara ? o.kap : null;
      const gr = numaraGruplari().filter(g => !host.contains(g.kap)).map(g => ({ ...g, d: yakinlik(g.kap, tablo), iz: kutuUyar(g.kap, iz),
        sonra: tablo.contains(g.kap) || !!(tablo.compareDocumentPosition(g.kap) & 4) })).filter(g => g.d <= 15)
        .sort((a, b) => (b.iz - a.iz) || (b.sonra - a.sonra) || a.d - b.d);
      const g = gr[0]; if (!g) return null;
      const ak = aktifNumara(g.l, g.kap), n = ak ? +metinOf(ak) : null;
      const no = k => g.l.find(x => +metinOf(x) === k);
      const ucSonra = ref => [...g.kap.querySelectorAll("a,button,span,li,[role=button]")].filter(x => UC_RE.test(metinOf(x)) && ![...x.children].some(c => UC_RE.test(metinOf(c)))
        && (ref.compareDocumentPosition(x) & 4) && tiklanir(x, g.kap))[0] || null;
      const enBuyuk = g.l.reduce((a, b) => +metinOf(b) > +metinOf(a) ? b : a);
      const aralik = `${metinOf(g.l[0])}–${metinOf(enBuyuk)}`;
      return { ...g, ak, n, no, ucSonra, enBuyuk, aralik };
    }
    // Ok ya da "Sonraki" yazılı tuş adayları (puanlı). En az puan: 4 ise yalnız gerçek ok/sonraki tuşları.
    function okAday(tablo, enAz) {
      const puan = new Map(), ekle = (e, p, n) => { if (!e || host.contains(e)) return; const d = yakinlik(e, tablo); if (d > 15) return; const o = puan.get(e); if (!o || o.p < p) puan.set(e, { p, d, n }); };
      for (const e of ogrenilenTus()) ekle(e, 9, "öğrenilen tuş");
      for (const sec of SONRAKI_SEC) for (const e of document.querySelectorAll(sec)) ekle(e, 6, "sayfalama tuşu");
      for (const e of document.querySelectorAll("button,a,[role=button],li,span,i,svg,em,img")) {
        if (host.contains(e) || e.closest("table") === tablo && e.closest("tbody") && veriHucresi(e)) continue;
        const t = tikla(e); if (puan.has(t) && puan.get(t).p >= 6) continue;
        const img = e.tagName === "IMG" ? e : t.querySelector && t.querySelector("img[alt],img[title]");
        const etk = norm([tusEtiketi(t), img && img.getAttribute("alt"), img && img.getAttribute("title")].filter(Boolean).join(" ")), ham = (t.textContent || "").replace(/\s+/g, "").trim();
        if (YASAK.test(etk) || YASAK.test(norm(sinifMetni(t))) || YASAK.test(norm(sinifMetni(e)))) continue;
        if (/\b(sonraki|ileri|next)\b/.test(etk) && etk.length < 40) ekle(t, 5, "sonraki yazılı tuş");
        else if (/(^|\s)(next|sonraki|pager-next|page-next)(\s|$|-)/i.test(sinifMetni(t)) || /(^|[\s_-])p?next([\s_-]|$)|[a-z]pnext|pagernext|nextpage|btn-next/i.test(sinifMetni(e))) ekle(t, 5, "sonraki sınıflı tuş");
        else if (/^(›|>|→|❯|⟩|▶|►|⏵)$/.test(ham)) ekle(t, 4, `"${ham}" tuşu`);
        else if ((IKON.test(sinifMetni(e)) || /^(chevron_right|navigate_next|keyboard_arrow_right|arrow_forward_ios)$/.test(ham)) && ham.length < 25) ekle(t, 4, "sağ ok simgeli tuş");
        else if (ham === "»" && !/son|last/.test(etk)) ekle(t, 1, '"»" tuşu');
      }
      let l = [...puan.entries()].filter(x => x[1].p >= (enAz || 1)).sort((a, b) => b[1].p - a[1].p || a[1].d - b[1].d);
      if (l.length && l[0][1].p === 1 && l.some(x => x[1].p > 1)) l = l.filter(x => x[1].p > 1);
      return l.length ? { e: l[0][0], nasil: `${l[0][1].n}: ${kisaTanim(l[0][0])}`, p: l[0][1].p } : null;
    }
    // sayac: panelin kendi sayfa sayacı; açık sayfa işaretlenmemişse onunla gidilir.
    function sonrakiTus(sayac) {
      const tablo = okunanTablo(); if (!tablo) return { yok: "Bu sayfada okunacak tablo yok." };
      const g = numaraDurumu(tablo), og = ogrenilenTus().length ? okAday(tablo, 9) : null;
      if (og) return { ...og, tablo };
      if (g && g.ak) {
        const s = g.no(g.n + 1); if (s) return { e: tikla(s), tablo, nasil: `sayfa numarası ${g.n + 1}`, hedef: g.n + 1, acik: g.n };
        const u = g.ucSonra(g.ak); if (u) return { e: tikla(u), tablo, nasil: `"…" ile ${g.n + 1}. sayfa`, hedef: g.n + 1, acik: g.n };
        const ok = okAday(tablo, 4); if (ok && !pasifMi(ok.e)) return { ...ok, tablo, hedef: g.n + 1, acik: g.n };
        return { e: null, tablo, sonNumara: true, nasil: `sayfa ${g.n} son sayfa`, acik: g.n };
      }
      const ok = okAday(tablo, 1); if (ok) return { ...ok, tablo, acik: g && g.ak ? g.n : null };
      if (g && sayac) {
        const s = g.no(sayac + 1); if (s) return { e: tikla(s), tablo, nasil: `sayfa numarası ${sayac + 1} (açık sayfa işaretlenmemiş, sayaçla gidiliyor)`, hedef: sayac + 1 };
        const u = g.ucSonra(g.enBuyuk); if (u && sayac >= +metinOf(g.enBuyuk)) return { e: tikla(u), tablo, nasil: `"…" ile ${sayac + 1}. sayfa (sayaçla)`, hedef: sayac + 1 };
        return { e: null, tablo, sonNumara: true, nasil: `sayfa ${sayac} son sayfa (sayaçla)` };
      }
      const yakin = [...document.querySelectorAll("button,a,[role=button]")].filter(e => !host.contains(e) && !tablo.contains(e) && yakinlik(e, tablo) <= 15)
        .map(kisaTanim).filter((v, i, a) => a.indexOf(v) === i).slice(0, 10);
      return { yok: `Sonraki sayfa tuşu bulunamadı${g ? ` (sayfa numaraları ${g.aralik} görünüyor, açık sayfa anlaşılamadı)` : ""}. Tablonun yakınındaki tuşlar: ${yakin.join(", ") || "yok"}. "Sonraki sayfayı öğret"e basıp Katip'te açık sayfadan sonraki numaraya bir kez kendiniz basın.` };
    }
    // Öğretme: İlker Katip'te bir kez kendisi basar; tıklama engellenmez. Bir sayfa numarasına basıldıysa o numara değil, sayfalama kutusu
    // öğrenilir (panel her adımda açık sayfanın bir fazlasına basar). Ok ya da "Sonraki" tuşuna basıldıysa o tuş öğrenilir.
    let ogrenDinle = null;
    function sonrakiOgret(durum) {
      if (ogrenDinle) document.removeEventListener("click", ogrenDinle, true);
      ogrenDinle = ev => {
        const h = ev.target; if (!h || host.contains(h) || (ev.composedPath && ev.composedPath().includes(host))) return;
        document.removeEventListener("click", ogrenDinle, true); ogrenDinle = null;
        const e = tikla(h), metin = metinOf(e);
        if (SAYI_RE.test(metin) || SAYI_RE.test(metinOf(h))) {
          const g = numaraGruplari().find(x => x.kap.contains(h));
          if (!g) return durum("Basılan numara bir sayfalama içinde bulunamadı; öğrenilmedi. Bir daha deneyin.", true);
          yaz(A_KSONRAKI, { numara: true, kap: kutuIzi(g.kap) });
          return durum(`Öğrenildi: numaralı sayfalama (${metinOf(g.l[0])}–${metinOf(g.l[g.l.length - 1])}). Panel her adımda açık sayfadan sonraki numaraya basar; belli bir numarayı ezberlemez.`);
        }
        const cls = [...e.classList].filter(c => !/(active|disabled|focus|hover|selected|highlight|ripple|pressed)/i.test(c)).slice(0, 4);
        yaz(A_KSONRAKI, { tag: e.tagName.toLowerCase(), cls, aria: e.getAttribute("aria-label") || "", title: e.getAttribute("title") || "", metin: metin.length <= 12 ? metin : "" });
        durum(`Öğrenildi: ${kisaTanim(e)}. Bundan sonra "Tüm sayfaları oku" bu tuşa basar.`);
      };
      document.addEventListener("click", ogrenDinle, true);
      durum("Katip'te açık sayfadan sonraki numaraya (ya da sonraki oka) bir kez kendiniz basın; panel sayfalamayı öğrenir.");
    }
    // ---- Sekmeler (İlker, 11 Aralık 22:33): Güncellenmesi Gereken, Devam Eden ve Onay Bekleyen Sözleşmeler. Panel yalnız bu üç sekme
    // düğmesine, sayfa numaralarına ve sonraki oka basar. Tüm Sözleşmeler (10.000'den fazla kayıt) hiçbir zaman açılmaz, okunmaz.
    const SEKMELER = [["devam", /^(isg )?devam eden( sozlesme(ler)?)?$/], ["bekleyen", /^(isg )?onay(da|i)? bekleyen( sozlesme(ler)?)?$/],
      ["guncel", /^(isg )?guncellenmesi gereken( sozlesme(ler)?)?$/], ["tum", /^tum sozlesme(ler)?$/]];
    const SEKME_ADI = { devam: "Devam Eden", bekleyen: "Onay Bekleyen", guncel: "Güncellenmesi Gereken", tum: "Tüm Sözleşmeler" };
    let sonSekme = null;
    function katipSekmeleri() {
      const s = {}, tablo = okunanTablo();
      for (const e of document.querySelectorAll("a,button,[role=tab],li,span,div,label")) {
        if (host.contains(e) || (tablo && tablo.contains(e)) || e.closest("select,option,td")) continue;
        const ham = metinOf(e); if (!ham || ham.length > 70) continue;
        if ([...e.children].some(c => metinOf(c) === ham)) continue;
        const t = norm(ham).replace(/[\d()[\]:]+/g, " ").replace(/\s+/g, " ").trim();
        for (const [k, re] of SEKMELER) if (re.test(t) && !s[k] && !gizli(e)) s[k] = e;
      }
      return s;
    }
    function aktifSekme(s) {
      s = s || katipSekmeleri(); const l = Object.entries(s);
      const a = l.filter(([, e]) => aktifIsaret(e, null) || aktifIsaret(tikla(e), null));
      if (a.length === 1) return a[0][0];
      return sonSekme && s[sonSekme] ? sonSekme : null;
    }
    // İlker sekmeye kendi basınca da hangi sekmede olduğu bilinir (yalnız dinlenir, tıklama değiştirilmez).
    const sekmeDinle = ev => { const h = ev.target; if (!h || !h.closest || host.contains(h)) return; const s = katipSekmeleri();
      for (const [k, e] of Object.entries(s)) if (e.contains(h) || tikla(e).contains(h)) { sonSekme = k; break; } };
    document.addEventListener("click", sekmeDinle, true);
    const bekleMs = ms => new Promise(r => setTimeout(r, ms));
    async function sekmeAc(k) {
      const e = katipSekmeleri()[k]; if (!e) return false;
      const once = ilkSatir(okunanTablo()); sonSekme = k; tikla(e).click();
      for (let i = 0; i < 60 && !gezDur; i++) { await bekleMs(250); if (ilkSatir(okunanTablo()) !== once) { await bekleMs(700); return true; } }
      // Boş sekme (İlker, 12 Aralık 10:11: Güncellenmesi Gereken boştu): sekme açık görünüyor ama görünür tabloda satır yok
      // ya da Katip "kayıt bulunamadı" yazıyor. Bu "okunmadı" değil, "kayıt yok" sayılır.
      const k2 = katipSekmeleri()[k];
      if (k2 && (aktifIsaret(k2, null) || aktifIsaret(tikla(k2), null))) {
        const gor = [...document.querySelectorAll("table")].filter(t => !host.contains(t) && t.offsetParent !== null);
        const satirli = gor.some(t => ktTabloTuru(basliklar(t)) && ilkSatir(t) && !/(kay[ıi]t|veri|sonu[çc]).{0,20}(bulunamad|yok)|no (records|data)/i.test(ilkSatir(t)));
        if (!satirli) return "bos";
      }
      return false;
    }
    // Katip'in yazdığı toplam kayıt sayısı (ör. "Toplam 812 kayıt", "1-100 / 812"), tablonun yakınında aranır.
    function toplamKayit(tablo) {
      for (let k = tablo.parentElement, n = 0; k && n < 6; k = k.parentElement, n++) {
        const c = k.cloneNode(true); c.querySelectorAll("table,script,style").forEach(x => x.remove());
        if (c.querySelector && c.querySelector("#katip-crm-katip-host")) c.querySelector("#katip-crm-katip-host").remove();
        const t = (c.textContent || "").replace(/\s+/g, " ");
        const m = t.match(/toplam[^0-9]{0,25}([0-9][0-9.]*)/i) || t.match(/([0-9][0-9.]*)\s*(kay[ıi]t|sonu[çc]|records|entries)/i) || t.match(/\b\d+\s*[-–]\s*\d+\s*(?:\/|of|arası,?)\s*([0-9][0-9.]*)/i);
        if (m) return +m[1].replace(/\./g, "");
      }
      return null;
    }
    const ilkSatir = t => { const r = t && [...t.rows].find(tr => !tr.querySelector("th")); return r ? r.textContent.replace(/\s+/g, " ").trim() : ""; };
    // Tam okunan sekmeler (bugün): aylık ve personel raporu indirilmeden önce eksik okuma söylenir.
    const sekmeAdi = { "hizmet|devam": "İSG Hizmet Sözleşmeleri › Devam Eden", "hizmet|bekleyen": "İSG Hizmet Sözleşmeleri › Onayda Bekleyen", "personel|personel": "İSG Personel Sözleşme Süreci", "ozet|ozet": "Personel kalan süre listesi", "hizmet|guncel": "İSG Hizmet Sözleşmeleri › Güncellenmesi Gereken" };
    let gezDur = false, geziyor = false, ktSon = ["", false];
    // Yarım kalan okuma: Katip sayfayı tümden yenilerse panel kapanır; yer imine yeniden basılınca kaldığı yerden sürer (2 dakika içinde).
    const A_GEZ = "katipCrm_v1_gez";
    const gezKaydet = v => { try { v ? sessionStorage.setItem(A_GEZ, JSON.stringify(v)) : sessionStorage.removeItem(A_GEZ); } catch (e) { /* */ } };
    const gezOku = () => { try { const v = JSON.parse(sessionStorage.getItem(A_GEZ) || "null"); return v && Date.now() - v.t < 120000 ? v : null; } catch (e) { return null; } };
    const tcsizAnahtar = a => String(a).replace(/\b\d{11}\b/g, "#");
    // Bir sekmenin (ya da sekmesiz sayfanın) bütün sayfaları. sk: "devam" | "bekleyen" | "guncel" | null.
    async function sekmeOku(durum, sk, sure) {
      let sayfa = sure ? sure.sayfa : 1, tam = false, nasil = "", sebep = "";
      const ozt = { devam: new Set(), bek: new Set(), ps: new Set(), oz: new Set(), gg: new Set() };
      if (sure) for (const k in ozt) for (const a of sure.ozt[k] || []) ozt[k].add(a);
      const topla = r => { for (const k in ozt) for (const a of r[k] || []) ozt[k].add(tcsizAnahtar(a)); };
      topla(ktTara());
      const tablo0 = okunanTablo(), tur = tablo0 ? ktTabloTuru(basliklar(tablo0)) : "", toplam = tablo0 ? toplamKayit(tablo0) : null;
      const g0 = tablo0 ? numaraDurumu(tablo0) : null, basAcik = g0 && g0.ak ? g0.n : null;
      const ad = sk ? "İSG Hizmet Sözleşmeleri › " + SEKME_ADI[sk] : null;
      const satirSay = () => tur === "hizmet" ? (sk === "guncel" ? ozt.gg.size : ozt.devam.size + ozt.bek.size) : tur === "personel" ? ozt.ps.size : ozt.oz.size;
      // Açık sayfa 1 değilse önce 1 numaraya basılır (sayfa numarası; İlker'in izin verdiği tuşlardan). 1 görünmüyorsa uyarılır.
      let basNot = "";
      if (!sure && basAcik > 1) {
        const bir = g0.no(1);
        if (bir) { durum(`${ad || "Bu sekme"}: ${basAcik}. sayfadan 1. sayfaya dönülüyor…`); const once = ilkSatir(tablo0); tikla(bir).click();
          let ok = false; for (let i = 0; i < 60 && !gezDur; i++) { await bekleMs(250); const t = okunanTablo(); if (t && ilkSatir(t) !== once) { ok = true; break; } }
          await bekleMs(400); if (ok) topla(ktTara()); else basNot = `1. sayfaya dönülemedi, ${basAcik}. sayfadan başlandı; önceki sayfalar eksik kalabilir. `; }
        else basNot = `${basAcik}. sayfadan başlandı (1 numarası görünmüyor); önceki sayfalar okunmadıysa eksik kalır. `;
      }
      try {
        while (!gezDur && sayfa < 1000) {
          const s = sonrakiTus(sayfa);
          if (s.yok) { if (sayfa > 1 && nasil) { tam = true; sebep = "sonraki sayfa tuşu artık görünmüyor"; } else if (toplam != null && satirSay() >= toplam) { tam = true; sebep = "tek sayfa"; } else { durum(s.yok, true); sebep = "yok"; } break; }
          if (s.sonNumara || pasifMi(s.e)) { tam = true; sebep = "son sayfa"; break; }
          if (!nasil) nasil = s.nasil;
          const once = ilkSatir(s.tablo), no = s.acik || sayfa;
          durum(`${ad ? ad + ": " : ""}${no}. sayfa okundu${toplam ? ` (${satirSay()}/${toplam} satır)` : ""}, sonrakine geçiliyor (${s.nasil})… Durdur ile kesebilirsiniz.`);
          gezKaydet({ t: Date.now(), sk, sayfa: sayfa + 1, ozt: Object.fromEntries(Object.entries(ozt).map(([k, v]) => [k, [...v]])), kalan: gezKalan });
          s.e.click();
          let degisti = false;
          for (let i = 0; i < 60 && !gezDur; i++) { await bekleMs(250); const t = okunanTablo(); if (t && ilkSatir(t) && ilkSatir(t) !== once) { degisti = true; break; } }
          if (gezDur) break;
          await bekleMs(300);
          if (!degisti) { sebep = "degismedi"; break; }
          sayfa++; topla(ktTara());
        }
      } finally {
        topla(ktTara());
        const sekme = sk ? sk : tur === "hizmet" ? (ozt.bek.size > ozt.devam.size ? "bekleyen" : "devam") : tur === "personel" ? "personel" : tur === "ozet" ? "ozet" : "";
        const satir = satirSay(), eksikToplam = !!(toplam && satir < toplam);
        if (eksikToplam) tam = false;
        if (sebep === "degismedi" && toplam && satir >= toplam) tam = true;
        if (tam && sekme && !gezDur) { kt.tam = kt.tam || {}; kt.tam[tur + "|" + sekme] = { gun: ktGun(), t: Date.now(), sayfa, satir, toplam }; yaz(A_KT, kt); }
        const adx = ad || sekmeAdi[tur + "|" + sekme] || "Bu sayfa";
        let m;
        if (sebep === "yok") m = null;
        else if (gezDur) m = `Durduruldu: ${adx}, ${sayfa} sayfa, ${satir} satır okundu. Okuma eksik.`;
        else if (eksikToplam) m = `${adx}: ${sayfa} sayfa, ${satir} satır okundu ama Katip toplam ${toplam} kayıt diyor. Okuma eksik${sebep === "degismedi" ? " (sayfa 15 saniyede değişmedi)" : ""}.`;
        else if (tam) m = `${adx}: ${sayfa} sayfa, ${satir} satır okundu${toplam ? ` (Katip toplam ${toplam} kayıt diyor)` : ""}. Tam.`;
        else if (sebep === "degismedi") m = `${adx}: sayfa 15 saniyede değişmedi, ${sayfa}. sayfada durdu. Okuma eksik olabilir.`;
        return { m: m && basNot + m, uy: !tam || !!basNot, yok: sebep === "yok" };
      }
    }
    let gezKalan = [];
    async function tumSayfalar(durum, devam) {
      if (geziyor) return; geziyor = true; gezDur = false;
      const sonuc = [];
      try {
        const s = katipSekmeleri(), ak = aktifSekme(s);
        const sira = devam ? devam.kalan : ["devam", "bekleyen", "guncel"].filter(k => s[k]);
        if (!sira.length && ak === "tum") { durum("Tüm Sözleşmeler sekmesi okunmaz (10.000'den fazla kayıt). Devam Eden, Onay Bekleyen ya da Güncellenmesi Gereken sekmesine geçin.", true); return; }
        if (!sira.length) { const r = await sekmeOku(durum, null, devam && devam.sk === null ? devam : null); if (r.m) sonuc.push([r.m, r.uy]); else if (r.yok) return; }
        else for (let i = 0; i < sira.length && !gezDur; i++) {
          const k = sira[i]; gezKalan = sira.slice(i);
          const sure = devam && i === 0 && devam.sk === k ? devam : null;
          if (!sure && aktifSekme() !== k) {
            durum(`${SEKME_ADI[k]} sekmesi açılıyor…`);
            gezKaydet({ t: Date.now(), sk: k, sayfa: 1, ozt: {}, kalan: sira.slice(i), yeni: true });
            const ac = await sekmeAc(k);
            if (ac === "bos") { sonuc.push([`${SEKME_ADI[k]}: kayıt yok.`, false]); continue; }
            if (!ac) { sonuc.push([`${SEKME_ADI[k]}: sekme açılamadı ya da tablo değişmedi; okunmadı.`, true]); continue; }
          }
          const r = await sekmeOku(durum, k, sure && !sure.yeni ? sure : null);
          sonuc.push(r.m ? [r.m, r.uy] : [`${SEKME_ADI[k]}: sonraki sayfa tuşu bulunamadı.`, true]);
        }
      } finally {
        geziyor = false; gezKalan = []; gezKaydet(null);
        if (sonuc.length) durum(sonuc.map(x => x[0]).join(" · "), sonuc.some(x => x[1]));
        ktCiz();
      }
    }
    // Bugün tam okunmamış sekmeler (sekme anahtarları: "hizmet|devam", "hizmet|bekleyen", "personel|personel").
    const eksikSekmeler = l => l.filter(k => !(kt.tam && kt.tam[k] && kt.tam[k].gun === ktGun())).map(k => sekmeAdi[k]);
    let ayOnay = 0, psOnay = 0;
    const ktDurum = (m, uy) => { ktSon = [m, uy]; const d = $("ktdurum"); if (d) { d.textContent = m; d.className = "not" + (uy ? " uy" : ""); } };
    // ---------- Personel sözleşmelerini Katip'in kendi listesinden okuma (İlker, 12 Aralık 07:32) ----------
    // Sayfa sayfa gezmek yerine Katip'in liste isteği (personel-sozlesmesi-surec/ongoing, 100'er satır) doğrudan çağrılır; yalnız okur.
    // Satırlar tablo okumasıyla aynı yoldan (pkPersonelSozlesmeleri) geçer, kalan süre hesabı değişmez. T.C. yalnız bellekte (çoklu atama için).
    const PS_YOL = "/be/bsn-inter-instance/personel-sozlesmesi-surec/ongoing";
    async function beListe(yol, sirala) {
      const l = []; let toplam = null;
      for (let s = 0; s < 60; s++) {
        const y = await beIstek(yol, { sortOrder: "DESC", pageIndex: s, pageSize: 100, filters: [], sortColumn: sirala });
        if (y.durum >= 400 || !y.j || (y.j.responseStatus && y.j.responseStatus !== "SUCCESS")) throw new Error(`Katip listeyi vermedi (${y.durum}${y.j ? ": " + ggMesajlar(y.j).join(" · ") : ""})`);
        const r = satirDizisi(y.j) || []; l.push(...r);
        const b = y.j.body || {}; if (toplam == null) toplam = [b.total, b.totalCount, b.totalElements, b.recordsTotal].find(v => typeof v === "number");
        if (r.length < 100 || (toplam != null && l.length >= toplam)) break;
      }
      return l;
    }
    // Hizmet sözleşmeleri listesi (İlker, 12 Aralık 07:35): hizmet-sozlesmesi-surec-view/ongoing, gövde personeldekiyle aynı. Devam eden ve
    // onay bekleyenler birlikte gelir. Kişi eşlemesi adla değil Katip'in kullanıcı kimliğiyle (gorevlendirilenKisiUserId = sozlesmeYapilanKisiUserId).
    const HS_YOL = "/be/bsn-inter-instance/hizmet-sozlesmesi-surec-view/ongoing";
    const alAl = (r, re) => { const k = Object.keys(r).find(k => re.test(k)); return k == null || r[k] == null ? "" : String(r[k]); };
    const psHam = new Map();
    async function psApiOku(durum, sessiz) {
      if (!SZK.beGoruldu) { durum("Katip oturumu henüz görülmedi: Katip'te bir sayfaya geçin, sonra tekrar basın.", true); return false; }
      durum("Katip'ten personel sözleşmeleri okunuyor…");
      try {
        const l = await beListe(PS_YOL, "sozlesmeId"), al = alAl;
        const B = ["Sözleşme ID", "Sözleşme Yapılan Kişi Ad Soyad", "Sözleşme Yapılan Kişi TC Kimlik No", "Sertifika Tipi", "Sertifika No", "Sertifika Vize Geçerlilik Tarihi", "Sözleşme Tipi", "Çalışma Süresi", "Sözleşme Statüsü", "Sözleşme Onay Durumu", "Sözleşme Başlangıç Tarihi", "Kişi User ID"];
        const R = l.map(r => [al(r, /^sozlesmeId$/), al(r, /AdSoyad$/i), al(r, /Tckn$/i), al(r, /SertifikaTipi$/i), al(r, /SertifikaNo$/i), al(r, /VizeGecerlilik/i), al(r, /^sozlesmeTipi$/), al(r, /^calismaSuresi$/), al(r, /^sozlesmeStatu$/), al(r, /OnayDurumu$/i), al(r, /BaslangicTarihi$/i), al(r, /^sozlesmeYapilanKisiUserId$/i)]);
        tcTopla(B, R); const x = pkPersonelSozlesmeleri(B, R) || [], simdi = Date.now();
        // Liste Katip'in tam listesi: önceki okumanın satırları (sonlanmış olabilir) silinip yenisi yazılır.
        kt.ps = {}; for (const p of x) kt.ps[p.id || [norm(p.kisi), p.sertNo, p.sure, p.bas].join("|")] = tcsiz(p);
        kt.t.ps = simdi; kt.tam = kt.tam || {}; kt.tam["personel|personel"] = { gun: ktGun(), t: simdi, sayfa: Math.ceil(l.length / 100) || 1, satir: l.length, toplam: l.length }; yaz(A_KT, kt);
        if (!sessiz) durum(`Katip'ten ${l.length} personel sözleşmesi okundu (${x.filter(p => p.durum === "devam").length} devam eden).`); ktCiz();
        return true;
      } catch (e) { durum(e.message, true); return false; }
    }
    async function hsApiOku(durum, sessiz) {
      if (!SZK.beGoruldu) { durum("Katip oturumu henüz görülmedi: Katip'te bir sayfaya geçin, sonra tekrar basın.", true); return false; }
      durum("Katip'ten hizmet sözleşmeleri okunuyor…");
      try {
        const l = await beListe(HS_YOL, "sozlesmeId"), al = alAl;
        const B = ["Sözleşme ID", "Hizmet Alan İşyeri Unvanı", "Hizmet Alan İşyeri SGK/DETSİS No", "Hizmet Alan İşyeri Çalışan Sayısı", "Hizmet Alan İşyeri Tehlike Sınıfı",
          "Görevlendirilen Kişi Ad Soyad", "Görevlendirilen Kişi TC Kimlik No", "Görevlendirilen Kişi Sertifika Tipi", "Sözleşme Tipi", "Çalışma Süresi", "Sözleşme Statüsü",
          "Sözleşme Onay Durumu", "NACE Kodu", "Başlangıç Tarihi", "Kişi User ID"];
        const R = l.map(r => {
          // Kimin onayında beklediği ayrı alanlarda: görevlendirilen kişi (İSG profesyoneli) ya da hizmet alan işyeri.
          const on = al(r, /^sozlesmeOnayDurumu$/), kisiOn = norm(al(r, /^gorevlendirilenKisiOnayDurumu$/)), isyOn = norm(al(r, /^hizmetAlanIsyeriOnayDurumu$/));
          const ek = /bekl/.test(norm(on)) ? (/bekl/.test(kisiOn) ? " İSG profesyoneli onayı bekleniyor" : /bekl/.test(isyOn) ? " işyeri onayı bekleniyor" : "") : "";
          return [al(r, /^sozlesmeId$/), al(r, /^hizmetAlanIsyeriUnvani$/), al(r, /^hizmetAlanIsyeriSgkDetsisNo$/), al(r, /^hizmetAlanIsyeriCalisanSayisi$/), al(r, /^hizmetAlanIsyeriTehlikeSinifi$/),
            al(r, /^gorevlendirilenKisiAdSoyad$/), al(r, /^gorevlendirilenKisiTckn$/), al(r, /^gorevlendirilenKisiSertifikaTipi$/), al(r, /^sozlesmeTipi$/), al(r, /^calismaSuresi$/), al(r, /^sozlesmeStatu$/),
            on + ek, al(r, /^hizmetAlanIsyeriNaceKodu$/), al(r, /^(sozlesmeBaslangicTarihi|tanimlanmaTarihi)$/), al(r, /^gorevlendirilenKisiUserId$/)];
        });
        tcTopla(B, R); const x = pkSozlesmeler(B, R) || [], simdi = Date.now();
        kt.hs = {}; for (const h of x) kt.hs[pkAnahtar(h)] = h; kt.t.hs = simdi;
        const cl = ktCalisanlar(B, R); if (cl && cl.length) { ktG = calisanGecmis(ktG, cl, ktGun()); yaz(A_KTG, ktG); }
        kt.tam = kt.tam || {}; const tm = { gun: ktGun(), t: simdi, sayfa: Math.ceil(l.length / 100) || 1, satir: l.length, toplam: l.length };
        kt.tam["hizmet|devam"] = tm; kt.tam["hizmet|bekleyen"] = Object.assign({}, tm); yaz(A_KT, kt);
        const atl = l.length - x.length;
        if (!sessiz) durum(`Katip'ten ${l.length} hizmet sözleşmesi okundu: ${x.filter(h => h.dur === "devam").length} devam eden, ${x.filter(h => h.dur !== "devam").length} onay bekleyen${atl ? `, ${atl} taslak/başarısız/sonlanmış sayılmadı` : ""}.`);
        ktCiz(); canliCoklu(); return true;
      } catch (e) { durum(e.message, true); return false; }
    }
    async function ikisiniOku(durum) {
      if (!(await psApiOku(durum, true))) return;
      if (!(await hsApiOku(durum, true))) return;
      const ps = Object.values(kt.ps), hs = Object.values(kt.hs);
      durum(`Katip'ten okundu: ${ps.length} personel sözleşmesi (${ps.filter(p => p.durum === "devam").length} devam eden), ${hs.length} hizmet sözleşmesi (${hs.filter(h => h.dur === "devam").length} devam, ${hs.filter(h => h.dur !== "devam").length} onay bekleyen). Taslak ve başarısız başvurular kalan süreden düşülmedi.`);
    }
    // ---------- Personel sözleşmeleri: Excel listesi ve toplu PDF (İlker, 12 Aralık 07:36–07:37) ----------
    // Excel: panel kendisi yazar, "Listeyi Katip'ten oku" ile okunan satırlardan (personel-sozlesmesi-surec/ongoing, 100'erli sayfa).
    // Katip'te personel listesi için "tümünü indir" düğmesi yok (İlker, 12 Aralık 08:37); Katip'in dışa aktarım ucuna dayanılmaz. PDF: Katip'in kendi detay raporu
    // (report/exportdetail, reportSource PERSONEL_SOZLESME_SURECLERI_DETAY, id = listedeki sozlesmeId → report/downloadpdf).
    // Dosya adı "Ad Soyad - İGU.pdf" (İH, DSP), İlker 07:37. Yalnız okur; Katip'te hiçbir şeyi değiştirmez.
    let psSec = [], psKapsam = "devam", psAra = "", psCalisiyor = false, psDurS = false, psMesaj = ["", false];
    async function beDosya(yol, dosya, tip) {
      const h = Object.assign({}, SZK.beH || {}); for (const k of Object.keys(h)) if (/^content-(type|length)$/i.test(k)) delete h[k];
      return new Promise((ok, no) => {
        const x = new XMLHttpRequest(); SZK.xo.call(x, "POST", (SZK.beKok || location.origin) + yol + "?filePath=" + encodeURIComponent(dosya), true);
        x.withCredentials = true; x.responseType = "arraybuffer"; x.timeout = 90000;
        for (const [k, v] of Object.entries(h)) try { SZK.xh.call(x, k, v); } catch (e) {}
        x.onload = () => x.status >= 400 ? no(new Error("Katip yanıtı " + x.status)) : ok(x.response);
        x.onerror = () => no(new Error("bağlantı hatası")); x.ontimeout = () => no(new Error("90 saniyede yanıt gelmedi"));
        SZK.xs.call(x, null);
      });
    }
    const raporDosyasi = y => y && y.j && y.j.responseStatus === "SUCCESS" ? (typeof y.j.body === "string" ? y.j.body : y.j.body && (y.j.body.filePath || y.j.body.fileName) || "") : "";
    const disaIndir = (veri, tip, ad) => { const url = URL.createObjectURL(new Blob([veri], { type: tip })), el = document.createElement("a");
      el.href = url; el.download = ad; kok.appendChild(el); el.click(); el.remove(); setTimeout(() => URL.revokeObjectURL(url), 10000); };
    async function psExcel(l) {
      const EJ = await exceljsYukle(), wb = new EJ.Workbook(), ws = wb.addWorksheet("Personel sözleşmeleri");
      const BAS = ["Sözleşme ID", "Ad Soyad", "Görev", "Sınıf", "Sertifika no", "Vize bitiş", "Sözleşme süresi (dk)", "Başlangıç", "Durum"];
      ws.addRow(BAS).font = { bold: true };
      const RENK = { sari: "FFFFFF00", kirmizi: "FFFF4D4D" }, DUR = { devam: "Devam ediyor", bekliyor: "Onay bekliyor", sonlanmis: "Sonlanmış", iptal: "İptal / başarısız" };
      for (const p of l) {
        const r = ws.addRow([p.id || "", p.kisi || "", ROL_KISA[p.rol] || "", p.sinif || "", p.sertNo || "", p.vize || "", Number(p.sure) || 0, p.bas || "", DUR[p.durum] || ""]);
        const v = vizeRenk(p.vize); if (RENK[v]) for (const c of [2, 6]) r.getCell(c).fill = { type: "pattern", pattern: "solid", fgColor: { argb: RENK[v] } };
      }
      ws.addRow([]); ws.addRow(["Vize: bitmesine 1 ay ya da daha az kalanlar sarı, bitmiş olanlar kırmızı. T.C. kimlik numarası bu listede yok."]);
      ws.columns.forEach((c, i) => c.width = [12, 28, 8, 7, 16, 12, 12, 12, 16][i] || 12);
      ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: BAS.length } };
      await ktIndir(`Personel_Sozlesmeleri_${psKapsam === "tum" ? "Tum" : "Devam"}_${ktGun()}.xlsx`, wb);
    }
    const psDosyaAdi = x => `${String(x.kisi || "Personel").replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 150)} - ${ROL_KISA[x.rol] || "Sözleşme"}`;
    const psDurum = (m, uy) => { psMesaj = [m, !!uy]; const d = $("pszmesaj"); if (d) { d.textContent = m; d.className = "not" + (uy ? " uy" : ""); } };
    // "Tüm" = Katip'in personel listesinin verdiği bütün satırlar (devam eden + onay bekleyen). Katip'te ayrı bir "Tüm" sekmesi yok
    // (İlker, 12 Aralık 08:36); sonlanmış sözleşmeler Katip'ten topluca alınamıyor.
    const psListesi = () => Object.values(kt.ps).filter(p => p.id && (psKapsam === "tum" || p.durum === "devam")).map(p => ({ id: p.id, kisi: p.kisi, rol: p.rol, durumAd: { devam: "Devam ediyor", bekliyor: "Onay bekliyor", sonlanmis: "Sonlanmış", iptal: "İptal / başarısız" }[p.durum] || "", bas: p.bas, sure: p.sure }));
    async function psPdf(id) {
      const y = await beIstek("/be/report/exportdetail", { type: "PDF", reportSource: "PERSONEL_SOZLESME_SURECLERI_DETAY", id: /^\d+$/.test(String(id)) ? Number(id) : id });
      if (y.durum === 401 || y.durum === 403) throw new Error("Katip izin vermedi (oturum bilgisi yenilenmeli)");
      const dosya = raporDosyasi(y); if (!dosya) throw new Error("Katip raporu oluşturmadı" + (y.j ? ": " + ggMesajlar(y.j).join(" ") : ""));
      const v = await szVeri("application/pdf", await beDosya("/be/report/downloadpdf", dosya)); if (!v || v.tur !== "pdf") throw new Error("Katip PDF yerine başka bir yanıt verdi");
      return v.veri;
    }
    async function psIndir() {
      if (psCalisiyor) return;
      const l = psListesi(), sec = new Set(psSec), is = l.filter(x => sec.has(String(x.id)));
      if (!is.length) return psDurum("Seçili sözleşme yok.", true);
      if (!SZK.beGoruldu) return psDurum("Katip oturumu henüz görülmedi: Katip'te bir sayfaya geçin, sonra tekrar basın.", true);
      psCalisiyor = true; psDurS = false; psCiz(); const kul = new Set(), hata = []; let ok = 0;
      try {
        for (let i = 0; i < is.length && !psDurS; i++) {
          const x = is[i]; let ad = psDosyaAdi(x), n = 2; while (kul.has(ad)) ad = `${psDosyaAdi(x)} (${n++})`; kul.add(ad);
          psDurum(`İniyor ${i + 1} / ${is.length}: ${ad}.pdf`);
          try { disaIndir(await psPdf(x.id), "application/pdf", ad + ".pdf"); ok++; }
          catch (e) { hata.push(`${ad} (${(e && e.message) || e})`); if (!ok) { psDurum(`İlk sözleşme inmedi (${ad}: ${(e && e.message) || e}). Durdum; diğerlerini denemedim.`, true); return; } }
          await new Promise(r => setTimeout(r, 1200));
        }
        psDurum(`${ok} personel sözleşmesi indi${psDurS ? " (durduruldu)" : ""}.${hata.length ? ` İnmeyen ${hata.length}: ${hata.join("; ")}.` : ""}`, !!hata.length || psDurS);
      } finally { psCalisiyor = false; psCiz(); }
    }
    function psCiz() {
      const el = $("kt"); if (!el || acikIs !== "psz") return;
      const l0 = psListesi(), k = norm(psAra).split(/\s+/).filter(Boolean), l = k.length ? l0.filter(x => k.every(w => norm(x.kisi).includes(w))) : l0, sec = new Set(psSec);
      const SIRA = { igu: 0, ih: 1, dsp: 2 }; l.sort((a, b) => (SIRA[a.rol] ?? 3) - (SIRA[b.rol] ?? 3) || a.kisi.localeCompare(b.kisi, "tr"));
      const tumNot = "";
      el.innerHTML = `<div class="not">Sözleşmeleri seçip "Seçili personel sözleşmelerini indir"e basın; her dosya "Ad Soyad - İGU.pdf" (İH, DSP) adıyla iner. Panel Katip'te hiçbir tuşa basmaz, hiçbir şey kaydetmez.</div>
        <div class="r"><label><input type="radio" name="pskap" data-pskap="devam" ${psKapsam === "devam" ? "checked" : ""}> Devam edenler</label>
          <label><input type="radio" name="pskap" data-pskap="tum" ${psKapsam === "tum" ? "checked" : ""}> Listedeki tüm sözleşmeler (onay bekleyenler dahil)</label></div>
        ${tumNot}
        <button class="d" data-k="psoku">Listeyi Katip'ten oku</button>
        <button class="d" data-k="psexcel" title="Panel, Katip'ten okunan listeyi yukarıdaki seçime göre Excel'e yazar">Personel sözleşmeleri listesini Excel indir</button>
        <input data-k="psara" placeholder="Ad soyad ile ara..." value="${esc(psAra)}">
        <div class="not">${l0.length} sözleşme${l.length !== l0.length ? `, ${l.length} tanesi aramaya uyuyor` : ""} · ${psSec.length} seçili</div>
        <button class="d" data-k="pstumu">${k.length ? "Gösterilenleri seç" : "Tümünü seç"}</button><button class="d kir" data-k="pstemiz">Seçimi temizle</button>
        <button class="d ana" data-k="psindir" ${psCalisiyor ? "disabled" : ""}>Seçili personel sözleşmelerini indir (${psSec.length})</button>${psCalisiyor ? `<button class="d kir" data-k="psdur">Durdur</button>` : ""}
        <div class="not" data-k="pszmesaj"></div>
        ${!l0.length ? `<div class="not">Liste boş: "Listeyi Katip'ten oku"ya basın.</div>` : l.slice(0, 300).map(x => `<label class="r"><input type="checkbox" data-pssec="${esc(String(x.id))}" ${sec.has(String(x.id)) ? "checked" : ""}> <span class="dk" style="border-left-color:${ROL_RENK[x.rol] || "#999"}">${ROL_KISA[x.rol] || "?"}</span> ${esc(x.kisi)} <span class="n">${esc(x.durumAd || "")}${x.sure ? ` · ${esc(String(x.sure))} dk` : ""}${x.bas ? ` · ${esc(x.bas)}` : ""}</span></label>`).join("")}
        ${l.length > 300 ? `<div class="not">İlk 300 gösteriliyor; aramayla daraltın.</div>` : ""}`;
      if (psMesaj[0]) psDurum(psMesaj[0], psMesaj[1]);
      const on = (k, f) => { const e = $(k); if (e) e.onclick = f; };
      el.querySelectorAll("[data-pskap]").forEach(r => r.onchange = () => { psKapsam = r.getAttribute("data-pskap"); psSec = []; psCiz(); });
      const ara = $("psara"); let z = null; if (ara) ara.oninput = () => { clearTimeout(z); z = setTimeout(() => { psAra = ara.value; psCiz(); const a = $("psara"); if (a) { a.focus(); a.setSelectionRange(a.value.length, a.value.length); } }, 250); };
      on("psoku", async () => {
        if (await psApiOku(psDurum, true)) psDurum(`Katip'ten ${Object.keys(kt.ps).length} personel sözleşmesi okundu.`); psCiz(); });
      on("psexcel", async () => {
        const l = psListesi().map(x => Object.values(kt.ps).find(p => p.id === x.id) || x);
        if (!l.length) return psDurum("Liste boş: önce \"Listeyi Katip'ten oku\"ya basın.", true);
        try { psDurum("Excel hazırlanıyor…"); await psExcel(l); psDurum(`Excel indi: ${l.length} sözleşme.`); }
        catch (e) { psDurum(e.message, true); } });
      on("pstumu", () => { for (const x of l) if (!psSec.includes(String(x.id))) psSec.push(String(x.id)); psCiz(); });
      on("pstemiz", () => { psSec = []; psCiz(); });
      on("psindir", () => psIndir());
      on("psdur", () => { psDurS = true; psDurum("Durduruluyor: sıradaki sözleşme inince durur."); });
      el.querySelectorAll("[data-pssec]").forEach(c => c.onchange = () => { const a = c.getAttribute("data-pssec"); psSec = psSec.filter(x => x !== a); if (c.checked) psSec.push(a); psCiz(); });
    }
    function ktCiz() {
      const el = $("kt"); if (!el) return;
      if (ktMod === "psz") return psCiz();
      const ps = Object.values(kt.ps), hs = Object.values(kt.hs), sic = Object.values(ktG.s).filter(x => x.c.some(e => e[0] === ktGun())).length;
      const ay = ktGun().slice(0, 7), tm = kt.tam || {};
      const sekmeSatiri = k => { const x = tm[k]; return x && x.gun === ktGun() ? `<span class="ok">tam okundu (${x.sayfa} sayfa, ${x.satir} satır, ${ktSaat(x.t)})</span>` : `<span class="uy">bugün tüm sayfaları okunmadı</span>`; };
      ozet("kt", `${sic} sicil · ${hs.length} hizmet · ${ps.length} personel satırı`);
      // Menüden açılan iş (İlker, 11 Aralık 22:39: CRM'de ve Katip'te aynı tek menü): okuma, personel raporu, aylık sayım ya da ayarlar.
      const L = {
        ps: `<div class="r">Personel sözleşmeleri: ${ps.length} satır, ${ps.filter(x => x.durum === "devam").length} devam eden${kt.t.ps ? " · " + ktSaat(kt.t.ps) : ""}</div>`,
        hs: `<div class="r">Hizmet sözleşmeleri: ${hs.length} satır (${hs.filter(x => x.dur === "devam").length} devam, ${hs.filter(x => x.dur !== "devam").length} onayda bekleyen)${kt.t.hs ? " · " + ktSaat(kt.t.hs) : ""}</div>`,
        cal: `<div class="r">Çalışan sayısı: bugün ${sic} sicil${Object.keys(kt.oz).length ? ` · Kalan süre listesi: ${Object.keys(kt.oz).length} kişi` : ""}</div>`,
        dv: `<div class="r">Devam Eden: ${sekmeSatiri("hizmet|devam")}</div>`,
        bk: `<div class="r">Onay Bekleyen: ${sekmeSatiri("hizmet|bekleyen")}</div>`,
        gg: `<div class="r">Güncellenmesi Gereken: ${sekmeSatiri("hizmet|guncel")} <span class="n">(aylık sayıma katılmıyor)</span></div>`,
        pss: `<div class="r">Personel Sözleşme Süreci: ${sekmeSatiri("personel|personel")}</div>`,
        gez: `<button class="d" data-k="ktgez">Tüm sayfaları oku</button><button class="d" data-k="ktdur">Durdur</button>`,
        dr: `<div class="not" data-k="ktdurum"></div>`,
        hzNot: `<div class="not">İSG Hizmet Sözleşmeleri sayfasında "Tüm sayfaları oku"ya basın: panel Devam Eden, Onay Bekleyen ve Güncellenmesi Gereken sekmelerini sırayla kendisi açar, her birinde açık sayfadan sonraki numaraya basarak son sayfaya kadar okur. Tüm Sözleşmeler okunmaz. Panel bunlar dışında hiçbir tuşa basmaz; aynı satırı iki kez saymaz.</div>`
      };
      el.innerHTML = ktMod === "pers" ? `<div class="not">Önce İSG Personel Sözleşme Süreci sayfasında "Tüm sayfaları oku"ya basın; hizmet sözleşmeleri de okunduysa devam eden ve onayda bekleyen süreler düşülür. T.C. kimlik no raporda yalnız maskeli görünür (123******90).</div>`
          + L.ps + L.pss + L.hs + L.dv + L.bk + `<button class="d ana" data-k="ktpsapi" title="Katip'in personel ve hizmet sözleşmesi listelerini sayfa gezmeden doğrudan okur; Katip'te hiçbir şey değişmez">Sözleşmeleri Katip'ten oku (personel ve hizmet)</button>` + L.gez + `<button class="d" data-k="ktpers">Personel kalan süre raporunu indir</button>` + L.dr
        : ktMod === "ay" ? L.hzNot + L.cal + L.dv + L.bk + L.gg + L.gez + `<div class="r"><input type="month" data-k="ktay" value="${ay}"> <button class="d" data-k="ktayb">Aylık çalışan sayısını indir</button></div>` + L.dr
        : ktMod === "ayar" ? `<div class="not">Bölge ve CRM görev saati ayarları CRM'deki panelde, aynı menüde.</div>
          <div class="r">Sayfa geçme: panel açık sayfadan sonraki numaraya kendisi basar. Bulamazsa "Sonraki sayfayı öğret"e basıp Katip'te açık sayfadan sonraki numaraya bir kez kendiniz basın.</div>
          <button class="d" data-k="ktogret" title="Katip'te açık sayfadan sonraki numaraya bir kez siz basınca panel sayfalamayı öğrenir">Sonraki sayfayı öğret</button><button class="d" data-k="ktogsil" title="Öğretilen sayfalama kaydını siler">Öğretileni sil</button>
          <button class="d" data-k="ktsil">Okunan satırları temizle</button>` + L.dr
        : L.hzNot + L.ps + L.hs + L.cal + L.dv + L.bk + L.gg + L.pss + `<button class="d ana" data-k="ktpsapi" title="Sayfa gezmeden Katip'in listelerini doğrudan okur; Katip'te hiçbir şey değişmez">Sözleşmeleri Katip'ten oku (personel ve hizmet)</button><div class="not">Ya da İSG Personel Sözleşme Süreci sayfasında da "Tüm sayfaları oku"ya basın.</div>` + L.gez + L.dr;
      const on = (k, f) => { const e = $(k); if (e) e.onclick = f; };
      const durum = ktDurum;
      if (ktSon[0]) durum(ktSon[0], ktSon[1]);
      on("ktpers", async () => {
        const k = ktKisiler();
        if (!k.kisiler.length) return durum("Önce Katip › İSG Personel Sözleşme Süreci sayfasını açın; devam eden sözleşmeler okununca rapor hazır olur.", true);
        const eks = Object.keys(kt.oz).length ? [] : eksikSekmeler(["personel|personel", "hizmet|devam", "hizmet|bekleyen"]);
        if (eks.length && Date.now() - psOnay > 30000) { psOnay = Date.now(); return durum(`Okuma eksik: bugün tüm sayfaları okunmayan sekmeler: ${eks.join("; ")}. Rapor eksik çıkar. Yine de indirmek için 30 saniye içinde tekrar basın.`, true); }
        psOnay = 0;
        try {
          durum("Hazırlanıyor…"); const EX = await exceljsYukle(), wb = new EX.Workbook();
          const notlar = [`Kaynak: ${k.kaynak}, ${ktSaat(Date.now())}. Bloke süre bu sayfalarda yok, 0 alındı.`];
          if (!hs.length) notlar.push("Hizmet sözleşmeleri okunmadı: devam eden ve onayda bekleyen süreler 0 görünür.");
          pkExcelYaz(wb, k.kisiler, hs, { not: notlar.join(" ") });
          await ktIndir(`personel-kalan-dk-raporu_${ktGun()}.xlsx`, wb);
          durum(`İndi: ${k.kisiler.length} kişi.${k.esl.length ? ` ${k.esl.length} kişinin hizmet sözleşmesi personel listesinde bulunamadı.` : ""}${k.bek ? ` ${k.bek} bekleyen sözleşmenin kimin onayında olduğu okunamadı, işyeri onayında sayıldı.` : ""}`);
        } catch (e) { durum(e.message, true); }
      });
      on("ktayb", async () => {
        const a = $("ktay").value || ay, rows = aylikSayfa(ktG, a);
        if (rows.length <= 3) return durum("Bu ay için çalışan sayısı okunmadı. İSG Hizmet Sözleşmeleri › Onayda Bekleyen ve Devam Eden sayfalarını açın.", true);
        const eks = a === ay ? eksikSekmeler(["hizmet|devam", "hizmet|bekleyen"]) : [];
        if (eks.length && Date.now() - ayOnay > 30000) { ayOnay = Date.now(); return durum(`Okuma eksik: bugün tüm sayfaları okunmayan sekmeler: ${eks.join("; ")}. Şu an ${rows.length - 3} sicil var, liste eksik çıkar. Yine de indirmek için 30 saniye içinde tekrar basın.`, true); }
        ayOnay = 0;
        try {
          durum("Hazırlanıyor…"); const EX = await exceljsYukle(), wb = new EX.Workbook(), ws = wb.addWorksheet("Çalışan Sayısı " + a);
          rows.forEach(r => ws.addRow(r)); ws.getRow(1).font = { bold: true }; ws.getColumn(2).width = 40;
          await ktIndir(`Calisan_Sayisi_${a}.xlsx`, wb); durum(`İndi: ${rows.length - 3} sicil${eks.length ? " (okuma eksikti)" : ""}.`, !!eks.length);
        } catch (e) { durum(e.message, true); }
      });
      on("ktgez", () => tumSayfalar(durum));
      on("ktpsapi", () => ikisiniOku(durum));
      on("ktdur", () => { gezDur = true; });
      on("ktogret", () => sonrakiOgret(durum));
      on("ktogsil", () => { yaz(A_KSONRAKI, null); durum("Öğretilen sayfalama kaydı silindi. Panel açık sayfadan sonraki numarayı kendisi bulur."); });
      on("ktsil", () => { kt = { ps: {}, hs: {}, oz: {}, t: {}, tam: {}, gg: {} }; tcBellek.clear(); yaz(A_KT, kt); ktSon = ["", false]; ktCiz(); canliCoklu(); });
    }
    // ---------- Çoklu atama yap (İlker, 11 Aralık 22:41–23:03; örnek: Katip Otomasyonu'nun Çoklu Atama ekranı) ----------
    // Firma kartında her gerekli görev için kişi seçilir, "Atama planına ekle" ile plana sabitlenir (bu tarayıcıda saklanır, sayfa
    // değişse de durur). "Atamaları gerçekleştir" önce planın tam listesini gösterir. Katip'e gönderme adımı Katip'in kendi atama ekranı
    // incelenince eklenecek; o zamana kadar panel Katip'te hiçbir atama tuşuna basmaz. Planda T.C. tutulmaz.
    const A_PLAN = "katipCrm_v1_atamaPlan", A_PLANF = "katipCrm_v1_atamaFirma";
    let plan = oku(A_PLAN) || [], planF = oku(A_PLANF) || [], planOnay = false, planMesaj = ["", false];
    const ROL_KISA = { igu: "İGU", ih: "İH", dsp: "DSP" }, ROL_RENK = { igu: "#3B9B5A", ih: "#3B7BD9", dsp: "#E0B53A" };
    const SINIF_UYGUN = { cok: ["A"], tehlikeli: ["A", "B"], az: ["A", "B", "C"] };
    // Çoklu atama kartındaki renkler (İlker, 11 Aralık 23:11): sözleşmesi onaylanmış (devam eden) atama yeşil; işveren onayında
    // bekleyen turuncu; uzman/hekim onayı bekleyen kırmızımsı; durumu okunamayan sarı.
    const DUR_AD = { devam: "Devam eden sözleşme (onaylandı)", isvBek: "işveren onayı bekleniyor", isgBek: "atandı, uzman/hekim onayı bekleniyor", bek: "onay bekliyor" };
    const DUR_STIL = { devam: "background:#DDF3E3;color:#1E6B38;border-radius:6px;padding:0 4px", isvBek: "background:#FDE3CF;color:#9A4A0B;border-radius:6px;padding:0 4px",
      isgBek: "background:#FBD9D9;color:#9B1C1C;border-radius:6px;padding:0 4px", bek: "background:#FFF3D6;border-radius:6px;padding:0 4px" };
    const planKaydet = () => { yaz(A_PLAN, plan); yaz(A_PLANF, planF); };
    const sicilleriAyikla = t => String(t || "").split(/[\n\r,;\t]+/).map(x => x.replace(/\D/g, "")).filter(Boolean);
    // Katip'te firma bulma (İlker, 12 Aralık 08:56): çoklu atamaya eklenen her sicil, Katip'in yeni atama ekranındaki işyeri "Bul" sorgusuyla
    // (participant/hasRole) aranır; yanıttaki ünvan, çalışan sayısı, tehlike sınıfı karta yazılır, gereken süre bunlardan hesaplanır.
    // Panel sorguyu, İlker panel açıkken Katip'te bir kez işyeri "Bul"a bastığında öğrenir. Başvuru açılmaz, Katip'e başka bir şey gitmez.
    const A_BULKALIP = "katipCrm_v1_isyeriBul", A_FBUL = "katipCrm_v1_firmaBulunan";
    let bulKalip = oku(A_BULKALIP) || {}, fBul = oku(A_FBUL) || {}, bulCalisiyor = false, bulHata = {};
    function bulOgren(yol, rq, rs) {
      const no = rq && rq.body && String(rq.body.rowId || ""); if (!atTur(no) || !rs || rs.responseStatus !== "SUCCESS") return;
      const govde = JSON.parse(JSON.stringify(rq.body), (k, v) => v === no || (typeof v === "number" && String(v) === no) ? "§SC§" : v);
      let tcVar = false; atGez(govde, (y, v) => { if (v != null && typeof v !== "object" && tcDogru(String(v))) tcVar = true; }); if (tcVar) return; // T.C. içeren sorgu öğrenilmez
      bulKalip[atTur(no)] = { yol: String(yol).replace(/^https?:\/\/[^/]+/, ""), govde, t: Date.now() }; yaz(A_BULKALIP, bulKalip);
      fBulBirles(no, bulOzet(rs.body || {}));
      if (acikIs === "plan") planCiz();
    }
    // Ad/değer çifti olan bir nesnede hangi anahtarın ad, hangisinin değer olduğu. Gerçek Katip son sayfası (İlker'in izleme özeti, 14:16):
    // {bsnInterPrtcptId, bsnInterPrtcptName ("İşyeri"), …, bsnInterPrtcptInfoCharName ("UNVAN"), bsnInterPrtcptInfoCharValue}. Önceden ilk
    // "…Name" anahtarı (katılımcı adı) alındığı için hiçbir alan tanınmıyordu; önce "…CharName", sonra "…Label", sonra "…Name/Title" seçilir.
    function adDeger(x, baslik) {
      const ks = Object.keys(x);
      const ak = ks.find(k => /charname$/i.test(k)) || ks.find(k => /label$/i.test(k)) || ks.find(k => (baslik ? /(name|title)$/i : /name$/i).test(k));
      const dk = ks.find(k => /(capturedvalue|charvalue)$/i.test(k)) || ks.find(k => /value$/i.test(k));
      return [ak, dk];
    }
    // Katip son sayfasının alan listesi (bsnInterFlowInscPrtcptArgmntInfoList): önceki sayfalarda boş, son sayfada dolu (gerçek akışta 24 alan).
    function sonSayfaListe(b) {
      const l = []; for (const x of [b && b.currentPage].concat((b && b.flowInstances) || [])) { const a = x && x.bsnInterFlowInscPrtcptArgmntInfoList; if (Array.isArray(a) && a.length) { l.push(...a); if (x === b.currentPage) break; } }
      return l;
    }
    function bulOzet(b) {
      const o = { a: typeof b.title === "string" ? b.title.trim() : "", cal: null, teh: "", nace: "" };
      const al = (ad, v) => { const n = norm(String(ad || "")); if (v == null || typeof v === "object" || v === "") return;
        if (o.cal == null && /calisan/.test(n)) { const x = parseInt(String(v).replace(/\D/g, ""), 10); if (!isNaN(x)) o.cal = x; }
        else if (!o.teh && /tehlike/.test(n)) o.teh = tehlikeKodu(String(v)) || "";
        else if (!o.nace && /nace/.test(n)) o.nace = String(v).trim();
        else if (!o.a && /(unvan|isyeri ad|firma ad)/.test(n) && typeof v === "string") o.a = v.trim(); };
      (function g(x) { if (Array.isArray(x)) return x.forEach(g); if (!x || typeof x !== "object") return;
        const [ak, dk] = adDeger(x, false);
        if (ak && dk && typeof x[ak] === "string") al(x[ak], x[dk]);
        for (const [k, v] of Object.entries(x)) { if (v && typeof v === "object") g(v); else al(k, v); } })(b);
      return o;
    }
    // Başvuru sayfasından okuma (İlker, 12 Aralık 11:06): çalışan sayısı ve tehlike sınıfı yalnız Katip'in atama başvurusunun son sayfasında
    // (Bul ve T.C. sonrası) görünür. Panel başvuru açmaz; İlker kendi atama akışında o sayfaya geldiğinde, Katip'in o sayfa için zaten
    // gönderdiği yanıttan çalışan sayısı, tehlike sınıfı ve kayıtlı uzman/hekim/DSP süresini okuyup karta yazar. Hiçbir tuşa basmaz, kaydetmez.
    // T.C. ve kişi adı saklanmaz. Süre 0'dan büyükse o görevde atama var, 0 ise yok.
    let akSicil = null, sayfaS = null, sayfaUrl = "", sonBakilan = null, alanIz = "";
    // Son sayfa geldi ama çalışan/tehlike/süre tanınmadıysa, sayfadaki alanların yalnız adları (değerleri değil) durum satırında gösterilir.
    const alanAdlari = l => [...new Set(l.map(x => x && x.bsnInterPrtcptInfoCharName).filter(a => typeof a === "string" && a.trim()).map(a => a.trim()))].join(", ").slice(0, 900);
    // Kart temizliği (İlker, 12 Aralık 11:18): başvuru sayfasına bakılan firmanın kartı, İlker o sayfadan çıkınca (adres değişince,
    // yeni bir başvuru ya da başka bir sicille Bul görülünce) listeden kalkar. Planda ataması olan firma kalır. Son bakılan firmanın
    // bilgileri "Son bakılan" kutusunda kopyalanabilir kalır (yalnız bellekte, kaydedilmez).
    function sayfadanCik() {
      const s = sayfaS; sayfaS = null; if (!s) return;
      const f = firmaBilgi(s); sonBakilan = { sicil: s, firma: f.firma, metin: firmaMetni(f) };
      if (planF.includes(s) && !plan.some(x => x.sicil === s)) { planF = planF.filter(x => x !== s); planKaydet();
        planDurum(`${f.firma || "Firma"}: başvuru sayfasından çıkıldı, kart listeden kaldırıldı. Bilgileri "Son bakılan" kutusundan kopyalayabilirsiniz.`); }
      if (acikIs === "plan") planCiz();
    }
    const sayfaGozcu = setInterval(() => { if (sayfaS && location.href !== sayfaUrl) sayfadanCik(); }, 1500);
    function sureOzet(b) {
      const ks = {}; const al = (ad, v) => { if (v == null || typeof v === "object" || v === "") return; const n = norm(String(ad || ""));
        if (!/(sure|dakika)/.test(n) || /sozlesme suresi|gecerlilik/.test(n)) return;
        const r = /(dsp|diger saglik)/.test(n) ? "dsp" : /(hekim|doktor|\bih\b)/.test(n) ? "ih" : /(uzman|\bigu\b|\bisg\b|is guvenligi)/.test(n) ? "igu" : "";
        const m = String(v).trim().match(/^(\d{1,5})(?:[.,]0+)?(?:\s*(?:dk|dakika))?$/i); if (!r || !m) return; const x = parseInt(m[1], 10);
        // Katip'in kendi rakamları (İlker, 11:11): "Devam eden toplam İGU süresi" (mevcut atama), "Atanması gereken asgari kısmi süreli İGU süresi", "Genel toplam İGU süresi"
        if (/(asgari|atanmasi gereken)/.test(n)) { ks.asg = ks.asg || {}; if (ks.asg[r] == null) ks.asg[r] = x; }
        else if (/genel toplam/.test(n)) { ks.gen = ks.gen || {}; if (ks.gen[r] == null) ks.gen[r] = x; }
        else if (/devam/.test(n) || ks[r] == null) ks[r] = x; };
      (function g(x) { if (Array.isArray(x)) return x.forEach(g); if (!x || typeof x !== "object") return;
        const [ak, dk] = adDeger(x, true);
        if (ak && dk && typeof x[ak] === "string") al(x[ak], x[dk]);
        for (const [k, v] of Object.entries(x)) { if (v && typeof v === "object") g(v); else al(k, v); } })(b);
      return ks;
    }
    function akisOku(tur, rq, rs) {
      if (tur === "submit") { if (sayfaS) sayfadanCik(); return; }
      if (tur === "rol") { const no = String(rq.body.rowId || "");
        if (tcDogru(no) && rs && rs.body && rs.body.valid !== false && typeof rs.body.title === "string" && rs.body.title.trim()) tcBellek.set(norm(rs.body.title), no); // yalnız bu sekmenin belleği
        if (atTur(no)) { if (sayfaS && sayfaS !== no) sayfadanCik(); akSicil = { s: no, t: Date.now() }; } return; }
      if (tur !== "upd" || !akSicil || Date.now() - akSicil.t > 30 * 60000 || !rs || rs.responseStatus !== "SUCCESS") return;
      if (!sayfaYaz(akSicil.s, rs.body || {})) return;
      sayfaS = akSicil.s; sayfaUrl = location.href;
      if (acikIs === "plan") planCiz();
    }
    // Başvuru sayfası yanıtındaki çalışan sayısı, tehlike sınıfı ve süreleri o sicilin kaydına yazar (elle akış ve panelin kendi okuması).
    // Bul yanıtı (yalnız ünvan) önceden okunan çalışan/tehlike/süreleri silmez: boş olmayan alanlar üstüne yazılır (İlker, 12 Aralık 11:40, kaybolan ünvan).
    function fBulBirles(sicil, o) {
      const f = Object.assign({}, fBul[sicil] || {});
      for (const [k, v] of Object.entries(o || {})) if (v != null && v !== "") f[k] = v;
      f.t = Date.now(); fBul[sicil] = f; yaz(A_FBUL, fBul);
    }
    function sayfaYaz(sicil, b) {
      const o = bulOzet(b || {}), ks = sureOzet(b || {});
      if (o.cal == null && !o.teh && !Object.keys(ks).length) { const l = sonSayfaListe(b || {}); if (l.length) alanIz = alanAdlari(l); return false; }
      alanIz = "";
      const f = fBul[sicil] || { a: "", cal: null, teh: "", nace: "" };
      if (o.cal != null) f.cal = o.cal; if (o.teh) f.teh = o.teh; if (o.nace && !f.nace) f.nace = o.nace; if (o.a && !f.a) f.a = o.a;
      if (Object.keys(ks).length) { const e = f.ks || {}; f.ks = Object.assign({}, e, ks, { asg: Object.assign({}, e.asg, ks.asg), gen: Object.assign({}, e.gen, ks.gen) }); }
      f.sayfa = Date.now(); f.t = Date.now(); fBul[sicil] = f; yaz(A_FBUL, fBul);
      return true;
    }
    async function firmaBulKatip(sicil) {
      const k = bulKalip[atTur(sicil)]; if (!k) return { hata: "ogrenmedi" };
      const govde = JSON.parse(JSON.stringify(k.govde), (kk, v) => v === "§SC§" ? sicil : v);
      const y = await beIstek(k.yol, govde), b = (y.j && y.j.body) || {};
      if (y.durum === 401 || y.durum === 403) return { hata: "Katip izin vermedi (oturum bilgisi yenilenmeli)" };
      if (!y.j || y.durum >= 400 || y.j.responseStatus !== "SUCCESS" || b.valid === false) return { hata: `Katip bu numarayla işyeri bulamadı${y.j && atMesajlar(y.j).length ? ": " + atMesajlar(y.j).join(" · ") : ""}` };
      fBulBirles(sicil, bulOzet(b)); return { ok: true };
    }
    async function firmalariBul(l, zorla) {
      if (bulCalisiyor) return;
      const is = l.filter(s => atTur(s) && (zorla || !fBul[s]));
      if (!is.length) return;
      if (!SZK.beGoruldu) return planDurum("Katip oturumu henüz görülmedi: Katip'te bir sayfaya geçin, sonra kartlardaki \"Katip'te bul\"a basın.", true);
      if (!is.some(s => bulKalip[atTur(s)])) try { kayittanOgren(); } catch (e) { /* */ }
      if (!is.some(s => bulKalip[atTur(s)])) return planDurum(`Panel Katip'te firma bulmayı henüz öğrenmedi. Panel açıkken Katip'te yeni atama ekranında bir ${is.some(s => atTur(s) === "kamu") && !is.some(s => atTur(s) === "ozel") ? "DETSİS" : "sicil"} numarası yazıp işyeri "Bul"a bir kez basın; sonra kartlardaki "Katip'te bul"a basın.`, true);
      bulCalisiyor = true; let ok = 0; const hata = [];
      try {
        for (let i = 0; i < is.length; i++) {
          planDurum(`Katip'te aranıyor ${i + 1} / ${is.length}: ${is[i]}`);
          let m = "";
          try { const r = await firmaBulKatip(is[i]); if (r.ok) ok++; else m = r.hata === "ogrenmedi" ? (atTur(is[i]) === "kamu" ? "Kamu işyeri (DETSİS) araması henüz öğrenilmedi: panel açıkken Katip'te bir DETSİS numarasıyla işyeri \"Bul\"a bir kez basın." : "Özel işyeri araması henüz öğrenilmedi.") : r.hata; }
          catch (e) { m = (e && e.message) || String(e); }
          if (m) { bulHata[is[i]] = m; hata.push(`${is[i]}: ${m}`); } else delete bulHata[is[i]];
          await new Promise(r => setTimeout(r, 700));
        }
        planDurum(`Katip'te ${ok} firma bulundu.${hata.length ? ` Bulunamayan ${hata.length}: ${hata.join("; ")}.` : ""}`, !!hata.length);
      } finally { bulCalisiyor = false; planCiz(); }
    }
    const crmAktif = sicil => veri && Array.isArray(veri.aktif) ? veri.aktif.filter(x => x.sicil === sicil) : null;
    // Her kartın altında CRM eşleşmesi (İlker, 12 Aralık 10:19): "CRM'de yok" ya da CRM'deki proje ve uzman/hekim/DSP adları;
    // Katip'teki kayıtlı kişiden farklıysa ayrıca uyarı. CRM listesi yüklenmediyse yalnız not.
    function crmSatiri(f) {
      const c = crmAktif(f.sicil);
      if (!c) return "";
      if (!c.length) return `<div class="not uy">CRM'de yok: bu sicil CRM'deki aktif projelerde bulunmadı.</div>`;
      return c.map(x => {
        const k = x.kisi;
        const ad = { igu: "uzman", ih: "hekim", dsp: "DSP" };
        const kisiler = k ? ["igu", "ih", "dsp"].filter(r => r !== "dsp" || k.dsp).map(r => `${ad[r]}: ${k[r] ? esc(k[r]) : "yazmıyor"}`).join(", ") : "";
        const fark = k ? ["igu", "ih", "dsp"].filter(r => k[r] && f.rol[r].mevcut.length && !f.rol[r].mevcut.some(m => ayniKisi(m.kisi, k[r])))
          .map(r => `${ROL_KISA[r]}: CRM'de ${esc(k[r])}, Katip'te ${f.rol[r].mevcut.map(m => esc(m.kisi)).join(", ")}`) : [];
        return `<div class="not ${fark.length ? "uy" : "ok"}">CRM'de aktif: ${esc([x.projeNo, x.musteri].filter(Boolean).join(" · ") || "proje")}${kisiler ? ` · CRM'de ${kisiler}` : ""}.</div>`
          + (fark.length ? `<div class="not uy">⚠ CRM ile Katip farklı: ${fark.join("; ")}.</div>` : "");
      }).join("");
    }
    function firmaBilgi(sicil) {
      const at = veri && Array.isArray(veri.atama) ? veri.atama.find(x => x.sicil === sicil) : null;
      const g = ktG.s[sicil], hs = Object.values(kt.hs).filter(x => x.sicil === sicil), fb = fBul[sicil] || null;
      const sy = fb && fb.sayfa ? fb : null; // başvuru sayfasından okunan değer en günceli
      const calisan = sy && sy.cal != null ? sy.cal : g && g.c.length ? g.c[g.c.length - 1][1] : at && at.calisan != null ? at.calisan : fb && fb.cal != null ? fb.cal : null;
      const tehlike = (at && at.tehlike === "cok" ? "cok" : "") || (sy && sy.teh) || (hs.find(x => x.teh) || {}).teh || (at && at.tehlike) || (fb && fb.teh) || "";
      const rol = {};
      for (const r of ["igu", "ih", "dsp"]) {
        const a0 = tehlike && calisan != null ? asgariGorev(r, tehlike, calisan) : null;
        const kA = fb && fb.ks && fb.ks.asg && fb.ks.asg[r] != null ? fb.ks.asg[r] : null; // Katip'in yazdığı asgari süre, varsa hesaplanan yerine
        const a = kA != null ? Object.assign({}, a0 || { tam: 0 }, { dk: kA, gerekmez: false, katip: true }) : a0;
        const mevcut = []; for (const x of hs.filter(y => y.rol === r)) if (!mevcut.some(m => ayniKisi(m.kisi, x.kisi))) mevcut.push(x);
        const dspDurum = r !== "dsp" ? "" : a ? (a.gerekmez ? "gerekmez" : "gerekli") : at && at.roller.includes("dsp") ? "gerekli" : "bilinmiyor";
        rol[r] = { dk: a ? (a.gerekmez ? 0 : a.dk) : null, katipDk: !!(a && a.katip), tam: a ? a.tam : 0, dspDurum, mevcut,
          crmBeklemez: !!at && !at.roller.includes(r), crmKisi: at && at.crmKisi ? at.crmKisi[r] || "" : "" };
      }
      return { sicil, bakildi: (fb && fb.bakildi) || {}, firma: (g && g.a) || (at && at.firma) || (fb && fb.a) || "", calisan, tehlike, nace: (fb && fb.nace) || "", ks: (fb && fb.ks) || null, sayfa: !!(fb && fb.sayfa), rol, crm: at, okundu: !!(g || hs.length || fb), katipBul: !!fb };
    }
    function adaylar(r, tehlike, kisiler) {
      return kisiler.filter(p => p.rol === r).map(p => {
        const kalan = p.katipKalan != null ? p.katipKalan : (p.toplam || 0) - (p.devam || 0) - (p.bloke || 0);
        const planDk = plan.filter(x => x.rol === r && ayniKisi(x.kisi, p.ad)).reduce((t, x) => t + (x.dk || 0), 0);
        // Seçim listesi (İlker, 12 Aralık 14:36): "tehlikeli olduğu için A ya da B uzman atanabilir ... Süresi olmayan görünmesin."
        // İGU: belge sınıfı firmanın tehlike sınıfına uymayan ya da sınıfı okunmamış uzman listede yok; her görevde kalan süresi olmayan listede yok.
        const oner = kalan - (p.isgBek || 0) - (p.isvBek || 0) - planDk;
        const sinifUyar = r !== "igu" || !tehlike || (!!p.sinif && SINIF_UYGUN[tehlike].includes(p.sinif));
        return { ad: p.ad, sinif: p.sinif || "", oner, sinifUyar, sureVar: oner > 0, uygun: sinifUyar && oner > 0 };
      }).sort((a, b) => b.oner - a.oner);
    }
    // Katip son sayfasına göre görevdeki atama (İlker, 12 Aralık 14:32): "devam eden toplam İGU, işyeri hekimi ya da DSP süresi sıfırsa
    // atama yok uyarısı. Eğer sıfırdan büyükse atama var" — kartta ve "Bilgileri kopyala"da. Süre sayfada yoksa bir şey söylenmez.
    const ktAtama = (f, r) => { const v = (f.ks || {})[r]; return v > 0 ? "var" : v === 0 ? "yok" : null; };
    // "Bilgileri kopyala" (İlker, 12 Aralık 14:34): "Bilmediğimiz bir firmayı kontrol ederken bize gereken parametreler şunlar. İsmi, sicil
    // numarası, çalışan sayısı, tehlike sınıfı, NACE, atama var, yok, bu kadar." Gereken süre ve açıklamalar yazılmaz.
    // Atama durumu: Katip son sayfasındaki devam eden süre (>0 var, 0 yok); yoksa okunan Katip sözleşme listesi; ikisi de yoksa okunmadı.
    const atamaDurum = (f, r) => { const d = ktAtama(f, r), x = f.rol[r];
      if (d) return d === "var" ? "Atama var" : "Atama yok";
      if (x.mevcut.length) return "Atama var";
      return f.sayfa && !f.bakildi[r] ? "Bakılmadı" : "Atama bilgisi okunmadı"; }; // İlker 14:48: iki noktadan sonra büyük harf
    const firmaMetni = f => [`Firma: ${f.firma || "ünvan okunmadı"}`, `Sicil no: ${f.sicil}`,
      `Çalışan sayısı: ${f.calisan == null ? "bilinmiyor" : f.calisan} | Tehlike sınıfı: ${TEHLIKE_AD[f.tehlike] || "bilinmiyor"} | NACE: ${f.nace || "okunmadı"}`,
      ...["igu", "ih", "dsp"].map(r => r === "dsp" && f.rol.dsp.dspDurum === "gerekmez" && ktAtama(f, r) !== "var" && !f.rol.dsp.mevcut.length ? "DSP: Gerekli değil" : `${ROL_KISA[r]}: ${atamaDurum(f, r)}`)].join("\n");
    const planDurum = (m, uy) => { planMesaj = [m, !!uy]; const d = $("pmesaj"); if (d) { d.textContent = m; d.className = "not" + (uy ? " uy" : ""); } };
    function planCiz() {
      const el = $("plan"); if (!el) return;
      ozet("plan", plan.length ? `· planda ${plan.length} atama` : planF.length ? `· ${planF.length} firma listede` : "");
      if (acikIs !== "plan") return;
      const kisiler = ktKisiler().kisiler, atN = veri && Array.isArray(veri.atama) ? veri.atama.length : 0;
      // Hızlı atama (İlker, 12 Aralık 07:38): CRM'de olup Katip'te ataması olmayan firmalar liste boşken kendiliğinden gelir.
      if (atN && !planF.length && !plan.length && oku(A_PLANF) == null) { planF = [...new Set(veri.atama.map(x => x.sicil).filter(Boolean))]; planKaydet(); }
      const firmalar = planF.map(firmaBilgi);
      const gruplar = []; for (const x of plan) { let g = gruplar.find(y => y.sicil === x.sicil); if (!g) gruplar.push(g = { sicil: x.sicil, firma: x.firma, l: [] }); g.l.push(x); }
      const planKutu = !plan.length ? "" : `<div class="pl"><b>ATAMA PLANI</b>
        ${gruplar.map(g => `<div class="fk"><div class="f">${esc(g.firma || "ünvan okunmadı")}</div><div class="n">${esc(g.sicil)}</div>
          ${g.l.map(x => `<div class="r"><b>${ROL_KISA[x.rol]}:</b> ${esc(x.kisi)} <span class="n">(${x.dk == null ? "süre bilinmiyor" : x.dk + " dk"})</span>${x.yapildi ? ' <span class="ok">✅ Katip\'te yapıldı</span>' : ""} <button class="d kir" data-pkal="${esc(x.sicil + "|" + x.rol)}">Plandan kaldır</button></div>`).join("")}</div>`).join("")}
        <div class="r ok"><b>Toplam: ${plan.length} atama planlandı</b></div>
        <button class="d ana" data-k="pgercek">Atama listesini kontrol et</button><button class="d" data-k="prapor">Plan raporunu indir</button><button class="d kir" data-k="ptemiz">Planı temizle</button>
        ${planOnay ? atOnayKutu() : ""}</div>`;
      const rolKutu = (f, r, ad) => {
        const x = f.rol[r], p = plan.find(y => y.sicil === f.sicil && y.rol === r), d = ktAtama(f, r);
        const durY = !d || (r === "dsp" && x.dspDurum === "gerekmez" && d === "yok") ? "" : d === "yok" ? ` <span class="uy">⚠ Atama yok</span>` : ` <span class="ok">✅ Atama var</span>`;
        const bilY = !d && !x.mevcut.length && !p && f.sayfa && !(r === "dsp" && x.dspDurum !== "gerekli") ? ` <span class="n">${f.bakildi[r] ? "Katip'te atama bilgisi okunmadı." : "Bakılmadı."}</span>` : "";
        const bas = `<b>${ROL_KISA[r]} ataması:</b>${durY}${bilY}`;
        // Renkler DUR_STIL'de (İlker, 11 Aralık 23:11): onaylanmış atama yeşil kutu, onay bekleyen turuncu kutu.
        const mevcutHtml = x.mevcut.length ? `${x.mevcut.every(m => m.dur === "devam") ? "✅" : "⏳"} ${x.mevcut.map(m => `<b>${esc(m.kisi)}</b> <span class="n" style="${DUR_STIL[m.dur] || DUR_STIL.bek}">${DUR_AD[m.dur] || DUR_AD.bek}</span>`).join(", ")}` : "";
        // CRM bu görevde atama bekliyorsa (hızlı atama, İlker 12 Aralık 07:38) kayıtlı atama varken de kişi seçilebilir; uyarı görünür, onay ekranında ayrıca işaretlenir.
        // Çalışan sayısı 0 (İlker, 12 Aralık 10:21): "işleme devam edilmez" — kişi seçilemez, sicil ve Katip kaydı kontrol edilmeli.
        if (f.calisan === 0 && !p) return `<div class="rk yok">${bas} <span class="uy">Çalışan sayısı 0: atama yapılmaz. Sicil numarasını ve işyerinin Katip kaydını kontrol edin.</span></div>`;
        if (x.mevcut.length && (!f.crm || x.crmBeklemez) && !p) return `<div class="rk ${x.mevcut.every(m => m.dur === "devam") ? "var" : "bkl"}">${bas} ${mevcutHtml}<div class="not">Bu görevde zaten atama var.</div></div>`;
        if (r === "dsp" && x.dspDurum !== "gerekli" && !p) return `<div class="rk yok">${bas} ${x.dspDurum === "gerekmez" ? "DSP ataması gerekli değil (yalnız çok tehlikeli sınıfta 10 ve üzeri çalışanda gerekir)." : "Tehlike sınıfı ya da çalışan sayısı bilinmiyor; DSP gerekip gerekmediği hesaplanamadı."}</div>`;
        if (x.crmBeklemez && !p) return `<div class="rk yok">${bas} CRM'e göre bu görevde atama beklenmiyor (hizmet alınmıyor ya da gerekmez).</div>`;
        if (p) return `<div class="rk">${bas}<select disabled><option>${esc(p.kisi)} (Atama planında)</option></select><button class="d kir" data-pkal="${esc(f.sicil + "|" + r)}">Plandan kaldır</button></div>`;
        const ak = r + "|" + (f.tehlike || ""), l = ad[ak] || (ad[ak] = adaylar(r, f.tehlike, kisiler)), uy = l.filter(y => y.uygun);
        const sinifDisi = l.filter(y => !y.sinifUyar).length, sureDisi = l.filter(y => y.sinifUyar && !y.sureVar).length;
        const crmDisi = x.crmKisi ? l.find(y => ayniKisi(y.ad, x.crmKisi) && !y.uygun) : null;
        const secili = x.crmKisi ? (uy.find(y => ayniKisi(y.ad, x.crmKisi)) || {}).ad || "" : "";
        const op = uy.map(y => `<option value="${esc(y.ad)}" ${y.ad === secili ? "selected" : ""}>${esc(y.ad)} (${y.sinif ? y.sinif + " sınıf, " : ""}kalan ${y.oner} dk${x.dk != null && y.oner < x.dk ? ", ⚠ " + x.dk + " dk için yetmez" : ""})</option>`).join("")
          + (x.crmKisi && !secili && !l.some(y => ayniKisi(y.ad, x.crmKisi)) ? `<option value="${esc(x.crmKisi)}">${esc(x.crmKisi)} (CRM'de yazan; Katip personel listesinde bulunamadı)</option>` : "");
        return `<div class="rk">${x.mevcut.length ? `<div class="not uy">Katip'te bu görevde kayıtlı atama var: ${mevcutHtml}. Yine de eklerseniz onay ekranında ayrıca işaretlemeniz gerekir.</div>` : ""}${bas}<select data-psec="${esc(f.sicil + "|" + r)}"><option value="">Seçiniz</option>${op}</select>
          <button class="d" data-pekle="${esc(f.sicil + "|" + r)}" ${secili ? "" : "disabled"}>Atama planına ekle</button>
          ${!l.length ? `<div class="not">Personel listesi okunmadı: Katip › İSG Personel Sözleşme Süreci'ni açıp menüdeki 5. satırla okuyun.</div>` : ""}
          ${sinifDisi || sureDisi ? `<div class="not">Listede olmayan: ${[sinifDisi ? `${sinifDisi} kişi belge sınıfı bu tehlike sınıfına uymadığı için` : "", sureDisi ? `${sureDisi} kişi kalan süresi olmadığı için` : ""].filter(Boolean).join(", ")}.</div>` : ""}
          ${crmDisi ? `<div class="not uy">CRM'de yazan ${esc(crmDisi.ad)} listede yok: ${!crmDisi.sinifUyar ? "belge sınıfı bu tehlike sınıfına uymuyor" : "kalan süresi yok"}.</div>` : ""}
          ${x.crmKisi ? `<div class="not">CRM'de yazan: ${esc(x.crmKisi)}</div>` : ""}</div>`;
      };
      const ad = {};
      el.innerHTML = `<div class="not">Sicil numaralarını yapıştırın ya da CRM'deki atanacakları ekleyin. Her firmanın altında görev başına kişi seçip "Atama planına ekle"ye basın; plan saklı kalır. "Atama listesini kontrol et" tam listeyi gösterir; Katip'e yalnız "Başla: atamaları gerçekleştir"e basınca gider.</div>
        <textarea data-k="psicil" placeholder="Sicil numaraları (her satıra bir tane)"></textarea>
        <button class="d" data-k="psekle">Sicilleri listeye ekle</button>${atN ? `<button class="d" data-k="pcrm">CRM'deki atanacakları ekle (${atN})</button>` : ""}
        ${!atN ? `<div class="not">CRM'deki "Katip için listeyi kopyala" ile gelen listede atanacak firmalar da gelir; 1. satırdaki kutuya yapıştırınca burada "CRM'deki atanacakları ekle" çıkar.</div>` : ""}
        ${firmalar.length && !(veri && Array.isArray(veri.aktif)) ? `<div class="not">CRM kontrolü yapılmadı: CRM'deki panelde "CRM projelerini oku", sonra "Katip için listeyi kopyala"ya basın (rapor gerekmez) ve 1. satırdaki kutuya yapıştırın; aktif CRM projesi olan siciller kartta işaretlenir.</div>` : ""}
        <div class="r"><b>Bakılacak görev:</b> ${["igu", "ih", "dsp"].map(r => `<button class="d ${okGorev === r ? "ana" : ""}" data-pgorev="${r}">${ROL_KISA[r]}'${r === "igu" ? "ya" : "ye"} bak</button>`).join("")} <span class="n">Panel yalnız seçilen görevin başvurusunu açıp okur.</span></div>
        <div class="not ${okKalipVar("ozel", okGorev) ? "ok" : ""}">Son sayfaya gitme: ${["igu", "ih", "dsp"].map(r => { const k = okKalip["ozel|" + r]; const t = okKalipAl("ozel", r); return `${ROL_KISA[r]} ${okKalipKendi("ozel", r) ? "öğrenildi" + (k ? " (" + ktSaat(k.t) + ")" : "") : t ? turAd(t.turetildi) + " adımlarıyla" : "öğrenilmedi"}`; }).join(" · ")}${["igu", "ih", "dsp"].some(r => okKalipKendi("kamu", r)) ? ` · kamu işyeri: ${["igu", "ih", "dsp"].filter(r => okKalipKendi("kamu", r)).map(r => ROL_KISA[r]).join(", ")} öğrenildi` : ""} ${!okKalipVar("ozel", okGorev) && okIz ? " (" + esc(okIz) + ")" : ""} · Taslak silme: ${silKalip && silKalip.sabit ? "Katip'in silme isteği biliniyor (surec-sil)" : silKalip ? "öğrenildi (" + ktSaat(silKalip.t) + (silKalip.ad ? ", istek: " + esc(silKalip.ad) : "") + ")" : "öğrenilmedi: panel açıkken Katip'te bir taslak başvuruyu kendiniz silin, panel o isteği öğrenir" + (silAday ? " (taslağa ait görülen son istek: " + esc(silAday) + ")" : "")} · Katip oturumu: ${!SZK.beGoruldu ? "görülmedi (Katip'te bir sayfaya geçin)" : SZK.beDepodan ? "yenilemeden önceki oturum kullanılıyor" : "görüldü"}${depoHata ? ` <span class="uy">${esc(depoHata)}</span>` : ""}${alanIz ? ` <span class="uy">Son sayfa alanları tanınmadı: ${esc(alanIz)}</span>` : ""}</div>
        ${atKayitA && atKayitA.adim.some(a => a.tur === "rol" && atTur(a.rq.body.rowId)) && atKayitA.adim.some(a => a.tur === "rol" && tcDogru(String(a.rq.body.rowId))) && atKayitA.adim.some(a => a.tur === "upd") ? `<button class="d ana" data-k="pogren">Şu an son sayfadayım: adımları öğren</button><div class="not">Katip'te çalışan sayısının göründüğü sayfaya geldiyseniz basın (kaydetmeden). Panel buraya kadar gördüğü İleri adımlarını öğrenir; kaydetme adımını hiç öğrenmez.</div>` : ""}
        <div class="not" data-k="pmesaj"></div>
        <div data-k="izkutu"></div>
        ${pTaslak.length ? `<div class="fk"><div class="f">Panelin Katip'te açtığı taslaklar (${pTaslak.length})</div>
          <div class="n">Panel son sayfayı okumak için her firmada bir atama başvurusu açar. Katip'in başvuru listesinde bu numaralar taslak olarak duruyorsa elle silin; silindiğini görünce listeyi temizleyin.</div>
          ${pTaslak.map(y => `<div class="r">${esc(y.firma || y.sicil)} · ${ROL_KISA[y.rol] || "?"} · başvuru no ${esc(y.id)} · ${ktSaat(y.t)}${y.d ? " · " + esc(y.d) : ""}</div>`).join("")}
          <button class="d" data-k="ptaslaktemiz">Katip'te sildim, listeyi temizle</button></div>` : ""}
        ${planKutu}
        ${sonBakilan ? `<div class="fk"><div class="f">Son bakılan: ${esc(sonBakilan.firma || "ünvan okunmadı")}</div><div class="n">Sicil no: ${esc(sonBakilan.sicil)}</div><button class="d" data-k="psonkop">Bilgileri kopyala</button></div>` : ""}
        <div class="r"><b>Atanabilir firmalar (${firmalar.length})</b>${firmalar.length ? ` <button class="d" data-k="plistesil">Listeyi boşalt</button>` : ""}</div>
        ${firmalar.map(f => `<div class="fk"><div class="f">${esc(f.firma || "Ünvan okunmadı")}</div><div class="n">Sicil no: ${esc(f.sicil)}</div>
          ${atTur(f.sicil) === "kamu" ? `<div class="not">8 haneli DETSİS numarası: kamu işyeri olarak işlenir.</div>` : atTur(f.sicil) === "ozel" ? `<div class="not">Özel işyeri (SGK sicil no).</div>` : !atTur(f.sicil) ? `<div class="not uy">Eksik ya da hatalı numara, kontrol edin: SGK sicil 26 hane (geçerli il koduyla), DETSİS 8 hane olmalı; bu ${f.sicil.length} hane.</div>` : ""}
          ${crmSatiri(f)}
          ${bulHata[f.sicil] ? `<div class="not uy">Katip'te bulunamadı: ${esc(bulHata[f.sicil])}</div>` : ""}
          ${f.ks ? `<div class="r"><b>Katip başvuru sayfası:</b> ${["igu", "ih", "dsp"].filter(r => ktAtama(f, r)).map(r => `${ROL_KISA[r]}: ${ktAtama(f, r) === "var" ? `<span class="ok">Atama var</span>` : `<span class="uy">Atama yok</span>`}`).join(" · ") || "okundu"}</div>` : ""}
          ${atTur(f.sicil) ? `<button class="d ana" data-pbul="${esc(f.sicil)}" ${okCalisiyor || atCalisiyor || bulCalisiyor ? "disabled" : ""}>${okCalisiyor || bulCalisiyor ? "Katip'te aranıyor…" : f.sayfa ? "Katip'te yeniden bul" : "Katip'te bul"}</button>${[["igu", "Uzman bul"], ["ih", "Hekim bul"]].map(([r, ad]) => `<button class="d" data-pbulr="${esc(f.sicil + "|" + r)}" title="${ROL_KISA[r]} başvurusunun son sayfasını açıp okur, taslağı siler" ${okCalisiyor || atCalisiyor || bulCalisiyor ? "disabled" : ""}>${ad}</button>`).join("")}<div class="not">Panel Katip'te bu işyerinin son başvuru sayfasına kendisi gider; ünvanı, çalışan sayısını, tehlike sınıfını ve süreleri buraya yazar, açtığı taslağı siler. Hiçbir başvuruyu kaydetmez.</div>${okMesaj[f.sicil] ? `<div class="not ${okMesaj[f.sicil][1] ? "uy" : "ok"}">${esc(okMesaj[f.sicil][0])}</div>` : ""}` : ""}
          ${fBul[f.sicil] && fBul[f.sicil].taslak ? `<div class="not uy">Taslak silinemedi: Katip'te bu işyeri için açılan taslak başvuru (no ${esc(fBul[f.sicil].taslak.id)}) duruyor. ${esc(fBul[f.sicil].taslak.m)}. Katip'te elle silin.</div>` : ""}
          <button class="d" data-pkop="${esc(f.sicil)}">Bilgileri kopyala</button><button class="d kir" data-pcik="${esc(f.sicil)}">Listeden çıkar</button>
          <div class="r">Çalışan sayısı: ${f.calisan == null ? "bilinmiyor" : f.calisan} | Tehlike sınıfı: ${TEHLIKE_AD[f.tehlike] || "bilinmiyor"}${f.nace ? ` | NACE: ${esc(f.nace)}` : ""}${f.crm && f.crm.projeNo ? ` | CRM proje: ${esc(f.crm.projeNo)}` : ""}</div>
          <div>${["igu", "ih", "dsp"].map(r => `<span class="dk" style="border-left-color:${ROL_RENK[r]}">${ROL_KISA[r]}: ${f.rol[r].dk == null ? "?" : f.rol[r].dk} dk${f.rol[r].katipDk ? " (Katip)" : ""}${f.rol[r].tam ? ` + ${f.rol[r].tam} tam zamanlı` : ""}</span>`).join("")}</div>
          ${!f.okundu && !f.crm ? `<div class="not uy">Bu sicil okunan Katip sayfalarında ve CRM listesinde yok: çalışan sayısı ve tehlike sınıfı bilinmiyor. "Katip'te bul"a basın ya da menüdeki 5. satırla Katip'i okuyun.</div>` : ""}
          ${["igu", "ih", "dsp"].map(r => rolKutu(f, r, ad)).join("")}</div>`).join("") || '<div class="not">Liste boş.</div>'}`;
      if (planMesaj[0]) planDurum(planMesaj[0], planMesaj[1]);
      izCiz();
      const on = (k, f) => { const e = $(k); if (e) e.onclick = f; };
      const ekleF = l => { let n = 0; for (const s of l) if (!planF.includes(s)) { planF.push(s); n++; } planKaydet(); return n; };
      on("psekle", () => { const l = sicilleriAyikla($("psicil").value); if (!l.length) return planDurum("Sicil numarası bulunamadı.", true);
        const n = ekleF(l); planDurum(`${n} sicil eklendi${l.length - n ? `, ${l.length - n} tanesi zaten listedeydi` : ""}.`); planCiz();
        const eksik = l.filter(s => { const f = firmaBilgi(s); return !f.firma || f.calisan == null || !f.tehlike; });
        // Tek sicil eklenince panel son sayfayı kendisi okur; birden çok sicilde şimdilik yalnız ünvan aranır (toplu okuma İlker onaylayınca).
        if (eksik.length === 1) kartBul(eksik[0]); else firmalariBul(eksik); });
      on("pcrm", () => { const n = ekleF(veri.atama.map(x => x.sicil).filter(Boolean)); planDurum(`CRM'deki atanacaklardan ${n} firma eklendi.`); planCiz(); });
      on("pogren", () => { if (!atKayitA) return; let ok = false; try { ok = okKalipDene(atKayitA.adim, true); } catch (e) { okIz = "öğrenilemedi: " + e.message; }
        if (ok) atKayitA.okTamam = true; else planDurum("Öğrenilemedi: " + okIz, true); planCiz(); });
      on("psonkop", async () => { const b = $("psonkop"); try { await navigator.clipboard.writeText(sonBakilan.metin); if (b) b.textContent = "Kopyalandı"; } catch (e) { planDurum(sonBakilan.metin); } });
      on("ptaslaktemiz", () => { pTaslak = []; yaz(A_PTASLAK, pTaslak); planDurum("Taslak listesi temizlendi (yalnız panelde; Katip'e istek gitmedi)."); planCiz(); });
      on("plistesil", () => { planF = planF.filter(s => plan.some(x => x.sicil === s)); planKaydet(); planDurum(planF.length ? "Planda olmayan firmalar listeden çıkarıldı." : "Liste boşaltıldı."); planCiz(); });
      on("pgercek", () => { planOnay = true; planCiz(); });
      on("ponaykapat", () => { planOnay = false; planCiz(); });
      if (planOnay) atBagla();
      on("ptemiz", () => { plan = []; planOnay = false; planKaydet(); planDurum("Plan temizlendi."); planCiz(); });
      on("prapor", async () => {
        try { planDurum("Hazırlanıyor…"); const EX = await exceljsYukle(), wb = new EX.Workbook(), ws = wb.addWorksheet("Atama Planı");
          ws.addRow(["Firma", "Sicil no", "Görev", "Ad soyad", "Süre (dk)", "CRM müşteri adı", "CRM proje no"]); ws.getRow(1).font = { bold: true };
          for (const x of plan) { const at = veri && Array.isArray(veri.atama) ? veri.atama.find(y => y.sicil === x.sicil) : null;
            ws.addRow([x.firma, x.sicil, ROL_KISA[x.rol], x.kisi, x.dk == null ? "" : x.dk, at ? at.musteri : "", at ? at.projeNo : ""]); }
          [50, 30, 8, 28, 10, 40, 14].forEach((w, i) => { ws.getColumn(i + 1).width = w; });
          await ktIndir(`Atama_Plani_${ktGun()}.xlsx`, wb); planDurum(`İndi: ${plan.length} atama.`);
        } catch (e) { planDurum(e.message, true); } });
      el.querySelectorAll("[data-psec]").forEach(s => s.onchange = () => { const b = el.querySelector(`[data-pekle="${s.getAttribute("data-psec")}"]`); if (b) b.disabled = !s.value; });
      el.querySelectorAll("[data-pekle]").forEach(b => b.onclick = () => {
        const [sicil, r] = b.getAttribute("data-pekle").split("|"), s = el.querySelector(`[data-psec="${sicil}|${r}"]`); if (!s || !s.value) return;
        const f = firmaBilgi(sicil); plan = plan.filter(x => !(x.sicil === sicil && x.rol === r));
        plan.push({ sicil, firma: f.firma, rol: r, kisi: s.value, dk: f.rol[r].dk, t: Date.now() }); planKaydet(); planDurum(""); planCiz(); });
      el.querySelectorAll("[data-pkal]").forEach(b => b.onclick = () => { const [sicil, r] = b.getAttribute("data-pkal").split("|");
        plan = plan.filter(x => !(x.sicil === sicil && x.rol === r)); planKaydet(); planCiz(); });
      el.querySelectorAll("[data-pcik]").forEach(b => b.onclick = () => { const s = b.getAttribute("data-pcik");
        const p = plan.filter(x => x.sicil === s).length; planF = planF.filter(x => x !== s); plan = plan.filter(x => x.sicil !== s); planKaydet();
        planDurum(p ? `Firma listeden ve plandan (${p} atama) çıkarıldı.` : "Firma listeden çıkarıldı."); planCiz(); });
      el.querySelectorAll("[data-pbul]").forEach(b => b.onclick = () => kartBul(b.getAttribute("data-pbul")));
      // İlker 16:26: kartta "Uzman bul" / "Hekim bul": yalnız o görevin başvurusu açılıp okunur (akış aynı, yalnız başvuru türü farklı).
      el.querySelectorAll("[data-pbulr]").forEach(b => b.onclick = () => { const [sc, rl] = b.getAttribute("data-pbulr").split("|"); kartBul(sc, rl === "ih" ? "ih" : "igu"); });
      el.querySelectorAll("[data-pgorev]").forEach(b => b.onclick = () => { okGorev = ["ih", "dsp"].includes(b.getAttribute("data-pgorev")) ? b.getAttribute("data-pgorev") : "igu"; yaz(A_OKGOREV, okGorev);
        planDurum(`Bakılacak görev: ${ROL_KISA[okGorev]}. "Katip'te bul" yalnız ${ROL_KISA[okGorev]} başvurusunu açıp okur.${okKalipAl("ozel") ? (okKalipAl("ozel").turetildi ? ` ${ROL_KISA[okGorev]}, ${turAd(okKalipAl("ozel").turetildi)} ile aynı adımlarla okunur; yalnız başvuru türü ${ROL_KISA[okGorev]} olur.` : "") : ` Panel ${ROL_KISA[okGorev]} başvurusunu henüz öğrenmedi: panel açıkken Katip'te bir kez ${ROL_KISA[okGorev]} atama başvurusunu açıp işyeri Bul ve ${okGorev === "ih" ? "hekimin" : okGorev === "dsp" ? "DSP'nin" : "uzmanın"} T.C. Bul ile son sayfaya gelin, kaydetmeden taslağı silin.`}`); planCiz(); });
      el.querySelectorAll("[data-pkop]").forEach(b => b.onclick = async () => { const t = firmaMetni(firmaBilgi(b.getAttribute("data-pkop")));
        try { await navigator.clipboard.writeText(t); b.textContent = "Kopyalandı"; } catch (e) { b.textContent = "Kopyalanamadı"; planDurum(t); }
        setTimeout(() => { b.textContent = "Bilgileri kopyala"; }, 1500); });
    }

    // ---------- Çoklu hizmet sözleşmesi (İlker, 11 Aralık 23:07–23:09; Katip Otomasyonu'ndaki "Çoklu Sözleşme İndir" gibi) ----------
    // Okunan Devam Eden sözleşmeler (işverence onaylanmış) firma firma listelenir; firma adı, sicil no ya da NACE koduyla, birkaç harf
    // yazınca benzerleri alt alta çıkacak şekilde aranır. Seçilenler yeşil kutuda firma altında toplanır, bu tarayıcıda saklı kalır.
    // İnen her dosyanın adı "Firma adı - İGU" (İH, DSP) olur. Katip'ten indirme adımı Katip'in indirme yolu görülene kadar yazılmadı;
    // şimdilik seçili liste Excel'e alınabilir. T.C. okunmaz, saklanmaz.
    const A_SOZ = "katipCrm_v1_sozSecili";
    let sozSec = oku(A_SOZ) || [], sozAra = "", sozGoster = 40, sozMesaj = ["", false];
    const sozKaydet = () => yaz(A_SOZ, sozSec);
    const sozDosyaAdi = (firma, rol) => `${String(firma || "Firma").replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 150)} - ${ROL_KISA[rol] || "Sözleşme"}`;
    function sozFirmalar() {
      const m = new Map();
      for (const x of Object.values(kt.hs || {})) {
        if (x.dur !== "devam" || !x.sicil || !x.kisi) continue;
        let f = m.get(x.sicil);
        if (!f) { const g = ktG.s[x.sicil]; m.set(x.sicil, f = { sicil: x.sicil, firma: (g && g.a) || "", calisan: g && g.c.length ? g.c[g.c.length - 1][1] : null, teh: "", nace: "", l: [] }); }
        if (!f.teh && x.teh) f.teh = x.teh; if (!f.nace && x.nace) f.nace = x.nace;
        const a = pkAnahtar(x); if (!f.l.some(y => y.a === a)) f.l.push({ a, rol: x.rol, kisi: x.kisi, bas: x.bas || "", id: x.id || "" });
      }
      const SIRA = { igu: 0, ih: 1, dsp: 2 };
      const l = [...m.values()]; l.forEach(f => f.l.sort((a, b) => (SIRA[a.rol] ?? 3) - (SIRA[b.rol] ?? 3)));
      return l.sort((a, b) => (a.firma || "~").localeCompare(b.firma || "~", "tr"));
    }
    // Arama: büyük/küçük harf ve Türkçe harf farkı gözetilmez. Yazılan her kelime firma adında, sicil no'da ya da NACE kodunda geçmeli;
    // rakamlar boşluk ve noktasız da eşleşir. Firma adı yazılanla başlayanlar üstte.
    function sozSuz(l, q) {
      const k = norm(q).split(/\s+/).filter(Boolean); if (!k.length) return l;
      const r = l.filter(f => { const t = norm(f.firma), d = (f.sicil + " " + f.nace).replace(/\D/g, " ") + " " + f.nace.replace(/\D/g, "");
        return k.every(w => t.includes(w) || (/\d/.test(w) && (f.sicil.includes(w.replace(/\D/g, "")) || d.includes(w.replace(/\D/g, ""))))); });
      const bas = norm(q); return r.sort((a, b) => (norm(b.firma).startsWith(bas) ? 1 : 0) - (norm(a.firma).startsWith(bas) ? 1 : 0));
    }
    const sozDurum = (m, uy) => { sozMesaj = [m, !!uy]; const d = $("szmesaj"); if (d) { d.textContent = m; d.className = "not" + (uy ? " uy" : ""); } };
    // ---- Seçili sözleşmeleri Katip'ten indirme (İlker, 12 Aralık 09:43) ----
    // Katip'te Devam Eden sekmesinde bir sözleşme satırına basılıp detayı açılınca sözleşme PDF'i kendiliğinden iner. Panel bu indirmeyi
    // bir kez izleyerek öğrenir: İlker tek bir sözleşmenin detayını kendisi açar; panel o sırada sayfanın yaptığı okuma isteğini ve isteğin
    // hangi Sözleşme ID'siyle yapıldığını görür. Sonra seçili her sözleşme için aynı okuma isteğini o sözleşmenin ID'siyle yapar ve PDF'i
    // "Firma adı - İGU.pdf" adıyla indirir. Panel Katip'te hiçbir tuşa basmaz, hiçbir şey kaydetmez. Oturum anahtarı gibi başlıkların değerleri
    // yalnız bu sekmenin belleğinde durur, kaydedilmez; isteğin kalıbında T.C.'ye benzer 11 haneli sayı varsa kalıp da kaydedilmez.
    const A_SZKALIP = "katipCrm_v1_sozIndirKalip";
    const SZK = window.__ktSzKanca || (window.__ktSzKanca = { son: [], satir: null, dinle: null, satirOku: null, kalip: null });
    // İlker 16:24: sayfa yenilenince Katip'in kendi istekleri panel açılmadan biter, "Katip oturumu henüz görülmedi" çıkar.
    // Görülen oturum bilgisi bu sekmenin oturum deposunda (sessionStorage) tutulur: sekme kapanınca silinir, başka sekmeye geçmez,
    // diske/IndexedDB'ye yazılmaz. Yenilemeden sonra panel bunu kullanır; Katip reddederse (401/403) silinir ve eski mesaj döner.
    const OTURUM_K = "katipCrm_v1_oturum";
    SZK.oturumSakla = () => { try { sessionStorage.setItem(OTURUM_K, JSON.stringify({ h: SZK.beH || {}, kok: SZK.beKok || location.origin, t: Date.now() })); } catch (e) { /* */ } };
    SZK.oturumSil = () => { try { sessionStorage.removeItem(OTURUM_K); } catch (e) { /* */ } if (SZK.beDepodan) { SZK.beGoruldu = 0; SZK.beDepodan = false; } };
    if (!SZK.beGoruldu) try { const o = JSON.parse(sessionStorage.getItem(OTURUM_K) || "null");
      if (o && o.h && o.kok === location.origin && Date.now() - (o.t || 0) < 8 * 3600e3) { SZK.beH = o.h; SZK.beKok = o.kok; SZK.beGoruldu = o.t; SZK.beDepodan = true; } } catch (e) { /* */ }
    const SZ_SURE = 180000, GIZLI_BASLIK = /(auth|token|csrf|xsrf|bearer|cookie|session|oturum|key|secret|sign)/i;
    const tcGibi = s => /(^|\D)[1-9]\d{10}(\D|$)/.test(String(s || ""));
    const rxKac = s => String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const abMi = v => Object.prototype.toString.call(v) === "[object ArrayBuffer]";
    async function szVeri(tip, g) {
      try {
        if (g && typeof g !== "string" && !abMi(g) && typeof g.arrayBuffer === "function") g = await g.arrayBuffer();
        if (abMi(g)) {
          const b = new Uint8Array(g, 0, Math.min(5, g.byteLength));
          if (b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46) return { tur: "pdf", veri: g };
          if (!/(json|text)/i.test(tip || "")) return null;
          g = new TextDecoder().decode(g);
        }
        if (typeof g === "string") { const m = g.replace(/\\[rn]/g, "").match(/"(JVBERi0[A-Za-z0-9+/=]{200,})"/); if (m) return { tur: "b64", veri: m[1] }; }
      } catch (e) {}
      return null;
    }
    const szTaze = () => SZK.satir && Date.now() - SZK.satir.t < SZ_SURE;
    const izAyniSite = u => { try { return new URL(u).hostname === location.hostname; } catch (e) { return false; } };
    const izForm = b => { try { if (b && typeof b === "object" && typeof b.entries === "function" && !(typeof b === "string")) return [...b.entries()].map(([k, v]) => [k, typeof v === "string" ? v : "(dosya)"]); } catch (e) {} return null; };
    if (!SZK.kuruldu) {
      SZK.kuruldu = true;
      const kayit = (z, tip, g, durum) => {
        if (SZK.izle && izAyniSite(z.u) && !/\.(js|css|png|jpe?g|gif|svg|woff2?|ttf|ico|map)(\?|$)/i.test(z.u)) {
          const k = Object.assign({}, z, { durum, tip });
          try { k.cevap = typeof g === "string" ? g.slice(0, 1500000) : abMi(g) ? (/(json|text)/i.test(tip || "") ? new TextDecoder().decode(g).slice(0, 1500000) : `(ikili yanıt, ${g.byteLength} bayt)`) : g && g.size != null ? `(ikili yanıt, ${g.size} bayt)` : ""; } catch (e) { k.cevap = ""; }
          if (SZK.izle.l.length < 200) SZK.izle.l.push(k); if (SZK.izleCiz) try { SZK.izleCiz(); } catch (e) {}
        }
        if (!szTaze()) return;
        z.t = Date.now(); SZK.son.push(z); if (SZK.son.length > 25) SZK.son.shift();
        szVeri(tip, g).then(v => { if (v) { z.pdf = v.tur; if (SZK.dinle) SZK.dinle(z, v); } else if (typeof g === "string") z.metin = g.slice(0, 200000);
          else if (abMi(g) && /(json|text)/i.test(tip || "")) try { z.metin = new TextDecoder().decode(g).slice(0, 200000); } catch (e) {} });
      };
      const XP = XMLHttpRequest.prototype; SZK.xo = XP.open; SZK.xs = XP.send; SZK.xh = XP.setRequestHeader;
      XP.open = function (m, u) { try { this.__ksz = { y: "xhr", m: String(m || "GET").toUpperCase(), u: new URL(String(u), location.href).href, h: {} }; } catch (e) {} return SZK.xo.apply(this, arguments); };
      XP.setRequestHeader = function (k, v) { try { if (this.__ksz) this.__ksz.h[k] = String(v); } catch (e) {} return SZK.xh.apply(this, arguments); };
      XP.send = function (b) {
        try { const z = this.__ksz; if (z && /\/be\//.test(z.u) && izAyniSite(z.u)) { SZK.beH = Object.assign({}, z.h); SZK.beKok = new URL(z.u).origin; SZK.beGoruldu = Date.now(); SZK.beDepodan = false; if (SZK.oturumSakla) SZK.oturumSakla();
          const gb = typeof b === "string" ? b : null; this.addEventListener("load", () => { try { if (SZK.beOgren) SZK.beOgren(z.u, gb, this.responseType === "" || this.responseType === "text" ? this.responseText : this.responseType === "json" ? JSON.stringify(this.response) : null); } catch (e) {} }); } } catch (e) {}
        try { const z = this.__ksz; if (z && (szTaze() || SZK.izle)) { z.b = typeof b === "string" ? b : b == null ? null : undefined; z.form = izForm(b);
          this.addEventListener("load", () => { try { const rt = this.responseType;
            kayit(z, this.getResponseHeader("content-type") || "", rt === "" || rt === "text" ? this.responseText : rt === "json" ? JSON.stringify(this.response) : this.response, this.status); } catch (e) {} }); } } catch (e) {}
        return SZK.xs.apply(this, arguments);
      };
      if (window.fetch) {
        SZK.fo = window.fetch;
        window.fetch = function (girdi, ayar) {
          // Katip gövdeyi Request nesnesi içinde gönderirse gövde, istek yola çıkmadan bir kopyadan okunur (yoksa silme gibi istekler öğrenilemez).
          let gbKopya = null; try { if (girdi && typeof girdi === "object" && typeof girdi.clone === "function" && !(ayar && ayar.body != null) && /\/be\//.test(String(girdi.url || ""))) gbKopya = girdi.clone().text().catch(() => null); } catch (e) { gbKopya = null; }
          const p = SZK.fo.apply(this, arguments);
          try { const istek0 = typeof girdi === "string" || (typeof URL !== "undefined" && girdi instanceof URL) ? null : girdi, u0 = new URL(String(istek0 ? istek0.url : girdi), location.href).href;
            if (/\/be\//.test(u0) && izAyniSite(u0)) { const h0 = {}; try { new Headers((ayar && ayar.headers) || (istek0 && istek0.headers) || {}).forEach((v, k) => { h0[k] = v; }); } catch (e) {}
              SZK.beH = h0; SZK.beKok = new URL(u0).origin; SZK.beGoruldu = Date.now(); SZK.beDepodan = false; if (SZK.oturumSakla) SZK.oturumSakla(); const gb0 = ayar && typeof ayar.body === "string" ? ayar.body : null;
              Promise.all([p.then(r => r.clone().text()), gbKopya || Promise.resolve(gb0)]).then(([t, gb]) => { if (SZK.beOgren) SZK.beOgren(u0, typeof gb === "string" ? gb : gb0, t); }).catch(() => {}); } } catch (e) {}
          try { if (szTaze() || SZK.izle) { const istek = typeof girdi === "string" || (typeof URL !== "undefined" && girdi instanceof URL) ? null : girdi;
            const z = { y: "fetch", m: String((ayar && ayar.method) || (istek && istek.method) || "GET").toUpperCase(), u: new URL(String(istek ? istek.url : girdi), location.href).href, h: {},
              b: ayar && typeof ayar.body === "string" ? ayar.body : ayar && ayar.body != null ? undefined : null, form: izForm(ayar && ayar.body) };
            try { new Headers((ayar && ayar.headers) || (istek && istek.headers) || {}).forEach((v, k) => { z.h[k] = v; }); } catch (e) {}
            p.then(r => { const c = r.clone(), tip = c.headers.get("content-type") || ""; (/(json|text)/i.test(tip) ? c.text() : c.arrayBuffer()).then(g => kayit(z, tip, g, r.status)).catch(() => {}); }).catch(() => {}); } } catch (e) {}
          return p;
        };
      }
      const yeniPencere = u => { try { if (u && szTaze() && !/^(blob|data|javascript|about):/i.test(String(u))) { const z = { y: "git", m: "GET", u: new URL(String(u), location.href).href, h: {}, b: null, t: Date.now() };
        SZK.son.push(z); if (SZK.son.length > 25) SZK.son.shift(); if (SZK.dinle) SZK.dinle(z, null); } } catch (e) {} };
      const wo = window.open; window.open = function (u) { yeniPencere(u); return wo.apply(this, arguments); };
      // Sayfadaki tıklamalar yalnız izlenir: hizmet sözleşmesi tablosunda basılan satırın Sözleşme ID'si hatırlanır (3 dakika).
      document.addEventListener("click", e => { try {
        if (!document.getElementById("katip-crm-katip-host") || !SZK.satirOku) return;
        const t = e.target; if (!t || !t.closest || t.closest("#katip-crm-katip-host")) return;
        const tr = t.closest("tr"), x = tr && SZK.satirOku(tr); if (x) SZK.satir = { x, t: Date.now() };
        const a = t.closest("a[href]"); if (a && (a.hasAttribute("download") || /(pdf|indir|download|dosya|belge|goruntule|görüntüle)/i.test(a.getAttribute("href") || ""))) yeniPencere(a.href);
      } catch (e) {} }, true);
    }
    SZK.satirOku = tr => {
      const tablo = tr.closest("table"); if (!tablo || host.contains(tablo) || tr.querySelector("th")) return null;
      const B = basliklar(tablo); if (ktTabloTuru(B) !== "hizmet") return null;
      const l = pkSozlesmeler(B, [[...tr.cells].map(td => td.textContent.replace(/\s+/g, " ").trim())]);
      const x = l && l[0]; return x && x.id ? { id: String(x.id), sicil: x.sicil, rol: x.rol } : null;
    };
    const szSinir = d => new RegExp("(^|[^0-9A-Za-z])" + rxKac(d) + "(?=[^0-9A-Za-z]|$)", "g");
    const szIcinde = (s, d) => !!s && szSinir(d).test(s);
    const szYerKoy = (s, d, yer) => s == null ? s : s.replace(szSinir(d), (m, o) => o + yer);
    function szAdim(z, d, yer) {
      const h = {}, hg = {}; for (const [k, v] of Object.entries(z.h || {})) (GIZLI_BASLIK.test(k) ? hg : h)[k] = v;
      return { y: z.y === "xhr" ? "xhr" : "fetch", m: z.m, u: szYerKoy(z.u, d, yer), b: szYerKoy(z.b, d, yer), h, hg };
    }
    const szAnahtar = (metin, d) => { const m = String(metin || "").match(new RegExp('"([A-Za-z0-9_$]{1,60})"\\s*:\\s*"?' + rxKac(d) + '"?\\s*[,}\\]]')); return m ? m[1] : ""; };
    const yolOzeti = u => { try { const x = new URL(u); return (x.pathname + (x.search ? "?" + [...x.searchParams.keys()].join("&") : "")).replace(/\d+/g, "#").slice(0, 120); } catch (e) { return ""; } };
    let szSonOgrenme = "";
    async function szOgren(z, v) {
      const x = SZK.satir && SZK.satir.x; if (!x || !x.id) return;
      if (!v) { try { const r = await (SZK.fo || fetch)(z.u, { credentials: "include" }); v = await szVeri(r.headers.get("content-type") || "", await r.arrayBuffer()); } catch (e) {} if (!v) return; z.pdf = v.tur; }
      if (z.b === undefined && z.m !== "GET") { szSonOgrenme = "govde"; sozDurum("Panel sözleşme PDF'inin indiğini gördü ama Katip'in isteğini tekrarlayamıyor (form verisiyle gönderiliyor). Topluca indirme bu yüzden çalışmaz; bu mesajı Claude'a iletin: " + yolOzeti(z.u), true); return; }
      const id = x.id; let kalip = null;
      if (szIcinde(z.u, id) || szIcinde(z.b, id)) kalip = { adim: [szAdim(z, id, "{ID}")], tur: v.tur };
      else {
        // İki adımlı olabilir: önce sözleşme ID'siyle detay okunur, PDF o detaydaki başka bir numarayla iner.
        const adaylar = [...new Set(((z.u || "") + " " + (z.b || "")).match(/[A-Za-z0-9_-]{4,}/g) || [])].filter(t => /\d/.test(t));
        for (const o of SZK.son.slice().reverse()) {
          if (o === z || !o.metin || o.b === undefined || !(szIcinde(o.u, id) || szIcinde(o.b, id))) continue;
          for (const d of adaylar) { const k = szAnahtar(o.metin, d); if (k) { kalip = { adim: [szAdim(o, id, "{ID}"), Object.assign(szAdim(z, d, "{ARA}"), { anahtar: k })], tur: v.tur }; break; } }
          if (kalip) break;
        }
      }
      if (!kalip) { szSonOgrenme = "eslesmedi"; sozDurum("Panel sözleşme PDF'inin indiğini gördü ama bunu tablodaki Sözleşme ID'siyle eşleyemedi, bu yüzden topluca indiremiyor. Bu mesajı Claude'a iletin: " + yolOzeti(z.u), true); return; }
      SZK.kalip = kalip; szSonOgrenme = "tamam";
      const sakla = { tur: kalip.tur, adim: kalip.adim.map(a => ({ y: a.y, m: a.m, u: a.u, b: a.b, h: a.h, hAd: Object.keys(a.hg), anahtar: a.anahtar })) };
      yaz(A_SZKALIP, tcGibi(JSON.stringify(sakla)) ? null : sakla);
      sozDurum(`Panel sözleşme indirmeyi öğrendi. ${sozSec.length ? `Şimdi "Seçili sözleşmeleri indir"e basabilirsiniz (${sozSec.length} sözleşme).` : "Sözleşmeleri seçip \"Seçili sözleşmeleri indir\"e basabilirsiniz."}`);
    }
    SZK.dinle = (z, v) => { if (szIdKural) return; szOgren(z, v).catch(() => {}); };
    async function szIstek(a, yer, deger) {
      const r = s => s == null ? s : s.split(yer).join(deger);
      const u = r(a.u), b = a.m === "GET" ? null : r(a.b), h = Object.assign({}, a.h || {}, a.hg || {});
      if (a.y === "xhr") return await new Promise((ok, no) => {
        const x = new XMLHttpRequest(); SZK.xo.call(x, a.m, u, true); x.withCredentials = true; x.responseType = "arraybuffer"; x.timeout = 60000;
        for (const [k, v] of Object.entries(h)) try { SZK.xh.call(x, k, v); } catch (e) {}
        x.onload = () => ok({ durum: x.status, tip: x.getResponseHeader("content-type") || "", govde: x.response });
        x.onerror = () => no(new Error("bağlantı hatası")); x.ontimeout = () => no(new Error("60 saniyede yanıt gelmedi"));
        SZK.xs.call(x, b);
      });
      const yanit = await (SZK.fo || fetch)(u, { method: a.m, body: b == null ? undefined : b, headers: h, credentials: "include" });
      return { durum: yanit.status, tip: yanit.headers.get("content-type") || "", govde: await yanit.arrayBuffer() };
    }
    async function szPdfAl(k, id) {
      let yer = "{ID}", deger = String(id), y;
      for (let i = 0; i < k.adim.length; i++) {
        const a = k.adim[i]; y = await szIstek(a, yer, deger);
        if (y.durum === 401 || y.durum === 403) throw new Error("Katip izin vermedi (oturum bilgisi yenilenmeli)");
        if (y.durum >= 400) throw new Error("Katip yanıtı " + y.durum);
        if (i + 1 < k.adim.length) {
          const nx = k.adim[i + 1], t = new TextDecoder().decode(y.govde);
          const m = t.match(new RegExp('"' + rxKac(nx.anahtar) + '"\\s*:\\s*"?([^",}\\]]+)"?'));
          if (!m) throw new Error("sözleşme detayında belge numarası bulunamadı"); yer = "{ARA}"; deger = m[1].trim();
        }
      }
      const v = await szVeri(y.tip, y.govde); if (!v) throw new Error("Katip PDF yerine başka bir yanıt verdi");
      if (v.tur === "pdf") return new Uint8Array(v.veri);
      const s = atob(v.veri), out = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i); return out;
    }
    const SZ_OGRET = "İndirmeden önce paneli bir kez öğretin: Katip'te Devam Eden sekmesinde herhangi bir sözleşme satırına basıp detayını açın, PDF kendiliğinden insin. Panel bunu görünce \"öğrendi\" yazar; sonra bu tuşa tekrar basın.";
    let szCalisiyor = false, szDur = false;
    // ---- Katip'in kendi sözleşme indirme yolu (İlker'in elle indirmesinden, 12 Aralık 10:16) ----
    // Detay açılınca sayfa önce /be/report/exportdetail ile raporu oluşturur (gövdede sözleşmenin Katip kimliği), sonra
    // /be/report/downloadpdf?filePath=<dosya> ile PDF'i alır. Panel hangi liste alanının bu kimlik olduğunu İlker bir detay açınca öğrenir
    // (tablodaki Sözleşme ID'si mi, Katip listesinin bir alanı mı). Yalnız okur; Katip'te hiçbir şeyi değiştirmez.
    const A_SZIDKURAL = "katipCrm_v1_sozIdAlani";
    let szIdKural = oku(A_SZIDKURAL) || null;
    const szListeSatirlari = () => (SZK.ggListe || []).slice().reverse().flatMap(l => l.l);
    const szUyar = (rec, r) => { const d = Object.values(r || {}).filter(v => v != null && typeof v !== "object").map(String), m = norm(d.join(" "));
      return (rec.id && d.includes(String(rec.id))) || (rec.sicil && d.some(v => v.replace(/\D/g, "") === rec.sicil) && rec.kisi && m.includes(norm(rec.kisi))); };
    function szIdOgren(E) {
      if (szIdKural) return; E = String(E);
      const x0 = szTaze() && SZK.satir.x, x = x0 && ((x0.id && Object.values(kt.hs || {}).find(r => r.id && String(r.id) === String(x0.id))) || x0);
      if (x && x.id && String(x.id) === E) szIdKural = { alan: "#tabloId", t: Date.now() };
      else {
        const say = {};
        for (const r of szListeSatirlari()) { if (x && !szUyar(x, r)) continue; for (const [f, v] of Object.entries(r)) if (v != null && typeof v !== "object" && String(v) === E) say[f] = (say[f] || 0) + 1; }
        const alan = Object.keys(say).sort((a, b) => say[b] - say[a])[0];
        if (alan) szIdKural = { alan, t: Date.now() };
      }
      if (szIdKural) { yaz(A_SZIDKURAL, szIdKural); szSonOgrenme = "tamam";
        sozDurum(`Panel sözleşme indirmeyi öğrendi. ${sozSec.length ? `Şimdi "Seçili sözleşmeleri indir"e basabilirsiniz (${sozSec.length} sözleşme).` : "Sözleşmeleri seçip \"Seçili sözleşmeleri indir\"e basabilirsiniz."}`); }
    }
    function szKatipId(a) {
      const rec = kt.hs[a]; if (!rec || !szIdKural) return "";
      if (szIdKural.alan === "#tabloId") return rec.id || "";
      const aday = new Set(); for (const r of szListeSatirlari()) if (r[szIdKural.alan] != null && szUyar(rec, r)) aday.add(String(r[szIdKural.alan]));
      return aday.size === 1 ? [...aday][0] : "";
    }
    async function szKatipPdf(id) {
      const y = await beIstek("/be/report/exportdetail", { type: "PDF", reportSource: "HIZMET_SOZLESME_SURECLERI_DETAY", id: /^\d+$/.test(String(id)) ? Number(id) : id });
      if (y.durum === 401 || y.durum === 403) throw new Error("Katip izin vermedi (oturum bilgisi yenilenmeli)");
      const dosya = y.j && y.j.responseStatus === "SUCCESS" && typeof y.j.body === "string" ? y.j.body : "";
      if (!dosya) throw new Error("Katip raporu oluşturmadı" + (y.j && y.j.messages && y.j.messages.length ? ": " + y.j.messages.join(" ") : ""));
      const h = Object.assign({}, SZK.beH || {}); for (const k of Object.keys(h)) if (/^content-(type|length)$/i.test(k)) delete h[k];
      const g = await new Promise((ok, no) => {
        const x = new XMLHttpRequest(); SZK.xo.call(x, "POST", (SZK.beKok || location.origin) + "/be/report/downloadpdf?filePath=" + encodeURIComponent(dosya), true);
        x.withCredentials = true; x.responseType = "arraybuffer"; x.timeout = 60000;
        for (const [k, v] of Object.entries(h)) try { SZK.xh.call(x, k, v); } catch (e) {}
        x.onload = () => x.status >= 400 ? no(new Error("Katip yanıtı " + x.status)) : ok(x.response);
        x.onerror = () => no(new Error("bağlantı hatası")); x.ontimeout = () => no(new Error("60 saniyede yanıt gelmedi"));
        SZK.xs.call(x, null);
      });
      const v = await szVeri("application/pdf", g); if (!v || v.tur !== "pdf") throw new Error("Katip PDF yerine başka bir yanıt verdi");
      return new Uint8Array(v.veri);
    }
    async function szIndir() {
      if (szCalisiyor) return;
      const tum = sozFirmalar(), sec = new Set(sozSec), is = [];
      for (const f of tum) for (const x of f.l) if (sec.has(x.a)) is.push({ firma: f.firma, rol: x.rol, id: x.id, a: x.a });
      if (!is.length) return sozDurum("Seçili sözleşme yok.", true);
      const katipYolu = !!(szIdKural && SZK.beGoruldu);
      if (!katipYolu && !SZK.kalip) { const s = oku(A_SZKALIP); if (s && s.adim) SZK.kalip = { tur: s.tur, adim: s.adim.map(a => Object.assign({}, a, { hg: {} })) }; }
      const k = SZK.kalip;
      if (!katipYolu && !k) return sozDurum(SZ_OGRET + (szSonOgrenme === "eslesmedi" || szSonOgrenme === "govde" ? "" : " Detayı açtığınız hâlde panel \"öğrendi\" demezse bunu Claude'a söyleyin."), true);
      if (!katipYolu && k.adim.some(a => (a.hAd || []).some(n => !(a.hg || {})[n]))) return sozDurum("Sayfa yenilendiği için Katip oturum bilgisi panelde yok. Devam Eden'de herhangi bir sözleşmenin detayını bir kez açın (PDF insin), sonra bu tuşa tekrar basın.", true);
      szCalisiyor = true; szDur = false; const kullanilan = new Set(), sonuc = []; let ok = 0;
      try {
        for (let i = 0; i < is.length && !szDur; i++) {
          const x = is[i]; let ad = sozDosyaAdi(x.firma, x.rol), n = 2; while (kullanilan.has(ad)) ad = `${sozDosyaAdi(x.firma, x.rol)} (${n++})`; kullanilan.add(ad);
          sozDurum(`İniyor ${i + 1} / ${is.length}: ${ad}.pdf`);
          try {
            let pdf;
            if (katipYolu) { const kid = szKatipId(x.a); if (!kid) throw new Error("Katip listesinde eşlenemedi; Devam Eden sekmesini panel açıkken yeniden okutun"); pdf = await szKatipPdf(kid); }
            else { if (!x.id) throw new Error("Sözleşme ID'si okunmadı"); pdf = await szPdfAl(k, x.id); }
            const url = URL.createObjectURL(new Blob([pdf], { type: "application/pdf" })), el = document.createElement("a");
            el.href = url; el.download = ad + ".pdf"; kok.appendChild(el); el.click(); el.remove(); setTimeout(() => URL.revokeObjectURL(url), 10000);
            ok++; sonuc.push({ ad, ok: true });
          } catch (e) {
            sonuc.push({ ad, ok: false, n: String((e && e.message) || e) });
            if (!ok) { sozDurum(`İlk sözleşme inmedi (${ad}: ${(e && e.message) || e}). Durdum; diğerlerini denemedim. Devam Eden'de bir sözleşmenin detayını yeniden açıp panele tekrar öğretin, sonra tekrar basın.`, true); return; }
          }
          await new Promise(r => setTimeout(r, 1200));
        }
        const hata = sonuc.filter(r => !r.ok);
        sozDurum(`${ok} sözleşme indi${szDur ? ` (durduruldu, ${is.length - sonuc.length} sözleşmeye geçilmedi)` : ""}.` + (hata.length ? ` İnmeyen ${hata.length}: ${hata.map(r => `${r.ad} (${r.n})`).join("; ")}.` : ""), !!hata.length || szDur);
      } finally { szCalisiyor = false; const d = $("szdur"); if (d) d.style.display = "none"; }
    }
    // ---- Katip'te bir işlemin nasıl yapıldığını izleme (İlker, 12 Aralık 10:04: "dinleme ajanında nasıl atamanın yapıldığını görür,
    // ekran fotoğrafı göndermeme gerek olmaz") ----
    // İlker "İzlemeyi başlat"a basar, Katip'in kendi ekranından bir atamayı ya da bir sözleşme güncellemesini elle yapar, "İzlemeyi bitir"e basar.
    // Panel bu sırada yalnız izler: sayfanın Katip'e yaptığı istekleri kaydeder, hiçbir tuşa basmaz, hiçbir istek yapmaz. Özet Claude'a iletilmek
    // içindir: alan adları ve değerlerin türü görünür; T.C., kişi adları, sicil ve sözleşme numaraları adlarıyla gizlenir. Kayıt yalnız bu sekmenin
    // belleğindedir, saklanmaz. Katip Otomasyon eklentisinin yaptığı işlemler sayfaya görünmez; işlem Katip'in kendi ekranından yapılmalı.
    const tcGecerli = d => { if (!/^[1-9]\d{10}$/.test(d)) return false; const n = [...d].map(Number);
      const o = (n[0] + n[2] + n[4] + n[6] + n[8]) * 7 - (n[1] + n[3] + n[5] + n[7]); return ((o % 10) + 10) % 10 === n[9] && n.slice(0, 10).reduce((a, b) => a + b, 0) % 10 === n[10]; };
    function izReferans() {
      const r = { sicil: new Set(), id: new Set(), ad: new Set() };
      for (const x of Object.values(kt.hs || {})) { if (x.sicil) r.sicil.add(x.sicil); if (x.id) r.id.add(String(x.id)); if (x.kisi) r.ad.add(norm(x.kisi)); }
      for (const x of Object.values(kt.ps || {})) if (x.kisi) r.ad.add(norm(x.kisi));
      for (const x of Object.values(kt.oz || {})) if (x.ad) r.ad.add(norm(x.ad));
      for (const x of plan || []) { if (x.sicil) r.sicil.add(x.sicil); if (x.kisi) r.ad.add(norm(x.kisi)); }
      for (const s of planF || []) r.sicil.add(s);
      return r;
    }
    function izDeger(v, R, anahtar) {
      if (v === null || typeof v === "boolean") return String(v);
      if (typeof v === "number") { const d = String(v); return tcGecerli(d) ? "‹T.C.›" : R.id.has(d) ? "‹Sözleşme ID›" : Math.abs(v) < 100000 ? d : `‹sayı ${d.replace("-", "").length} hane›`; }
      const t = String(v).trim(), d = t.replace(/\D/g, "");
      if (!t) return '""';
      if (/^\d+$/.test(t)) return tcGecerli(t) ? "‹T.C.›" : R.sicil.has(t) || t.length === 26 ? "‹sicil›" : R.id.has(t) ? "‹Sözleşme ID›" : t.length <= 5 ? `"${t}"` : `‹rakam ${t.length} hane›`;
      if (/^\d{4}-\d{2}-\d{2}([T ][\d:.]+)?(Z|[+-]\d{2}:?\d{2})?$/.test(t)) return `‹tarih ${t.replace(/\d/g, "#")}›`;
      if (/^\d{1,2}[./]\d{1,2}[./]\d{4}$/.test(t)) return `‹tarih ${t.replace(/\d/g, "#")}›`;
      if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(t)) return "‹guid›";
      if (R.ad.has(norm(t))) return "‹kişi adı›";
      if (/^[A-ZÇĞİÖŞÜ0-9_.-]{1,32}$/.test(t) && !/\d{5,}/.test(t)) return `"${t}"`;
      if (anahtar && /(mesaj|message|hata|error)/i.test(anahtar)) return `"${t.replace(/\d/g, "#").slice(0, 120)}"`;
      if (d.length >= 10 && tcGecerli(d.slice(0, 11))) return "‹T.C. içeren metin›";
      return `‹metin ${t.length} harf›`;
    }
    function izYapi(v, R, anahtar, derin) {
      if (derin > 5) return "…";
      if (Array.isArray(v)) return v.length ? `[${izYapi(v[0], R, anahtar, derin + 1)}${v.length > 1 ? `, … (${v.length} öğe)` : ""}]` : "[]";
      if (v && typeof v === "object") return "{" + Object.entries(v).slice(0, 60).map(([k, x]) => `${k}: ${izYapi(x, R, k, derin + 1)}`).join(", ") + "}";
      return izDeger(v, R, anahtar);
    }
    function izMetin(t, R) {
      if (t == null) return "";
      const s = String(t).trim(); if (!s) return "(boş)";
      if (/^[[{]/.test(s)) { try { return izYapi(JSON.parse(s), R, "", 0); } catch (e) {} }
      if (/^[^=&\s]+=[^&]*(&[^=&\s]+=[^&]*)*$/.test(s)) { try { return "form " + izYapi(Object.fromEntries(new URLSearchParams(s)), R, "", 0); } catch (e) {} }
      if (/^\(ikili/.test(s)) return s;
      return `‹metin ${s.length} harf›`;
    }
    function izYol(u, R) {
      try { const x = new URL(u);
        const yol = x.pathname.split("/").map(p => (/^\d+$/.test(p) || /^[0-9a-f-]{20,}$/i.test(p)) ? izDeger(p, R) : p).join("/");
        const q = [...x.searchParams.entries()].map(([k, v]) => `${k}=${izDeger(v, R, k)}`).join("&");
        return yol + (q ? "?" + q : ""); } catch (e) { return "?"; }
    }
    // Büyük yanıtlarda (ör. başvuru sayfası) çalışan sayısı, tehlike sınıfı, süre gibi alanlar özette kesilmesin diye ayrıca listelenir.
    // Etiketler ve değerler izDeger ile maskelenir; T.C., sicil ve kişi adı görünmez.
    const IZ_ALAN = /(calisan|tehlike|sure|dakika|uzman|hekim|doktor|dsp|nace|unvan|sinif)/;
    function izAlanlar(t, R) {
      let j = null; try { j = typeof t === "string" && /^\s*[[{]/.test(t) ? JSON.parse(t) : null; } catch (e) { return ""; } if (!j) return "";
      const l = [], gor = new Set(), ekle = (ad, v) => { if (l.length >= 60 || v == null || typeof v === "object") return; const a = String(ad).trim().slice(0, 60);
        if (!a || R.ad.has(norm(a)) || /\d{5,}/.test(a)) return; const s = `${a} = ${izDeger(v, R, a)}`; if (!gor.has(s)) { gor.add(s); l.push(s); } };
      (function g(x) { if (l.length >= 60) return; if (Array.isArray(x)) return x.forEach(g); if (!x || typeof x !== "object") return;
        const ak = Object.keys(x).find(k => /(charname|label|name|title)$/i.test(k)), dk = Object.keys(x).find(k => /(capturedvalue|charvalue|value)$/i.test(k));
        if (ak && dk && typeof x[ak] === "string" && IZ_ALAN.test(norm(x[ak]))) ekle(x[ak], x[dk]);
        for (const [k, v] of Object.entries(x)) { if (v && typeof v === "object") g(v); else if (IZ_ALAN.test(norm(k))) ekle(k, v); } })(j);
      return l.join(" · ");
    }
    function izOzet() {
      const iz = SZK.izle || SZK.izleSon; if (!iz) return "";
      const R = izReferans(), l = iz.l.filter(z => z.m !== "GET" || /\/(be|api)\//i.test(z.u));
      const satir = [`Katip izleme özeti (panel ${SURUM} · ${DERLEME}, ${l.length} istek, ${iz.l.length - l.length} sayfa okuma isteği gösterilmedi)`];
      l.forEach((z, i) => {
        satir.push(`${i + 1}. ${z.m} ${izYol(z.u, R)} → ${z.durum == null ? "?" : z.durum}`);
        const bas = Object.keys(z.h || {}).filter(k => !/^(accept|content-type|accept-language)$/i.test(k)); if (bas.length) satir.push(`   başlıklar: ${bas.join(", ")}`);
        if (z.form) satir.push(`   gövde (form): ${izYapi(Object.fromEntries(z.form), R, "", 0)}`);
        else if (z.b !== null && z.b !== undefined) satir.push(`   gövde: ${izMetin(z.b, R).slice(0, 12000)}`);
        else if (z.b === undefined && z.m !== "GET") satir.push("   gövde: okunamadı (ikili ya da özel biçim)");
        satir.push(`   yanıt: ${izMetin(z.cevap, R).slice(0, 8000)}`);
        const al2 = izAlanlar(z.cevap, R); if (al2) satir.push(`   alanlar: ${al2}`);
      });
      return satir.join("\n");
    }
    let izMesaj = "";
    function izCiz() {
      const k = $("izkutu"); if (!k) return;
      const iz = SZK.izle, son = SZK.izleSon;
      k.innerHTML = `<div class="fk"><div class="f">Katip'te nasıl yapıldığını panele gösterin</div>
        <div class="not">Ekran görüntüsü yerine: "İzlemeyi başlat"a basın, sonra Katip'in kendi ekranından bir atamayı ya da bir sözleşme güncellemesini elle yapıp kaydedin, en sonda "İzlemeyi bitir"e basın. Panel bu sırada yalnız izler, hiçbir tuşa basmaz. Özette alan adları görünür; T.C., kişi adları, sicil ve sözleşme numaraları gizlenir. "Özeti kopyala" ile Claude'a iletin. Katip Otomasyon eklentisiyle yapılan işlem görünmez, Katip'in kendi ekranını kullanın. Sayfa yenilenirse izleme kesilir: yer imine yeniden basıp tekrar başlatın.</div>
        ${iz ? `<div class="r ok"><b>İzleniyor:</b> ${iz.l.length} istek kaydedildi.</div><button class="d ana" data-k="izbit">İzlemeyi bitir</button>`
          : `<button class="d" data-k="izbas">İzlemeyi başlat</button>${son ? ` <button class="d ana" data-k="izkop">Özeti kopyala (${son.l.length} istek)</button>` : ""}`}
        ${izMesaj ? `<div class="not">${esc(izMesaj)}</div>` : ""}
        ${!iz && son ? `<pre class="not" style="white-space:pre-wrap;max-height:220px;overflow:auto;font-size:11px">${esc(izOzet())}</pre>` : ""}</div>`;
      const on = (x, f) => { const e = $(x); if (e) e.onclick = f; };
      on("izbas", () => { SZK.izle = { bas: Date.now(), l: [] }; SZK.izleSon = null; izMesaj = "İzleme açık. Şimdi Katip'te işlemi elle yapın."; izCiz(); });
      on("izbit", () => { SZK.izleSon = SZK.izle; SZK.izle = null; izMesaj = SZK.izleSon.l.length ? "İzleme bitti. Özeti kopyalayıp Claude'a iletin." : "İzleme bitti ama Katip'e giden istek görülmedi. İşlemi Katip'in kendi ekranından yaptınız mı?"; izCiz(); });
      on("izkop", async () => { const t = izOzet(); try { await navigator.clipboard.writeText(t); izMesaj = "Özet kopyalandı; Claude'a yapıştırın."; } catch (e) { izMesaj = "Kopyalanamadı; aşağıdaki özeti seçip kopyalayın."; } izCiz(); });
    }
    SZK.izleCiz = () => { if (SZK.izle && $("izkutu")) { const r = $("izkutu").querySelector(".r.ok"); if (r) r.innerHTML = `<b>İzleniyor:</b> ${SZK.izle.l.length} istek kaydedildi.`; } };
    // ---- Toplu sözleşme güncelleme (İlker, 12 Aralık 10:09–10:11) ----
    // Katip'te Güncellenmesi Gereken sekmesinde satır işaretlenip üstteki "asgari süreye güncelle" tuşuna basılınca Katip yeni süreyi kendisi
    // hesaplayıp yazar (guncellenmesi-gereken-sozlesmeleri-guncelle; gövdede işaretlenen satırların anahtarları). Panel aynı isteği, İlker
    // listeyi görüp "Güncellemeleri gerçekleştir"e bastıktan sonra satır satır gönderir; her satırın sonucunu yazar, hata olursa durup sorar.
    // Satırın anahtarı Katip'in kendi liste yanıtından okunur. Liste yanıtları yalnız bu sekmenin belleğinde tutulur (T.C. ve ad içerir).
    const A_GGKURAL = "katipCrm_v1_ggAnahtarAlani";
    const GG_YOL = "/be/bsn-inter-instance/hizmet-sozlesmesi-surec/guncellenmesi-gereken-sozlesmeleri-guncelle";
    let ggKural = oku(A_GGKURAL) || null;
    const ggListe = SZK.ggListe || (SZK.ggListe = []);
    let ggSec = [], ggMesaj = ["", false], ggCalisiyor = false, ggDur = false, ggKalan = [];
    const ggSonuc = SZK.ggSonuc || (SZK.ggSonuc = {});
    const ggDurum = (m, uy) => { ggMesaj = [m, !!uy]; const d = $("ggmesaj"); if (d) { d.textContent = m; d.className = "not" + (uy ? " uy" : ""); } };
    function satirDizisi(j) {
      if (!j || typeof j !== "object") return null;
      const b = j.body !== undefined ? j.body : j;
      if (b && Array.isArray(b.tableData)) return b.tableData;
      if (Array.isArray(b) && b.length && b[0] && typeof b[0] === "object") return b;
      if (b && typeof b === "object") for (const v of Object.values(b)) if (Array.isArray(v) && v.length && v[0] && typeof v[0] === "object" && Object.keys(v[0]).length > 3) return v;
      return null;
    }
    const ggDegerler = r => Object.values(r || {}).filter(v => v != null && typeof v !== "object").map(String);
    function ggEsle() {
      if (!ggKural) return 0; let n = 0;
      for (const x of Object.values(kt.gg || {})) {
        let k = "";
        if (ggKural.alan === "#tabloId") k = x.id || "";
        else {
          const aday = new Set();
          for (let i = ggListe.length - 1; i >= 0; i--) for (const r of ggListe[i].l) {
            if (r[ggKural.alan] == null) continue;
            const d = ggDegerler(r), metin = norm(d.join(" "));
            const idUyar = x.id && d.includes(String(x.id));
            const kisiUyar = x.sicil && d.some(v => v.replace(/\D/g, "") === x.sicil) && x.kisi && metin.includes(norm(x.kisi));
            if (idUyar || kisiUyar) aday.add(String(r[ggKural.alan]));
          }
          if (aday.size === 1) k = [...aday][0];
        }
        if (k && k !== x.key) { x.key = k; n++; }
      }
      if (n) yaz(A_KT, kt);
      return n;
    }
    function ggOgren(keys) {
      const say = {};
      for (const l of ggListe) for (const r of l.l) for (const [f, v] of Object.entries(r)) if (v != null && typeof v !== "object" && keys.includes(String(v))) (say[f] = say[f] || new Set()).add(String(v));
      const alan = Object.keys(say).find(f => say[f].size === new Set(keys).size);
      if (alan) ggKural = { alan, t: Date.now() };
      else if (Object.values(kt.gg || {}).some(x => x.id && keys.includes(String(x.id)))) ggKural = { alan: "#tabloId", t: Date.now() };
      if (!ggKural) { ggDurum("Katip'te elle yapılan güncelleme görüldü ama anahtar, okunan listede bulunamadı. Panel açıkken Güncellenmesi Gereken sekmesini 5. satırla okutup bir satırı yeniden elle güncelleyin.", true); return; }
      yaz(A_GGKURAL, ggKural); ggEsle(); ggDurum("Panel Katip'in güncelleme anahtarını öğrendi. Şimdi satırları seçip listeyi kontrol edebilirsiniz.");
      if (acikIs === "gunc") ggCiz();
    }
    // ---------- Çoklu atama (İlker, 12 Aralık 07:12–07:23) ----------
    // Panel, İlker'in panel açıkken Katip'te elle yaptığı bir atamanın adımlarını (submit → updateFlowInstance → hasRole …) bellekte kaydeder
    // ve aynı adımları plandaki her atama için sırayla tekrarlar. Kimlik numaraları (başvuru, sayfa, işlem, işyeri, kişi) her yanıttan yeniden
    // okunur; kayıttaki T.C., sicil ve süre yer tutucuya çevrilir, T.C. hiçbir yere kaydedilmez. Katip'e hiçbir şey İlker "Atamaları
    // gerçekleştir"e basmadan gitmez. Başarı yalnız "İşleminiz başarıyla gerçekleştirilmiştir" mesajıyla sayılır; diğer her yanıt hatadır,
    // panel durur. Hata sonrası Katip'te kalan taslak başvurular "yarım kalan" olarak listelenir, panel iptal etmez. DSP aynı akış (İlker, 07:24). Kamu işyeri de aynı akış, işyeri "Bul"a 8 haneli DETSİS no girilir (İlker, 07:25–07:30):
    // özel (İGU 103, İH 140, DSP 177) ve kamu (120, 142, 179) adımları ayrı öğrenilir. O işyerinde aynı görevde kayıtlı atama varsa (kişi farklı olsa da) satır uyarıyla gelir, varsayılan atlanır (İlker, 07:24).
    const A_ATKALIP = "katipCrm_v1_atamaKalip", A_ATYARIM = "katipCrm_v1_atamaYarim";
    let atKalip = oku(A_ATKALIP) || {}, atYarim = oku(A_ATYARIM) || [], atKayitA = null, atCalisiyor = false, atDur = false, atKalan = [], atMesajS = ["", false];
    const AT_ACIK = ["igu", "ih", "dsp"], AT_OZEL = ["103", "140", "177"], AT_KAMU = ["120", "142", "179"], AT_ID = k => /id$/i.test(String(k || ""));
    // İlker 14:58: Katip'te atama akışı her sözleşme türünde aynı; yalnız ilk sayfada seçilen sözleşme (süreç numarası) ve kamuda DETSİS no
    // değişir. Bir görevin adımları öğrenilmediyse başka bir görevin öğrenilmiş adımları alınır, yalnız süreç numarası o göreve çevrilir.
    // Sayfa, katılımcı ve işlem numaraları zaten her yanıttan yeniden okunur (harita).
    const atSurec = (rol, tur) => (tur === "kamu" ? AT_KAMU : AT_OZEL)[AT_ACIK.indexOf(rol)];
    function atTuret(k, rol, tur, kaynak) {
      if (!k) return null; const y = JSON.parse(JSON.stringify(k)), s0 = y.adim && y.adim[0];
      if (!s0 || s0.tur !== "submit" || !atAl(s0.rq, ["body", "businessInteraction"])) return null;
      s0.rq.body.businessInteraction.bsnInterId = atSurec(rol, tur); y.bsnInterId = atSurec(rol, tur);
      return Object.assign(y, { rol, turetildi: kaynak });
    }
    // Çoklu atama için: görevin kendi öğrenilmiş ataması, yoksa aynı işyeri türünde başka görevin ataması (süreç numarası çevrilerek).
    const atKalipAl = (rol, sicil) => atKalipTur(rol, atTur(sicil));
    const turAd = t => ROL_KISA[String(t).replace("-kamu", "")] + (/-kamu$/.test(t) ? " (kamu işyeri)" : "");
    function atKalipTur(rol, tur) {
      const e = tur === "kamu" ? "-kamu" : ""; if (atKalip[rol + e]) return atKalip[rol + e];
      for (const r of AT_ACIK) if (r !== rol && atKalip[r + e]) return atTuret(atKalip[r + e], rol, tur, r);
      const d = tur === "kamu" ? "" : "-kamu"; // kamu ile özel arasında yalnız DETSİS / sicil no ve süreç no farklı (İlker 14:58)
      for (const r of [rol, ...AT_ACIK.filter(z => z !== rol)]) if (atKalip[r + d]) return atTuret(atKalip[r + d], rol, tur, r + d);
      return null;
    }
    const atYolTur = yol => /\/bsn-inter\/submit$/.test(yol) ? "submit" : /\/quote\/updateFlowInstance$/.test(yol) ? "upd" : /\/participant\/hasRole$/.test(yol) ? "rol" : "";
    const atMesajlar = j => ggMesajlar(j).filter(m => !/^[\w.]+Exception$/.test(String(m).trim()));
    const atBasari = j => /islem(iniz)? basariyla gerceklestiril/.test(norm(ggMesajlar(j).join(" ")));
    const atMesaj = (m, uy) => { atMesajS = [m, !!uy]; const d = $("atmesaj"); if (d) { d.textContent = m; d.className = "not" + (uy ? " uy" : ""); } };
    function atGez(o, f, yol = [], k = null) { // yaprakları (yol, değer, anahtar) ile gezer
      if (Array.isArray(o)) o.forEach((v, i) => atGez(v, f, yol.concat(i), k));
      else if (o && typeof o === "object") for (const [a, v] of Object.entries(o)) atGez(v, f, yol.concat(a), a);
      else f(yol, o, k);
    }
    const atAl = (o, yol) => { for (const p of yol) { if (o == null || typeof o !== "object") return undefined; o = o[p]; } return o; };
    // Süre alanı: Sözleşme Bilgileri sayfasındaki "sure" karakteristiği (CALISMA_SURESI_DK). Tip alanı: "tip" (SOZLESME_TP).
    function atKarakter(o, re) { const l = []; (function g(x) { if (Array.isArray(x)) return x.forEach(g); if (!x || typeof x !== "object") return;
      if (x.capturedValue && Object.values(x).some(v => typeof v === "string" && re.test(norm(v)))) l.push(x); Object.values(x).forEach(g); })(o); return l; }
    const AT_SURE = /^sure$|calisma_suresi|calisma suresi/, AT_TIP = /^tip$|sozlesme_tp|sozlesme tipi/;
    function atKayit(yol, b, t) {
      const tur = atYolTur(yol); if (!tur) return false;
      if (atCalisiyor) return true;
      let rq = null, rs = null; try { rq = JSON.parse(b); } catch (e) {} try { rs = JSON.parse(t); } catch (e) {}
      if (!rq || !rq.body || !rs) return true;
      try { akisOku(tur, rq, rs); } catch (e) { /* */ }
      if (tur === "rol") try { bulOgren(yol, rq, rs); } catch (e) { /* */ }
      if (tur === "submit") { atKayitA = rq.body.operationType === "ADD" ? { adim: [], t: Date.now(), iz: [] } : null; if (atKayitA) okIz = "başvuru açıldı, adımlar izleniyor"; }
      if (!atKayitA) return true;
      const A = atKayitA.adim, izE = m => { if (atKayitA.iz.length < 40) atKayitA.iz.push(m); };
      if (tur === "rol") { // aynı katılımcı için "Bul" yeniden basıldıysa son hali geçerli
        const i = A.findIndex((a, j) => a.tur === "rol" && a.rq.body.bsnInterPrtcptId === rq.body.bsnInterPrtcptId && !A.slice(j + 1).some(x => x.tur !== "rol"));
        if (i >= 0) A.splice(i, 1);
        A.push({ tur, yol, rq, rs }); izE(atTur(rq.body.rowId) ? "işyeri Bul" : tcDogru(String(rq.body.rowId)) ? "T.C. Bul" : "Bul"); return true; }
      const son = tur === "upd" && atKarakter(rq, AT_SURE).length > 0;
      // Gerçek Katip (12 Aralık 14:04): son sayfaya giden İleri isteği de süre alanını taşıyabiliyor ya da yanıt SUCCESS dışında bir durumla
      // gelebiliyor; o yüzden yanıtında çalışan sayısı / süreler görünen İleri her durumda kaydedilir ve okuma adımı ondan öğrenilir.
      const veri = tur === "upd" && sayfaVeriVar(rs.body);
      const kod = tur === "upd" ? String(atAl(rq, ["body", "operation", "businessInteractionPageOperationShortCode"]) || "") : "";
      if (tur !== "submit" && !son && !veri && !(rs.responseStatus === "SUCCESS")) { izE(`İleri (Katip kabul etmedi: ${rs.responseStatus || "?"})`); return true; } // geçersiz İleri: kaydedilmez
      A.push({ tur, yol, rq, rs });
      izE(tur === "submit" ? "başvuru" : `İleri${kod && kod !== "NEXT" ? " (" + kod + ")" : ""}${veri ? " → çalışan/süre görüldü" : ""}`);
      if (tur === "upd" && !atKayitA.okTamam) try { if (okKalipDene(A)) atKayitA.okTamam = true; } catch (e) { okIz = "öğrenilemedi: " + e.message; }
      if (A.length > 30) atKayitA = null;
      else if (son) { try { atKalipKaydet(A); atKayitA = null; } catch (e) { if (atBasari(rs)) { atMesaj("Elle yapılan atamanın adımları öğrenilemedi: " + e.message, true); atKayitA = null; } /* süre alanı boş bir İleri: okuma için izlemeye devam */ } }
      if (acikIs === "plan" && !okKalipVar("ozel", okGorev)) try { planCiz(); } catch (e) { /* */ }
      return true;
    }
    function atKalipKaydet(A) {
      const roller = A.filter(a => a.tur === "rol"), sic = roller.find(a => atTur(a.rq.body.rowId)), kis = roller.find(a => tcDogru(String(a.rq.body.rowId)));
      if (A[0].tur !== "submit" || !sic || !kis) throw new Error("işyeri ya da kişi adımı görülmedi");
      const sicil = String(sic.rq.body.rowId), tc = String(kis.rq.body.rowId);
      // Görev: kişi katılımcısının sayfadaki adı ("Görevlendirilecek İş Güvenliği Uzmanı" / "… İşyeri Hekimi").
      let ad = ""; atGez(A.map(a => [a.rq, a.rs]), (y, v, k) => { if (!ad && k === "bsnInterPrtcptId" && v === kis.rq.body.bsnInterPrtcptId) { const ust = atAl(A.map(a => [a.rq, a.rs]), y.slice(0, -1)); if (ust && typeof ust.name === "string") ad = ust.name; } });
      const n = norm(ad), rol = /hekim/.test(n) ? "ih" : /guvenligi uzman/.test(n) ? "igu" : /saglik personel/.test(n) ? "dsp" : "";
      if (!rol) throw new Error("atamanın görevi (İGU/İH) anlaşılamadı");
      if (!AT_ACIK.includes(rol)) throw new Error(`${ROL_KISA[rol]} ataması panelde şimdilik kapalı`);
      const bid = String(atAl(A[0].rq, ["body", "businessInteraction", "bsnInterId"]) || "");
      const kamu = atTur(sicil) === "kamu";
      if (!(kamu ? AT_KAMU : AT_OZEL).includes(bid)) throw new Error(`süreç numarası ${bid} beklenen ${kamu ? "kamu (DETSİS)" : "özel (SGK sicil)"} işyeri süreçlerinden değil`);
      const sonAdim = A[A.length - 1], tip = atKarakter(sonAdim.rq, AT_TIP)[0];
      if (tip) { const v = atAl(tip, ["capturedValue", "capturedValueList", 0, "val"]), l = Object.values(tip).find(Array.isArray) || [];
        const sec = l.find(x => x && typeof x === "object" && Object.values(x).map(String).includes(String(v)));
        if (sec && !/kismi/.test(norm(JSON.stringify(sec)))) throw new Error("örnek atama kısmi süreli değil; panel yalnız kısmi süreli atamayı öğrenir"); }
      const yer = v => { if (typeof v === "string") { if (v === tc) return "§TC§"; if (v === sicil) return "§SC§"; if (tcDogru(v)) return "§TC?§"; }
        if (typeof v === "number") { if (String(v) === tc) return "§TCN§"; if (tcDogru(String(v))) return "§TC?§"; } return v; };
      const temiz = o => Array.isArray(o) ? o.map(temiz) : o && typeof o === "object" ? Object.fromEntries(Object.entries(o).map(([k, v]) => [k, temiz(v)])) : yer(o);
      const adim = A.map(a => ({ tur: a.tur, yol: a.yol, rq: temiz(a.rq), rs: temiz(a.rs) }));
      let sureEski = null;
      for (const a of adim) if (a.tur === "upd") for (const c of atKarakter(a.rq, AT_SURE)) for (const cv of (c.capturedValue && c.capturedValue.capturedValueList) || []) { sureEski = cv.val; cv.val = "§SURE§"; }
      if (sureEski == null) throw new Error("süre alanı bulunamadı");
      const k = { adim, t: Date.now(), bsnInterId: atAl(A[0].rq, ["body", "businessInteraction", "bsnInterId"]), n: A.length };
      const anah = atAnah(rol, sicil); atKalip[anah] = k; yaz(A_ATKALIP, atKalip);
      atMesaj(`Panel ${ROL_KISA[rol]}${kamu ? " (kamu işyeri)" : ""} atamasının adımlarını öğrendi (${A.length} adım). Elle yaptığınız bu başvuru Katip'te panelden bağımsız durur.`);
      if (acikIs === "plan") planCiz();
    }

    // ---------- Panelin kendisi okuması (İlker, 12 Aralık 11:22) ----------
    // İlker her sicil için son sayfaya elle girmek istemiyor: "çoklu atama listesine ... bu sicilleri ekleyeceğim. O girecek sayfalara ...
    // Ondan sonra hatta taslakları da silecek." Panel, İlker'in bir kez elle yaptığı akıştan (atama ekranı → Bul → T.C. → son sayfa) adımları
    // öğrenir; kartta "Katip'ten oku"ya basılınca aynı adımları o sicil için tekrarlar, son sayfadaki çalışan sayısı, tehlike sınıfı ve
    // süreleri karta yazar, sonra açtığı taslak başvuruyu siler. Süre girilen ve kaydedilen adıma hiç gelmez; hiçbir başvuruyu onaya göndermez.
    // T.C. için CRM'deki uzman/hekim ya da okunan personel listesinden biri kullanılır; T.C. gösterilmez, saklanmaz, rapora/kopyaya girmez.
    // Taslak silme, İlker panel açıkken Katip'te panelin açtığı bir taslağı bir kez elle silince öğrenilir; öğrenilmediyse ya da silinemezse
    // kartta "taslak silinemedi" yazar. Şimdilik tek sicil (her kartta ayrı tuş); toplu okuma İlker deneyip onaylayınca.
    // İlker 14:49: taslak silinmiyor. Eski kayıt (katipCrm_v1_taslakSil) Katip'te taslağı silmeyen bir isteği öğrenmiş olabilir; kullanılmaz,
    // silme yeniden öğrenilir. Panelin açtığı her taslak "panelTaslak" listesinde kalır, İlker Katip'te silindiğini görüp listeyi temizleyene dek.
    const A_OKKALIP = "katipCrm_v1_okumaKalip", A_SILKALIP = "katipCrm_v1_taslakSil2", A_PTASLAK = "katipCrm_v1_panelTaslak";
    // İlker'in izleme özeti (16:05): Katip'te taslak silme isteği POST /be/surec/surec-sil, gövde {businessInteractionInstanceId, durum: 5005},
    // yanıt SUCCESS. Bu istek artık biliniyor; öğretme gerekmez. Daha önce öğrenilmiş başka bir istek kullanılmaz; yalnız surec-sil kullanılır.
    const SIL_SABIT = { yol: "/be/surec/surec-sil", govde: { businessInteractionInstanceId: "§IDN§", durum: 5005 }, t: 0, ad: "/be/surec/surec-sil", guc: 2, sabit: true };
    let okKalip = oku(A_OKKALIP) || {}, silKalip = (s => s && /surec-sil/i.test(String(s.yol || "")) ? s : SIL_SABIT)(oku(A_SILKALIP)), okCalisiyor = false, okIz = "", pTaslak = oku(A_PTASLAK) || [];
    // Bakılacak görev (İlker, 12 Aralık 14:46): "İH'ye bak / İGU'ya bak" seçimi; panel yalnız seçilen görevin başvurusunu açar (20 sicilde süre
    // iki katına çıkmasın). Öğrenilen adımlar görev başına ayrı tutulur: "ozel|igu", "ozel|ih", "kamu|igu"… Eski tek kayıt kendi görevine taşınır.
    const A_OKGOREV = "katipCrm_v1_okumaGorev"; let okGorev = ["ih", "dsp"].includes(oku(A_OKGOREV)) ? oku(A_OKGOREV) : "igu";
    // İlker 14:47: İH ve DSP başvurusu İGU ile aynı akış; yalnız başta işyeri–OSGB işyeri hekimi / DSP sözleşmesi seçilir. Her görev bir kez öğretilir.
    for (const t of ["ozel", "kamu"]) if (okKalip[t]) { const r = okKalip[t].rol || "igu"; if (!okKalip[t + "|" + r]) okKalip[t + "|" + r] = okKalip[t]; delete okKalip[t]; }
    const okKalipVar = (t, r) => !!okKalipAl(t, r);
    const okKalipKendi = (t, r) => !!(okKalip[t + "|" + r] || atKalip[r + (t === "kamu" ? "-kamu" : "")]);
    const acikTaslak = new Set([...pTaslak, ...atYarim].map(y => String(y.id))), okMesaj = {}; let silAday = ""; // bu sekmede açıldığı görülen başvuru numaraları (silme adımını tanımak için), yalnız bellekte
    // Kartın okuduğu bilgilerden biri (çalışan sayısı, tehlike sınıfı ya da bir süre) bu yanıtta var mı: sayfaYaz ile aynı ölçüt.
    // Gerçek Katip (izleme özeti 14:16): son sayfa, alan listesi (bsnInterFlowInscPrtcptArgmntInfoList) dolu gelen ilk sayfadır.
    function sayfaVeriVar(b) { b = b || {}; if (sonSayfaListe(b).length) return true; const o = bulOzet(b), ks = sureOzet(b); return o.cal != null || !!o.teh || Object.keys(ks).length > 0; }
    // zorla: İlker son sayfadayken paneldeki "Bu son sayfa: öğren"e bastı (İlker 14:12, gerçek Katip'te son sayfa yanıttan tanınmadı).
    function okKalipDene(A, zorla) {
      const sonA = A[A.length - 1];
      const izS = () => (atKayitA && atKayitA.iz ? atKayitA.iz.join(" › ") : A.length + " adım");
      if (!zorla && !sayfaVeriVar(sonA.rs && sonA.rs.body)) { okIz = `başvuru izleniyor: ${izS()}`; return false; }
      const roller = A.filter(a => a.tur === "rol"), sic = roller.find(a => atTur(a.rq.body.rowId)), kis = roller.find(a => tcDogru(String(a.rq.body.rowId)));
      if (A[0].tur !== "submit" || !sic || !kis) { okIz = `son sayfa görüldü ama ${!sic ? "işyeri Bul" : "T.C. Bul"} adımı kaydedilmedi (${izS()}); panel açıkken atama ekranını baştan açıp tekrar deneyin`; if (acikIs === "plan") planCiz(); return false; }
      const kodlar = A.filter(a => a.tur === "upd").map(a => String(atAl(a.rq, ["body", "operation", "businessInteractionPageOperationShortCode"]) || "NEXT"));
      if (kodlar.some(c => c !== "NEXT")) { okIz = `son sayfa görüldü ama akışta İleri dışında bir tuş var (${kodlar.filter(c => c !== "NEXT").join(", ")}); panel yalnız İleri adımlarını tekrarlar`; return false; }
      const sicil = String(sic.rq.body.rowId), tc = String(kis.rq.body.rowId), tur = atTur(sicil);
      let ad = ""; atGez(A.map(a => [a.rq, a.rs]), (y, v, k) => { if (!ad && k === "bsnInterPrtcptId" && v === kis.rq.body.bsnInterPrtcptId) { const ust = atAl(A.map(a => [a.rq, a.rs]), y.slice(0, -1)); if (ust && typeof ust.name === "string") ad = ust.name; } });
      const n = norm(ad), rol = /hekim/.test(n) ? "ih" : /saglik personel/.test(n) ? "dsp" : "igu";
      const yer = v => { if (typeof v === "string") { if (v === tc) return "§TC§"; if (v === sicil) return "§SC§"; if (tcDogru(v)) return "§TC?§"; }
        if (typeof v === "number") { if (String(v) === tc) return "§TCN§"; if (tcDogru(String(v))) return "§TC?§"; } return v; };
      const temiz = x => Array.isArray(x) ? x.map(temiz) : x && typeof x === "object" ? Object.fromEntries(Object.entries(x).map(([k, v]) => [k, temiz(v)])) : yer(x);
      okKalip[tur + "|" + rol] = { adim: A.map(a => ({ tur: a.tur, yol: a.yol, rq: temiz(a.rq), rs: temiz(a.rs) })), rol, t: Date.now(), n: A.length };
      yaz(A_OKKALIP, okKalip); okIz = "öğrenildi";
      try { if (acikIs === "plan") planCiz(); } catch (e) { /* */ }
      planDurum(`Panel ${tur === "kamu" ? "kamu işyeri (DETSİS) için " : ""}${ROL_KISA[rol]} başvurusunun son sayfasını okumayı öğrendi. "${ROL_KISA[rol]}'ye bak" seçiliyken kartlardaki "Katip'te bul" o sayfaya kendisi gider.`);
      return true;
    }
    // Okuma adımları: önce bu akıştan öğrenilen, yoksa elle yapılmış bir atamanın adımlarının süre girilen adımdan önceki kısmı.
    function okKalipAl(tur, rol) {
      rol = rol || okGorev;
      if (okKalip[tur + "|" + rol]) return Object.assign({}, okKalip[tur + "|" + rol], { rol });
      const k = atKalip[rol + (tur === "kamu" ? "-kamu" : "")]; if (k) return Object.assign({}, k, { rol });
      // Başka görevin öğrenilmiş okuma adımları: yalnız süreç numarası bu göreve çevrilir (İlker 14:58: akış hepsinde aynı).
      for (const r of ["igu", "ih", "dsp"]) if (r !== rol) { const o = okKalip[tur + "|" + r] || atKalip[r + (tur === "kamu" ? "-kamu" : "")]; if (o) return atTuret(o, rol, tur, r); }
      const d = tur === "kamu" ? "ozel" : "kamu";
      for (const r of [rol, ...["igu", "ih", "dsp"].filter(z => z !== rol)]) { const o = okKalip[d + "|" + r] || atKalip[r + (d === "kamu" ? "-kamu" : "")]; if (o) return atTuret(o, rol, tur, r + (d === "kamu" ? "-kamu" : "")); }
      return null;
    }
    // Taslak silme isteği: içinde bu sekmede açılan bir başvurunun numarası geçen, başvuru açma/ilerleme/Bul olmayan, başarılı istek.
    const BASVURU_NO = j => { let id = null; atGez(j, (y, v, a) => { if (id == null && a === "businessInteractionInstanceId" && v != null) id = String(v); }); return id; };
    function silOgren(yol, b, t) {
      let rq = null, rs = null; try { rq = JSON.parse(b); } catch (e) {} try { rs = JSON.parse(t); } catch (e) {}
      const tur = atYolTur(yol);
      if (tur === "submit" && rq && rq.body && rq.body.operationType === "ADD") { const id = rs && BASVURU_NO(rs); if (id) acikTaslak.add(id); return; }
      if (tur === "upd" || tur === "rol" || !rq || !rs || rs.responseStatus !== "SUCCESS") return;
      let id = null; atGez(rq, (y, v) => { if (id == null && v != null && typeof v !== "object" && acikTaslak.has(String(v))) id = String(v); });
      if (id == null) id = BASVURU_NO(rq); // Katip'in başvuru listesinden eski bir taslağın silinmesi de öğretir
      if (id == null) return;
      silAday = String(yol).replace(/^https?:\/\/[^/]+/, "") + (rq.body.operationType ? " (" + rq.body.operationType + ")" : "");
      // Yalnız silme/iptal olduğu açık istekler (yol ya da işlem türü); taslağı görüntülemek gibi okumalar silme sanılmasın.
      const ipucu = yol + " " + String(rq.body.operationType || "") + " " + String(rq.body.action || rq.body.operation || "");
      // Açıkça silme (delete/remove/sil) iptalden (cancel/iptal: Katip'te ekrandan çıkış olabilir, taslak kalır) üstündür; zayıf olan güçlüyü ezmez.
      const guc = /surec-sil/i.test(ipucu) ? 3 : /(delete|remove|discard|(^|[^a-z])sil)/i.test(ipucu) ? 2 : /(cancel|iptal)/i.test(ipucu) ? 1 : 0;
      if (!guc || (silKalip && !silKalip.sabit && (silKalip.guc || 1) > guc) || (silKalip && /surec-sil/i.test(String(silKalip.yol || "")) && guc < 3)) return;
      const govde = JSON.parse(JSON.stringify(rq.body), (k, v) => (v != null && typeof v !== "object" && String(v) === id) ? (typeof v === "number" ? "§IDN§" : "§ID§") : v);
      silKalip = { yol: String(yol).replace(/^https?:\/\/[^/]+/, ""), govde, t: Date.now(), ad: silAday, guc }; yaz(A_SILKALIP, silKalip); acikTaslak.delete(id);
      pTaslak = pTaslak.filter(y => String(y.id) !== id); yaz(A_PTASLAK, pTaslak);
      for (const v of Object.values(fBul)) if (v && v.taslak && String(v.taslak.id) === id) delete v.taslak; yaz(A_FBUL, fBul);
      atYarim = atYarim.filter(y => String(y.id) !== id); yaz(A_ATYARIM, atYarim);
      if (acikIs === "plan") try { planCiz(); } catch (e) { /* */ }
      planDurum(`Panel Katip'te taslak başvuru silmeyi öğrendi (istek: ${silAday}). Bundan sonra "Katip'te bul" açtığı taslağı kendisi siler; ilk denemeden sonra Katip'te taslağın gerçekten gittiğine bakın.`);
    }
    async function taslakSil(id) {
      if (!silKalip) return "Panel taslak silmeyi henüz öğrenmedi; panel açıkken bu taslağı Katip'te bir kez elle silerseniz öğrenir";
      const govde = JSON.parse(JSON.stringify(silKalip.govde), (k, v) => v === "§ID§" ? String(id) : v === "§IDN§" ? Number(id) : v);
      const y = await beIstek(silKalip.yol, govde);
      if (!y.j || y.durum >= 400 || y.j.responseStatus !== "SUCCESS") return `Katip silmeyi kabul etmedi${y.j && atMesajlar(y.j).length ? ": " + atMesajlar(y.j).join(" · ") : ` (${y.durum})`}`;
      return "";
    }
    // T.C.'si okunmuş bir kişi: önce CRM'de bu firmaya yazılan kişi, sonra o görevdeki personel, sonra okunan herhangi biri. Yalnız bellekte.
    function okKisi(sicil, rol) {
      const f = firmaBilgi(sicil), c = (f.rol[rol] || {}).crmKisi;
      if (c && atTcBul(c)) return c;
      let K = []; try { K = ktKisiler().kisiler; } catch (e) {}
      const p = K.find(k => k.rol === rol && atTcBul(k.ad)); if (p) return p.ad;
      for (const k of tcBellek.keys()) return k;
      return null;
    }
    // Karttaki tek düğme (İlker, 12 Aralık 11:41: "Katip'te bul dediğim zaman zaten bunu algılamalı"): son sayfa okunabiliyorsa oraya gider
    // (ünvan da gelir); okuma adımları henüz öğrenilmediyse yalnız ünvanı arar ve kartta öğretme adımlarını yazar. Okunmuş bilgi silinmez.
    async function kartBul(sicil, rolSec) {
      if (okCalisiyor || atCalisiyor || bulCalisiyor) return;
      const tur = atTur(sicil), gr = rolSec || okGorev;
      if (tur && okKalipAl(tur, gr)) return katiptenOku(sicil, gr);
      await firmalariBul([sicil], true);
      okMesaj[sicil] = [`Ünvan arandı. Çalışan sayısı, tehlike sınıfı ve ${ROL_KISA[gr]} ataması için panelin ${ROL_KISA[gr]} başvurusunun son sayfasına gitmeyi bir kez görmesi gerekiyor: panel açıkken Katip'te ${ROL_KISA[gr]} için yeni atama ekranını açın, işyeri Bul ve kişi T.C. Bul ile çalışan sayısının göründüğü sayfaya gelin (kaydetmeyin), sonra bu taslağı Katip'te silin. Üstteki satır "öğrenildi" yazınca bu düğme her firmada son sayfaya kendisi gider.`, true];
      if (acikIs === "plan") planCiz();
    }
    async function katiptenOku(sicil, rolSec) {
      if (okCalisiyor || atCalisiyor) return;
      const pd = (m, uy) => { okMesaj[sicil] = [m, !!uy]; planDurum(m, uy); if (acikIs === "plan") planCiz(); };
      const tur = atTur(sicil); if (!tur) return pd("Eksik ya da hatalı numara: okunamaz.", true);
      if (!SZK.beGoruldu) return pd("Katip oturumu henüz görülmedi: Katip'te bir sayfaya geçin, sonra tekrar basın.", true);
      const k = okKalipAl(tur, rolSec || okGorev);
      if (!k) return pd(`Panel son sayfaya gitmeyi henüz öğrenmedi. Bir kez, panel açıkken Katip'te ${tur === "kamu" ? "bir kamu işyeri (DETSİS) için" : "herhangi bir işyeri için"} atama ekranını açıp Bul ve T.C. adımıyla son sayfaya gelin (kaydetmeyin). Panel adımları öğrenir; sonra her kartta "Katip'te bul" son sayfaya kendisi gider.`, true);
      let kisi = okKisi(sicil, k.rol || "igu");
      if (!kisi) { pd("Son sayfa için bir kişi gerekiyor: Katip'in personel listesi okunuyor (yalnız okuma)…"); try { await psApiOku(() => {}, true); } catch (e) { /* */ } kisi = okKisi(sicil, k.rol || "igu"); }
      if (!kisi) return pd("Son sayfaya gitmek için bir kişinin T.C.'si gerekiyor ve Katip'in personel listesi okunamadı. Katip'te atama ekranında bir kez Bul ve T.C. adımına gelin; panel o T.C.'yi yalnız bu sekmenin belleğinde tutar.", true);
      okCalisiyor = true; okMesaj[sicil] = ["Katip'te son sayfa açılıyor…", false]; const yarim = { id: null }, f0 = firmaBilgi(sicil), adF = f0.firma || sicil; let hata = "", silHata = "";
      pd(`${adF}: Katip'te son sayfa açılıyor…`); planCiz();
      try {
        const yan = await atYap({ sicil, kisi, rol: k.rol || "igu", mevcutOnay: true }, k, yarim, { oku: true });
        let ok = false; for (const j of yan) if (j && j.body && sayfaYaz(sicil, j.body)) ok = true;
        if (ok) { const fb = fBul[sicil]; fb.bakildi = Object.assign({}, fb.bakildi, { [k.rol || "igu"]: Date.now() }); yaz(A_FBUL, fBul); }
        if (!ok) hata = "Son sayfada çalışan sayısı ve süreler bulunamadı" + (alanIz ? ` (sayfadaki alanlar: ${alanIz})` : "");
      } catch (e) { hata = (e && e.message) || String(e); }
      if (yarim.id != null) {
        pTaslak.push({ id: String(yarim.id), firma: adF, sicil, rol: k.rol || "igu", t: Date.now(), d: "" }); acikTaslak.add(String(yarim.id));
        try { silHata = await taslakSil(yarim.id); } catch (e) { silHata = (e && e.message) || String(e); }
        const fb = fBul[sicil] || (fBul[sicil] = { a: "", cal: null, teh: "", nace: "" });
        if (silHata) { fb.taslak = { id: yarim.id, t: Date.now(), m: silHata }; atYarim.push({ id: yarim.id, firma: adF, sicil, rol: k.rol || "igu", t: Date.now() }); yaz(A_ATYARIM, atYarim); acikTaslak.add(String(yarim.id)); }
        else delete fb.taslak;
        const pt = pTaslak.find(y => y.id === String(yarim.id)); if (pt) pt.d = silHata ? "silinemedi" : "silme isteği gönderildi"; yaz(A_PTASLAK, pTaslak);
        yaz(A_FBUL, fBul);
      }
      okCalisiyor = false;
      pd(`${firmaBilgi(sicil).firma || adF}: ${hata ? "okunamadı: " + hata + "." : "son sayfa okundu."}${yarim.id != null ? (silHata ? ` Taslak silinemedi (${silHata}); Katip'te elle silin.` : ` Taslak için silme isteği gönderildi, Katip kabul etti (başvuru no ${yarim.id}); Katip'te gittiğine bir kez bakın.`) : ""}`, !!(hata || silHata));
      planCiz();
    }
    // Kayıttaki bir nesnenin, önceki yanıtın neresinden geldiğini bulur (geri gönderilen sayfa nesnesi). En çok ortak yaprağı olan düğüm seçilir.
    function atYolBul(sab, kok) {
      const yap = []; atGez(sab, (y, v) => { if (yap.length < 400 && v != null && v !== "") yap.push([y, v]); });
      if (yap.length < 2) return null;
      let en = null, enP = 0;
      (function g(x, yol) { if (!x || typeof x !== "object" || Array.isArray(x) !== Array.isArray(sab)) { if (x && typeof x === "object") Object.entries(x).forEach(([k, v]) => g(v, yol.concat(Array.isArray(x) ? +k : k))); return; }
        let p = 0; for (const [y, v] of yap) if (atAl(x, y) === v) p++;
        if (p > enP) { enP = p; en = yol; }
        Object.entries(x).forEach(([k, v]) => { if (v && typeof v === "object") g(v, yol.concat(Array.isArray(x) ? +k : k)); }); })(kok, []);
      return enP >= Math.max(2, Math.ceil(yap.length * 0.3)) ? en : null;
    }
    // O işyerinde aynı görevde Katip'te okunmuş devam eden ya da onay bekleyen atamalar (kişi farklı olsa da). Plandaki kişinin kendisi de dahil.
    function atMevcut(x) { try { const f = firmaBilgi(x.sicil); return ((f.rol[x.rol] || {}).mevcut || []).filter(m => m.dur !== "bitti"); } catch (e) { return []; } }
    // İşyeri numarasının türü (İlker, 07:26–07:30): 26 haneli SGK sicil (mahiyet 1, işkolu 4, değişiklik 2, ünite 2, sıra 7, il 3 (001–081),
    // ilçe 2, kontrol 2, aracı 3) → özel; tam 8 haneli DETSİS → kamu. Başka her numara (ör. eksik girilmiş sicil) hatalı sayılır, gönderilmez.
    function atTur(no) { const d = String(no == null ? "" : no).trim(); if (/^\d{26}$/.test(d)) { const il = +d.slice(16, 19); return il >= 1 && il <= 81 ? "ozel" : null; } return /^\d{8}$/.test(d) ? "kamu" : null; }
    const atAnah = (rol, sicil) => rol + (atTur(sicil) === "kamu" ? "-kamu" : "");
    function atTcBul(kisi) { if (tcBellek.has(norm(kisi))) return tcBellek.get(norm(kisi)); for (const [k, v] of tcBellek) if (ayniKisi(k, kisi)) return v; return null; }
    function atHazir(x) {
      if (x.yapildi) return { ok: false, neden: "Yapıldı" };
      if (!AT_ACIK.includes(x.rol)) return { ok: false, neden: `${ROL_KISA[x.rol]} ataması panelde şimdilik kapalı; Katip'te elle yapın.` };
      if (!atTur(x.sicil)) return { ok: false, neden: "Eksik/hatalı numara, kontrol edin: ne 26 haneli SGK sicil ne 8 haneli DETSİS." };
      if (!atKalipAl(x.rol, x.sicil)) return { ok: false, neden: `Panel ${ROL_KISA[x.rol]}${atTur(x.sicil) === "kamu" ? " (kamu işyeri)" : ""} atamasının adımlarını henüz öğrenmedi (aşağıdaki nota bakın).` };
      if (firmaBilgi(x.sicil).calisan === 0) return { ok: false, neden: "Çalışan sayısı 0: atama yapılmaz; sicil ve Katip kaydı kontrol edilmeli." };
      if (atMevcut(x).length && !x.mevcutOnay) return { ok: false, neden: "Bu işyerinde bu görevde kayıtlı atama var; göndermek için kutuyu işaretleyin.", mevcut: true };
      if (!atTcBul(x.kisi)) return { ok: false, neden: "Kişinin T.C.'si okunmadı: Katip › İSG Personel Sözleşme Süreci'ni açıp menüdeki 5. satırla okutun." };
      return { ok: true };
    }
    // Katip'in yanıtından gerekli asgari kısmi süre (ör. "GEREKLİ ASGARİ KISMİ SÜRELİ İGU SÜRESİ" = 530) ve tam süreli gereği okunur.
    function atGerekli(yanitlar, rol) {
      const w = rol === "ih" ? /\b(ih|hekim)/ : rol === "dsp" ? /\b(dsp|saglik)/ : /\b(igu|uzman)/, kismi = [], tam = [], devam = [], hepsi = [];
      for (const j of yanitlar.slice().reverse()) (function g(x) { if (Array.isArray(x)) return x.forEach(g); if (!x || typeof x !== "object") return;
        const ak = Object.keys(x).find(k => /charname$/i.test(k)), dk = Object.keys(x).find(k => /charvalue$/i.test(k));
        if (ak && dk) { const n = norm(x[ak]), v = parseInt(String(x[dk]).replace(/\D/g, ""), 10);
          if (/^gerekli asgari kismi sureli/.test(n)) hepsi.push(v);
          if (w.test(n)) { if (/gerekli/.test(n) && /asgari kismi/.test(n)) kismi.push(v); else if (/gerekli/.test(n) && /tam sureli/.test(n) && /sayi/.test(n)) tam.push(v);
            else if (/(devam eden|mevcut)/.test(n)) devam.push(v); } }
        Object.values(x).forEach(g); })(j);
      return { kismi: kismi.length ? kismi.find(v => v >= 0) : new Set(hepsi).size === 1 ? hepsi[0] : undefined, tam: tam.find(v => v >= 0), devam: devam.some(v => v > 0) };
    }
    async function atYap(x, k, yarim, mod) {
      const okuMod = !!(mod && mod.oku);
      const tc = atTcBul(x.kisi), sicil = String(x.sicil), yeni = [], harita = new Map(), belirsiz = new Set(); let sure = null, bilgi = "";
      const esle = (eski, yeniJ) => atGez(eski, (y, v, a) => { if (!AT_ID(a) || v == null || typeof v === "object") return; const nv = atAl(yeniJ, y);
        if (nv == null || typeof nv === "object" || String(nv) === String(v)) return; const e = harita.get(String(v));
        if (e != null && e !== String(nv)) belirsiz.add(String(v)); else harita.set(String(v), String(nv)); });
      const yerKoy = (v, a) => {
        if (v === "§TC§") return tc; if (v === "§TCN§") return Number(tc); if (v === "§SC§") return sicil;
        if (v === "§SURE§") { if (sure == null) throw new Error("Katip gerekli süreyi göstermedi"); return String(sure); }
        if (v === "§TC?§") throw new Error("örnek atamada başka bir kişinin T.C.'si var; panel bu adımı kuramadı");
        if (AT_ID(a) && v != null && typeof v !== "object") { if (belirsiz.has(String(v))) throw new Error("Katip yanıtındaki kimlik numaraları eşleştirilemedi");
          if (harita.has(String(v))) return typeof v === "number" ? Number(harita.get(String(v))) : harita.get(String(v)); }
        return v; };
      const kur = (t, o, n, a) => { if (Array.isArray(t)) return t.map((v, i) => kur(v, Array.isArray(o) ? o[i] : undefined, Array.isArray(n) ? n[i] : undefined, a));
        if (t && typeof t === "object") { const r = {}; for (const [kk, v] of Object.entries(t)) r[kk] = kur(v, o && typeof o === "object" ? o[kk] : undefined, n && typeof n === "object" ? n[kk] : undefined, kk); return r; }
        if (o !== undefined && t === o && t !== "§SURE§" && n !== undefined && (n === null || typeof n !== "object")) return n;
        return yerKoy(t, a); };
      const gonder = async (yol, govde) => { const y = await beIstek(yol, govde); if (!y.j) throw new Error(`Katip yanıtı okunamadı (${y.durum})`); return y; };
      // 1) Önce "Bul" adımları (yalnız sorgu): sicil ve T.C. Katip'te doğrulanır, kişi adı plandakiyle karşılaştırılır. Başvuru açılmadan durulur.
      const on = {};
      // Okumada ön sorgu yapılmaz: Katip "Bul"u o an açık olan başvuru türüne göre değerlendirebilir (Hekim bul'dan sonra Uzman bul); denetim zincirin içinde yapılır.
      for (const a of k.turetildi || okuMod ? [] : k.adim.filter(a => a.tur === "rol")) { // türetilmiş akışta katılımcı numaraları başvuru açılınca belli olur
        const y = await gonder(a.yol.replace(/^https?:\/\/[^/]+/, ""), kur(a.rq.body)), b = y.j.body || {};
        if (y.durum >= 400 || y.j.responseStatus !== "SUCCESS" || b.valid === false) throw new Error(`Katip "Bul"da reddetti: ${atMesajlar(y.j).join(" · ") || "geçersiz"}`);
        if (a.rq.body.rowId === "§TC§" && b.title && !ayniKisi(b.title, x.kisi)) throw new Error(`Bu T.C. için Katip başka bir isim gösterdi; atama yapılmadı.`);
        if (a.rq.body.rowId === "§SC§") bilgi = b.title ? `işyeri: ${b.title}` : "";
        on[k.adim.indexOf(a)] = y.j; }
      // 2) Başvuru zinciri
      for (let i = 0; i < k.adim.length; i++) {
        const a = k.adim[i], yol = new URL(a.yol, location.origin).pathname;
        if (okuMod && JSON.stringify(a.rq).includes("§SURE§")) return yeni.filter(Boolean); // okumada süre/kaydet adımına hiç gelinmez
        if (okuMod && a.tur === "upd" && String(atAl(a.rq, ["body", "operation", "businessInteractionPageOperationShortCode"]) || "NEXT") !== "NEXT") return yeni.filter(Boolean); // okumada yalnız İleri
        if (a.tur === "upd" && JSON.stringify(a.rq).includes("§SURE§") && sure == null) {
          const g = atGerekli(yeni.filter(Boolean), x.rol);
          if (g.devam && !x.mevcutOnay) throw new Error(`Katip bu işyerinde bu görevde devam eden bir sözleşme gösteriyor; panel durdu (listede görünmüyordu). Göndermek isterseniz satırdaki kutuyu işaretleyip tekrar deneyin.`);
          if (g.tam > 0) throw new Error(`Katip bu işyeri için ${g.tam} tam süreli ${ROL_KISA[x.rol]} istiyor; panel yalnız kısmi süreli atama yapar. Bu atamayı Katip'te elle yapın.`);
          if (!(g.kismi > 0)) throw new Error("Katip gerekli kısmi süreyi göstermedi");
          sure = g.kismi; x.katipDk = sure; }
        let govde;
        if (a.tur === "rol") govde = kur(a.rq.body);
        else { govde = {}; const onceki = k.adim.slice(0, i).map((b, j) => [b, j]).filter(([b]) => b.tur !== "rol").reverse();
          for (const [kk, v] of Object.entries(a.rq.body)) {
            let yolP = null, jj = -1;
            if (v && typeof v === "object") for (const [b, j] of onceki) { yolP = atYolBul(v, b.rs); if (yolP) { jj = j; break; } }
            govde[kk] = yolP ? kur(v, atAl(k.adim[jj].rs, yolP), atAl(yeni[jj], yolP), kk) : kur(v, undefined, undefined, kk); } }
        const y = await gonder(yol, govde), j = y.j; yeni[i] = j; esle(a.rs, j);
        if (a.tur === "submit") { let id = null; atGez(j, (yy, v, aa) => { if (id == null && aa === "businessInteractionInstanceId" && v != null) id = v; });
          if (y.durum >= 400 || j.responseStatus !== "SUCCESS" || id == null) throw new Error(`Katip başvuruyu açmadı: ${atMesajlar(j).join(" · ") || "yanıt beklenmedik"}`);
          yarim.id = id; }
        else if (!okuMod && i === k.adim.length - 1) { if (!atBasari(j)) throw new Error(atMesajlar(j).join(" · ") || "Katip başarılı demedi"); return `Yapıldı: ${sure} dk kısmi süreli${bilgi ? ` (${bilgi})` : ""}. Katip: ${atMesajlar(j)[0] || "İşleminiz başarıyla gerçekleştirilmiştir."}`; }
        else if (y.durum >= 400 || (j.responseStatus !== "SUCCESS" && !(okuMod && a.rs && j.responseStatus === a.rs.responseStatus && j.responseStatus !== "ERROR"))) throw new Error(atMesajlar(j).join(" · ") || `Katip yanıtı ${y.durum}`); // okumada: İlker'in elle aldığı yanıt durumu (ör. uyarılı) da geçerli
        if (a.tur === "rol" && on[i] && j.body && on[i].body && j.body.rowId !== on[i].body.rowId) throw new Error("Katip aynı sorguya farklı yanıt verdi");
        if (a.tur === "rol" && (k.turetildi || okuMod)) { const b = j.body || {}; if (b.valid === false) throw new Error(`Katip "Bul"da reddetti: ${atMesajlar(j).join(" · ") || "geçersiz"}`);
          if (a.rq.body.rowId === "§TC§" && b.title && !ayniKisi(b.title, x.kisi)) throw new Error("Bu T.C. için Katip başka bir isim gösterdi; atama yapılmadı.");
          if (a.rq.body.rowId === "§SC§") bilgi = b.title ? `işyeri: ${b.title}` : ""; }
        await new Promise(r => setTimeout(r, 400));
      }
      if (okuMod) return yeni.filter(Boolean);
      throw new Error("adımlar bitti ama Katip başarı mesajı gelmedi");
    }
    async function atGonder(sira) {
      if (atCalisiyor) return;
      if (!SZK.beGoruldu) return atMesaj("Katip oturumu henüz görülmedi: Katip'te bir sekmeye geçin, sonra tekrar basın.", true);
      atCalisiyor = true; atDur = false; atKalan = []; let yapildi = 0, hata = false; planCiz();
      try {
        for (let i = 0; i < sira.length; i++) {
          if (atDur) { atKalan = sira.slice(i); break; }
          const x = plan.find(p => p.sicil + "|" + p.rol === sira[i]); if (!x || !atHazir(x).ok) continue;
          atMesaj(`Gönderiliyor: ${i + 1}/${sira.length} · ${x.firma || x.sicil} · ${ROL_KISA[x.rol]}`);
          const yarim = { id: null };
          try { x.sonuc = { ok: true, m: await atYap(x, atKalipAl(x.rol, x.sicil), yarim), t: Date.now() }; x.yapildi = Date.now(); yapildi++; }
          catch (e) { x.sonuc = { ok: false, m: "Hata: " + e.message, t: Date.now() }; hata = true;
            if (yarim.id != null) { atYarim.push({ id: yarim.id, firma: x.firma, sicil: x.sicil, rol: x.rol, t: Date.now() }); yaz(A_ATYARIM, atYarim); } }
          planKaydet();
          if (hata) { atKalan = sira.slice(i + 1); break; }
          if (i + 1 < sira.length) await new Promise(r => setTimeout(r, 1500));
        }
      } finally { atCalisiyor = false; }
      atMesaj(hata ? `${yapildi} atama yapıldı, bir satırda Katip hata verdi ve durdum.${atKalan.length ? ` ${atKalan.length} atama gönderilmedi: hatayı okuyun, sonra "Kalanlara devam et" ya da "Vazgeç"e basın.` : ""}`
        : atKalan.length ? `Durduruldu: ${yapildi} atama yapıldı, ${atKalan.length} atama gönderilmedi.` : `Bitti: ${yapildi} atama yapıldı.`, hata);
      planCiz();
    }
    // Kişinin atanabilecek kalan süresi (İlker, 07:33): personel sözleşmesi süresi eksi atanmış hizmet sözleşmeleri toplamı (pkBirlestir).
    // Plandaki önceki satırlarda aynı kişiye ayrılan süre de düşülür; atanacak süre kalandan fazlaysa satır uyarı gösterir (gönderimi engellemez).
    function atKalanlar() { let K = []; try { K = ktKisiler().kisiler; } catch (e) {} const harca = new Map(), m = new Map();
      for (const x of plan) { const p = K.find(k => (!k.rol || k.rol === x.rol) && ayniKisi(k.ad, x.kisi)); if (!p || p.kalan == null) continue;
        const ad = p.ad + "|" + p.rol, once = harca.get(ad) || 0, dk = x.katipDk != null ? x.katipDk : x.dk || 0;
        m.set(x, { kalan: p.kalan - once, asim: !x.yapildi && dk > p.kalan - once }); if (!x.yapildi) harca.set(ad, once + dk); }
      return m; }
    function atOnayKutu() {
      const hz = plan.map(x => Object.assign({ h: atHazir(x) }, { x })), n = hz.filter(z => z.h.ok).length, KL = atKalanlar();
      const kal = ["", "-kamu"].map(e => (e ? "kamu işyeri (DETSİS): " : "özel işyeri (SGK sicil): ") + AT_ACIK.map(r => { const o = atKalipTur(r, e ? "kamu" : "ozel"); return `${ROL_KISA[r]} ${atKalip[r + e] ? "öğrenildi (" + ktSaat(atKalip[r + e].t) + ")" : o ? turAd(o.turetildi) + " adımlarıyla (ilk kez denenecek)" : "öğrenilmedi"}`; }).join(", ")).join(" · ");
      const dur = x => x.sonuc ? `<span class="${x.sonuc.ok ? "ok" : "uy"}">${esc(x.sonuc.m)}</span>` : "";
      return `<div class="fk"><div class="f">Katip'e gidecek atamalar (${n} / ${plan.length})</div>
        <table class="ot"><tr><th>Firma</th><th>Sicil</th><th>Tür</th><th>Görev</th><th>Ad soyad</th><th>T.C.</th><th>dk</th><th>Kişinin kalanı</th><th>Durum</th></tr>
        ${hz.map(({ x, h }) => `<tr><td>${esc(x.firma)}</td><td class="n">${esc(x.sicil)}</td><td>${{ ozel: "Özel (SGK sicil)", kamu: "Kamu (DETSİS)" }[atTur(x.sicil)] || "?"}</td><td>${ROL_KISA[x.rol]}</td><td>${esc(x.kisi)}</td><td class="n">${esc(tcMaske(atTcBul(x.kisi)) || "?")}</td><td>${x.katipDk != null ? x.katipDk : x.dk == null ? "?" : x.dk}</td><td>${KL.has(x) ? `${KL.get(x).kalan} dk${KL.get(x).asim ? '<div class="uy">Atanacak süre kişinin kalanından fazla</div>' : ""}` : '<span class="n">okunmadı</span>'}</td><td>${x.yapildi ? dur(x) : h.ok ? (x.sonuc ? dur(x) : "Hazır") : `<span class="uy">${esc(h.neden)}</span>`}${atMevcut(x).length && !x.yapildi ? `<div class="uy">Bu işyerinde zaten kayıtlı ${ROL_KISA[x.rol]} ataması var: ${atMevcut(x).map(m => `${esc(m.kisi)} (${DUR_AD[m.dur] || DUR_AD.bek})`).join(", ")}</div><label><input type="checkbox" data-atmev="${esc(x.sicil + "|" + x.rol)}" ${x.mevcutOnay ? "checked" : ""} ${atCalisiyor ? "disabled" : ""}> Yine de gönder</label>` : ""}</td></tr>`).join("")}</table>
        <div class="not">Panel her atamada süreyi Katip'in gösterdiği "gerekli asgari kısmi süre"den alır ve kısmi süreli yapar. Önce sicil ve T.C. Katip'te "Bul" ile doğrulanır; isim tutmazsa başvuru açılmaz. Katip tam süreli isterse o atama yapılmaz.</div>
        <div class="not">Öğrenilen adımlar: ${kal}. Bir görevin adımları öğrenilmediyse panel açıkken Katip'te o görev için bir atamayı elle baştan sona yapın (Sözleşme Bilgileri sayfasında İleri'ye basana kadar). Panel adımları kaydeder, T.C. kaydedilmez.</div>
        <div class="not" data-k="atmesaj"></div>
        ${atCalisiyor ? `<button class="d kir" data-k="atdur">Durdur (sıradaki atamadan önce)</button>`
          : `<button class="d ana" data-k="atgonder" ${n ? "" : "disabled"}>Başla: atamaları gerçekleştir (${n})</button>${atKalan.length ? `<button class="d" data-k="atdevam">Kalanlara devam et (${atKalan.length})</button><button class="d kir" data-k="atvazgec">Vazgeç</button>` : ""}<button class="d" data-k="ponaykapat">Listeyi kapat</button>`}
        ${atYarim.length ? `<div class="fk"><div class="f">Yarım kalan başvurular (${atYarim.length})</div>
          ${atYarim.map(y => `<div class="r">${esc(y.firma || y.sicil)} · ${ROL_KISA[y.rol] || "?"} · başvuru no ${esc(y.id)} · ${ktSaat(y.t)}</div>`).join("")}
          <div class="not uy">Bu başvurular hata yüzünden yarıda kaldı ve Katip'te taslak olarak duruyor olabilir. Panel iptal etmez; gerekirse Katip'te elle iptal edin.</div>
          <button class="d" data-k="atyarimsil">Bu listeyi temizle</button></div>` : ""}</div>`;
    }
    function atBagla() {
      const on = (k, f) => { const e = $(k); if (e) e.onclick = f; };
      on("atgonder", () => atGonder(plan.filter(x => atHazir(x).ok).map(x => x.sicil + "|" + x.rol)));
      on("atdevam", () => atGonder(atKalan));
      on("atvazgec", () => { atKalan = []; atMesaj("Kalan atamalar gönderilmedi."); planCiz(); });
      on("atdur", () => { atDur = true; atMesaj("Durduruluyor: şu anki atama bitince duracak."); });
      on("atyarimsil", () => { atYarim = []; yaz(A_ATYARIM, atYarim); planCiz(); });
      const el = $("plan"); if (el) el.querySelectorAll("[data-atmev]").forEach(c => c.onchange = () => { const x = plan.find(p => p.sicil + "|" + p.rol === c.getAttribute("data-atmev")); if (x) { x.mevcutOnay = c.checked; planKaydet(); planCiz(); } });
      if (atMesajS[0]) atMesaj(atMesajS[0], atMesajS[1]);
    }
    // Bu sabah İlker'in elle yaptığı akışı izleyen sayfa kaydı (window.__cap / __cap2) varsa, panel o kayıttan da öğrenir:
    // işyeri "Bul" sorgusu ve elle atamanın adımları, panel o sırada açıkmış gibi işlenir. Kayıt değiştirilmez, Katip'e istek gitmez.
    function kayittanOgren() {
      const kay = [window.__cap, window.__cap2].filter(x => x && typeof x === "object"); if (!kay.length || !SZK.beOgren) return 0;
      const metin = v => v == null ? null : typeof v === "string" ? v : (() => { try { return JSON.stringify(v); } catch (e) { return null; } })();
      const al = (e, adlar) => { for (const a of adlar) if (e[a] != null) return e[a]; return null; };
      const girdi = [], gor = new Set();
      (function g(x, d) { if (!x || typeof x !== "object" || d > 6) return; if (Array.isArray(x)) return x.forEach(y => g(y, d + 1));
        let u = al(x, ["url", "u", "yol", "path", "adres", "href"]);
        if (typeof u !== "string" || !/\/be\//.test(u)) u = Object.values(x).find(v => typeof v === "string" && /^(https?:\/\/[^\s]+)?\/be\/[^\s]*$/.test(v));
        if (u) { const b = metin(al(x, ["body", "b", "req", "request", "reqBody", "govde", "istek", "data", "payload"])), t = metin(al(x, ["resp", "response", "res", "text", "responseText", "t", "yanit", "cevap", "rs"]));
          const k = u + "\u0001" + b + "\u0001" + t; if (b && t && !gor.has(k)) { gor.add(k); girdi.push({ u, b, t, z: Number(al(x, ["ts", "time", "zaman", "at"])) || 0 }); } return; }
        Object.values(x).forEach(y => g(y, d + 1)); })(kay, 0);
      if (girdi.some(e => e.z)) girdi.sort((a, b) => a.z - b.z);
      const kok = SZK.beKok || location.origin; let n = 0;
      for (const e of girdi) { let u; try { u = new URL(e.u, kok).href; } catch (x) { continue; } if (!izAyniSite(u)) continue; try { SZK.beOgren(u, e.b, e.t); n++; } catch (x) { /* */ } }
      return n;
    }
    SZK.beOgren = (u, b, t) => {
      let yol; try { yol = new URL(u).pathname; } catch (e) { return; }
      try { silOgren(yol, b, t); } catch (e) { /* */ }
      if (atKayit(yol, b, t)) return;
      if (/\/report\/exportdetail$/.test(yol)) { let rq = null; try { rq = JSON.parse(b); } catch (e) {} const g = rq && rq.body;
        if (g && g.id != null && /SOZLESME/i.test(String(g.reportSource || "")) && !/PERSONEL/i.test(String(g.reportSource || ""))) szIdOgren(g.id); return; }
      if (/guncellenmesi-gereken-sozlesmeleri-guncelle$/.test(yol)) {
        let rq = null; try { rq = JSON.parse(b); } catch (e) {}
        const f = rq && rq.body && Array.isArray(rq.body.filters) && rq.body.filters.find(f => f && f.fieldName === "keys");
        const keys = f && Array.isArray(f.value) ? f.value.map(String) : []; if (!keys.length) return;
        if (!ggKural) ggOgren(keys);
        // Katip'in kendi tuşuyla güncellenen satırlar panelde de "yapıldı" görünür; panel onları ikinci kez göndermez.
        let j = null; try { j = t ? JSON.parse(t) : null; } catch (e) {}
        if (j && j.responseStatus === "SUCCESS" && Array.isArray(j.body) && j.body.length && j.body.every(r => /BA[SŞ]ARILI/i.test(String(r.result || "")))) {
          for (const [a, x] of Object.entries(kt.gg || {})) if (x.key && keys.includes(String(x.key)) && !x.bitti) { x.bitti = Date.now(); ggSonuc[a] = { ok: true, m: "Katip'te elle güncellendi", t: Date.now() }; }
          ggSec = ggSec.filter(a => !(kt.gg[a] && kt.gg[a].bitti)); yaz(A_KT, kt); }
        if (acikIs === "gunc") ggCiz(); return;
      }
      if (!/hizmet-sozlesmesi/.test(yol)) return;
      let j = null; try { j = t ? JSON.parse(t) : null; } catch (e) { return; }
      const l = satirDizisi(j); if (!l || !l.length) return;
      ggListe.push({ yol, t: Date.now(), l: l.slice(0, 2000) }); while (ggListe.length > 60) ggListe.shift();
      if (ggEsle() && acikIs === "gunc") ggCiz();
    };
    try { kayittanOgren(); } catch (e) { /* */ }
    function beIstek(yol, govde) {
      const h = Object.assign({}, SZK.beH || {});
      for (const k of Object.keys(h)) if (/^content-(type|length)$/i.test(k)) delete h[k];
      h["Content-Type"] = "application/json";
      return new Promise((ok, no) => {
        const x = new XMLHttpRequest(); SZK.xo.call(x, "POST", (SZK.beKok || location.origin) + yol, true); x.withCredentials = true; x.timeout = 60000;
        for (const [k, v] of Object.entries(h)) try { SZK.xh.call(x, k, v); } catch (e) {}
        x.onload = () => { let j = null; try { j = JSON.parse(x.responseText); } catch (e) {}
          if ((x.status === 401 || x.status === 403) && SZK.beDepodan) { SZK.oturumSil(); return no(new Error("Katip oturumu yenilenmiş: Katip'te bir sayfaya geçin, sonra tekrar basın")); }
          ok({ durum: x.status, j }); };
        x.onerror = () => no(new Error("bağlantı hatası")); x.ontimeout = () => no(new Error("60 saniyede yanıt gelmedi"));
        SZK.xs.call(x, JSON.stringify({ body: govde }));
      });
    }
    const ggMesajlar = j => [].concat((j && j.messages) || [], (j && j.warnings) || []).map(m => typeof m === "string" ? m : (m && (m.message || m.text || m.description)) || JSON.stringify(m)).filter(Boolean);
    async function ggGonder(sira) {
      if (ggCalisiyor) return;
      if (!SZK.beGoruldu) return ggDurum("Katip oturumu henüz görülmedi: Katip'te bir sekmeye geçin ya da 5. satırla Katip'i okuyun, sonra tekrar basın.", true);
      ggCalisiyor = true; ggDur = false; ggKalan = []; let yapildi = 0; ggCiz();
      try {
        for (let i = 0; i < sira.length; i++) {
          if (ggDur) { ggKalan = sira.slice(i); break; }
          const a = sira[i], x = kt.gg[a]; if (!x || !x.key) continue;
          ggDurum(`Gönderiliyor: ${i + 1}/${sira.length} · ${x.firma || x.sicil} · ${ROL_KISA[x.rol] || "?"}`);
          let s;
          try {
            const y = await beIstek(GG_YOL, { sortOrder: "DESC", pageIndex: 0, pageSize: 100, filters: [{ fieldName: "keys", value: [String(x.key)] }], sortColumn: "rowId" });
            const j = y.j, l = j && Array.isArray(j.body) ? j.body : [];
            const basari = y.durum < 400 && j && j.responseStatus === "SUCCESS" && l.length && l.every(r => /BA[SŞ]ARILI/i.test(String(r.result || "")));
            const msj = ggMesajlar(j).concat(l.filter(r => !/BA[SŞ]ARILI/i.test(String(r.result || ""))).map(r => String(r.result || "")).filter(Boolean));
            if (basari) { const r = l[0]; s = { ok: true, m: `Yapıldı (Katip: ${r.result}${r.ad || r.soyad ? `, ${[r.ad, r.soyad].filter(Boolean).join(" ")}` : ""})${msj.length ? " · " + msj.join(" · ") : ""}` }; x.bitti = Date.now(); yapildi++; }
            else s = { ok: false, m: `Hata${y.durum >= 400 ? ` (Katip yanıtı ${y.durum})` : ""}: ${msj.join(" · ") || "Katip başarılı demedi"}` };
          } catch (e) { s = { ok: false, m: "Hata: " + e.message }; }
          ggSonuc[a] = Object.assign(s, { t: Date.now() }); yaz(A_KT, kt);
          if (!s.ok) { ggKalan = sira.slice(i + 1); break; }
          if (i + 1 < sira.length) await new Promise(r => setTimeout(r, 1500));
        }
      } finally { ggCalisiyor = false; }
      ggSec = ggSec.filter(a => !(kt.gg[a] && kt.gg[a].bitti));
      const hata = sira.find(a => ggSonuc[a] && !ggSonuc[a].ok && Date.now() - ggSonuc[a].t < 60000);
      ggDurum(hata ? `${yapildi} güncelleme yapıldı, bir satırda hata çıktı ve durdum.${ggKalan.length ? ` ${ggKalan.length} satır gönderilmedi: hatayı okuyun, sonra "Kalanlara devam et" ya da "Vazgeç"e basın.` : " Hatayı satırın altında okuyabilirsiniz."}`
        : ggKalan.length ? `Durduruldu: ${yapildi} güncelleme yapıldı, ${ggKalan.length} satır gönderilmedi.` : `Bitti: ${yapildi} güncelleme yapıldı.`, !!hata);
      ggCiz();
    }
    function ggCiz() {
      const el = $("gunc"); if (!el) return;
      const tum = Object.entries(kt.gg || {}).map(([a, x]) => Object.assign({ a }, x)).sort((p, q) => (p.firma || "~").localeCompare(q.firma || "~", "tr") || (p.rol || "").localeCompare(q.rol || ""));
      const acik = tum.filter(x => !x.bitti), secili = new Set(ggSec.filter(a => kt.gg[a] && !kt.gg[a].bitti && kt.gg[a].key));
      ozet("gunc", acik.length ? `· ${acik.length} sözleşme` : "");
      if (acikIs !== "gunc") return;
      const satir = x => `${esc(x.firma || "Ünvan okunmadı")} · ${esc(x.sicil)} · ${ROL_KISA[x.rol] || "?"} · ${esc(x.kisi)} · şimdiki süre ${x.sure} dk`;
      const sonucS = x => { const s = ggSonuc[x.a]; return s ? `<div class="${s.ok ? "ok" : "uy"}" style="margin-left:22px">${esc(s.m)}</div>` : ""; };
      const plan = acik.filter(x => secili.has(x.a));
      el.innerHTML = `<div class="not">Katip'teki "asgari süreye güncelle" tuşunun yaptığını satır satır yapar: yeni süreyi Katip kendisi hesaplar. Panel, siz aşağıda "Güncellemeleri gerçekleştir"e basmadan Katip'e hiçbir şey göndermez; her satırın sonucunu yazar, hata olursa durur.</div>
        ${ggKural ? "" : `<div class="fk"><div class="f uy">İlk seferde bir kez gösterin</div><div class="not">Panel açıkken Katip'te Güncellenmesi Gereken sekmesinde bir satırı işaretleyip üstteki asgari süreye güncelle tuşuna kendiniz basın. Panel Katip'in kullandığı satır anahtarını görüp öğrenir; o satır sizin basmanızla güncellenmiş olur.</div></div>`}
        <div class="not" data-k="ggmesaj"></div>
        ${!tum.length ? `<div class="not">Güncellenmesi Gereken satırı okunmadı. Panel açıkken menüdeki 5. satırla (Katip'i oku) okutun.</div>` : `
        <button class="d" data-k="ggtumu">Tümünü seç</button><button class="d" data-k="ggtemiz">Seçimi temizle</button><button class="d kir" data-k="ggsil">Listeyi temizle</button>
        ${acik.map(x => `<label class="r"><input type="checkbox" data-ggsec="${esc(x.a)}" ${secili.has(x.a) ? "checked" : ""} ${x.key ? "" : "disabled"}> ${satir(x)}${x.key ? "" : ` <span class="uy">(${ggKural ? "Katip listesinde eşlenemedi: sekmeyi panel açıkken yeniden okutun" : "anahtar henüz öğrenilmedi"})</span>`}</label>${sonucS(x)}`).join("")}
        ${tum.filter(x => x.bitti).map(x => `<div class="r ok">✔ ${satir(x)}</div>${sonucS(x)}`).join("")}`}
        ${plan.length ? `<div class="szk"><div class="f">Gönderilecek güncellemeler (${plan.length})</div>
          ${plan.map((x, i) => `<div class="r">${i + 1}. ${satir(x)} → asgari süre (Katip hesaplar)</div>`).join("")}
          <button class="d ana" data-k="gggonder" ${ggCalisiyor ? "disabled" : ""}>Güncellemeleri gerçekleştir (${plan.length})</button><button class="d kir" data-k="ggdur" ${ggCalisiyor ? "" : 'style="display:none"'}>Durdur</button></div>` : ""}
        ${ggKalan.length && !ggCalisiyor ? `<div class="fk"><button class="d ana" data-k="ggdevam">Kalanlara devam et (${ggKalan.length})</button><button class="d" data-k="ggvazgec">Vazgeç</button></div>` : ""}`;
      if (ggMesaj[0]) ggDurum(ggMesaj[0], ggMesaj[1]);
      const on = (k, f) => { const e = $(k); if (e) e.onclick = f; };
      on("ggtumu", () => { ggSec = acik.filter(x => x.key).map(x => x.a); ggCiz(); });
      on("ggtemiz", () => { ggSec = []; ggCiz(); });
      on("ggsil", () => { kt.gg = {}; yaz(A_KT, kt); ggSec = []; ggKalan = []; ggDurum("Liste temizlendi. Güncellenmesi Gereken sekmesini yeniden okutun."); ggCiz(); });
      on("gggonder", () => ggGonder(plan.map(x => x.a)));
      on("ggdur", () => { ggDur = true; ggDurum("Durduruluyor: gönderilmekte olan satırdan sonra durur."); });
      on("ggdevam", () => { const k = ggKalan.filter(a => kt.gg[a] && !kt.gg[a].bitti); ggKalan = []; ggGonder(k); });
      on("ggvazgec", () => { ggKalan = []; ggDurum("Kalan satırlar gönderilmedi."); ggCiz(); });
      el.querySelectorAll("[data-ggsec]").forEach(c => c.onchange = () => { const a = c.getAttribute("data-ggsec"); ggSec = ggSec.filter(y => y !== a); if (c.checked) ggSec.push(a); ggCiz(); });
    }
    function sozCiz() {
      const el = $("soz"); if (!el) return;
      const tum = sozFirmalar(), var_ = new Set(tum.flatMap(f => f.l.map(x => x.a)));
      sozSec = sozSec.filter(a => var_.has(a));
      ozet("soz", sozSec.length ? `· ${sozSec.length} seçili` : tum.length ? `· ${tum.length} firma` : "");
      if (acikIs !== "soz") return;
      el.innerHTML = `<div class="not">Firma adının birkaç harfini, sicil no'yu ya da NACE kodunu yazın; benzerleri alt alta çıkar. Sözleşmeleri seçin, seçilenler yeşil kutuda toplanır. İnen her dosyanın adı "Firma adı - İGU" (İH, DSP) olur.</div>
        <input data-k="szara" placeholder="Şirket adı, SGK sicil no veya NACE kodu ile ara..." value="${esc(sozAra)}">
        <button class="d" data-k="sztemizle">Temizle</button><button class="d ana" data-k="sztumu">Tüm firmalara ait sözleşmeleri seç</button>
        <div class="not" data-k="szsay"></div><div class="not" data-k="szmesaj"></div>
        <div data-k="szsecili"></div><div data-k="szliste"></div>
        <div class="szyuz"><button class="d ana" data-k="szgor">Seçilenleri görüntüle (${sozSec.length})</button></div>`;
      const ara = $("szara"); let z = null;
      ara.oninput = () => { clearTimeout(z); z = setTimeout(() => { sozAra = ara.value; sozGoster = 40; sozListe(); }, 150); };
      $("sztemizle").onclick = () => { sozAra = ""; ara.value = ""; sozGoster = 40; sozListe(); ara.focus(); };
      $("sztumu").onclick = () => { const l = sozSuz(sozFirmalar(), sozAra); let n = 0;
        for (const f of l) for (const x of f.l) if (!sozSec.includes(x.a)) { sozSec.push(x.a); n++; }
        sozKaydet(); sozDurum(`${n} sözleşme seçildi${sozAra.trim() ? ` (aramaya uyan ${l.length} firma)` : ""}.`); sozListe(); };
      $("szgor").onclick = () => { const k = $("szsecili"); if (k && k.scrollIntoView) k.scrollIntoView({ block: "start" }); };
      if (sozMesaj[0]) sozDurum(sozMesaj[0], sozMesaj[1]);
      sozListe();
    }
    function sozListe() {
      const el = $("soz"); if (!el || acikIs !== "soz" || !$("szliste")) return;
      const tum = sozFirmalar(), l = sozSuz(tum, sozAra), sec = new Set(sozSec);
      const say = $("szsay"); if (say) say.textContent = tum.length ? `Toplam ${tum.length} şirket, ${l.length} tanesi gösteriliyor${l.length > sozGoster ? ` (ilk ${sozGoster})` : ""}.` : "";
      $("sztumu").textContent = sozAra.trim() ? `Gösterilen ${l.length} firmanın sözleşmelerini seç` : "Tüm firmalara ait sözleşmeleri seç";
      $("szgor").textContent = `Seçilenleri görüntüle (${sozSec.length})`;
      ozet("soz", sozSec.length ? `· ${sozSec.length} seçili` : tum.length ? `· ${tum.length} firma` : "");
      // Seçili sözleşmeler kutusu
      const secF = tum.map(f => ({ f, l: f.l.filter(x => sec.has(x.a)) })).filter(g => g.l.length);
      $("szsecili").innerHTML = !sozSec.length ? "" : `<div class="szk"><div class="f">✔ Seçili sözleşmeler (${sozSec.length})</div>
        <button class="d kir" data-k="szhepsi">Tümünü temizle</button>
        ${secF.map(g => `<div class="fk"><div class="f">${esc(g.f.firma || "Ünvan okunmadı")}</div>
          ${g.l.map(x => `<div class="r">${ROL_KISA[x.rol] || "?"} - ${esc(x.kisi)} <button class="d kir" data-szcik="${esc(x.a)}" title="Seçimden çıkar">✕</button></div>`).join("")}</div>`).join("")}
        <button class="d ana" data-k="szindir">Seçili sözleşmeleri indir</button><button class="d kir" data-k="szdur" ${szCalisiyor ? "" : 'style="display:none"'}>Durdur</button><button class="d" data-k="szexcel">Seçili listeyi Excel'e indir</button>
        <div class="not">Panel her sözleşmeyi "Firma adı - İGU.pdf" adıyla indirir; Katip'te hiçbir tuşa basmaz. İlk seferde Katip'te bir sözleşmenin detayını açıp panele indirmeyi bir kez gösterin. Tarayıcı "birden fazla dosya indirme" izni sorarsa İzin ver'e basın.</div></div>`;
      // Firma kartları
      const tumSay = tum.length;
      $("szliste").innerHTML = !tumSay ? `<div class="not">Okunmuş devam eden sözleşme yok. Katip › İSG Hizmet Sözleşmeleri'ni açıp menüdeki 5. satırla (Katip'i oku) Devam Eden sekmesini okuyun; firmalar burada listelenir. Onay bekleyen sözleşmeler bu listede yer almaz.</div>`
        : !l.length ? `<div class="not">Aramaya uyan firma yok.</div>`
        : l.slice(0, sozGoster).map((f, i) => { const hepsi = f.l.every(x => sec.has(x.a));
          return `<div class="fk"><div class="f"><span class="n">[${i + 1}/${l.length}]</span> ${esc(f.firma || "Ünvan okunmadı")}</div><div class="n">Sicil no: ${esc(f.sicil)}</div>
          <div class="r">NACE kodu: ${esc(f.nace || "okunmadı")} | Tehlike sınıfı: ${TEHLIKE_AD[f.teh] || "bilinmiyor"} | Çalışan sayısı: ${f.calisan == null ? "bilinmiyor" : f.calisan}</div>
          <label class="r"><input type="checkbox" data-szfirma="${esc(f.sicil)}" ${hepsi ? "checked" : ""}> Tümünü seç</label>
          ${f.l.map(x => `<label class="r" style="margin-left:14px"><input type="checkbox" data-szsec="${esc(x.a)}" ${sec.has(x.a) ? "checked" : ""}> <span class="dk" style="border-left-color:${ROL_RENK[x.rol] || "#999"}">${ROL_KISA[x.rol] || "?"}</span> ${esc(x.kisi)}${x.bas ? `<br><span class="not">Sözleşme başlangıç tarihi: ${esc(x.bas)}</span>` : ""}</label>`).join("")}</div>`; }).join("")
          + (l.length > sozGoster ? `<button class="d" data-k="szdaha">Daha fazla göster (${l.length - sozGoster} firma daha)</button>` : "");
      const on = (k, f) => { const e = $(k); if (e) e.onclick = f; };
      on("szdaha", () => { sozGoster += 40; sozListe(); });
      on("szhepsi", () => { sozSec = []; sozKaydet(); sozDurum("Seçimler temizlendi."); sozListe(); });
      on("szindir", () => { if (szCalisiyor) return; const d = $("szdur"); szIndir(); if (d && szCalisiyor) d.style.display = ""; });
      on("szdur", () => { szDur = true; sozDurum("Durduruluyor: sıradaki sözleşme inince durur."); });
      on("szexcel", async () => {
        try { sozDurum("Hazırlanıyor…"); const EX = await exceljsYukle(), wb = new EX.Workbook(), ws = wb.addWorksheet("Seçili Sözleşmeler");
          ws.addRow(["Firma", "Sicil no", "NACE kodu", "Görev", "Ad soyad", "Sözleşme başlangıç tarihi", "Sözleşme ID", "Dosya adı"]); ws.getRow(1).font = { bold: true };
          for (const g of secF) for (const x of g.l) ws.addRow([g.f.firma, g.f.sicil, g.f.nace, ROL_KISA[x.rol] || "", x.kisi, x.bas, x.id, sozDosyaAdi(g.f.firma, x.rol)]);
          [50, 30, 10, 8, 28, 14, 14, 60].forEach((w, i) => { ws.getColumn(i + 1).width = w; });
          await ktIndir(`Secili_Sozlesmeler_${ktGun()}.xlsx`, wb); sozDurum(`İndi: ${sozSec.length} sözleşme.`);
        } catch (e) { sozDurum(e.message, true); } });
      el.querySelectorAll("[data-szcik]").forEach(b => b.onclick = () => { const a = b.getAttribute("data-szcik"); sozSec = sozSec.filter(x => x !== a); sozKaydet(); sozListe(); });
      el.querySelectorAll("[data-szsec]").forEach(c => c.onchange = () => { const a = c.getAttribute("data-szsec");
        sozSec = sozSec.filter(x => x !== a); if (c.checked) sozSec.push(a); sozKaydet(); sozListe(); });
      el.querySelectorAll("[data-szfirma]").forEach(c => c.onchange = () => { const f = tum.find(y => y.sicil === c.getAttribute("data-szfirma")); if (!f) return;
        const al = f.l.map(x => x.a); sozSec = sozSec.filter(x => !al.includes(x)); if (c.checked) sozSec.push(...al); sozKaydet(); sozListe(); });
    }
    ktCiz(); ktTara();
    ciz(); canliCoklu(); planCiz(); sozCiz();
    { const g = gezOku(); if (g) { git("oku"); ktDurum("Katip sayfayı yeniledi; okuma kaldığı yerden sürüyor…"); setTimeout(() => tumSayfalar(ktDurum, g), 1500); }
      else if (kAyar.is && IS_AD[kAyar.is]) git(kAyar.is); }
    window.__katipCrm = { surum: SURUM, kaynak: KAYNAK, goster: () => { if (!document.getElementById("katip-crm-katip-host")) katipSayfasiAc(); }, _katip: true,
      kapat: () => { gezDur = true; clearInterval(sayfaGozcu); SZK.dinle = null; SZK.satirOku = null; SZK.izleCiz = null; SZK.beOgren = null; gezKaydet(null); document.removeEventListener("click", sekmeDinle, true); if (ogrenDinle) document.removeEventListener("click", ogrenDinle, true); gozcu.disconnect(); gozcuC.disconnect(); temizle(); } };
  }
  if (location.protocol !== "https:") { alert("Katip–CRM Eşleştirici yalnızca güvenli (https) sayfada çalışır."); return; }
  if (/(^|\.)csgb\.gov\.tr$/.test(location.hostname)) { katipSayfasiAc(); return; }
  if (!/(^|\.)mybasiccrm\.com$/.test(location.hostname)) { alert("Katip–CRM Eşleştirici MyBasicCRM ya da İSG Katip içinde çalışır."); return; }

  const KOK = (() => { try { const s = document.currentScript && document.currentScript.src; return s ? s.replace(/[^/]*$/, "") : ""; } catch (e) { return ""; } })();
  // v0.14.2: önbellek artımlı ama hiçbir proje 2 günden eski kalmaz. Her okumada 1 günü geçenlerin en eski yarısı ve 2 günü geçenlerin
  // hepsi yeniden okunur; listede satırı değişen proje de yeniden okunur (İlker, 11 Aralık: "zararı varsa önle").
  const ESZAMANLI = 6, ONBELLEK_GUN = 2, GUN_MS = 864e5;
  const A_CRM = "katipCrm_v1_crm", A_GECMIS = "katipCrm_v1_gecmis", A_KOLON = "katipCrm_v1_kolon_", A_KURAL = "katipCrm_v1_kuralSurum", A_BIRIM = "katipCrm_v1_crmSureBirim", A_BOLGE = "katipCrm_v1_bolge", A_SUZGEC = "katipCrm_v1_bolgeSuzgec", A_LISTE = "katipCrm_v1_liste";
  const SORGU_TUR = {
    "Proje Aktivasyon Durumu | Aktif": { val: "Aktif", ftype: "0", id: "66", unit: "list", endval: null, option: null, mx: 0 },
    "Proje Türü | OSGB": { val: "OSGB", ftype: "0", id: "9", unit: "list", endval: null, option: null, mx: 0 },
    "Proje Türü | İş Güvenliği Uzmanı": { val: "İş Güvenliği Uzmanı", ftype: "0", id: "9", unit: "list", endval: null, option: null, mx: 0 },
    "Proje Türü | PEŞİN-OSGB": { val: "PEŞİN-OSGB", ftype: "0", id: "9", unit: "list", endval: null, option: null, mx: 0 }
  };
  const SORGU_TUM = { "Proje Aktivasyon Durumu | Aktif": SORGU_TUR["Proje Aktivasyon Durumu | Aktif"] };

  const jsonOku = k => { try { return JSON.parse(localStorage.getItem(k) || "null"); } catch (e) { return null; } };
  const jsonYaz = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } };
  // Seçilen Excel'ler bu tarayıcıda saklanır; CRM'de başka sayfada panel açılınca yeniden dosya istenmez (İlker, 11 Aralık).
  // Büyük olduğu için IndexedDB kullanılır (yoksa localStorage). T.C. kolonları ve 11 haneli kimlik benzeri değerler saklanmadan önce silinir.
  const IDB_AD = "katipCrm_v1", IDB_DEPO = "dosya";
  const idbAc = () => new Promise((ok, red) => {
    if (!window.indexedDB) return red(new Error("IndexedDB yok"));
    const r = window.indexedDB.open(IDB_AD, 1);
    r.onupgradeneeded = () => { if (!r.result.objectStoreNames.contains(IDB_DEPO)) r.result.createObjectStore(IDB_DEPO); };
    r.onsuccess = () => ok(r.result); r.onerror = () => red(r.error);
  });
  const dosyaYaz = async (k, v) => {
    try {
      const db = await idbAc();
      await new Promise((ok, red) => { const t = db.transaction(IDB_DEPO, "readwrite"); t.objectStore(IDB_DEPO).put(v, k); t.oncomplete = ok; t.onerror = () => red(t.error); t.onabort = () => red(t.error); });
      db.close(); try { localStorage.removeItem("katipCrm_v1_dosya_" + k); } catch (e) { /* */ } return true;
    } catch (e) { return jsonYaz("katipCrm_v1_dosya_" + k, v); }
  };
  const dosyaOku = async k => {
    try {
      const db = await idbAc();
      const v = await new Promise((ok, red) => { const r = db.transaction(IDB_DEPO).objectStore(IDB_DEPO).get(k); r.onsuccess = () => ok(r.result); r.onerror = () => red(r.error); });
      db.close(); if (v != null) return v;
    } catch (e) { /* localStorage'a bakılır */ }
    return jsonOku("katipCrm_v1_dosya_" + k);
  };
  const tcSil = sayfalar => sayfalar.map(sf => {
    const aoa = (sf.aoa || []).map(r => (r || []).slice()), kol = new Map();
    aoa.slice(0, 25).forEach((r, i) => r.forEach((c, j) => { if (c != null && TC.test(norm(c)) && !kol.has(j)) kol.set(j, i); }));
    aoa.forEach((r, i) => {
      kol.forEach((bi, j) => { if (i > bi && j < r.length) r[j] = null; });
      for (let j = 0; j < r.length; j++) {
        if (r[j] == null) continue;
        if (/^[1-9]\d{10}$/.test(String(r[j]).trim())) r[j] = null;
        else if (typeof r[j] === "string") r[j] = r[j].replace(/(^|\D)[1-9]\d{10}(?!\d)/g, "$1…");
      }
    });
    return Object.assign({}, sf, { aoa });
  });
  const saatYaz = t => { const d = new Date(t), z = n => String(n).padStart(2, "0"); return `${z(d.getDate())}.${z(d.getMonth() + 1)} ${z(d.getHours())}:${z(d.getMinutes())}`; };
  const eskiMi = t => Date.now() - t > 864e5 ? " (1 günden eski, yenilemeniz önerilir)" : "";
  const esc = s => String(s == null ? "" : s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

  // Dış kütüphaneler sürümü sabit adresten ve bütünlük özetiyle (SRI) yüklenir: CDN'deki dosya değiştirilirse tarayıcı çalıştırmaz.
  const scriptYukle = (src, kontrol, ozet) => new Promise(res => {
    if (kontrol()) return res(true);
    const sc = document.createElement("script"); if (ozet) { sc.integrity = ozet; sc.crossOrigin = "anonymous"; } sc.src = src; sc.onload = () => res(!!kontrol()); sc.onerror = () => res(false); document.head.appendChild(sc);
  });
  const xlsxHazir = () => scriptYukle("https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js", () => window.XLSX, "sha384-vtjasyidUo0kW94K5MXDXntzOJpQgBKXmE7e2Ga4LG0skTTLeBi97eFAXsqewJjw");
  const exceljsHazir = () => scriptYukle("https://cdn.jsdelivr.net/npm/exceljs@4.4.0/dist/exceljs.min.js", () => window.ExcelJS, "sha384-Pqp51FUN2/qzfxZxBCtF0stpc9ONI6MYZpVqmo8m20SoaQCzf+arZvACkLkirlPz");

  // ---------- CRM okuma (dosya denetçisi ile aynı yöntem, yalnız okur) ----------
  const al = async (url, opt) => {
    for (let i = 0; i < 3; i++) {
      // 30 sn'de yanıt gelmeyen istek kesilir ve yeniden denenir; okuma takılı kalmaz.
      const ac = typeof AbortController !== "undefined" ? new AbortController() : null;
      const zs = ac ? setTimeout(() => ac.abort(), 30000) : null;
      try { const r = await fetch(url, Object.assign({ credentials: "include" }, opt, ac ? { signal: ac.signal } : {})); if (r.ok) return await r.text(); } catch (e) {}
      finally { if (zs) clearTimeout(zs); }
      await new Promise(r => setTimeout(r, 800 * (i + 1)));
    }
    throw new Error("Okunamadı: " + url);
  };
  const html = t => new DOMParser().parseFromString(t, "text/html");
  // Liste satırının özeti: satırda görünen bir bilgi değişirse proje yeniden okunur (CRM'de değişiklik tarihi listede yok).
  const satirIzi = new Map();
  const izAl = t => { let h = 5381; for (let i = 0; i < t.length; i++) h = ((h << 5) + h + t.charCodeAt(i)) | 0; return (h >>> 0).toString(36) + "." + t.length; };
  function satirIzleri(govde) {
    const re = /selectjob\.php\?aid=(\d+)/g, yer = []; let m;
    while ((m = re.exec(govde))) if (!yer.length || yer[yer.length - 1].id !== m[1]) yer.push({ id: m[1], i: m.index });
    yer.forEach((y, k) => {
      let parca = govde.slice(y.i, k + 1 < yer.length ? yer[k + 1].i : govde.length);
      const tr = parca.search(/<\/tr>/i); if (tr > 0) parca = parca.slice(0, tr);
      satirIzi.set(y.id, izAl(parca.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim()));
    });
  }
  async function projeListesi(sorgu, durdu, tekSayfa) {
    const liste = new Map(); let previous = 0, sayfa = 0;
    while (!durdu()) {
      const body = new URLSearchParams({ shownone: "", sortshowjob: "", qvdatesort: 0, scrolling: sayfa ? 1 : 0, previous,
        orgtypeid: 0, filterclose: "", query: encodeURI(JSON.stringify(sorgu)) });
      const t = await al("/qv_jobs_ajax.php", { method: "POST", body });
      const [govde, baslik = ""] = t.split(":-:-:");
      const ids = [...new Set((govde.match(/selectjob\.php\?aid=(\d+)/g) || []).map(s => s.split("=")[1]))];
      ids.forEach(id => liste.set(id, true)); try { satirIzleri(govde); } catch (e) {}
      const m = baslik.match(/previous=(\d+)/); const endof = /endof=1/.test(baslik);
      durumYaz(`CRM proje listesi alınıyor… ${liste.size}`);
      if (tekSayfa || !ids.length || endof || !m || +m[1] === previous) break;
      previous = +m[1]; sayfa++;
    }
    return [...liste.keys()];
  }
  // Satırdaki id/name özniteliklerinden sayılar; k = özniteliğin kalıbı (ör. "Rowcust_#@0"), satırlar arasında karşılaştırmak için.
  const numaralar = (r, b, v) => {
    const out = [];
    [r, b, v, ...r.querySelectorAll("[id],[name]")].forEach(x => [x.id, x.getAttribute && x.getAttribute("name")].forEach(t => {
      const m = String(t || "").match(/\d+/g); if (!m) return;
      const kal = String(t).replace(/\d+/g, "#");
      m.forEach((n, i) => { const k = kal + "@" + i; if (!out.some(o => o.k === k && o.n === n)) out.push({ k, n }); });
    }));
    return out;
  };
  // CRM proje sayfasında görülen alan adları (değerleri değil): bayi alanının CRM'deki adı bulunamazsa Özet'te listelenir.
  const A_ETIKET = "katipCrm_v1_crmEtiketler";
  const crmEtiketler = new Set((() => { try { return JSON.parse(localStorage.getItem(A_ETIKET)) || []; } catch (e) { return []; } })());
  function crmEtiketTopla(liste) {
    const yeni = liste.filter(e => e && e.length <= 80 && !TC.test(norm(e)) && !crmEtiketler.has(e));
    if (!yeni.length || crmEtiketler.size >= 400) return;
    yeni.forEach(e => crmEtiketler.add(e));
    try { localStorage.setItem(A_ETIKET, JSON.stringify([...crmEtiketler])); } catch (e) {}
  }
  async function projeOku(pid) {
    const d = html(await al("/selectjob.php?aid=" + pid));
    const alanlar = {}; let bolgeAlan = null; const kalib = [], gizli = [];
    const gizliMi = el => { for (let e = el; e && e.getAttribute; e = e.parentElement) { if (e.hasAttribute("hidden") || /display\s*:\s*none|visibility\s*:\s*hidden/i.test(e.getAttribute("style") || "")) return true; } return false; };
    d.querySelectorAll('[id^="Rowcust_"]').forEach(r => {
      const b = r.querySelector('[id^="custhead"]'), v = r.querySelector('[id^="custvalue"]');
      if (!b || !v) return;
      const c = v.cloneNode(true); c.querySelectorAll('script,style,input,[id^="lineno"]').forEach(x => x.remove());
      const etiket = b.textContent.replace(/\s+/g, " ").trim(), deger = c.textContent.replace(/\s+/g, " ").trim();
      if (etiket && !(etiket in alanlar)) alanlar[etiket] = deger;
      // Sayfada gizli satır (İlker, 11 Aralık 21:42): DSP alanı yalnız DSP'li projede görünür, gizlenince eski değer HTML'de kalıyor
      // ("CRM'de öyle bir şey yazmıyor"). Gizli DSP satırının değeri DSP ataması sayılmaz.
      if (etiket && /(\bdsp\b|diger sag)/.test(norm(etiket)) && gizliMi(r)) gizli.push(etiket);
      // Hizmet Kapsam Alanı satırının alan numarası adayları: CRM proje listesi süzgecinde bu numara kullanılır.
      if (!bolgeAlan && KAPSAM_RE.test(norm(etiket))) {
        bolgeAlan = { etiket, deger, numaralar: numaralar(r, b, v) };
      }
      // Sınama: liste sorgusunda Proje Aktivasyon Durumu 66, Proje Türü 9 numarasıyla geçer. Bu satırlarda
      // o numaranın hangi öznitelikte durduğu, Hizmet Kapsam satırında doğru numarayı seçmeye yarar.
      const ne = norm(etiket);
      if (/^proje aktivasyon durumu/.test(ne)) kalib.push(...numaralar(r, b, v).filter(x => x.n === "66").map(x => x.k));
      else if (/^proje turu/.test(ne)) kalib.push(...numaralar(r, b, v).filter(x => x.n === "9").map(x => x.k));
    });
    if (bolgeAlan) {
      // Sınamada tutan öznitelikteki numara öne alınır; tekrarlar atılır.
      const sira = [...bolgeAlan.numaralar.filter(x => kalib.includes(x.k)), ...bolgeAlan.numaralar.filter(x => !kalib.includes(x.k))];
      bolgeAlan = { etiket: bolgeAlan.etiket, deger: bolgeAlan.deger, adaylar: [...new Set(sira.map(x => x.n))], kalib: kalib.length ? [...new Set(kalib)] : null };
    }
    // Bayi / referans / satış kanalı alanı proje alanları arasında yoksa sayfanın geri kalanında da aranır (İlker, 11 Aralık:
    // 0.22'de 406 projede alan bulunamadı). Kısa bir etiketin hemen yanındaki öğe değer sayılır.
    if (!Object.keys(alanlar).some(e => BAYI_RE.test(norm(e)))) {
      d.querySelectorAll("td,th,label,span,b,strong,div,dt").forEach(el => {
        if (el.children.length > 1) return;
        const t = el.textContent.replace(/\s+/g, " ").trim().replace(/:$/, "");
        if (!t || t.length > 60 || !BAYI_RE.test(norm(t)) || t in alanlar) return;
        const v = el.nextElementSibling || (el.parentElement && el.parentElement.nextElementSibling);
        alanlar[t] = v ? v.textContent.replace(/\s+/g, " ").trim().slice(0, 200) : "";
      });
    }
    crmEtiketTopla(Object.keys(alanlar));
    // "Bayi-Referans Kanalı" proje kartında değil şirket kartında (İlker, 11 Aralık 22:20). Projenin bağlı olduğu şirketin kartı
    // yalnız okunur (GET); aynı şirket bir okumada bir kez açılır. Bağlantı bulunamazsa sirket.yok yazılır, raporda belirtilir.
    let sirket = null;
    try { sirket = await sirketKanali(d); } catch (e) { sirket = { hata: String((e && e.message) || e).slice(0, 60) }; }
    // Yalnız gereken alanlar saklanır.
    const gerekli = Object.fromEntries(Object.entries(alanlar).filter(([e]) => /(sicil|calisan sayisi|tehlike|atama turu|proje turu|atanan|dsp|diger sag|sure|dakika|\bdk\b|birlestirme|hiz(met)? kapsam|bayi|referans|kanal|adres|^il$|^sehir$|proje ili|isyeri ili|verilen il|hizmet ili)/.test(norm(e)) && !TC.test(norm(e))));
    const metin = (d.body ? d.body.textContent : "").replace(/\s+/g, " ");
    const m = metin.match(/gönder\s+(.*?)\s+(S\d+)\s+Müşteri\s+(.*?)\s+İlgili/);
    return { pid, proje: m ? m[1] : "", projeNo: m ? m[2] : "S" + pid, musteri: m ? m[3] : "", alanlar: gerekli, bolgeAlan, gizli, sirket, bk: 4 };
  }
  // Proje sayfasından şirket (müşteri) kartının adresi: yalnız görüntüleme sayfası (select/show/view/detail), düzenleme/silme değil.
  function sirketAdresi(d) {
    const aday = [];
    for (const a of d.querySelectorAll("a[href]")) {
      const h = a.getAttribute("href") || "";
      const m = h.match(/^\/?([a-z_]*?(cust|musteri|company|firma|sirket|account|org)[a-z_]*\.php)\?(?:[^#]*&)?([a-z_]*id)=(\d+)/i);
      if (!m || /(del|sil|remove|update|save|edit|duzen|doclist|ajax)/i.test(m[1]) || !/(select|show|view|detail|goster|kart|card)/i.test(m[1])) continue;
      aday.push({ url: "/" + m[1] + "?" + m[3] + "=" + m[4], id: m[4], metin: a.textContent.replace(/\s+/g, " ").trim() });
    }
    return aday[0] || null;
  }
  const sirketOnbellek = new Map();
  async function sirketKanali(d) {
    const a = sirketAdresi(d); if (!a) return { yok: true };
    if (sirketOnbellek.has(a.id)) return sirketOnbellek.get(a.id);
    const s = html(await al(a.url)), alan = {};
    s.querySelectorAll('[id^="Rowcust_"]').forEach(r => {
      const b = r.querySelector('[id^="custhead"]'), v = r.querySelector('[id^="custvalue"]'); if (!b || !v) return;
      const c = v.cloneNode(true); c.querySelectorAll("script,style,input").forEach(x => x.remove());
      const e = b.textContent.replace(/\s+/g, " ").trim(); if (e && !(e in alan)) alan[e] = c.textContent.replace(/\s+/g, " ").trim();
    });
    if (!Object.keys(alan).some(e => BAYI_RE.test(norm(e)))) s.querySelectorAll("td,th,label,span,b,strong,div,dt").forEach(el => {
      if (el.children.length > 1) return;
      const t = el.textContent.replace(/\s+/g, " ").trim().replace(/:$/, "");
      if (!t || t.length > 60 || !BAYI_RE.test(norm(t)) || t in alan) return;
      const v = el.nextElementSibling || (el.parentElement && el.parentElement.nextElementSibling);
      alan[t] = v ? v.textContent.replace(/\s+/g, " ").trim().slice(0, 200) : "";
    });
    crmEtiketTopla(Object.keys(alan).map(e => "Şirket kartı: " + e));
    const bul = Object.entries(alan).find(([e]) => /bayi.?referans/.test(norm(e))) || Object.entries(alan).find(([e]) => BAYI_RE.test(norm(e)));
    const sonuc = { id: a.id, etiket: bul ? bul[0] : "", deger: bul ? String(bul[1] || "").trim() : "" };
    sirketOnbellek.set(a.id, sonuc); return sonuc;
  }

  // Bölge süzgeci (İlker, 11 Aralık): CRM proje listesi yalnız Hizmet Kapsam Alanı bu bölge olan projelerle alınır,
  // diğer projelerin sayfası hiç açılmaz. Alan numarası bölgedeki bir projenin sayfasından bulunur, süzgeç sınanır
  // (sonuç boş değil, tüm listeden küçük ve o projeyi içeriyor) ve hatırlanır. Kurulamazsa tüm projeler okunur, bölgeye göre ayıklanır.
  const suzgecSorgu = (sorgu, s) => Object.assign({}, sorgu, { [(s.etiket || "Hizmet Kapsam Alanı") + " | " + s.val]: { val: s.val, ftype: "0", id: String(s.id), unit: "list", endval: null, option: null, mx: 0 } });
  async function bolgeListesi(sorgu, anahtar, durdu, ob) {
    const okunan = new Map();
    const kayitli = jsonOku(A_SUZGEC);
    if (kayitli && kayitli.anahtar === anahtar && kayitli.id && kayitli.val) {
      durumYaz(`CRM proje listesi "${kayitli.val}" süzgeciyle alınıyor…`);
      const ids = await projeListesi(suzgecSorgu(sorgu, kayitli), durdu);
      if (ids.length) return { ids, suzgec: kayitli, okunan };
    }
    const tum = await projeListesi(sorgu, durdu);
    const tani = { acilan: 0, alanli: 0, degerler: {}, denenen: [], kalib: null, sebep: "" };
    const bitti = sebep => (tani.sebep = sebep, { ids: tum, suzgec: null, okunan, tumSay: tum.length, tani });
    // Önce önbellekte bölgesi tutan projeler denenir; yoksa listeden sırayla birkaç proje açılır.
    const onbellekte = tum.filter(id => ob[id] && ob[id].p && bolgeDurumu(crmKaydi(ob[id].p), anahtar) === "ic");
    const adaylar = [...onbellekte.slice(0, 3), ...tum.filter(id => !onbellekte.includes(id)).slice(0, 40)];
    let alan = null, icPid = null;
    for (let j = 0; j < adaylar.length && !durdu(); j++) {
      const pid = adaylar[j];
      durumYaz(`Bölge süzgeci kuruluyor: "${anahtar}" bölgesinden bir proje aranıyor (${j + 1})…`);
      let p; try { p = await projeOku(pid); } catch (e) { continue; }
      okunan.set(pid, p); tani.acilan++;
      const ba = p.bolgeAlan; if (!ba) continue;
      tani.alanli++; if (ba.kalib) tani.kalib = ba.kalib;
      if (ba.deger) tani.degerler[ba.deger] = (tani.degerler[ba.deger] || 0) + 1;
      if (!alan) alan = ba;
      if (ba.deger && bolgeDurumu({ bolge: ba.deger }, anahtar) === "ic") { alan = ba; icPid = pid; break; }
    }
    if (durdu()) return bitti("durduruldu");
    if (!alan) return bitti("alan");
    // Bölgedeki bir projenin değeri yoksa İlker'in yazdığı değer denenir (anahtarla uyuşuyorsa).
    const deger = icPid ? alan.deger : bolgeDurumu({ bolge: BOLGE_DEGER_ORNEK }, anahtar) === "ic" ? BOLGE_DEGER_ORNEK : "";
    if (!deger) return bitti("deger");
    for (const id of alan.adaylar.slice(0, 8)) {
      if (durdu()) return bitti("durduruldu");
      const s = { anahtar, id, val: deger, etiket: alan.etiket };
      tani.denenen.push(id);
      durumYaz(`Bölge süzgeci sınanıyor: "${deger}" (alan no ${id})…`);
      // İlk sayfa süzgeçsiz listeyle aynıysa CRM bu numarayı tanımadı demektir; tüm liste boşuna alınmaz.
      const ilk = await projeListesi(suzgecSorgu(sorgu, s), durdu, true);
      if (!ilk.length || ilk.join() === tum.slice(0, ilk.length).join()) continue;
      const ids = await projeListesi(suzgecSorgu(sorgu, s), durdu);
      if (!ids.length || ids.length >= tum.length || (icPid && !ids.includes(icPid))) continue;
      // Doğrulama: süzülen listenin ilk iki projesi gerçekten bu bölgede mi?
      let dogru = true;
      for (const pid of ids.slice(0, 2)) {
        let p = okunan.get(pid); if (!p) { try { p = await projeOku(pid); okunan.set(pid, p); } catch (e) { continue; } }
        if (bolgeDurumu({ bolge: p.bolgeAlan && p.bolgeAlan.deger }, anahtar) !== "ic") { dogru = false; break; }
      }
      if (dogru) { jsonYaz(A_SUZGEC, s); return { ids, suzgec: s, okunan, tumSay: tum.length }; }
    }
    return bitti("numara");
  }
  // Süzgeç kurulamadığında İlker'e ne olduğunu açıkça söyleyen metin (kişisel veri içermez).
  function suzgecSebebi(t, anahtar) {
    if (!t) return "";
    const deg = Object.entries(t.degerler).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([v, n]) => `${v} (${n})`).join(", ");
    if (t.sebep === "alan") return `${t.acilan} proje sayfası açıldı, hiçbirinde "Hizmet Kapsam Alanı" / "Hiz Kapsama Alanı" satırı bulunamadı.`;
    if (t.sebep === "deger") return `Alan bulundu ama açılan ${t.acilan} projede "${anahtar}" değeri yok. Görülen değerler: ${deg || "hep boş"}.`;
    if (t.sebep === "numara") return `Alan ve değer bulundu ama CRM listesi bu alanla süzülmedi (denenen alan no: ${t.denenen.join(", ") || "yok"}; numara sınaması ${t.kalib ? "tuttu" : "tutmadı"}).`;
    if (t.sebep === "durduruldu") return "Durduruldu.";
    return "";
  }

  // ---------- Excel ----------
  async function excelOku(dosya) {
    if (!(await xlsxHazir())) throw new Error("Excel okuma kütüphanesi yüklenemedi (internet bağlantısını kontrol edin)");
    // cellStyles: Katip "Atama Durumu" dosyasında sözleşme durumu hücre rengiyle verilir.
    const wb = window.XLSX.read(new Uint8Array(await dosya.arrayBuffer()), { type: "array", cellDates: false, raw: false, cellStyles: true });
    // Sicil gibi uzun sayıları kaybetmemek için hücrenin Excel'de görünen metni alınır; sayı hücresi işaretlenir.
    const sayfalar = wb.SheetNames.map(ad => {
      const ws = wb.Sheets[ad]; const ref = ws["!ref"]; if (!ref) return { ad, aoa: [] };
      const R = window.XLSX.utils.decode_range(ref); const aoa = [], renk = [];
      for (let r = R.s.r; r <= R.e.r; r++) {
        const row = [], rr = [];
        for (let c = R.s.c; c <= R.e.c; c++) {
          const h = ws[window.XLSX.utils.encode_cell({ r, c })];
          const fg = h && h.s && h.s.fgColor && h.s.fgColor.rgb ? String(h.s.fgColor.rgb).toUpperCase().slice(-6) : "";
          rr.push(fg);
          if (!h) { row.push(null); continue; }
          row.push(h.t === "n" ? h.v : (h.w != null ? h.w : h.v));
        }
        aoa.push(row); renk.push(rr);
      }
      return { ad, aoa, renk };
    });
    return sayfalar.filter(s => s.aoa.length);
  }
  const RENK = { sari: "FFFFF2CC", kirmizi: "FFF8CBAD", gri: "FFE7E6E6" };
  const RENK_AD = { sari: "Sarı", kirmizi: "Kırmızı", gri: "Gri" };
  // Kurumsal, sade görünüm (İlker, 11 Aralık): koyu mavi başlık, ince çizgiler, süzgeç, dondurulmuş başlık; sayfa üstünde açıklama ve renk anlamı.
  async function excelYaz(dosyaAdi, sayfalar, vurgu) {
    if (!(await exceljsHazir())) throw new Error("Excel yazma kütüphanesi yüklenemedi");
    const wb = new window.ExcelJS.Workbook();
    const ince = { style: "thin", color: { argb: "FFD9D9D9" } }, cerceve = { top: ince, left: ince, bottom: ince, right: ince };
    const dolgu = argb => ({ type: "pattern", pattern: "solid", fgColor: { argb } });
    for (const s of sayfalar) {
      const ws = wb.addWorksheet(s.ad.slice(0, 31), s.sekmeRenk ? { properties: { tabColor: { argb: s.sekmeRenk } } } : {});
      ws.properties.defaultRowHeight = 16;
      let ust = 0;
      if (s.baslik) { ws.addRow([s.baslik]); ust++; ws.getRow(ust).font = { bold: true, size: 12 }; }
      if (!s.ozet && (s.aciklama || s.lejant)) {
        ws.addRow([s.ad + (s.aciklama ? ": " + s.aciklama : "")]); ust++;
        ws.getRow(ust).font = { bold: true, size: 12, color: { argb: "FF1F3864" } };
        for (const [renk, metin] of s.lejant || []) {
          ws.addRow([RENK_AD[renk] || renk, metin]); ust++;
          const h = ws.getRow(ust).getCell(1); h.fill = dolgu(RENK[renk] || RENK.sari); h.border = cerceve; h.font = { bold: true, size: 10 };
          ws.getRow(ust).getCell(2).font = { size: 10, color: { argb: "FF404040" } };
        }
        ws.addRow([]); ust++;
        // Sayım tablosu (Haftalık Kontrol): başlık açık mavi, son satır (toplam) kalın.
        if (s.ustTablo) {
          s.ustTablo.forEach((r, i) => {
            ws.addRow(r); ust++;
            const row = ws.getRow(ust);
            for (let c = 1; c <= r.length; c++) {
              const h = row.getCell(c); h.border = cerceve; h.font = { size: 10, bold: !i || i === s.ustTablo.length - 1 };
              if (!i) h.fill = dolgu("FFDDEBF7"); else if (i === s.ustTablo.length - 1) h.fill = dolgu("FFF2F2F2");
              if (c > 1) h.alignment = { horizontal: "center" };
            }
          });
          ws.addRow([]); ust++;
        }
        for (const m of s.ustNot || []) { ws.addRow([m]); ust++; ws.getRow(ust).font = { size: 10, italic: true, color: { argb: "FF404040" } }; }
        if (s.ustNot && s.ustNot.length) { ws.addRow([]); ust++; }
      }
      s.satirlar.forEach(r => ws.addRow(r.map(v => v == null ? "" : v)));
      const enGenis = [];
      s.satirlar.forEach((r, ri) => r.forEach((v, i) => { const l = String(v == null ? "" : v).length; enGenis[i] = Math.max(enGenis[i] || 10, Math.min(s.ozet ? 90 : 48, (ri ? l : Math.min(l, 24)) + 2)); }));
      enGenis.forEach((w, i) => { ws.getColumn(i + 1).width = w; });
      const son = ust + s.satirlar.length, nk = Math.max(...s.satirlar.map(r => r.length), 1);
      if (!s.ozet) {
        const bas = ws.getRow(ust + 1);
        bas.height = 32;
        for (let c = 1; c <= nk; c++) {
          const h = bas.getCell(c);
          h.font = { bold: true, color: { argb: "FFFFFFFF" }, size: 10 }; h.fill = dolgu("FF1F3864"); h.border = cerceve;
          h.alignment = { vertical: "middle", wrapText: true };
        }
        for (let r = ust + 2; r <= son; r++) {
          const row = ws.getRow(r);
          for (let c = 1; c <= nk; c++) { const h = row.getCell(c); h.border = cerceve; h.font = { size: 10 }; h.alignment = { vertical: "top", wrapText: enGenis[c - 1] >= 48 }; }
        }
        ws.views = [{ state: "frozen", ySplit: ust + 1, showGridLines: false }];
        if (!s.bolumler && s.satirlar.length > 1) ws.autoFilter = { from: { row: ust + 1, column: 1 }, to: { row: ust + 1, column: nk } };
        if (s.bolumler) s.satirlar.forEach((r, i) => {
          if (i && r.length && r.slice(1).every(v => v === "" || v == null)) {
            const row = ws.getRow(ust + i + 1); row.font = { bold: true, size: 10 };
            for (let c = 1; c <= nk; c++) row.getCell(c).fill = dolgu(RENK.gri);
            row.getCell(1).alignment = { vertical: "middle", wrapText: false };
          }
        });
      } else {
        ws.views = [{ showGridLines: false }];
        s.satirlar.forEach((r, i) => {
          const row = ws.getRow(ust + i + 1);
          if (!i) { row.font = { bold: true, size: 16, color: { argb: "FF1F3864" } }; row.height = 26; return; }
          if (r[0] && (r[1] === "" || r[1] == null) && /^[A-ZÇĞİÖŞÜ ]+$/.test(String(r[0]))) { row.font = { bold: true, size: 11, color: { argb: "FFFFFFFF" } }; row.getCell(1).fill = dolgu("FF1F3864"); row.getCell(2).fill = dolgu("FF1F3864"); return; }
          if (r[0]) { row.getCell(1).font = { bold: true, size: 10 }; row.getCell(2).font = { size: 10 }; row.getCell(2).alignment = { wrapText: true, vertical: "top" }; row.getCell(1).alignment = { vertical: "top" }; }
        });
      }
      for (const [r, c, renk] of (vurgu && vurgu[s.ad]) || []) ws.getRow(r + ust + 1).getCell(c + 1).fill = dolgu(RENK[renk] || RENK.sari);
      ws.pageSetup = { orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0, paperSize: 9 };
    }
    const buf = await wb.xlsx.writeBuffer();
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
    a.download = dosyaAdi; document.body.appendChild(a); a.click(); a.remove();
    if (typeof window !== "undefined") window.__katipSonDosya = { url: a.href, ad: dosyaAdi };
  }

  // ---------- kurallar (M9) ----------
  async function kurallariAl() {
    // Deneme: kurallar koddaki MEVZUAT tablosundan gelir (kurallar.json canlı sürümün dosyası, değiştirilmez).
    if (VARSAYILAN_KURALLAR.mevzuat) return { k: VARSAYILAN_KURALLAR, uyari: "" };
    try {
      if (!KOK) throw 0;
      const r = await fetch(KOK + "kurallar.json", { cache: "no-store" }); if (!r.ok) throw 0;
      const k = await r.json(); if (!k.dakika_calisan_basina_ay) throw 0;
      return { k, uyari: "" };
    } catch (e) { return { k: VARSAYILAN_KURALLAR, uyari: "kurallar.json okunamadı; yerleşik süreler kullanıldı" }; }
  }

  // ---------- panel ----------
  // Görünüm (İlker onayı, 11 Aralık): yumuşak pastel, büyük düğmeler. Panel Shadow DOM içinde; CRM sayfasının stilleri karışmaz.
  const KAT_CSS = `
  :host{all:initial}
  .kp{position:fixed;top:32px;right:20px;width:600px;max-width:calc(100vw - 40px);max-height:88vh;z-index:2147483000;display:flex;flex-direction:column;
    background:#F7FAFA;border:1px solid #DFE7E9;border-radius:20px;box-shadow:0 12px 40px rgba(31,45,58,.16);overflow:hidden;
    font:14px/1.45 Inter,system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif;color:#1F2D3A;text-align:left}
  .kp *{box-sizing:border-box}
  .ust{display:flex;align-items:center;gap:12px;padding:14px 18px;background:#fff;border-bottom:1px solid #E8EEF0;cursor:move;user-select:none;touch-action:none}
  .ust button{cursor:pointer}
  .kp.kucuk{width:360px;max-height:none}.kp.kucuk .govde{display:none}.kp.kucuk .ust{border-bottom:0}.kp.kucuk .bas span{display:none}
  .ikon{width:40px;height:40px;border-radius:12px;background:#E2F1EE;display:flex;align-items:center;justify-content:center;flex:none}
  .bas{flex:1;min-width:0}.bas b{display:block;font-size:16px;font-weight:600}.bas span{font-size:12px;color:#5D6C7A}
  .chip{font-size:12px;font-weight:500;padding:4px 10px;border-radius:999px;background:#EEF3F2;color:#3F5060;white-space:nowrap}
  .kapat{width:36px;height:36px;border:1px solid #D5DFE2;border-radius:10px;background:#fff;color:#3F5060;font-size:18px;line-height:1;cursor:pointer}
  .kapat:hover{background:#F1F5F6}
  .govde{padding:16px 18px 18px;overflow:auto;display:flex;flex-direction:column;gap:12px}
  .adimlar{display:flex;gap:8px}
  .adim{flex:1;display:flex;align-items:center;gap:8px;padding:8px 10px;border-radius:12px;background:#fff;border:1px solid #E3EBED;font-size:12px;color:#5D6C7A}
  .adim i{font-style:normal;width:22px;height:22px;border-radius:50%;display:flex;align-items:center;justify-content:center;background:#EEF3F2;color:#3F5060;font-weight:600;flex:none}
  .adim.ok{border-color:#BFE3D2;background:#F2FAF6;color:#1E6B4F}.adim.ok i{background:#2F8F83;color:#fff}
  .gorunum{display:flex;flex-direction:column;gap:12px}.gorunum[hidden],.kart[hidden]{display:none}
  button.is{display:flex;align-items:center;gap:12px;width:100%;text-align:left;padding:12px 14px;background:#fff;border:1px solid #E3EBED;border-radius:14px;cursor:pointer;font:inherit;color:inherit}
  button.is:hover{border-color:#9FD3CB;background:#F7FCFB}
  button.is i{font-style:normal;width:32px;height:32px;border-radius:10px;background:#E2F1EE;color:#226E65;font-weight:700;display:flex;align-items:center;justify-content:center;flex:none}
  button.is b{display:block;font-size:14px;font-weight:600}button.is small{display:block;font-size:12px;color:#5D6C7A;margin-top:2px}
  button.is::after{content:"›";margin-left:auto;padding-left:8px;font-size:22px;color:#8A97A3}
  button.is.ikincil{background:transparent;border-style:dashed}button.is.baska{opacity:.75}
  .isbas{display:flex;align-items:center;gap:12px}.isbas b{font-size:16px;font-weight:600}
  button.geri{height:34px;padding:0 12px;border:1px solid #D5DFE2;border-radius:10px;background:#fff;color:#3F5060;font:inherit;font-size:13px;cursor:pointer;flex:none}
  button.geri:hover{background:#F1F5F6}
  .kart.ok{border-color:#BFE3D2}.kart.ok h3 i{background:#2F8F83;color:#fff}
  .kart.ok h3::after{content:"Hazır";margin-left:auto;font-size:12px;font-weight:500;color:#1E6B4F;background:#E4F4EC;padding:2px 8px;border-radius:999px}
  .kart{background:#fff;border:1px solid #E3EBED;border-radius:16px;padding:14px 16px}
  .kart h3{margin:0 0 4px;font-size:15px;font-weight:600;display:flex;align-items:center;gap:8px}
  .kart h3 i{font-style:normal;width:24px;height:24px;border-radius:8px;background:#E2F1EE;color:#226E65;font-size:13px;display:flex;align-items:center;justify-content:center}
  .not{font-size:12px;color:#5D6C7A}
  .satir{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-top:10px}
  .satir>label.ad{min-width:150px;font-size:13px;color:#3F5060}
  .anah{display:flex;align-items:center;gap:8px;font-size:13px;cursor:pointer;margin-right:14px}
  .anah input{appearance:none;-webkit-appearance:none;width:34px;height:20px;border-radius:999px;background:#D5DFE2;position:relative;cursor:pointer;margin:0;flex:none;transition:background .15s}
  .anah input::after{content:"";position:absolute;top:2px;left:2px;width:16px;height:16px;border-radius:50%;background:#fff;box-shadow:0 1px 2px rgba(0,0,0,.2);transition:left .15s}
  .anah input:checked{background:#2F8F83}.anah input:checked::after{left:16px}
  input[type=text],input:not([type]),input[type=month],select{height:36px;padding:0 10px;border:1px solid #D5DFE2;border-radius:10px;background:#fff;font:inherit;font-size:13px;color:#1F2D3A}
  input:focus,select:focus,button:focus-visible{outline:2px solid #9FD3CB;outline-offset:1px}
  input[type=file]{font:inherit;font-size:13px;color:#3F5060;max-width:100%}
  input[type=file]::file-selector-button{height:36px;padding:0 14px;margin-right:10px;border:1px dashed #9FC9C2;border-radius:10px;background:#F2FAF8;color:#226E65;font:inherit;font-weight:600;cursor:pointer}
  button.d{height:44px;padding:0 18px;border-radius:12px;font:inherit;font-weight:600;cursor:pointer;border:1px solid transparent}
  button.d1{background:#2F8F83;color:#fff;box-shadow:0 2px 6px rgba(47,143,131,.3)}button.d1:hover{background:#226E65}
  button.d2{background:#fff;color:#3F5060;border-color:#D5DFE2;font-weight:500}button.d2:hover{background:#F1F5F6}
  button.d3{background:#E2F1EE;color:#226E65;border-color:#BFE0DA}button.d3:hover{background:#D3EAE5}
  button.buyuk{width:100%;height:52px;font-size:15px}
  button:disabled{cursor:not-allowed;opacity:.55;box-shadow:none}
  details.ak{background:#fff;border:1px solid #E3EBED;border-radius:14px;padding:0 16px}
  details.ak summary{list-style:none;cursor:pointer;padding:12px 0;font-weight:600;font-size:14px;display:flex;align-items:center;gap:8px}
  details.ak summary::-webkit-details-marker{display:none}
  details.ak summary::after{content:"";margin-left:auto;width:8px;height:8px;border-right:2px solid #8A97A3;border-bottom:2px solid #8A97A3;transform:rotate(45deg);transition:transform .15s}
  details.ak[open] summary::after{transform:rotate(-135deg)}
  details.ak summary span{font-weight:400;font-size:12px;color:#5D6C7A}
  details.ak>div{padding:0 0 14px}
  .uyari{display:none;background:#FDF3E1;border:1px solid #F1CF9C;color:#6B4200;border-radius:12px;padding:10px 12px;font-size:13px}
  .durum{padding:12px 14px;border-radius:12px;background:#E4F4EC;color:#1E5A44;white-space:pre-wrap;font-size:13px;min-height:20px}
  .durum:empty{display:none}
  .durum.hata{background:#FCEDEB;color:#A3322A}
  .durum a{display:block;margin-top:8px;color:#226E65;font-weight:600}
  table{border-collapse:collapse;font-size:12px}td{padding:3px 8px 3px 0}
  td select{height:30px;font-size:12px}`;
  const IKON = `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#2F8F83" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 7h11M8 12h11M8 17h11"/><path d="M4 7h.01M4 12h.01M4 17h.01"/></svg>`;
  const kabuk = document.createElement("div");
  kabuk.id = "katip-crm-host";
  const golge = kabuk.attachShadow ? kabuk.attachShadow({ mode: "open" }) : kabuk;
  const stil = document.createElement("style"); stil.textContent = KAT_CSS; golge.appendChild(stil);
  const kutu = document.createElement("div");
  kutu.className = "kp";
  kutu.innerHTML = `
  <div class="ust"><div class="ikon">${IKON}</div>
    <div class="bas"><b>Katip–CRM Eşleştirici</b><span>Yalnız okur: Katip'e ve CRM'e hiçbir şey yazmaz</span></div>
    <span class="chip" title="Açık olan kod">v${SURUM} · ${esc0(DERLEME)}</span><button class="kapat" data-k="kucult" title="Küçült (yeniden basınca açılır)">–</button><button class="kapat" data-k="kapat" title="Kapat">×</button></div>
  <div class="govde">
    <div class="uyari" data-k="kuraluyari"></div>
    <div class="gorunum" data-k="v-menu">
      <div class="not">Yapacağınız işi seçin. Her iş neye ihtiyaç duyduğunu ve hangi dosyanın ineceğini kendi ekranında gösterir.</div>
      <button class="is" data-git="esles"><i>1</i><span><b>Atama kontrolü (CRM ↔ Katip)</b><small>CRM'de olup Katip'te ataması olmayan, düşen, kişisi ya da süresi farklı firmalar</small></span></button>
      <button class="is" data-git="firma"><i>2</i><span><b>Firma raporu (Fuzul, Rossmann…)</b><small>Grup firmanın şantiyeleri ayrı sayfalarda, güncel Katip durumu</small></span></button>
      <button class="is" data-git="pers"><i>3</i><span><b>Personel kalan süreleri (dakika)</b><small>Uzman, hekim ve DSP kalan dakikaları, vize uyarısı</small></span></button>
      <button class="is" data-git="ay"><i>4</i><span><b>Aylık çalışan sayısı</b><small>Firma başına günlük çalışan sayıları ve aylık ortalama</small></span></button>
      <button class="is baska" data-git="oku"><i>5</i><span><b>Katip'i oku (sekmeler ve tüm sayfalar)</b><small>Katip'te çalışır</small></span></button>
      <button class="is baska" data-git="plan"><i>6</i><span><b>Çoklu atama yap</b><small>Katip'te çalışır: firma altında kişi seç, plana ekle, hepsini birden</small></span></button>
      <button class="is baska" data-git="canli"><i>7</i><span><b>Aynı rolde birden fazla sözleşme</b><small>Katip'te çalışır</small></span></button>
      <button class="is baska" data-git="soz"><i>8</i><span><b>Çoklu hizmet sözleşmesi</b><small>Katip'te çalışır</small></span></button>
      <button class="is baska" data-git="psz"><i>10</i><span><b>Çoklu personel sözleşmesi</b><small>Katip'te çalışır</small></span></button>
      <button class="is ikincil" data-git="ayar"><i>⚙</i><span><b>Ayarlar</b><small>Bölge, CRM görev saati birimi, önbellek</small></span></button>
      <div class="not" data-k="menuozet"></div>
    </div>
    <div class="gorunum" data-k="v-is" hidden>
      <div class="isbas"><button class="geri" data-k="geri">← Ana menü</button><b data-k="isad"></b></div>
      <div class="not" data-k="isacik"></div>
      <div class="kart" data-kart="crm"><h3><i></i>CRM projelerini okuyun</h3>
        <div class="not" data-k="crmozet"></div>
        <div class="satir"><button class="d d1" data-k="crm">CRM projelerini oku</button><button class="d d2" data-k="dur" disabled>Durdur</button><span class="not" data-k="crmdurum"></span></div></div>
      <div class="kart" data-kart="katip"><h3><i></i>Katip Excel'ini seçin</h3>
        <div class="not">Katip Otomasyonu › 4. Hizmet Alan İşyerleri İSG Sözleşme Durumu › Raporu Oluştur ve İndir. "Atama Durumu" sayfasında çalışan sayısı da vardır. Ya da Katip › Süreç Yönetimi › İSG Hizmet Sözleşmeleri sekmelerinin "Tümünü Dışa aktar" Excel'leri (birden çok seçilebilir; otomatik onay izni de okunur). T.C. kolonları okunmaz.</div>
        <div class="satir"><input type="file" data-k="katipdosya" accept=".xlsx,.xls,.csv" multiple></div><div class="not" data-k="katipdurum"></div><div data-k="katipkolon" style="margin-top:8px"></div></div>
      <div class="kart" data-kart="firma"><h3><i></i>Firmayı seçin</h3>
        <div class="satir" style="margin-top:0"><label class="ad">Firma</label><select data-k="grupfirma"></select><span class="not" data-k="gruptakvim"></span></div>
        <div class="satir"><label class="ad">Adlar (virgülle)</label><input data-k="grupad" style="width:230px"></div>
        <div class="not" style="margin-top:4px">CRM müşteri ya da proje adında aranır.</div>
        <div class="satir"><label class="ad">Önceki Excel'i (bir kez)</label><input type="file" data-k="grupornek" accept=".xlsx,.xls"><span class="not" data-k="grupornekbilgi"></span></div></div>
      <div class="kart" data-kart="pers"><h3><i></i>Katip personel Excel'ini seçin</h3>
        <div class="not">Katip Otomasyonu › 3. Personellerin Kalan Dakikalarını Göster › Raporu İndir. T.C. kimlik no raporda yalnız maskeli görünür (123******90); tam hali hiçbir yere yazılmaz.</div>
        <div class="satir"><input type="file" data-k="persdosya" accept=".xlsx,.xls,.csv"></div><div class="not" data-k="persdurum"></div><div data-k="perskolon" style="margin-top:8px"></div></div>
      <div class="kart" data-kart="ay"><h3><i></i>Ayı seçin</h3>
        <div class="not">Çalışan sayıları, Atama kontrolü raporu her alındığında bu tarayıcıda birikir.</div>
        <div class="satir"><input type="month" data-k="ay"><span class="not" data-k="gecmisbilgi"></span></div></div>
      <div class="kart" data-kart="ayar"><h3><i></i>Ayarlar</h3>
        <div class="satir"><label class="ad">Bölge (Hizmet Kapsam Alanı)</label><input data-k="bolge" style="width:170px" placeholder="NAZTEKNİK"></div>
        <div class="not" style="margin-top:4px">Yalnız bu bölgenin projeleri okunur. Boş bırakırsanız tüm bölgeler okunur.</div>
        <div class="satir"><label class="ad">CRM görev saati birimi</label><select data-k="birim"><option value="saat">Saat</option><option value="dk">Dakika</option><option value="">Bilinmiyor (süre farkı işaretlenmez)</option></select></div>
        <div class="not" style="margin-top:4px">Raporlarda süreler her zaman dakika olarak yazılır; saat ise 60 ile çarpılır.</div>
        <div class="satir"><label class="anah"><input type="checkbox" data-k="tum" checked>Tüm aktif projeler</label><label class="anah"><input type="checkbox" data-k="yeniden">Önbelleği yenile</label></div>
        <div class="not" style="margin-top:4px">Tüm aktif projeler açıkken yalnız hekim ve yalnız DSP projeleri de gelir. Önbelleği yenile: projeler yeniden okunur (yavaş).</div></div>
      <div class="kart" data-kart="rapor"><h3><i></i>Raporu indirin</h3><div class="not">İnecek dosya: Katip_CRM_Eslestirme_<span data-k="tarih1"></span>.xlsx</div>
        <div class="satir"><button class="d d1 buyuk" data-k="rapor" style="opacity:.55">Atama kontrolü raporunu indir</button></div>
        <div class="satir"><button class="d d2" data-k="cekkopya" disabled>Katip için listeyi kopyala</button><span class="not" data-k="cekbilgi">Rapordan sonra: aşağı çekilecekleri Katip'teki panele taşır.</span></div></div>
      <div class="kart" data-kart="gruprapor"><h3><i></i>Raporu indirin</h3><div class="not">İnecek dosya: <span data-k="tarih2"></span> &lt;firma&gt;_FIRMALAR_Katip_Guncel.xlsx</div>
        <div class="satir"><button class="d d1 buyuk" data-k="gruprapor" style="opacity:.55">Firma raporunu indir</button></div></div>
      <div class="kart" data-kart="persrapor"><h3><i></i>Raporu indirin</h3><div class="not">İnecek dosya: Personel_Kalan_Sure_<span data-k="tarih3"></span>.xlsx · Uzmanlar, Hekimler, DSP ayrı sayfalarda, süreler dakika.</div>
        <div class="satir"><button class="d d1 buyuk" data-k="persrapor" disabled>Personel raporunu indir</button></div></div>
      <div class="kart" data-kart="ayrapor"><h3><i></i>Raporu indirin</h3><div class="not">İnecek dosya: Calisan_Sayisi_&lt;yıl-ay&gt;.xlsx</div>
        <div class="satir"><button class="d d1 buyuk" data-k="ayrapor">Ay raporunu indir</button></div></div>
    </div>
    <div class="durum" data-k="durum"></div>
  </div>`;
  golge.appendChild(kutu);
  document.body.appendChild(kabuk);
  const $ = k => kutu.querySelector(`[data-k="${k}"]`);
  try { $("birim").value = localStorage.getItem(A_BIRIM) || "saat"; $("bolge").value = localStorage.getItem(A_BOLGE) || BOLGE_VARSAYILAN; } catch (e) { /* tarayıcı alanı kapalı */ }
  // Menü (İlker, 11 Aralık): Katip Otomasyonu'ndaki gibi her iş ayrı düğme; işin ekranında yalnız o işin adımları ve indireceği dosya görünür.
  const ISLER = {
    esles: { ad: "Atama kontrolü (CRM ↔ Katip)", acik: "CRM'deki projeleri Katip'teki atamalarla karşılaştırır: ataması olmayan, düşen, kişisi ya da süresi farklı olanlar ve haftalık kontrol listesi.", kartlar: ["crm", "katip", "rapor"] },
    firma: { ad: "Firma raporu", acik: "Seçilen grup firmanın şantiyelerini Katip'teki güncel durumla ayrı sayfalarda verir.", kartlar: ["crm", "katip", "firma", "gruprapor"] },
    pers: { ad: "Personel kalan süreleri", acik: "Uzman, hekim ve DSP'lerin kalan dakikalarını ayrı sayfalarda verir; vizesinin bitmesine 1 ay ya da daha az kalanlar sarı, vizesi bitmiş olanlar kırmızı.", kartlar: ["pers", "persrapor"] },
    ay: { ad: "Aylık çalışan sayısı", acik: "Her firmanın ay içindeki günlük çalışan sayılarını, aylık ortalamayı ve son gün sayısını verir.", kartlar: ["ay", "ayrapor"] },
    ayar: { ad: "Ayarlar", acik: "Bu ayarlar bu tarayıcıda saklanır.", kartlar: ["ayar"] }
  };
  let acikIs = null;
  const kartlar = () => [...kutu.querySelectorAll("[data-kart]")];
  const kartOk = () => kartlar().forEach(k => k.classList.toggle("ok", (k.dataset.kart === "crm" && !!crm) || (k.dataset.kart === "katip" && !!katip) || (k.dataset.kart === "pers" && !!(pers && pers.panel))));
  const crmOzet = () => {
    const b = $("bolge").value.trim(), bi = $("birim").value;
    $("crmozet").textContent = `Bölge: ${b || "tüm bölgeler"} · ${$("tum").checked ? "tüm aktif projeler" : "yalnız İSG proje türleri"} · görev saati: ${bi === "saat" ? "saat" : bi === "dk" ? "dakika" : "bilinmiyor"}. Değiştirmek için Ana menü › Ayarlar.`;
  };
  const menuOzet = () => {
    const p = [crm ? `CRM: ${crm.length} proje${crmT ? ` (${saatYaz(crmT)})` : ""}` : "CRM henüz okunmadı", katip ? `Katip Excel'i: ${katip.ad}${katip.t ? ` (${saatYaz(katip.t)})` : ""}` : "Katip Excel'i seçilmedi"];
    $("menuozet").textContent = p.join(" · ");
  };
  const git = ad => {
    // Katip'te çalışan satırlar (İlker, 11 Aralık 22:39: tek menü): menüde kalır, hangi sitede açılacağı yazılır.
    if (ad === "oku" || ad === "plan" || ad === "canli" || ad === "soz" || ad === "psz") { durumYaz("Bu iş Katip'te çalışır: Katip'te İSG Hizmet Sözleşmeleri sayfasını açıp aynı yer imine basın; aynı menü orada da açılır."); return; }
    acikIs = ad || null;
    $("v-menu").hidden = !!acikIs; $("v-is").hidden = !acikIs;
    if (!acikIs) { menuOzet(); return; }
    const is = ISLER[acikIs]; $("isad").textContent = is.ad; $("isacik").textContent = is.acik;
    let n = 0;
    kartlar().forEach(k => { const var_ = is.kartlar.includes(k.dataset.kart); k.hidden = !var_; });
    // Kartlar işin sırasına göre dizilir ve numaralanır.
    is.kartlar.forEach(ad => { const k = kutu.querySelector(`[data-kart="${ad}"]`); k.parentNode.appendChild(k); k.querySelector("h3 i").textContent = acikIs === "ayar" ? "⚙" : String(++n); });
    crmOzet(); kartOk();
  };
  kutu.querySelectorAll("[data-git]").forEach(b => { b.onclick = () => git(b.dataset.git); });
  const durumYaz = t => { $("durum").textContent = t; $("durum").className = /^Hata/.test(t) ? "durum hata" : "durum"; };
  // Tarayıcı otomatik indirmeyi engellerse dosya bu bağlantıdan alınır.
  const indirLinki = () => {
    const d = window.__katipSonDosya; if (!d) return;
    const a = document.createElement("a"); a.href = d.url; a.download = d.ad; a.textContent = `İnmediyse tıklayın: ${d.ad}`;
    $("durum").appendChild(a);
  };
  $("kapat").onclick = () => { kutu.style.display = "none"; };
  // Sürükle ve küçült (İlker, 11 Aralık): başlık çubuğundan tutulup sayfada taşınır; konum ve küçük hali bu tarayıcıda hatırlanır.
  const A_PANEL = "katipCrm_v1_panel";
  const panelKaydet = () => { try { const r = kutu.getBoundingClientRect(); const x = kutu.style.left ? parseFloat(kutu.style.left) : r.left, y = kutu.style.top ? parseFloat(kutu.style.top) : r.top; jsonYaz(A_PANEL, { x: Math.round(x), y: Math.round(y), kucuk: kutu.classList.contains("kucuk") }); } catch (e) {} };
  const yerlestir = (x, y) => {
    const w = kutu.offsetWidth || 360, vw = window.innerWidth || 1200, vh = window.innerHeight || 800;
    kutu.style.left = Math.max(0, Math.min(x, vw - Math.min(w, vw) )) + "px"; kutu.style.top = Math.max(0, Math.min(y, vh - 60)) + "px"; kutu.style.right = "auto";
  };
  const kucultDugme = $("kucult");
  const kucukYap = k => { kutu.classList.toggle("kucuk", k); kucultDugme.textContent = k ? "□" : "–"; kucultDugme.title = k ? "Büyüt" : "Küçült (yeniden basınca açılır)"; };
  kucultDugme.onclick = e => { e.stopPropagation(); kucukYap(!kutu.classList.contains("kucuk")); panelKaydet(); };
  (() => { const k = jsonOku(A_PANEL); if (k) { if (k.kucuk) kucukYap(true); if (typeof k.x === "number") yerlestir(k.x, k.y); } })();
  const ustBar = kutu.querySelector(".ust");
  ustBar.addEventListener("pointerdown", e => {
    if (e.button !== 0 || (e.target.closest && e.target.closest("button"))) return;
    const r = kutu.getBoundingClientRect(), dx = e.clientX - r.left, dy = e.clientY - r.top;
    const tasi = ev => yerlestir(ev.clientX - dx, ev.clientY - dy);
    const birak = () => { document.removeEventListener("pointermove", tasi); document.removeEventListener("pointerup", birak); panelKaydet(); };
    document.addEventListener("pointermove", tasi); document.addEventListener("pointerup", birak);
    e.preventDefault();
  });
  ustBar.ondblclick = e => { if (!(e.target.closest && e.target.closest("button"))) { kucukYap(!kutu.classList.contains("kucuk")); panelKaydet(); } };

  let crm = null, katip = null, pers = null, crmT = null, durdur = false, okunuyor = false, kurallar = VARSAYILAN_KURALLAR, crmBolge = null, crmDegisim = null;
  const bugun = gun(new Date());

  (async () => {
    const { k, uyari } = await kurallariAl(); kurallar = k;
    const once = localStorage.getItem(A_KURAL);
    if (uyari) { $("kuraluyari").style.display = "block"; $("kuraluyari").textContent = uyari; }
    else if (once && once !== k.surum) {
      $("kuraluyari").style.display = "block";
      $("kuraluyari").innerHTML = `<b>Süre kuralları değişti</b> (${esc(once)} → ${esc(k.surum)}).<br>${esc(k.kaynak)}<br>Yeni süreler bu raporda kullanılır. Asgariye çekilecek ve yükseltilecek firmalar raporun "Süre Kontrolü" sayfasındadır.`;
    }
    localStorage.setItem(A_KURAL, k.surum);
    const g = jsonOku(A_GECMIS); $("gecmisbilgi").textContent = g ? `${g.gunler.length} gün kayıtlı` : "henüz kayıt yok";
    $("ay").value = bugun.slice(0, 7);
  })();

  function kolonPaneli(yer, alanlar, aoa, anahtar, depoAnahtar, gerekliUyari) {
    const bi = baslikSatiri(aoa, anahtar);
    const basliklar = (aoa[bi] || []).map(x => x == null ? "" : String(x).trim());
    const kayitli = jsonOku(depoAnahtar);
    const esl = kolonEsle(basliklar, alanlar, kayitli);
    const secenek = (k) => `<select data-alan="${k}" style="max-width:260px"><option value="-1">— yok —</option>${basliklar.map((b, i) => b && !(TC.test(norm(b)) && k !== "tc") ? `<option value="${i}"${esl[k] === i ? " selected" : ""}>${esc(b)}</option>` : "").join("")}</select>`;
    yer.innerHTML = `<div style="color:#52606d;margin-bottom:4px">Kolonlar otomatik eşlendi. Yanlışsa bir kez düzeltin, hatırlanır.</div>
      <table style="border-collapse:collapse;font-size:12px">${alanlar.map(a => `<tr><td style="padding:2px 6px 2px 0">${esc(a.ad)}${a.zorunlu ? " *" : ""}</td><td>${secenek(a.k)}</td></tr>`).join("")}</table>
      ${gerekliUyari || ""}`;
    const oku = () => {
      const e = {}; yer.querySelectorAll("select").forEach(s => { e[s.dataset.alan] = +s.value; });
      const once = jsonOku(depoAnahtar) || {};
      const kay = { __elle: Array.isArray(once.__elle) ? once.__elle.slice() : [] };
      for (const a of alanlar) kay[a.k] = e[a.k] >= 0 ? basliklar[e[a.k]] : "";
      if (elleAlan && !kay.__elle.includes(elleAlan)) kay.__elle.push(elleAlan);
      jsonYaz(depoAnahtar, kay); return e;
    };
    let elleAlan = "";
    yer.querySelectorAll("select").forEach(s => { s.onchange = () => { elleAlan = s.dataset.alan; oku(); elleAlan = ""; }; });
    return { bi, basliklar, oku };
  }

  // Proje Türü OSGB / İş Güvenliği Uzmanı / İşyeri Hekimi / Diğer Sağlık Personeli olanlar alınır; türü boş olan da alınır (atlanmaz, sorulur).
  const crmTuruMu = c => !norm(c.projeTuru) || /(osgb|guvenlik|uzman|hekim|doktor|diger sag)/.test(norm(c.projeTuru));
  // Son tam okuma (A_LISTE) ve proje önbelleği (A_CRM) bu tarayıcıda saklı: CRM'de başka sayfada panel açılınca liste yeniden okunmaz (İlker, 11 Aralık).
  function crmGeriYukle() {
    const L = jsonOku(A_LISTE), ob = jsonOku(A_CRM);
    const neden = m => { $("crmdurum").textContent = m; return false; };
    if (!L || !L.ids || !ob) return neden("Bu tarayıcıda tamamlanmış CRM okuması yok: bir kez okuyun, sonra başka sayfada yeniden okunmaz.");
    let an; try { an = JSON.parse(L.an); } catch (e) { return neden("Önceki CRM okuması çözülemedi: bir kez yeniden okuyun."); }
    const bolgeAn = $("bolge").value.trim();
    if ((an[1] || "") !== bolgeAn) { $("crmdurum").textContent = `Son okuma "${an[1] || "tüm bölgeler"}" için yapılmış; "${bolgeAn || "tüm bölgeler"}" için CRM'i yeniden okuyun.`; return false; }
    const ids = Object.keys(L.ids), var_ = ids.filter(id => ob[id] && ob[id].p);
    if (!var_.length || var_.length < ids.length * 0.9) return neden(`Önceki okumanın ${ids.length} projesinden ${var_.length} tanesi bu tarayıcıda kayıtlı: bir kez yeniden okuyun (kayıtlı projeler hızlı geçer).`);
    $("tum").checked = !!an[0];
    const suz = L.bolge && L.bolge.suzgec;
    let tumu = var_.map(id => {
      let p = Object.assign({}, ob[id].p, { _t: ob[id].t });
      if (suz && !crmKaydi(p).bolge) p = Object.assign({}, p, { alanlar: Object.assign({}, p.alanlar, { [suz.etiket || "Hizmet Kapsam Alanı"]: suz.val }) });
      return crmKaydi(p);
    });
    const disi = bolgeAn ? tumu.filter(c => bolgeDurumu(c, bolgeAn) === "dis").length : 0;
    if (bolgeAn) tumu = tumu.filter(c => bolgeDurumu(c, bolgeAn) !== "dis");
    crmBolge = L.bolge || (bolgeAn ? { an: bolgeAn, suzgec: null, liste: ids.length, tumSay: 0, disi } : null);
    crmDegisim = L.degisim || null;
    crm = tumu.filter(crmTuruMu); crmT = L.t;
    $("crmdurum").textContent = `${crm.length} proje · son okuma ${saatYaz(L.t)}${eskiMi(L.t)}`;
    $("crm").textContent = "CRM'i yeniden oku";
    return true;
  }
  $("crm").onclick = async () => {
    if (okunuyor) { durumYaz("CRM okuması zaten sürüyor. İlerleme bu kutuda ve düğmenin üstünde yazar; bitmesini bekleyin."); return; }
    okunuyor = true; durdur = false; $("crm").disabled = true; $("crm").textContent = "Okunuyor…"; $("dur").disabled = false; $("yeniden").disabled = true;
    try {
      const bastan = $("yeniden").checked;
      const ob = bastan ? {} : (jsonOku(A_CRM) || {});
      const simdi = Date.now();
      const sorgu = $("tum").checked ? SORGU_TUM : SORGU_TUR, bolgeAn = $("bolge").value.trim();
      let ids, okunan = new Map(), suz = null, tumSay = 0;
      if (bolgeAn) {
        let tani;
        ({ ids, okunan, suzgec: suz, tumSay = 0, tani } = await bolgeListesi(sorgu, bolgeAn, () => durdur, ob));
        // Süzgeç tutmazsa sessizce tüm listeyi okumaya geçilmez: İlker'e sorulur (İlker, 11 Aralık: 1673 projeyi okumak gereksiz).
        if (!suz) {
          if (durdur) throw new Error("Okuma durduruldu.");
          const neden = `Süzgeç tutmadı: CRM listesi "${bolgeAn}" bölgesine göre süzülemedi. ${suzgecSebebi(tani, bolgeAn)}`;
          const evet = typeof window.confirm === "function" && window.confirm(`${neden}\n\nTüm ${ids.length} projeyi tek tek okuyup bölgeyi sonra ayıklayayım mı? Bu uzun sürer.\n(Vazgeç: okuma durur.)`);
          if (!evet) throw new Error(`${neden}\nOkuma durduruldu, ${ids.length} projenin tümü okunmadı. Bu mesajı Claude'a iletin.`);
        }
      }
      else ids = await projeListesi(sorgu, () => durdur);
      if (!ids.length) throw new Error("Proje listesi boş geldi. Sipariş / Proje sayfasını bir kez açıp tekrar deneyin.");
      const sonuc = []; let i = 0, hata = 0, yaziliyor = 0;
      const say = { onbellek: 0, yeni: 0, degisti: 0, eski: 0 };
      // Satır özeti her çalıştırmada değişiyorsa (ör. satırda saat varsa) güvenilmez sayılır; o zaman yalnız 7 gün kuralı geçer.
      let karsi = 0, farkli = 0;
      for (const id of ids) { const e = ob[id], iz = satirIzi.get(id); if (e && e.iz && iz) { karsi++; if (e.iz !== iz) farkli++; } }
      const izGuvenli = karsi < 20 || farkli / karsi < 0.5;
      const yaslilar = ids.filter(id => ob[id] && ob[id].v >= 2 && ob[id].p && simdi - ob[id].t >= GUN_MS).sort((a, b) => ob[a].t - ob[b].t);
      // Dilim, son okumadan bu yana geçen süreyle orantılı: günde listenin yarısı tazelenir; aynı gün ikinci okuma çok az proje okur.
      const sonOkumaT = (jsonOku(A_LISTE) || {}).t || 0, oran = Math.min(1, Math.max(0, (simdi - sonOkumaT) / GUN_MS));
      const dilim = new Set(yaslilar.slice(0, Math.ceil(ids.length / 2 * oran)));
      const isci = async () => {
        while (!durdur && i < ids.length) {
          const pid = ids[i++];
          const e = ob[pid], iz = satirIzi.get(pid) || "";
          // v: önbellek biçimi. 2'den eski kayıtlarda Hizmet Kapsam Alanı yok, yeniden okunur (v0.12).
          let p = null, neden = "yeni";
          if (e && e.v >= 2 && e.p) {
            if (simdi - e.t >= ONBELLEK_GUN * GUN_MS || dilim.has(pid)) neden = "eski";
            else if (izGuvenli && e.iz && iz && e.iz !== iz) neden = "degisti";
            else { p = Object.assign({}, e.p, { _t: e.t }); say.onbellek++; if (!e.iz && iz) e.iz = iz; }
          } else if (e) neden = "eski";
          if (!p && okunan.has(pid)) { const t = Date.now(); ob[pid] = { t, p: okunan.get(pid), v: 2, iz }; p = Object.assign({}, okunan.get(pid), { _t: t }); say[neden]++; }
          if (!p) { try { const q = await projeOku(pid), t = Date.now(); ob[pid] = { t, p: q, v: 2, iz }; p = Object.assign({}, q, { _t: t }); say[neden]++; } catch (e2) { hata++; } }
          // Okuma yarıda kesilse de okunanlar kaybolmasın: her 25 projede önbellek kaydedilir.
          if (p && ob[pid] && ob[pid].t >= simdi && ++yaziliyor % 25 === 0) jsonYaz(A_CRM, ob);
          // Süzgeçle gelen projede eski önbellek kaydında alan yoksa bölge değeri süzgeçten yazılır.
          if (p && suz && !crmKaydi(p).bolge) p = Object.assign({}, p, { alanlar: Object.assign({}, p.alanlar, { [suz.etiket || "Hizmet Kapsam Alanı"]: suz.val }) });
          if (p) sonuc.push(p);
          if (sonuc.length % 10 === 0) { $("crmdurum").textContent = `${sonuc.length}/${ids.length} proje`; $("crm").textContent = `Okunuyor… ${sonuc.length}/${ids.length}`; durumYaz(`CRM projeleri okunuyor: ${sonuc.length} / ${ids.length}. Bitince "… proje okundu" yazar; sonra 2. adımda Katip Excel'ini seçin.`); }
        }
      };
      await Promise.all(Array.from({ length: ESZAMANLI }, isci));
      const idSet = new Set(ids);
      for (const k of Object.keys(ob)) if (!idSet.has(k)) delete ob[k];
      const onbellekUyari = jsonYaz(A_CRM, ob) ? "" : "\nUyarı: önbellek kaydedilemedi (tarayıcı alanı dolu); bir sonraki okuma yavaş olur.";
      // Önceki tam okumaya göre listeye yeni giren ve listeden çıkan (pasife düşen ya da silinen) projeler. Sayıya değil proje kimliğine bakılır.
      const listeAn = JSON.stringify([$("tum").checked, bolgeAn]);
      const onceki = jsonOku(A_LISTE);
      const kimlik = id => { const q = ob[id] && ob[id].p; if (!q) return (onceki && onceki.ids && onceki.ids[id]) || ["S" + id, "", ""]; const c = crmKaydi(q); return [c.projeNo, c.proje, c.musteri]; };
      crmDegisim = null;
      if (onceki && onceki.an === listeAn && onceki.ids) {
        const yeniler = ids.filter(id => !onceki.ids[id]).map(kimlik);
        const cikanlar = Object.keys(onceki.ids).filter(id => !idSet.has(id)).map(id => onceki.ids[id]);
        crmDegisim = { yeni: yeniler, cikan: cikanlar, onceki: onceki.t };
      }
      if (!durdur) { const kay = {}; ids.forEach(id => { kay[id] = kimlik(id); }); jsonYaz(A_LISTE, { an: listeAn, t: Date.now(), ids: kay }); }
      const okumaOzeti = `\nBu okumada: ${say.onbellek} proje önbellekten geldi, ${say.yeni} yeni, ${say.degisti} CRM'de değişmiş, ${say.eski} proje tazelik için yeniden okundu (hiçbir proje 2 günden eski kalmaz).` +
        (crmDegisim && !crmDegisim.yeni.length && !crmDegisim.cikan.length ? "\nÖnceki okumaya göre proje listesi aynı." : crmDegisim ? `\nÖnceki okumaya göre ${crmDegisim.yeni.length} yeni proje, ${crmDegisim.cikan.length} listeden çıkan (pasife düşen) proje var; eşleştirme raporunda "CRM liste değişimi" sayfasında.` : "\nBu ilk kayıt: bir sonraki okumada yeni ve çıkan projeler ayrıca gösterilecek.") + onbellekUyari;
      let tumu = sonuc.map(crmKaydi);
      // Bölge: başka bölgenin projesi rapora alınmaz (süzgeç kurulamadıysa burada ayıklanır).
      const bolgeDisi = bolgeAn ? tumu.filter(c => bolgeDurumu(c, bolgeAn) === "dis").length : 0;
      if (bolgeAn) tumu = tumu.filter(c => bolgeDurumu(c, bolgeAn) !== "dis");
      crmBolge = bolgeAn ? { an: bolgeAn, suzgec: suz, liste: ids.length, tumSay, disi: bolgeDisi } : null;
      // Proje Türü OSGB / İş Güvenliği Uzmanı / İşyeri Hekimi / Diğer Sağlık Personeli olanlar alınır; türü boş olan da alınır (atlanmaz, sorulur).
      crm = tumu.filter(crmTuruMu);
      crmT = Date.now();
      // İlker 12 Aralık: Katip'teki "CRM'de aktif" uyarısı için rapor almak gerekmez; CRM okunduğunda aktif proje listesi (türü ne olursa olsun) hazırdır.
      if (!durdur) { akL = aktifListesi(tumu); try { const v = JSON.parse(localStorage.getItem("katipCrm_v1_cekListe") || "null"), k = v && v.tarih === bugun ? v : { tarih: bugun, liste: cekL || [], coklu: cokL, atama: atL }; k.aktif = akL; localStorage.setItem("katipCrm_v1_cekListe", JSON.stringify(k)); } catch (e) { /* */ }
        $("cekkopya").disabled = false; $("cekbilgi").textContent = cekBilgiMetni(); }
      if (!durdur) { const L = jsonOku(A_LISTE); if (L) { L.bolge = crmBolge; L.degisim = crmDegisim; L.hata = hata; jsonYaz(A_LISTE, L); } }
      const disarida = tumu.length - crm.length;
      const sicilsiz = crm.filter(c => !c.sicil).length;
      const sureYok = ["igu", "ih"].filter(r => !crm.some(c => c.sureEtiket[r]));
      $("crmdurum").textContent = `${crm.length} proje okundu${hata ? `, ${hata} okunamadı` : ""}${durdur ? " (durduruldu)" : ""} · ${saatYaz(crmT)}`;
      durumYaz(`CRM: ${crm.length} aktif İSG projesi.${disarida ? ` ${disarida} proje İSG dışı türde olduğu için alınmadı.` : ""} ${sicilsiz} projede sicil boş.` + (sureYok.length ? `\nCRM'de süre alanı bulunamadı: ${sureYok.map(r => ROL_AD[r]).join(", ")} (o kolon boş kalır).` : "") +
        (!crm.some(c => c.dspEtiket) ? "\nHiçbir projede DSP alanı (Atanan Diğer Sağ. Per.) açık değil; DSP sayfasında CRM kolonu boş kalır." : "") + bolgeOzeti() + okumaOzeti);
    } catch (e) { durumYaz("Hata: " + e.message); }
    okunuyor = false; $("crm").disabled = false; $("crm").textContent = crm ? "CRM'i yeniden oku" : "CRM projelerini oku"; $("dur").disabled = true; $("yeniden").disabled = false; if (!durdur) $("yeniden").checked = false; hazirMi();
  };
  $("dur").onclick = () => { durdur = true; };
  // "Önbelleği yenile" yanlışlıkla basılıp işi bozmasın: okuma sürerken kapalı, işaretlenince onay ister (İlker, 11 Aralık).
  $("yeniden").onchange = () => {
    if (okunuyor) { $("yeniden").checked = false; return; }
    if ($("yeniden").checked && !(typeof window.confirm === "function" && window.confirm("Tüm okunanlar silinip CRM projeleri baştan okunacak. Bu uzun sürer. Emin misiniz?"))) $("yeniden").checked = false;
  };
  function bolgeOzeti() {
    if (!crm || !crmBolge) return crm ? "\nBölge boş bırakıldı: tüm bölgelerin projeleri okundu." : "";
    const B = crmBolge;
    if (B.suzgec) return `\nBölge: CRM listesi "${B.suzgec.val}" süzgeciyle alındı, yalnız bu ${B.liste} projenin sayfası açıldı${B.tumSay ? ` (tüm aktif liste ${B.tumSay})` : ""}.`;
    if (!crm.some(c => c.bolgeEtiket || c.bolge)) return "\nHizmet Kapsam Alanı okunamadı: bölge ayrımı yapılamadı. \"Önbelleği yenile\" işaretleyip CRM'i yeniden okuyun.";
    const b = bolgeAyir(crm, B.an);
    const dag = bolgeDagilimi(crm).slice(0, 6).map(([v, n]) => `${v}: ${n}`).join(" · ");
    return `\nBölge "${B.an}": CRM süzgeci kurulamadı, tüm projeler okunup ayıklandı. ${b.ic.length} proje raporda, ${b.bos.length} projenin alanı boş (raporda sarı), ${B.disi} başka bölge projesi alınmadı.\nHizmet Kapsam Alanı değerleri: ${dag}`;
  }
  $("bolge").onchange = () => { try { localStorage.setItem(A_BOLGE, $("bolge").value.trim()); } catch (e) { /* */ } if (crm) durumYaz("Bölge değişti: yeni bölge için CRM projelerini yeniden okuyun."); };

  // Katip dosyaları (birden çok seçilebilir): Katip Otomasyonu "Atama Durumu" Excel'i ve/veya Katip › Süreç Yönetimi ›
  // İSG Hizmet Sözleşmeleri sekmelerinin "Tümünü Dışa aktar" Excel'leri (Devam Eden, Onay Bekleyen, Asgari Süreden Fazla Atanan...).
  // Yalnız dışa aktarımlar seçilirse rapor canlı Katip verisiyle hazırlanır; Otomasyon Excel'i de varsa dışa aktarım otomatik onay iznini verir.
  const hizmetSayfasiMi = sf => (sf.aoa || []).slice(0, 15).some(r => (r || []).some(c => /(otomatik guncelleme onay|sozlesme surec id)/.test(norm(c))));
  // Okunmuş (T.C.'si silinmiş) sayfalar işlenir; dosya seçilince de, kayıttan yüklenince de aynı yol kullanılır.
  const katipIsle = (dosyalar, sessiz) => {
    const yaz = sessiz ? () => {} : durumYaz;
    {
      const hizmetSayfalar = [], diger = [];
      for (const f of dosyalar) {
        const sf = f.sf;
        const hz = sf.filter(hizmetSayfasiMi);
        if (hz.length) hz.forEach(x => hizmetSayfalar.push(Object.assign({}, x, { ad: f.name.replace(/\.[^.]+$/, "") + (sf.length > 1 ? " / " + x.ad : "") })));
        else diger.push({ f, sayfalar: sf });
      }
      const hz = hizmetSayfalar.length ? hizmetSozlesmeOku(hizmetSayfalar) : null;
      const hzMetin = hz ? `İSG Hizmet Sözleşmeleri dışa aktarımı: ${hz.sekmeler.length} sekme, ${hz.satir} görevlendirme, ${hz.kayit.size} sicil; otomatik onay izni var ${hz.otoVar}, yok ${hz.otoYok}. T.C. kolonu okunmaz.` : "";
      if (!diger.length) {
        if (!hz || !hz.satir) throw new Error("Seçilen dosyalarda sicil kolonu olan sözleşme bulunamadı");
        $("katipkolon").innerHTML = "";
        katip = { hizmetModu: true, hz, ad: dosyalar.map(f => f.name).join(", "), sayfalar: hizmetSayfalar };
        yaz(hzMetin + "\nRapor canlı Katip verisiyle hazırlanır: çalışan sayısı, tehlike sınıfı, atalı uzman / hekim / DSP ve süreleri bu dosyalardan. Firma raporu için Katip Otomasyonu Excel'i gerekir.");
        return;
      }
      const { f, sayfalar } = diger[0];
      // Ana sayfa: "Atama Durumu" (ya da sicil kolonu olan ilk sayfa). Ek sayfalar (Tamamlanmayan Sözleşmeler, Çalışan Sayısı Sıfıra Düşenler) ayrıca okunur.
      const anahtar = /(sicil|sgk|detsis)/;
      const s = sayfalar.find(x => /atama durumu/.test(norm(x.ad))) || sayfalar.find(x => !/(tamamlanmayan|sifir)/.test(norm(x.ad)) && x.aoa.some(r => (r || []).some(c => anahtar.test(norm(c))))) || sayfalar[0];
      if (!s) throw new Error("Excel boş görünüyor");
      const p = kolonPaneli($("katipkolon"), KATIP_ALANLAR, s.aoa, anahtar, A_KOLON + "katip");
      katip = { aoa: s.aoa, renk: s.renk, panel: p, ad: f.name, sayfalar, hz };
      const ek = sayfalar.filter(x => x !== s && /(tamamlanmayan|sifir)/.test(norm(x.ad))).map(x => `"${x.ad}"`);
      const e0 = p.oku();
      // Çalışan sayısı kolonu yoksa tahmin yapılmaz; doğru dosyanın hangisi olduğu söylenir (İlker, 11 Aralık).
      const calisanYok = !(e0.calisan >= 0) ? `\n\nDİKKAT: Bu sayfada çalışan sayısı kolonu yok, çalışan sayısı karşılaştırması ve süre hesabı yapılamaz. Doğru dosya: Katip Otomasyonu › 4. Hizmet Alan İşyerleri İSG Sözleşme Durumu › Raporu Oluştur ve İndir. O dosyanın "Atama Durumu" sayfasında "Hizmet Alan İşyeri Çalışan Sayısı" kolonu vardır. Kolon dosyada başka adla varsa listeden elle seçin.` : "";
      yaz(`Katip Excel'i: "${s.ad}" sayfası, ${s.aoa.length - p.bi - 1} satır.${ek.length ? " Ek sayfalar da okunacak: " + ek.join(", ") + "." : ""} Kolonları kontrol edin. T.C. kolonları okunmaz.` + calisanYok + (hz ? "\n" + hzMetin : "") + (diger.length > 1 ? `\nYalnız ilk Otomasyon Excel'i (${f.name}) okundu.` : ""));
    }
  };
  const A_KATIPD = "katip", A_PERSD = "personel";
  const katipDurum = (t, kayit) => { $("katipdurum").textContent = katip ? `Yüklü: ${katip.ad} · ${saatYaz(t)}${eskiMi(t)}${kayit === false ? " · bu tarayıcıda saklanamadı" : ""}. Değiştirmek için yeni dosya seçin.` : ""; };
  $("katipdosya").onchange = async e => {
    const fs = [...(e.target.files || [])]; if (!fs.length) return;
    try {
      durumYaz("Katip Excel'i okunuyor…");
      const dosyalar = [];
      for (const f of fs) dosyalar.push({ name: f.name, sf: tcSil(await excelOku(f)) });
      katipIsle(dosyalar);
      const t = Date.now(); katip.t = t;
      katipDurum(t, await dosyaYaz(A_KATIPD, { t, dosyalar }));
    } catch (err) { durumYaz("Hata: " + err.message); katip = null; katipDurum(); }
    hazirMi();
  };
  // Rapor düğmeleri pasif kalıp sessiz durmaz: eksik adım söylenir (İlker, 11 Aralık canlı test).
  const hazirMi = () => {
    const h = !!(crm && katip); for (const k of ["rapor", "gruprapor"]) { $(k).disabled = false; $(k).style.opacity = h ? "1" : ".55"; }
    kartOk(); return h;
  };
  const eksikAdim = () => okunuyor ? "CRM okuması sürüyor; bitince rapor alınır." : !crm ? "Önce 1. adımda \"CRM projelerini oku\"ya basın ve okumanın bitmesini bekleyin." : !katip ? "Önce 2. adımda Katip Excel'ini seçin." : "";
  // Firma raporu (İlker, 11 Aralık): Fuzul her ayın 16'sı ve 30'u, Rossmann her ayın 20–25'i arasında alınır.
  // Adlar firma başına saklanır; "Diğer" ile istenen ad yazılır. Sayfa adları da firma başına saklanır (Fuzul eski anahtarı korur).
  const FIRMALAR = [
    { k: "fuzul", ad: "Fuzul", adlar: "Fuzul, FZL", takvim: "her ayın 16'sı ve 30'u" },
    { k: "rossmann", ad: "Rossmann", adlar: "Rossmann", takvim: "her ayın 20–25'i arası" },
    { k: "polifarma", ad: "Polifarma", adlar: "Polifarma", takvim: "" },
    { k: "aroma", ad: "Aroma İlaç", adlar: "Aroma İlaç, Aroma", takvim: "" },
    { k: "diger", ad: "Diğer (adı yazın)", adlar: "", takvim: "" }];
  const A_GRUP = "katipCrm_v1_grupAdlari", A_GRUPF = "katipCrm_v1_grupFirma";
  const A_SAYFA = "katipCrm_v1_grupSayfaAdlari";
  const sayfaAnahtar = () => $("grupfirma").value === "fuzul" ? A_SAYFA : A_SAYFA + "_" + $("grupfirma").value;
  const adAnahtar = () => $("grupfirma").value === "fuzul" ? A_GRUP : A_GRUP + "_" + $("grupfirma").value;
  $("grupfirma").innerHTML = FIRMALAR.map(f => `<option value="${f.k}">${esc(f.ad)}</option>`).join("");
  const firmaSec = () => {
    const f = FIRMALAR.find(x => x.k === $("grupfirma").value) || FIRMALAR[0];
    $("grupad").value = localStorage.getItem(adAnahtar()) || f.adlar;
    $("gruptakvim").textContent = f.takvim ? "Rapor: " + f.takvim : "";
    $("gruprapor").textContent = (f.k === "diger" ? "Firma" : f.ad) + " raporunu indir";
    sayfaBilgi();
  };
  const sayfaBilgi = () => { const m = jsonOku(sayfaAnahtar()) || {}; const n = Object.keys(m).length; $("grupornekbilgi").textContent = n ? `${n} şantiye adı kayıtlı (${[...new Set(Object.values(m))].join(", ")})` : "kayıt yok: CRM müşteri adı kullanılır"; };
  try { $("grupfirma").value = localStorage.getItem(A_GRUPF) || "fuzul"; } catch (e) { /* */ }
  $("grupfirma").onchange = () => { try { localStorage.setItem(A_GRUPF, $("grupfirma").value); } catch (e) { /* */ } firmaSec(); };
  firmaSec();
  $("grupornek").onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    try { const m = sayfaAdlariOku(await excelOku(f)); if (!Object.keys(m).length) throw new Error("Dosyada 26 haneli sicil bulunamadı"); jsonYaz(sayfaAnahtar(), m); sayfaBilgi(); }
    catch (err) { durumYaz("Hata: " + err.message); }
  };
  const katipHazirla = () => {
    if (katip.hizmetModu) return { esl: { sicil: 0, calisan: 0 }, ks: hizmetKayitlari(katip.hz) };
    const esl = katip.panel.oku();
    if (esl.sicil < 0) throw new Error("Sicil kolonu seçilmedi");
    const bi = katip.panel.bi;
    const sozluk = katip.renk ? renkGostergesi(katip.aoa, katip.renk) : null;
    const ks = katipKayitlari(katip.aoa.slice(bi + 1), esl, { basliklar: katip.aoa[bi], renk: katip.renk ? katip.renk.slice(bi + 1) : null, sozluk });
    ks.ek = katipEkSayfalar(katip.sayfalar, ks);
    return { esl, ks };
  };
  $("gruprapor").onclick = async () => {
    if (eksikAdim()) { durumYaz(eksikAdim()); return; }
    durumYaz("Firma raporu hazırlanıyor…");
    try {
      const adlar = $("grupad").value.split(",").map(x => x.trim()).filter(Boolean);
      if (!adlar.length) throw new Error("Firma adı yazın");
      localStorage.setItem(adAnahtar(), adlar.join(", "));
      if (katip.hizmetModu) throw new Error("Firma raporu Katip Otomasyonu Excel'iyle hazırlanır (Katip düzeni o dosyadan alınır). 2. adımda Otomasyon Excel'ini de seçin");
      const { ks } = katipHazirla();
      const r = grupRaporu(crm, ks, { adlar, kurallar, tarih: bugun, sayfaAdlari: jsonOku(sayfaAnahtar()) || {} });
      if (r.sayfalar.length < 2) throw new Error("CRM'de bu adlarla eşleşen proje bulunamadı: " + adlar.join(", "));
      const dosyaAd = norm(adlar[0]).toUpperCase().replace(/[^A-Z0-9]+/g, "_");
      await excelYaz(`${bugun} ${dosyaAd}_FIRMALAR_Katip_Guncel.xlsx`, r.sayfalar, r.vurgu);
      durumYaz(`${adlar[0]} raporu indirildi: ${r.sayfalar.length - 1} şantiye. İşaretli satırların nedeni AÇIKLAMA kolonunda.`);
      indirLinki();
    } catch (e) { durumYaz("Hata: " + e.message); }
  };

  // Bu oturumda doğrulaması denenmiş projeler: tuşa yeniden basınca aynı projeler tekrar okunmaz (İlker, 11 Aralık: doğrulama başa sardı).
  const tazeDenendi = new Set();
  async function uyusmazlariTazele(sonuc) {
    const gunBasi = new Date(); gunBasi.setHours(0, 0, 0, 0);
    const noIle = new Map(crm.map((c, i) => [String(c.projeNo), i]));
    const hedef = new Set(), bayiHedef = new Set();
    const M1 = new Set(ROLLER.map(r => ROL_AD[r]));
    for (const sy of sonuc.sayfalar) {
      const bas = sy.satirlar[0] || [];
      const ci = bas.findIndex(h => /sipari[sş] no|^proje no$/i.test(String(h || "")));
      // Eşleşmedi doğrulanmaz: eşleşmeyen CRM projesi uyuşmazlık değildir ve sayısı yüzlerce olabilir (İlker, 11 Aralık: 400 proje okunuyordu).
      if (ci < 0 || /^(Özet|İstatistik|Eşleşmedi)$/.test(sy.ad)) continue;
      const vr = new Set(((sonuc.vurgu || {})[sy.ad] || []).map(v => v[0]));
      sy.satirlar.forEach((r, i) => {
        if (!i || (M1.has(sy.ad) && !vr.has(i))) return;
        // Sorunsuz satırlar doğrulanmaz: Süre Kontrolü'nde "Uygun", Sözleşme Durumu'nda notsuz "Sözleşme çekilebilir", Çoklu Atama'da CRM'deki kişi.
        if (sy.ad === "Süre Kontrolü" && /^Uygun/.test(String(r[0] || ""))) return;
        if (sy.ad === "Sözleşme Durumu" && /^Sözleşme çekilebilir/.test(String(r[0] || "")) && !r[11]) return;
        if (sy.ad === "Çoklu Atama" && /^CRM'deki kişi/.test(String(r[11] || ""))) return;
        const j = noIle.get(String(r[ci] == null ? "" : r[ci])); if (j != null) hedef.add(j);
        // Atanacaklar'daki projede bayi referans kanalı alanı henüz okunmadıysa (eski önbellek) proje bugün okunmuş olsa da yeniden okunur.
        if (j != null && sy.ad === "Atanacaklar" && !crm[j].bayiOkundu) bayiHedef.add(j);
      });
    }
    const eski = [...new Set([...bayiHedef, ...[...hedef].filter(j => !crm[j].sonOkuma || crm[j].sonOkuma < gunBasi.getTime())])]
      .filter(j => !tazeDenendi.has(crm[j].pid));
    const sinir = 150, liste = eski.slice(0, sinir);
    if (!liste.length) return { okunan: 0, kalan: 0 };
    const ob = jsonOku(A_CRM) || {}; let k = 0, okunan = 0, hata = 0;
    const isci = async () => {
      while (k < liste.length && !tazeDurdur) {
        const j = liste[k++], c = crm[j];
        tazeDenendi.add(c.pid);
        durumYaz(`Rapor öncesi doğrulama: uyuşmazlık çıkan ${liste.length} proje CRM'den taze okunuyor (${okunan + hata}/${liste.length})…\nBeklemek istemezseniz yukarıdaki tuşa basın: rapor şimdiki bilgiyle iner.`);
        $("rapor").disabled = false; $("rapor").textContent = `Doğrulama ${okunan + hata}/${liste.length}: beklemeden indir`;
        try {
          const q = await projeOku(c.pid), t = Date.now();
          ob[c.pid] = Object.assign({}, ob[c.pid] || {}, { t, p: q, v: 2 });
          let yeni = crmKaydi(Object.assign({}, q, { _t: t }));
          if (!yeni.bolge && c.bolge) yeni = Object.assign({}, yeni, { bolge: c.bolge, bolgeEtiket: c.bolgeEtiket });
          crm[j] = yeni; okunan++;
          // Okunanlar 25'te bir önbelleğe yazılır: sayfa yenilense ya da yer imine yeniden basılsa da baştan okunmaz.
          if (okunan % 25 === 0) jsonYaz(A_CRM, ob);
        } catch (e) { hata++; }
      }
    };
    // "Beklemeden indir": yolda olan okumalar beklenmez, rapor hemen eldeki bilgiyle hazırlanır.
    const durdu = new Promise(r => { durdurBildir = r; });
    await Promise.race([Promise.all(Array.from({ length: ESZAMANLI }, isci)), durdu]);
    durdurBildir = null;
    jsonYaz(A_CRM, ob);
    return { okunan, kalan: eski.length - okunan };
  }
  // Rapor öncesi doğrulama sürerken tuş açık kalır ve "beklemeden indir" olur (İlker, 11 Aralık: tuş kapalı görününce bozuk sandı).
  let raporSuruyor = false, tazeDurdur = false, durdurBildir = null;
  const RAPOR_ETIKET = "Atama kontrolü raporunu indir";
  $("rapor").onclick = async () => {
    if (raporSuruyor) {
      if (!tazeDurdur) { tazeDurdur = true; if (durdurBildir) durdurBildir(); $("rapor").disabled = true; $("rapor").textContent = "Rapor hazırlanıyor…"; durumYaz("Doğrulama durduruldu; CRM'den okuma yapılmıyor. Rapor eldeki bilgiyle hazırlanıyor. Taze okunamayan projeler raporda \"CRM son okuma\" kolonunda görünür."); }
      return;
    }
    if (eksikAdim()) { durumYaz(eksikAdim()); return; }
    durumYaz("Rapor hazırlanıyor… (büyük dosyada birkaç saniye sürer)");
    raporSuruyor = true; tazeDurdur = false;
    $("rapor").disabled = true;
    await new Promise(r => setTimeout(r, 30));
    try {
      const { esl, ks } = katipHazirla();
      const roleKolon = ks.satirlarModu || ["igu_kisi", "ih_kisi", "dsp_kisi"].some(k => esl[k] >= 0);
      const uyarilar = [];
      if (!roleKolon) uyarilar.push("Katip Excel'inde rol / personel kolonu eşlenemedi; atama karşılaştırması yapılamadı. Kolonları kontrol edin.");
      if (esl.calisan < 0) uyarilar.push("Katip çalışan sayısı kolonu yok.");
      if ($("kuraluyari").style.display === "block") uyarilar.push($("kuraluyari").textContent.replace(/\s+/g, " ").trim());
      // Önce eski geçmişle karşılaştırılır, sonra bugünkü durum geçmişe eklenir.
      localStorage.setItem(A_BIRIM, $("birim").value);
      const bolgeAn = $("bolge").value.trim();
      const secenek = { kurallar, tarih: bugun, gecmis: jsonOku(A_GECMIS), uyarilar, crmSureBirim: $("birim").value, bolge: bolgeAn, hizmet: katip.hz || null, crmEtiketler: [...crmEtiketler] };
      let sonuc = raporHazirla(crm, ks, secenek);
      // Uyuşmazlık çıkan ve bugün okunmamış CRM projeleri raporlanmadan önce CRM'den taze okunur, rapor yeniden hazırlanır (İlker, 11 Aralık).
      const taze = await uyusmazlariTazele(sonuc);
      $("rapor").disabled = true; $("rapor").textContent = "Rapor hazırlanıyor…";
      const asama = async m => { durumYaz(m + "\nCRM'den artık okuma yapılmıyor."); await new Promise(r => setTimeout(r, 30)); };
      if (taze.okunan) { await asama(`Doğrulama bitti (${taze.okunan} proje taze okundu). Rapor sayfaları yeniden hesaplanıyor…`); sonuc = raporHazirla(crm, ks, secenek); }
      if (taze.kalan) uyarilar.push(`${taze.kalan} uyuşmaz proje bugün taze okunamadı; "CRM son okuma" kolonuna bakın.`);
      if (crmDegisim && (crmDegisim.yeni.length || crmDegisim.cikan.length)) {
        const ot = new Date(crmDegisim.onceki || 0).toLocaleDateString("tr-TR");
        sonuc.sayfalar.push({ ad: "CRM liste değişimi", satirlar: [["Durum (" + ot + " okumasına göre)", "Proje no", "Proje", "Müşteri"],
          ...crmDegisim.yeni.map(r => ["Yeni eklenen", ...r]), ...crmDegisim.cikan.map(r => ["Çıkan / pasife düşen", ...r])] });
      }
      // Katip sayfasındaki panel için aşağı çekme listesi (T.C. yok). Pano ile taşınır.
      cekL = cekListesi(sonuc); cokL = cokluListesi(sonuc); atL = sonuc.atama || []; akL = aktifListesi(crm);
      try { localStorage.setItem("katipCrm_v1_cekListe", JSON.stringify({ tarih: bugun, liste: cekL, coklu: cokL, atama: atL, aktif: akL })); } catch (e) { /* */ }
      $("cekkopya").disabled = !cekL.length && !cokL.length && !atL.length;
      $("cekbilgi").textContent = cekL.length || cokL.length ? `${cekL.filter(x => x.cek).length} çekilecek, ${cekL.filter(x => !x.cek).length} onay izni yok, ${new Set(cokL.map(x => x.sicil)).size} çoklu atamalı sicil, ${atL.length} atanacak firma hazır.` : "Aşağı çekilecek sözleşme, çoklu atama ve atanacak firma yok.";
      const sade = sadelestir(sonuc);
      await asama(`Excel dosyası yazılıyor (${sade.sayfalar.length} sayfa). Büyük raporda yarım dakika sürebilir…`);
      await excelYaz(`Katip_CRM_Eslestirme_${bugun}.xlsx`, sade.sayfalar, sade.vurgu);
      const yeniG = gecmisGuncelle(jsonOku(A_GECMIS), ks.kayitlar, bugun);
      if (!jsonYaz(A_GECMIS, yeniG)) uyarilar.push("Geçmiş kaydedilemedi");
      $("gecmisbilgi").textContent = `${yeniG.gunler.length} gün kayıtlı`;
      const n = sonuc.sayilar;
      durumYaz(`Rapor indirildi.\n${n.eslesen} proje eşleşti; eşleşmeyen ${n.crmYalniz} CRM projesi ve ${n.katipYalniz} Katip sicili "Eşleşmedi" sayfasında.\nKatip'te ataması olmayan gerekli rol: ${n.n1} · Ataması düşmüş: ${n.n2} · Sonlanan sözleşme: ${n.n3} · Çalışan sayısı sıfır: ${n.n4}` +
        `\nAtanacaklar: ${n.atanacak.firma} firma (${n.atanacak.igu} uzman, ${n.atanacak.ih} hekim, ${n.atanacak.dsp} DSP)` +
        (n.bolge && n.bolge.alanVar ? `\nBölge "${bolgeAn}": ${n.bolge.ic} proje raporda` + (n.bolge.bos ? `, alanı boş ${n.bolge.bos} (sarı)` : "") + "." : n.bolge ? "\nHizmet Kapsam Alanı okunamadı: bölge ayrımı yapılmadı. Önbelleği yenileyip CRM'i yeniden okuyun." : "") +
        (n.coklu && n.coklu.sicil ? `\nÇoklu atama: ${n.coklu.sicil} işyerinde aynı rolde birden fazla devam eden sözleşme ("Çoklu Atama" sayfası).`
          : n.coklu && !n.coklu.kaynak ? "\nÇoklu atama denetlenemedi: Otomasyon Excel'i her rolde tek kişi gösterir. Katip › İSG Hizmet Sözleşmeleri › Devam Eden dışa aktarımını da seçin." : "") +
        (n.uyusmaz ? `\nKatip–CRM uyuşmazlığı (isim ve süre): ${n.uyusmaz} satır, ${n.uyusmazKirmizi} tanesi kırmızı ("Uyuşmazlıklar" sayfası).` : "") +
        (uyarilar.length ? "\n\nUyarı: " + uyarilar.join("\n") : ""));
      indirLinki();
    } catch (e) { durumYaz("Hata: " + e.message + "\nBu mesajı bana iletin."); }
    raporSuruyor = false; tazeDurdur = false;
    $("rapor").textContent = RAPOR_ETIKET;
    $("rapor").disabled = false;
  };

  const cekKayit = (() => { try { const v = JSON.parse(localStorage.getItem("katipCrm_v1_cekListe") || "null"); return v && v.tarih === bugun ? v : null; } catch (e) { return null; } })();
  let cekL = cekKayit ? cekKayit.liste : null, cokL = cekKayit && Array.isArray(cekKayit.coklu) ? cekKayit.coklu : [], atL = cekKayit && Array.isArray(cekKayit.atama) ? cekKayit.atama : [], akL = cekKayit && Array.isArray(cekKayit.aktif) ? cekKayit.aktif : [];
  function cekBilgiMetni() { return (cekL && cekL.length) || cokL.length || atL.length ? `Bugünkü rapordan ${(cekL || []).filter(x => x.cek).length} çekilecek satır, ${new Set(cokL.map(x => x.sicil)).size} çoklu atamalı sicil, ${atL.length} atanacak firma; CRM'de ${new Set(akL.map(x => x.sicil)).size} aktif sicil hazır.` : `CRM'de ${new Set(akL.map(x => x.sicil)).size} aktif sicil hazır (Katip'teki "CRM'de aktif" uyarısı için; rapor gerekmez).`; }
  if ((cekL && cekL.length) || cokL.length || atL.length || akL.length) { $("cekkopya").disabled = false; $("cekbilgi").textContent = cekBilgiMetni(); }
  $("cekkopya").onclick = async () => {
    if ((!cekL || !cekL.length) && !cokL.length && !atL.length && !akL.length) { durumYaz("Önce CRM projelerini okuyun."); return; }
    const metin = cekMetni(cekL || [], bugun, cokL, atL, akL);
    try { await navigator.clipboard.writeText(metin); durumYaz("Liste panoya kopyalandı. Katip'te İSG Hizmet Sözleşmeleri sayfasını açın, yer imine basın ve panele yapıştırın (Ctrl+V)."); }
    catch (e) { durumYaz("Panoya kopyalanamadı. Aşağıdaki metni seçip kopyalayın:\n" + metin); }
  };
  const persIsle = (sayfalar, ad) => {
    // Birden çok sayfa varsa (uzman / hekim / DSP ayrı) hepsi birleştirilir; sayfa adı rol ipucu olur.
    pers = { sayfalar, ad };
    const ilk = sayfalar[0];
    const p = kolonPaneli($("perskolon"), PERSONEL_ALANLAR, ilk.aoa, /(ad soyad|personel)/, A_KOLON + "personel");
    pers.panel = p; $("persrapor").disabled = false; kartOk();
  };
  const persDurum = (t, kayit, tcVar) => { $("persdurum").textContent = pers ? `Yüklü: ${pers.ad} · ${saatYaz(t)}${eskiMi(t)}${kayit === false ? " · bu tarayıcıda saklanamadı" : ""}. Değiştirmek için yeni dosya seçin.` : ""; };
  $("persdosya").onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    try {
      const ham = await excelOku(f);
      persIsle(ham, f.name);
      durumYaz(`Personel Excel'i: ${ham.length} sayfa okundu. Kolonları kontrol edin.`);
      // Bu oturumda rapor T.C. ile alınabilir; tarayıcıda T.C.'siz kopya saklanır.
      const t = Date.now(); pers.t = t;
      persDurum(t, await dosyaYaz(A_PERSD, { t, ad: f.name, sayfalar: tcSil(ham) }));
    } catch (err) { durumYaz("Hata: " + err.message); }
  };
  $("persrapor").onclick = async () => {
    try {
      const esl0 = pers.panel.oku();
      const kayit = Object.fromEntries(PERSONEL_ALANLAR.map(a => [a.k, esl0[a.k] >= 0 ? pers.panel.basliklar[esl0[a.k]] : ""]));
      const tum = { sayfalar: [], vurgu: {} };
      let kisi = 0, rolsuz = 0; const birlesik = [];
      for (const s of pers.sayfalar) {
        const bi = baslikSatiri(s.aoa, /(ad soyad|personel)/);
        const esl = kolonEsle((s.aoa[bi] || []).map(x => x == null ? "" : String(x)), PERSONEL_ALANLAR, kayit);
        const varsayilanRol = rolKodu(s.ad) || "";
        birlesik.push({ aoa: s.aoa.slice(bi + 1), esl, varsayilanRol });
      }
      // Tüm sayfaların kişileri tek raporda.
      const bas = [];
      for (const b of birlesik) {
        const r = personelRaporu(b.aoa, b.esl, { kurallar, varsayilanRol: b.varsayilanRol });
        kisi += r.kisiSayisi; rolsuz += r.rolsuz; bas.push(r);
      }
      // Sayfaları birleştir (aynı adlı sayfaların satırları art arda).
      for (const r of bas) for (const s of r.sayfalar) {
        let h = tum.sayfalar.find(x => x.ad === s.ad);
        const off = h ? h.satirlar.length - 1 : 0;
        if (!h) { h = { ad: s.ad, satirlar: [s.satirlar[0]], bolumler: s.bolumler, lejant: s.lejant }; tum.sayfalar.push(h); }
        if (s.ad === "İstatistik") { if (h.satirlar.length === 1) h.satirlar.push(...s.satirlar.slice(1)); else s.satirlar.slice(1).forEach((row, i) => { const t = h.satirlar[i + 1]; if (t) for (let j = 1; j < row.length; j++) t[j] = (t[j] || 0) + (row[j] || 0); }); continue; }
        h.satirlar.push(...s.satirlar.slice(1));
        for (const [rr, cc, rk] of (r.vurgu[s.ad] || [])) (tum.vurgu[s.ad] = tum.vurgu[s.ad] || []).push([rr + off, cc, rk]);
      }
      await excelYaz(`Personel_Kalan_Sure_${bugun}.xlsx`, tum.sayfalar, tum.vurgu);
      durumYaz(`Personel raporu indirildi: ${kisi} kişi.` + (rolsuz ? ` ${rolsuz} kişinin rolü okunamadı ("Rolü okunamayan" satırı).` : ""));
    } catch (e) { durumYaz("Hata: " + e.message); }
  };

  $("ayrapor").onclick = async () => {
    try {
      const g = jsonOku(A_GECMIS); if (!g || !g.gunler.length) throw new Error("Henüz kayıt yok: önce eşleştirme raporu alın");
      const ay = $("ay").value || bugun.slice(0, 7);
      await excelYaz(`Calisan_Sayisi_${ay}.xlsx`, [{ ad: "Çalışan Sayısı " + ay, satirlar: aylikSayfa(g, ay) }], {});
      durumYaz("Ay raporu indirildi: " + ay);
    } catch (e) { durumYaz("Hata: " + e.message); }
  };

  $("geri").onclick = () => git(null);
  ["tarih1", "tarih2", "tarih3"].forEach(k => { $(k).textContent = bugun; });
  ["bolge", "birim", "tum"].forEach(k => $(k).addEventListener("change", crmOzet));
  git(null);
  // Önceki okumalar geri yüklenir: CRM listesi (localStorage), Katip ve personel Excel'leri (IndexedDB). Yeniden okuma yalnız kullanıcı isteyince.
  const geriYukle = async () => {
    const parca = [];
    try { if (crmGeriYukle()) { parca.push(`CRM ${crm.length} proje (${saatYaz(crmT)})`);
      // Saklı okumadan da Katip'e gidecek aktif sicil listesi (kişilerle) yeniden kurulur; CRM yeniden okunmaz.
      try { akL = aktifListesi(crm); const v = JSON.parse(localStorage.getItem("katipCrm_v1_cekListe") || "null"), k = v && v.tarih === bugun ? v : { tarih: bugun, liste: cekL || [], coklu: cokL, atama: atL };
        k.aktif = akL; localStorage.setItem("katipCrm_v1_cekListe", JSON.stringify(k)); $("cekkopya").disabled = false; $("cekbilgi").textContent = cekBilgiMetni(); } catch (e) { /* */ } } } catch (e) { crm = null; }
    try {
      const d = await dosyaOku(A_KATIPD);
      if (!katip && d && d.dosyalar && d.dosyalar.length) { katipIsle(d.dosyalar, true); katip.t = d.t; katipDurum(d.t); parca.push(`Katip Excel'i (${saatYaz(d.t)})`); }
    } catch (e) { katip = null; }
    try {
      const d = await dosyaOku(A_PERSD);
      if (!pers && d && d.sayfalar && d.sayfalar.length) { persIsle(d.sayfalar, d.ad); pers.t = d.t; persDurum(d.t, true, true); parca.push(`personel Excel'i (${saatYaz(d.t)})`); }
    } catch (e) { pers = null; }
    hazirMi(); crmOzet(); if (!acikIs) menuOzet();
    if (parca.length) durumYaz(`Hazır. Önceki okumalar yüklendi: ${parca.join(", ")}. Yenilemek isterseniz ilgili adımda yeniden okuyun ya da yeni dosya seçin.`);
  };
  window.__katipCrmYuklendi = geriYukle();
  window.__katipCrm = { surum: SURUM, kaynak: KAYNAK, goster: () => { kutu.style.display = "flex"; }, okunuyor: () => okunuyor, _cekirdek: CEKIRDEK };
  durumYaz("Hazır. Yapacağınız işi seçin.");
})();
