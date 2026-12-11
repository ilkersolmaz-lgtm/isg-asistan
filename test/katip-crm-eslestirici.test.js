// Katip–CRM Eşleştirici çekirdek testleri. Tüm veriler uydurma test verisidir (gerçek firma / sicil / kişi yok).
// Çalıştırma: node test/katip-crm-eslestirici.test.js
"use strict";
const assert = require("assert");
const C = require("../katip-crm-eslestirici.js");

let gecen = 0;
const t = (ad, f) => { try { f(); gecen++; console.log("✓ " + ad); } catch (e) { console.error("✗ " + ad + "\n  " + e.message); process.exitCode = 1; } };

// 26 haneli uydurma siciller
const S = n => "2" + "1234" + "01" + "34" + "01" + String(1000000 + n).slice(-7) + "034" + "12" + "000";
assert.strictEqual(S(1).length, 26);

t("sicilOku: ayraçlar atılır, tam numara korunur", () => {
  const s = S(1), aralikli = s.slice(0, 1) + " " + s.slice(1, 5) + "." + s.slice(5, 10) + "-" + s.slice(10);
  assert.strictEqual(C.sicilOku(aralikli).sicil, s);
  assert.strictEqual(C.sicilOku(aralikli).sorun, "");
});
t("sicilOku: sayı olarak saklanmış ve eksik haneli sicil işaretlenir", () => {
  assert.match(C.sicilOku(2.1234e25).sorun, /sayı/);
  assert.match(C.sicilOku(S(1).slice(0, 24)).sorun, /24 haneli/);
  assert.match(C.sicilOku("").sorun, /boş/);
});

const katipBaslik = ["SGK Sicil No", "İşyeri Unvanı", "Çalışan Sayısı", "Tehlike Sınıfı", "İGU Adı Soyadı", "İGU Süre (dk)", "İGU Sözleşme Durumu",
  "İşyeri Hekimi Adı Soyadı", "İH Süre (dk)", "İH Sözleşme Durumu", "DSP Adı Soyadı", "DSP Süre (dk)", "DSP Sözleşme Durumu", "İşveren T.C. Kimlik No"];

t("kolonEsle: rol kolonları ve genel kolonlar doğru eşlenir, T.C. kolonu eşlenmez", () => {
  const e = C.kolonEsle(katipBaslik, C.KATIP_ALANLAR);
  assert.strictEqual(e.sicil, 0); assert.strictEqual(e.firma, 1); assert.strictEqual(e.calisan, 2); assert.strictEqual(e.tehlike, 3);
  assert.strictEqual(e.igu_kisi, 4); assert.strictEqual(e.igu_sure, 5); assert.strictEqual(e.igu_durum, 6);
  assert.strictEqual(e.ih_kisi, 7); assert.strictEqual(e.ih_sure, 8); assert.strictEqual(e.ih_durum, 9);
  assert.strictEqual(e.dsp_kisi, 10); assert.strictEqual(e.dsp_sure, 11); assert.strictEqual(e.dsp_durum, 12);
  assert.ok(!Object.values(e).includes(13), "T.C. kolonu hiçbir alana eşlenmemeli");
});

t("kolonEsle: satır başına bir sözleşme olan düzen", () => {
  const b = ["Sicil No", "Firma Adı", "Çalışan", "Sözleşme Tipi", "Personel Adı Soyadı", "Süre", "Durum"];
  const e = C.kolonEsle(b, C.KATIP_ALANLAR);
  assert.deepStrictEqual([e.sicil, e.firma, e.calisan, e.rol, e.kisi, e.sure, e.durum], [0, 1, 2, 3, 4, 5, 6]);
});

// Uydurma Katip Excel'i (başlık üstünde başlık satırı olan)
const katipAoa = [
  ["Hizmet Alan İşyerleri İSG Sözleşme Durumu"],
  katipBaslik,
  [S(1), "ALFA ÖRNEK İNŞAAT", 53, "Çok Tehlikeli", "Uzman Bir", 2120, "Onaylandı", "Hekim Bir", 795, "Onaylandı", "Dsp Bir", 530, "Onaylandı", "11111111111"],
  [S(2), "BETA DENEME LTD", 20, "Tehlikeli", "Uzman İki", 300, "Onaylandı", "", "", "", "", "", "", ""],
  [S(3), "GAMA TEST AŞ", 0, "Az Tehlikeli", "", "", "", "Hekim Bir", 50, "Süresinde onaylanmadığı için sonlandı", "", "", "", ""],
  [S(4), "DELTA TAŞERON", 15, "Tehlikeli", "Uzman Bir", 900, "Onaylandı", "Hekim İki", 225, "Onaylandı", "", "", "", ""],
  [S(9), "KATİPTE OLAN FİRMA", 5, "Az Tehlikeli", "Uzman Üç", 50, "Onaylandı", "", "", "", "", "", "", ""]
];

const crmProje = (pid, sicil, alanlar) => ({ pid, projeNo: "S" + pid, proje: "Proje " + pid, musteri: "Müşteri " + pid,
  alanlar: Object.assign({ "Proje SGK Sicil No": sicil, "SGK Sicil No Türü": "İşyeri" }, alanlar) });
const crmHam = [
  crmProje(101, S(1), { "Çalışan Sayısı": "3", "Proje Tehlike Sınıfı": "Çok Tehlikeli", "OSGB Atama Türü": "İGU + İşyeri Hekimi", "Atanan Uzman": "Uzman Bir", "Atanan Doktor": "Hekim Bir", "Atanan Diğer Sağ. Per.": "Dsp Bir" }),
  crmProje(102, S(2), { "Çalışan Sayısı": "20", "Proje Tehlike Sınıfı": "Tehlikeli", "OSGB Atama Türü": "İGU + İşyeri Hekimi", "Atanan Uzman": "Uzman İki", "Atanan Doktor": "Hekim Bir" }),
  crmProje(103, S(3), { "Çalışan Sayısı": "0", "Proje Tehlike Sınıfı": "Az Tehlikeli", "Proje Türü": "OSGB", "Atanan Uzman": "Kapsam Dışı", "Atanan Doktor": "Hekim Bir" }),
  // Çok tehlikeli projenin taşeronu: Katip'te Tehlikeli
  crmProje(104, S(4), { "Çalışan Sayısı": "15", "Proje Tehlike Sınıfı": "Çok Tehlikeli", "OSGB Atama Türü": "İGU + İşyeri Hekimi", "Atanan Uzman": "Uzman Bir", "Atanan Doktor": "Hekim İki" }),
  // NACE değişmiş gibi: yalnız 3. hanesi farklı
  crmProje(105, "2" + "9" + S(5).slice(2), { "Çalışan Sayısı": "8", "Proje Tehlike Sınıfı": "Tehlikeli", "Proje Türü": "İş Güvenliği Uzmanı", "Atanan Uzman": "Uzman İki" }),
  crmProje(106, S(6).slice(0, 23), { "Çalışan Sayısı": "4", "Proje Türü": "OSGB" })
];
// S(5) Katip'te var ama CRM'deki sicil farklı
katipAoa.push([S(5), "EPSİLON NACE DEĞİŞEN", 8, "Tehlikeli", "Uzman İki", 160, "Onaylandı", "", "", "", "", "", "", ""]);

const esl = C.kolonEsle(katipAoa[1], C.KATIP_ALANLAR);
const katip = C.katipKayitlari(katipAoa.slice(2), esl);
const crm = crmHam.map(C.crmKaydi);

t("baslikSatiri: başlık satırı bulunur", () => assert.strictEqual(C.baslikSatiri(katipAoa, /sicil/), 1));
t("katipKayitlari: sonlanan sözleşme aktif atama sayılmaz", () => {
  const g = katip.kayitlar.find(k => k.sicil === S(3));
  assert.strictEqual(g.roller.ih.length, 0);
  assert.strictEqual(g.sonlanan.length, 1);
  assert.strictEqual(g.calisan, 0);
});
t("katipKayitlari: T.C. kolonu kayıtta yok", () => {
  assert.ok(!JSON.stringify(katip).includes("11111111111"));
});
t("crmKaydi: alanlar okunur, Kapsam Dışı isim sayılmaz", () => {
  const c = crm.find(x => x.pid === 103);
  assert.strictEqual(c.kisi.igu, ""); assert.strictEqual(c.sicil, S(3)); assert.strictEqual(c.calisan, 0);
});
t("gerekliRoller: OSGB + çok tehlikeli + 10 ve üzeri çalışan = DSP gerekli", () => {
  const c104 = crm.find(x => x.pid === 104); // CRM'de DSP alanı açılmamış
  const r = C.gerekliRoller(c104, 53);
  assert.deepStrictEqual([r.igu, r.ih, r.dsp], [true, true, true]);
  const r2 = C.gerekliRoller(c104, 9);
  assert.strictEqual(r2.dsp, false);
  const r3 = C.gerekliRoller(crm.find(x => x.pid === 105), 8);
  assert.deepStrictEqual([r3.igu, r3.ih], [true, false]);
});

t("crmKaydi: CRM'deki DSP alanı \"Atanan Diğer Sağ. Per.\" okunur; alan yoksa boş", () => {
  const c = crm.find(x => x.pid === 101);
  assert.strictEqual(c.kisi.dsp, "Dsp Bir"); assert.strictEqual(c.dspEtiket, "Atanan Diğer Sağ. Per.");
  assert.strictEqual(crm.find(x => x.pid === 104).dspEtiket, "");
  const s2 = C.crmKaydi(crmProje(107, S(7), { "Atanan Diğer Sağ. Per.": "Dsp İki" }));
  assert.strictEqual(s2.kisi.dsp, "Dsp İki"); assert.strictEqual(s2.sure.dsp, null, "CRM'de DSP süresi yok, okunmaz");
});
t("crmKaydi: Uzman / Doktor Görev Saati süre alanı olarak okunur; fark yalnız birim seçilince işaretlenir", () => {
  const p = crmProje(108, S(8), { "Proje Tehlike Sınıfı": "Tehlikeli", "OSGB Atama Türü": "İGU", "Atanan Uzman": "Uzman Bir", "Uzman Görev Saati": "5", "Doktor Görev Saati": "2" });
  const c = C.crmKaydi(p);
  assert.strictEqual(c.sure.igu, 5); assert.strictEqual(c.sure.ih, 2); assert.strictEqual(c.sureEtiket.igu, "Uzman Görev Saati");
  const ka = C.katipKayitlari([[S(8), "ZETA ÖRNEK", 15, "Tehlikeli", "Uzman Bir", 300, "Onaylandı", "", "", "", "", "", "", ""]], esl);
  const yok = C.raporHazirla([c], ka, { tarih: "2026-12-11" });
  assert.ok(!(yok.vurgu.Uzman || []).some(([, k]) => k === 9), "birim seçilmeden süre farkı işaretlenmemeli");
  assert.match(yok.sayfalar.find(x => x.ad === "Uzman").satirlar[0][10], /birimi seçilmedi/);
  const saat = C.raporHazirla([c], ka, { tarih: "2026-12-11", crmSureBirim: "saat" });
  assert.ok(!(saat.vurgu.Uzman || []).some(([, k]) => k === 9), "5 saat = 300 dk, fark yok");
  const dk = C.raporHazirla([c], ka, { tarih: "2026-12-11", crmSureBirim: "dk" });
  assert.ok(dk.vurgu.Uzman.some(([, k]) => k === 9), "5 dk ≠ 300 dk, fark işaretlenir");
});

t("gerekliRoller: CRM Proje Türü belirler (OSGB, İş Güvenliği Uzmanı, İşyeri Hekimi, Diğer Sağlık Personeli)", () => {
  const g = tur => C.gerekliRoller(C.crmKaydi(crmProje(200, S(20), { "Proje Türü": tur, "Proje Tehlike Sınıfı": "Az Tehlikeli", "Çalışan Sayısı": "5" })), 5);
  const ozet = r => [r.igu, r.ih, r.dsp];
  assert.deepStrictEqual(ozet(g("OSGB")), [true, true, false]);
  assert.deepStrictEqual(ozet(g("İş Güvenliği Uzmanı")), [true, false, false]);
  assert.deepStrictEqual(ozet(g("İşyeri Hekimi")), [false, true, false], "yalnız hekim projesinde uzman eksik sayılmaz");
  assert.deepStrictEqual(ozet(g("Diğer Sağlık Personeli")), [false, false, true]);
  const alanli = C.crmKaydi(crmProje(201, S(21), { "Proje Türü": "OSGB", "Proje Tehlike Sınıfı": "Tehlikeli", "Çalışan Sayısı": "5", "Atanan Diğer Sağ. Per.": "" }));
  assert.strictEqual(C.gerekliRoller(alanli, 5).dsp, true, "CRM'de DSP alanı açılmışsa DSP beklenir");
});

const rapor = C.raporHazirla(crm, katip, { tarih: "2026-12-11" });
const sayfa = ad => rapor.sayfalar.find(s => s.ad === ad).satirlar;

t("eşleştirme: tam sicil tutanlar eşleşir, tutmayanlar Eşleşmedi'ye düşer", () => {
  assert.strictEqual(rapor.sayilar.eslesen, 4);
  assert.strictEqual(rapor.sayilar.crmYalniz, 2);
  assert.strictEqual(rapor.sayilar.katipYalniz, 2); // S(9) ve S(5)
});
t("Uzman sayfası: kolonlar İlker'in sırasıyla, çalışan farkı sarı", () => {
  const u = sayfa("Uzman");
  assert.strictEqual(u[0][0], "CRM müşteri adı"); assert.strictEqual(u[0][1], "İSG Katip müşteri adı"); assert.match(u[0][6], /11\.12\.2026/);
  const satir = u.findIndex(r => r[4] === S(1));
  assert.deepStrictEqual(u[satir].slice(5, 7), [3, 53]);
  assert.ok(rapor.vurgu.Uzman.some(([r, c]) => r === satir && c === 5));
});
t("Hekim sayfası: gerekli ama Katip'te ataması yok = ATAMA YOK", () => {
  const h = sayfa("Hekim");
  const satir = h.find(r => r[4] === S(2));
  assert.strictEqual(satir[7], "ATAMA YOK");
});
t("DSP sayfası: yalnız DSP gereken / atanan projeler", () => {
  const d = sayfa("DSP");
  // S(1): çok tehlikeli, 53 çalışan. S(4): CRM'de çok tehlikeli projenin taşeronu, 15 çalışan, Katip'te DSP yok.
  assert.strictEqual(d.length, 3); assert.strictEqual(d[1][4], S(1));
  assert.strictEqual(d.find(r => r[4] === S(4))[7], "ATAMA YOK");
});
t("Eşleşmedi: NACE benzeri fark öneri olarak gösterilir, eşleştirilmez", () => {
  const e = sayfa("Eşleşmedi");
  const satir = e.find(r => r[3] === "S105");
  assert.match(satir[7], /yalnız 2\. hanesi farklı/);
  assert.ok(!/ALFA|BETA/.test(satir[7]), "adı benzemeyen yakın sicil önerilmemeli");
  assert.ok(e.some(r => r[3] === "S106" && /23 haneli/.test(r[6])));
});
t("Haftalık kontrol: 4 bölüm var ve içerik doğru", () => {
  const h = sayfa("Haftalık Kontrol");
  const metin = JSON.stringify(h);
  assert.ok(metin.includes("1. CRM'de var") && metin.includes("2. Ataması düşmüş") && metin.includes("3. Zamanında") && metin.includes("4. Çalışan sayısı sıfır"));
  assert.ok(h.some(r => r[4] === S(2) && r[5] === "Hekim"));
  assert.ok(h.some(r => r[4] === S(3) && /sonlandı/.test(r[6])));
  assert.ok(metin.includes("İlk çalışma"));
  assert.ok(h.some(r => r[4] === S(4) && r[5] === "DSP" && /DSP alanı \(Atanan Diğer Sağ\. Per\.\) açılmamış/.test(r[6])), "DSP gereken ama CRM'de DSP alanı açılmamış proje not almalı");
});
t("Süre kontrolü: çok tehlikeli projenin taşeronu aşağı çekilmez, yetersiz süre kırmızı", () => {
  const s = sayfa("Süre Kontrolü");
  const tas = s.find(r => r[4] === S(4) && r[5] === "Uzman");
  // CRM'de çok tehlikeli: 15 × 40 = 600 dk; Katip'te 900 dk ve sınıfı Tehlikeli → fazla ama aşağı çekilmez
  assert.strictEqual(tas[0], "Fazla ama aşağı çekilmez"); assert.strictEqual(tas[9], 600);
  const yetersiz = s.findIndex(r => /^Yetersiz/.test(r[0]));
  assert.ok(rapor.vurgu["Süre Kontrolü"].some(([r, c, renk]) => r === yetersiz && renk === "kirmizi"));
});
t("Süre kontrolü: hesaplar", () => {
  const s = sayfa("Süre Kontrolü");
  const u1 = s.find(r => r[4] === S(1) && r[5] === "Uzman"); // 53 × 40 = 2120 → uygun
  assert.strictEqual(u1[9], 2120); assert.strictEqual(u1[0], "Uygun");
  const u2 = s.find(r => r[4] === S(2) && r[5] === "Uzman"); // 20 × 20 = 400, Katip 300 → yetersiz
  assert.strictEqual(u2[0], "Yetersiz: yukarı güncellenecek"); assert.strictEqual(u2[11], -100);
});
t("Atama süzgeci: Atanacak ve listeden çıkar satırları", () => {
  const a = sayfa("Atama Süzgeci");
  assert.ok(a.some(r => r[0] === "Atanacak" && r[4] === S(2) && r[5] === "Hekim"));
  assert.ok(a.some(r => /Listeden çıkar/.test(r[0]) && r[4] === S(9)));
});
t("Atama süzgeci: sonlanan sözleşmeli rol yeniden atama olarak işaretlenir", () => {
  const k2 = JSON.parse(JSON.stringify(katip.kayitlar)); const x = k2.find(k => k.sicil === S(3)); x.calisan = 5;
  const r = C.raporHazirla(crm, { kayitlar: k2, sorunlu: [] }, { tarih: "2026-12-11" });
  const a = r.sayfalar.find(s => s.ad === "Atama Süzgeci").satirlar;
  assert.ok(a.some(r => r[0] === "Atanacak" && r[4] === S(3) && r[5] === "Hekim" && /onaylanmadığı için düşmüş: yeniden atama/.test(r[8])));
});
t("Sonlanma nedeni: iptal edilen sözleşme yeniden atama önerisine girmez, 3b'de listelenir", () => {
  const k2 = JSON.parse(JSON.stringify(katip.kayitlar)); const x = k2.find(k => k.sicil === S(3)); x.calisan = 5;
  x.sonlanan[0].durum = "İşveren tarafından iptal edildi";
  const r = C.raporHazirla(crm, { kayitlar: k2, sorunlu: [] }, { tarih: "2026-12-11" });
  const a = r.sayfalar.find(s => s.ad === "Atama Süzgeci").satirlar;
  assert.ok(a.some(r => r[0] === "Atanacak" && r[4] === S(3) && r[5] === "Hekim" && !/yeniden atama/.test(r[8])));
  const h = r.sayfalar.find(s => s.ad === "Haftalık Kontrol").satirlar, m = JSON.stringify(h);
  assert.ok(m.includes("3b. Başka nedenle sonlanan") && h.some(r => r[4] === S(3) && /^İptal/.test(r[6])));
});
t("Atama süzgeci: çalışan sayısı 0 olan firmaya atama önerilmez, ayrı satırda gösterilir", () => {
  const a = sayfa("Atama Süzgeci");
  assert.ok(!a.some(r => r[0] === "Atanacak" && r[4] === S(3)));
  assert.ok(a.some(r => /Çalışan sayısı 0/.test(r[0]) && r[4] === S(3)));
});
t("Geçmiş: ataması düşen ve sıfır tarihi bir sonraki çalışmada bulunur", () => {
  let g = C.gecmisGuncelle(null, katip.kayitlar, "2026-11-01");
  // Bir ay sonra: S(2)'nin uzmanı düşmüş, S(9) listeden çıkmış
  const yeni = JSON.parse(JSON.stringify(katipAoa));
  yeni[3][4] = ""; yeni[3][5] = ""; yeni[3][6] = "";
  const k2 = C.katipKayitlari(yeni.slice(2).filter(r => r[0] !== S(9)), esl);
  const r2 = C.raporHazirla(crm, k2, { tarih: "2026-12-11", gecmis: g });
  const h = r2.sayfalar.find(s => s.ad === "Haftalık Kontrol").satirlar;
  assert.ok(h.some(r => r[4] === S(2) && r[5] === "Uzman" && /vardı/.test(r[6])));
  assert.ok(h.some(r => r[4] === S(9) && /hiç yok/.test(r[6])));
  assert.ok(h.some(r => r[4] === S(3) && /30–60 gün/.test(r[6])));
  g = C.gecmisGuncelle(g, k2.kayitlar, "2026-12-11");
  assert.strictEqual(g.s[S(9)].r.slice(-1)[0][1], "YOK");
});
t("Aylık sayfa: yalnız çalışılan günler dolu, ortalama ve son gün", () => {
  let g = C.gecmisGuncelle(null, katip.kayitlar, "2026-12-01");
  const k2 = JSON.parse(JSON.stringify(katip.kayitlar)); k2.find(k => k.sicil === S(1)).calisan = 57;
  g = C.gecmisGuncelle(g, k2, "2026-12-03");
  const a = C.aylikSayfa(g, "2026-12");
  const satir = a.find(r => r[0] === S(1));
  assert.strictEqual(satir[2], 53); assert.strictEqual(satir[3], null); assert.strictEqual(satir[4], 57);
  assert.strictEqual(satir[satir.length - 2], 55); assert.strictEqual(satir[satir.length - 1], 57);
});

t("Personel raporu: sınıf grupları, hekim tam zamanlı ayrımı, formül kontrolü, vize kırmızı, T.C. yalnız çıktıda", () => {
  const b = ["Ad Soyad", "T.C. Kimlik No", "Görev", "Sınıf", "Toplam", "Devam Eden", "İSG Profesyoneli Onayında Bekleyen", "İşveren Onayında Bekleyen", "Bloke", "Kalan", "Önerilen Atanabilir", "Vize Geçerlilik", "Çok Tehlikeli", "Tehlikeli", "Az Tehlikeli"];
  const e = C.kolonEsle(b, C.PERSONEL_ALANLAR);
  assert.strictEqual(e.tc, 1); assert.strictEqual(e.isgBek, 6); assert.strictEqual(e.isvBek, 7); assert.strictEqual(e.onerilen, 10);
  const veri = [
    ["Uzman Bir", "22222222222", "İş Güvenliği Uzmanı", "A", 11700, 9000, 100, 60, 0, 1990, 1830, "20.12.2026", 3000, 4000, 2000],
    ["Uzman İki", "33333333333", "İş Güvenliği Uzmanı", "C", 11700, 5000, 0, 0, 0, 6700, 6700, "01.06.2027", 0, 1000, 4000],
    ["Hekim Bir", "44444444444", "İşyeri Hekimi", "", 11700, 8000, 0, 0, 0, 3700, 3700, "", 0, 0, 0],
    ["Hekim İki", "55555555555", "İşyeri Hekimi", "", 4000, 1000, 0, 0, 0, 3000, 2900, "", 0, 0, 0]
  ];
  const r = C.personelRaporu(veri, e, { bugun: "2026-12-11" });
  const uz = r.sayfalar.find(s => s.ad === "İş Güvenliği Uzmanları").satirlar;
  assert.strictEqual(uz[1][0], "A sınıfı");
  const ub = uz.find(x => x[0] === "Uzman Bir");
  assert.strictEqual(ub[8], 1830); assert.strictEqual(ub[10], "Evet"); assert.strictEqual(ub[12], "22222222222");
  assert.ok(r.vurgu["İş Güvenliği Uzmanları"].some(([row, col]) => uz[row][0] === "Uzman Bir" && col === 11));
  const hk = r.sayfalar.find(s => s.ad === "İşyeri Hekimleri").satirlar;
  assert.match(hk[1][0], /Tam zamanlı/); assert.strictEqual(hk[2][0], "Hekim Bir"); assert.strictEqual(hk[3][0], "Part-time");
  assert.strictEqual(hk[4][10], "Hayır");
  const st = r.sayfalar.find(s => s.ad === "İstatistik").satirlar;
  assert.deepStrictEqual(st.find(x => x[0] === "A sınıfı uzman").slice(1, 5), [1, 3000, 4000, 2000]);
});

// ---- 11 Aralık: onay durumu, DSP uyarısı, sözleşme durumu, Fuzul (şantiye) raporu. Uydurma veri. ----
const kok = n => S(n).slice(0, 23), A = (n, araci) => kok(n) + araci;
const proje = (pid, sicil, musteri, alan) => C.crmKaydi({ pid, projeNo: "P" + pid, proje: "Proje " + pid, musteri, alanlar: Object.assign({ "Proje SGK Sicil No-1": sicil, "Proje Türü": "OSGB" }, alan) });
const onay = (u, h, d) => ({ "İsg Katip Uzman Onay Durumu": u, "İsg Katip Hekim Onay Durumu": h, "İsg Katip Dsp Onay Durumu": d });
const crm2 = [
  proje(201, A(50, "000"), "ZETA YAPI SANTIYE A", Object.assign({ "Çalışan Sayısı": "11", "Tehlike Sınıfı": "Çok Tehlikeli - 40", "Atanan Uzman": "Uzman A", "Atanan Doktor": "Hekim A", "Atanan Diğer Sağ. Per.": "Gerekli Değil" }, onay("Onaylı", "Onaylı", "Gerekli Değil"))),
  proje(202, A(50, "002"), "ZETA YAPI SANTIYE A", Object.assign({ "Çalışan Sayısı": "0", "Tehlike Sınıfı": "Tehlikeli - 20", "Atanan Uzman": "Uzman A", "Atanan Doktor": "Hekim A" }, onay("Onaylı", "Onaylı", "Gerekli Değil"))),
  proje(203, A(51, "000"), "ZETA GAYRIMENKUL SANTIYE B", Object.assign({ "Çalışan Sayısı": "5", "Tehlike Sınıfı": "Çok Tehlikeli - 40", "Atanan Uzman": "Uzman B", "Atanan Doktor": "Hekim B" }, onay("Onaylı", "Onaylı", "Gerekli Değil"))),
  // Müşteri adı A şantiyesinin ama sicil B kökünde
  proje(204, A(51, "006"), "ZETA YAPI SANTIYE A", Object.assign({ "Çalışan Sayısı": "7", "Tehlike Sınıfı": "Çok Tehlikeli - 40", "Atanan Uzman": "Uzman B", "Atanan Doktor": "Hekim B" }, onay("Onaylı", "Onaylı", "Gerekli Değil"))),
  proje(205, A(51, "007"), "ZETA GAYRIMENKUL SANTIYE B", Object.assign({ "Çalışan Sayısı": "22", "Tehlike Sınıfı": "", "Atanan Uzman": "Uzman B", "Atanan Doktor": "Hekim B", "Atanan Diğer Sağ. Per.": "Gerekli Değil" }, onay("Onaylı", "Onaylı", "Firma Onayında"))),
  proje(206, A(52, "000"), "BASKA FIRMA", Object.assign({ "Çalışan Sayısı": "3", "Tehlike Sınıfı": "Az Tehlikeli - 10" }, onay("Onaylı", "Onaylı", "Gerekli Değil")))
];
const kat2 = { kayitlar: [
  { sicil: A(50, "000"), sicilHam: A(50, "000"), firma: "ZETA KATIP", calisan: 11, tehlike: "cok", roller: { igu: [{ kisi: "Uzman A", ds: "" }], ih: [{ kisi: "Hekim A", ds: "" }], dsp: [] }, sonlanan: [] },
  { sicil: A(51, "000"), sicilHam: A(51, "000"), firma: "ZETA B KATIP", calisan: 6, tehlike: "cok", roller: { igu: [], ih: [], dsp: [] }, sonlanan: [] },
  { sicil: A(51, "009"), sicilHam: A(51, "009"), firma: "TASERON CRM DISI", calisan: 4, tehlike: "cok", roller: { igu: [], ih: [], dsp: [] }, sonlanan: [] }
], sorunlu: [] };
t("durumSinifi: Gerekli Değil ve Firma Onayında", () => {
  assert.strictEqual(C.durumSinifi("Gerekli Değil"), "gereksiz");
  assert.strictEqual(C.durumSinifi("Firma Onayında"), "bekliyor");
  assert.strictEqual(C.durumSinifi("Onaylı"), "aktif");
});
t("crmKaydi: DSP alanında Gerekli Değil yazıyorsa DSP beklenmez, Katip onay alanları okunur", () => {
  assert.strictEqual(crm2[0].dspAcik, false); assert.strictEqual(crm2[0].katipOnay.igu, "Onaylı");
  assert.strictEqual(crm2[4].katipOnay.dsp, "Firma Onayında");
  assert.strictEqual(C.sicilKok(A(50, "002")), kok(50)); assert.strictEqual(C.araciNo(A(50, "002")), "002");
});
const g2 = C.gecmisGuncelle(null, [Object.assign({}, kat2.kayitlar[0], { calisan: 8 })], "2026-12-10");
const r2 = C.raporHazirla(crm2, kat2, { tarih: "2026-12-11", gecmis: g2, crmSureBirim: "saat" });
const s2 = ad => r2.sayfalar.find(s => s.ad === ad).satirlar;
t("DSP uyarısı: çok tehlikeli, çalışan 8'den 11'e çıktı, DSP yok → uyarı ve önceki sayı", () => {
  const d = s2("DSP Uyarısı");
  const x = d.find(r => r[5] === A(50, "000"));
  assert.strictEqual(x[0], "DSP ataması gerekiyor"); assert.strictEqual(x[7], 11); assert.strictEqual(x[8], 8);
  assert.match(x[11], /önceki çalıştırmada 8 idi, şimdi 11/); assert.match(x[11], /İlker'in kuralı/);
  assert.ok(r2.vurgu["DSP Uyarısı"].some(([r, c, k]) => r === d.indexOf(x) && k === "kirmizi"));
  assert.ok(d.some(r => r[5] === A(51, "007") && r[0] === "Kontrol et: tehlike sınıfı yok"));
  assert.ok(!d.some(r => r[5] === A(51, "000")), "6 çalışan eşiğin altında");
});
t("Sözleşme durumu: çalışan 0 ama onaylı kontrol listesinde, başka şantiye adı işaretli", () => {
  const sd = s2("Sözleşme Durumu");
  assert.ok(sd.some(r => r[7] === A(50, "002") && r[0] === "Kontrol et: çalışan 0 ama onaylı"));
  assert.ok(sd.some(r => r[7] === A(50, "000") && r[0] === "Sözleşme çekilebilir" && r[9] === "Uzman"));
  assert.ok(sd.some(r => r[7] === A(51, "006") && /başka bir şantiyenin/.test(r[11])));
  assert.ok(sd.some(r => r[7] === A(51, "007") && r[9] === "DSP" && /onay bekliyor/.test(r[0])));
});
t("Fuzul raporu: şantiye başına sayfa, Katip çalışan sayısı, CRM'de olmayan taşeron, işaretler", () => {
  const f = C.grupRaporu(crm2, kat2, { adlar: ["Zeta"], tarih: "2026-12-11" });
  const ad = f.sayfalar.map(s => s.ad);
  assert.deepStrictEqual(ad, ["Özet", "ZETA GAYRIMENKUL SANTIYE B", "ZETA YAPI SANTIYE A"]);
  const a = f.sayfalar[2].satirlar, b = f.sayfalar[1].satirlar;
  assert.deepStrictEqual(a[0], ["Müşteri Adı", "Sipariş Adı/No", "Atanan Diğer Sağ. Per.", "Atanan Doktor", "Atanan Uzman", "Çalışan Sayısı",
    "İsg Katip Dsp Onay Durumu", "İsg Katip Hekim Onay Durumu", "İsg Katip Uzman Onay Durumu", "Proje SGK Sicil No-1", "Tehlike Sınıfı", "AÇIKLAMA"]);
  assert.strictEqual(a[1][9], A(50, "000")); assert.match(a[1][11], /DSP ataması gerekiyor/);
  assert.match(a[2][11], /Çalışan 0 ama onaylı/);
  const b0 = b.find(r => r[9] === A(51, "000")); assert.strictEqual(b0[5], 6); assert.match(b0[11], /CRM'de çalışan 5/);
  assert.match(b.find(r => r[9] === A(51, "006"))[11], /başka şantiyenin/);
  assert.match(b.find(r => r[9] === A(51, "009"))[11], /CRM'de bu sicilde aktif proje yok/);
  assert.ok(!f.sayfalar.some(s => s.satirlar.some(r => r[9] === A(52, "000"))), "başka firma girmez");
  assert.match(f.sayfalar[1].baslik, /sicil kökü/);
});

console.log(`\n${gecen} test geçti${process.exitCode ? ", bazıları başarısız" : ""}.`);
