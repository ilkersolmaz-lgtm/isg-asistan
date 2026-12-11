// Katip–CRM Eşleştirici çekirdek testleri. Tüm veriler uydurma test verisidir (gerçek firma / sicil / kişi yok).
// Çalıştırma: node test/katip-crm-eslestirici.test.js
"use strict";
const assert = require("assert");
// Deneme sürümü varsa testler onu sınar (canlıya alınınca deneme dosyası ana dosyanın yerine geçer).
const fs = require("fs"), path = require("path");
const DENEME = path.join(__dirname, "../katip-crm-eslestirici-deneme.js");
const C = require(process.env.KATIP_ANA ? "../katip-crm-eslestirici.js" : fs.existsSync(DENEME) ? DENEME : "../katip-crm-eslestirici.js");
const DEN = !process.env.KATIP_ANA && fs.existsSync(DENEME); // deneme: koddaki mevzuat tablosu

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
  assert.strictEqual(C.sicilOku("12345678").sorun, ""); assert.ok(C.sicilOku("12345678").detsis, "8 hane DETSİS no");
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

t("kolonEsle: kayıtlı eşleme uymayan kolonu (Tehlike Sınıfı) çalışan sayısına koymaz; elle seçilen korunur", () => {
  const b = ["SGK Sicil No", "Hizmet Alan İşyeri Unvanı", "Hizmet Alan İşyeri Tehlike Sınıfı"];
  const e = C.kolonEsle(b, C.KATIP_ALANLAR, { calisan: "Hizmet Alan İşyeri Tehlike Sınıfı" });
  assert.ok(!(e.calisan >= 0), "çalışan sayısı boş kalmalı");
  assert.strictEqual(e.tehlike, 2);
  const e2 = C.kolonEsle(["SGK Sicil No", "Personel adedi"], C.KATIP_ALANLAR, { calisan: "Personel adedi", __elle: ["calisan"] });
  assert.strictEqual(e2.calisan, 1);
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
  const uz = saat.sayfalar.find(x => x.ad === "Uzman").satirlar;
  assert.match(uz[0][10], /\(dk; CRM'de saat/); assert.strictEqual(uz[1][10], 300, "CRM'deki 5 saat raporda 300 dk yazılır");
  const dk = C.raporHazirla([c], ka, { tarih: "2026-12-11", crmSureBirim: "dk" });
  assert.ok(dk.vurgu.Uzman.some(([, k]) => k === 9), "5 dk ≠ 300 dk, fark işaretlenir");
});
t("Uyuşmazlıklar sayfası: Katip–CRM isim ve süre farkı renkli listelenir", () => {
  if (process.env.KATIP_ANA) return; // yalnız deneme sürümünde
  const p1 = crmProje(109, S(9), { "Proje Tehlike Sınıfı": "Tehlikeli", "Atanan Uzman": "Uzman Bir", "Uzman Görev Saati": "4" });
  const p2 = crmProje(110, S(10), { "Proje Tehlike Sınıfı": "Tehlikeli", "Atanan Uzman": "Uzman Bir", "Uzman Görev Saati": "5" });
  const p3 = crmProje(111, S(11), { "Proje Tehlike Sınıfı": "Tehlikeli", "Atanan Uzman": "Uzman Üç", "Uzman Görev Saati": "5" });
  const ka = C.katipKayitlari([
    [S(9), "ETA ÖRNEK", 15, "Tehlikeli", "Uzman Bir", 300, "Onaylandı", "", "", "", "", "", "", ""],
    [S(10), "TETA ÖRNEK", 15, "Tehlikeli", "Uzman Bir", 290, "Onaylandı", "", "", "", "", "", "", ""],
    [S(11), "İOTA ÖRNEK", 15, "Tehlikeli", "Uzman İki", 300, "Onaylandı", "", "", "", "", "", "", ""]], esl);
  const r = C.raporHazirla([p1, p2, p3].map(C.crmKaydi), ka, { tarih: "2026-12-11", crmSureBirim: "saat" });
  const su = r.sayfalar.find(x => x.ad === "Uyuşmazlıklar").satirlar;
  const bul = (alan, re) => su.findIndex(x => x[1] === alan && re.test(x[0]));
  const isim = bul("İsim", /Farklı kişi/); assert.ok(isim > 0, "farklı uzman satırı");
  assert.strictEqual(su[isim][8], "Uzman İki"); assert.strictEqual(su[isim][9], "Uzman Üç");
  const buyuk = bul("Süre", /fazla \(büyük/); assert.strictEqual(su[buyuk][10], 60);
  const kucuk = bul("Süre", /eksik \(küçük/); assert.strictEqual(su[kucuk][10], -10);
  const v = r.vurgu["Uyuşmazlıklar"];
  assert.ok(v.some(([i, , renk]) => i === isim && renk === "kirmizi"));
  assert.ok(v.some(([i, , renk]) => i === kucuk && renk === "sari"));
  const yok = C.raporHazirla([C.crmKaydi(p3)], ka, { tarih: "2026-12-11" }).sayfalar.find(x => x.ad === "Uyuşmazlıklar").satirlar;
  assert.ok(yok.some(x => /Farklı kişi/.test(x[0])) && yok.some(x => /birimi seçilmediği/.test(x[0])), "birim yokken yalnız isimler");
});

t("Süre kontrolü: aşağı çekme yalnız onaylı sözleşmede, sicil sırasıyla; Özet'te inecek süre", () => {
  if (!DEN) return;
  const pr = (id, sc) => C.crmKaydi(crmProje(id, sc, { "Proje Türü": "İş Güvenliği Uzmanı", "Proje Tehlike Sınıfı": "Tehlikeli", "Çalışan Sayısı": "15" }));
  const ka = C.katipKayitlari([
    [S(32), "B ÖRNEK", 15, "Tehlikeli", "Uzman Bir", 400, "Onaylandı", "", "", "", "", "", "", ""],
    [S(31), "A ÖRNEK", 15, "Tehlikeli", "Uzman Bir", 360, "Onaylandı", "", "", "", "", "", "", ""],
    [S(33), "C ÖRNEK", 15, "Tehlikeli", "Uzman Bir", 400, "Onay Bekleniyor", "", "", "", "", "", "", ""]], esl);
  const r = C.raporHazirla([pr(132, S(32)), pr(131, S(31)), pr(133, S(33))], ka, { tarih: "2026-12-11" });
  const sk = r.sayfalar.find(x => x.ad === "Süre Kontrolü").satirlar;
  const cek = sk.filter(x => x[0] === "Fazla: asgariye çekilebilir");
  assert.deepStrictEqual(cek.map(x => x[4]), [S(31), S(32)], "sicil sırasıyla");
  assert.strictEqual(cek[1][14], "Onaylı"); assert.match(cek[1][13], /400 dk → 300 dk \(100 dk iner\)/);
  const bek = sk.find(x => x[4] === S(33)); assert.match(bek[0], /onaylı değil/); assert.strictEqual(bek[14], "Onay bekliyor");
  assert.deepStrictEqual(r.sayilar.asagiCek, { satir: 2, igu: 160, ih: 0, dsp: 0, otoVar: 0, otoYok: 0 });
  const oz = C.sadelestir(r).sayfalar.find(x => x.ad === "Özet").satirlar;
  assert.ok(oz.some(x => x[0] === "Asgariye çekilebilir" && /2 onaylı sözleşme.*uzman 160 dk/.test(x[1])));
});
t("Katip İSG Hizmet Sözleşmeleri dışa aktarımı: sicil başına çalışan, atalı roller, otomatik onay izni; T.C. okunmaz", () => {
  if (!DEN) return;
  // Katip "Süreç Yönetimi › İSG Hizmet Sözleşmeleri" kolonlarından bir kısmı (sırası Katip'teki gibi); uydurma veri.
  const B = ["Sözleşme Süreç ID", "Sözleşme Adı", "Sözleşme ID", "Otomatik Güncelleme Onay İzni Var Mı", "Görevlendirilen Kişi TC",
    "Görevlendirilen Kişi Ad Soyad", "Görevlendirilen Kişi Sertifika Tipi", "Sözleşme Tipi", "Çalışma Süresi", "Çalışma Periyodu",
    "Hizmet Alan İşyeri Unvanı", "Hizmet Alan İşyeri SGK/DETSİS No", "Hizmet Alan İşyeri Çalışan Sayısı", "Hizmet Alan İşyeri Tehlike Sınıfı",
    "Sözleşme Statü", "Sözleşme Onay Durumu"];
  const sat = (id, oto, kisi, tip, sure, sicil, calisan, statu, onay) => ["p" + id, "s", "ID" + id, oto, "99999999990", kisi, tip, "Kısmi", sure, "Aylık",
    "ÖRNEK " + id, sicil, calisan, "Tehlikeli", statu, onay];
  const devam = [B,
    sat(1, "Evet", "Uzman Bir", "A Sınıfı İş Güvenliği Uzmanı", 400, S(41), 15, "Devam Ediyor", "Onaylandı"),
    sat(2, "Hayır", "Uzman Bir", "B Sınıfı İş Güvenliği Uzmanı", 400, S(42), 15, "Devam Ediyor", "Onaylandı"),
    sat(3, "Evet", "Hekim Bir", "İşyeri Hekimi", 150, S(41), 15, "Devam Ediyor", "Onaylandı"),
    sat(4, "Evet", "Uzman İki", "C Sınıfı İş Güvenliği Uzmanı", 300, S(43), 15, "Sonlandırıldı", "Onaylandı")];
  const fazla = [B, sat(1, "Evet", "Uzman Bir", "A Sınıfı İş Güvenliği Uzmanı", 400, S(41), 15, "Devam Ediyor", "Onaylandı")];
  const hz = C.hizmetSozlesmeOku([{ ad: "Devam Eden", aoa: devam }, { ad: "Asgari Süreden Fazla", aoa: fazla }]);
  assert.strictEqual(hz.satir, 4, "aynı sözleşme ID iki sekmede bir kez sayılır");
  assert.deepStrictEqual([hz.otoVar, hz.otoYok], [3, 1]);
  const ks = C.hizmetKayitlari(hz);
  const k41 = ks.kayitlar.find(k => k.sicil === S(41));
  assert.strictEqual(k41.calisan, 15); assert.strictEqual(k41.tehlike, "tehlikeli");
  assert.deepStrictEqual([k41.roller.igu.length, k41.roller.ih.length, k41.roller.dsp.length], [1, 1, 0]);
  assert.strictEqual(k41.roller.igu[0].ds, "aktif");
  const k43 = ks.kayitlar.find(k => k.sicil === S(43));
  assert.strictEqual(k43.roller.igu.length, 0); assert.strictEqual(k43.sonlanan.length, 1, "sonlanan sözleşme ayrı tutulur");
  assert.ok(!JSON.stringify(ks).includes("99999999990"), "T.C. hiçbir kayda geçmez");
  const pr = (id, sc, tur) => C.crmKaydi(crmProje(id, sc, { "Proje Türü": tur || "İş Güvenliği Uzmanı", "Proje Tehlike Sınıfı": "Tehlikeli", "Çalışan Sayısı": "15" }));
  const r = C.raporHazirla([pr(141, S(41), "OSGB"), pr(142, S(42))], ks, { tarih: "2026-12-11" });
  const sk = r.sayfalar.find(x => x.ad === "Süre Kontrolü").satirlar;
  const u41 = sk.find(x => x[4] === S(41) && x[5] === "Uzman"), u42 = sk.find(x => x[4] === S(42));
  assert.strictEqual(u41[0], "Fazla: asgariye çekilebilir"); assert.strictEqual(u41[15], "Var"); assert.match(u41[13], /Seçilenleri Asgari Süreye Çek/);
  assert.match(u42[0], /otomatik onay izni yok/); assert.strictEqual(u42[15], "Yok");
  assert.strictEqual(r.sayilar.asagiCek.otoYok, 1); assert.strictEqual(r.sayilar.katipKaynak, "hizmet");
  const oz = C.sadelestir(r).sayfalar.find(x => x.ad === "Özet").satirlar;
  assert.ok(oz.some(x => x[0] === "Katip kaynağı" && /Hizmet Sözleşmeleri/.test(x[1])));
  assert.ok(oz.some(x => x[0] === "Asgariye çekilebilir" && /otomatik onay izni olmayan 1 sözleşme/i.test(x[1])));
  // Otomasyon Excel'i ana kaynakken dışa aktarım yalnız otomatik onay iznini verir.
  const esl0 = C.kolonEsle(katipBaslik, C.KATIP_ALANLAR);
  const ka = C.katipKayitlari([[S(42), "ÖRNEK 2", 15, "Tehlikeli", "Uzman Bir", 400, "Onaylandı", "", "", "", "", "", "", ""]], esl0);
  const r2 = C.raporHazirla([pr(142, S(42))], ka, { tarih: "2026-12-11", hizmet: hz });
  assert.match(r2.sayfalar.find(x => x.ad === "Süre Kontrolü").satirlar.find(x => x[4] === S(42))[0], /otomatik onay izni yok/);
});
t("Sözleşme başlangıcı Katip'ten; aynı rolde birden fazla devam eden sözleşme Çoklu Atama'da, CRM'deki kişi olmayan kırmızı", () => {
  if (!DEN) return;
  // Katip Otomasyonu "Atama Durumu" kolon adları (gerçek dosyadaki gibi); uydurma veri, T.C. kolonları uydurma.
  const OB = ["Hizmet Alan İşyeri Unvanı", "Hizmet Alan İşyeri SGK/DETSİS No", "Hizmet Alan İşyeri Çalışan Sayısı", "Hizmet Alan İşyeri Tehlike Sınıfı",
    "İGU", "İGU Çalışma Süresi", "İGU Sözleşme Başlangıç Tarihi", "İGU TCKN", "İH", "İH Çalışma Süresi", "İH Sözleşme Başlangıç Tarihi", "İH TCKN",
    "DSP", "DSP Çalışma Süresi", "DSP Sözleşme Başlangıç Tarihi", "DSP TCKN"];
  const esl = C.kolonEsle(OB, C.KATIP_ALANLAR);
  assert.deepStrictEqual([esl.igu_bas, esl.ih_bas, esl.dsp_bas, esl.igu_kisi, esl.igu_sure], [6, 10, 14, 4, 5]);
  const tc = "99999999990";
  const ka = C.katipKayitlari([
    ["ÖRNEK 51", S(51), 15, "Tehlikeli", "Yeni Uzman", 150, new Date(Date.UTC(2026, 10, 3)), tc, "Hekim Bir", 50, "2025-01-15", tc, "", "", "", ""],
    ["ÖRNEK 51", S(51), 15, "Tehlikeli", "Eski Uzman", 150, "02.02.2024 00:00:00", tc, "", "", "", "", "", "", "", ""],
    ["ÖRNEK 52", S(52), 15, "Tehlikeli", "Uzman Üç", 150, 45600, tc, "", "", "", "", "", "", "", ""]], esl, { basliklar: OB });
  const k51 = ka.kayitlar.find(k => k.sicil === S(51));
  assert.deepStrictEqual(k51.roller.igu.map(g => g.bas), ["03.11.2026", "02.02.2024"]);
  assert.strictEqual(k51.roller.ih[0].bas, "15.01.2025");
  assert.strictEqual(ka.kayitlar.find(k => k.sicil === S(52)).roller.igu[0].bas, "04.11.2024", "Excel seri sayısı tarihe çevrilir");
  const pr = (id, sc, uz) => C.crmKaydi(crmProje(id, sc, { "Proje Türü": "OSGB", "Proje Tehlike Sınıfı": "Tehlikeli", "Çalışan Sayısı": "15", "Atanan Uzman": uz }));
  const r = C.raporHazirla([pr(151, S(51), "Yeni Uzman"), pr(152, S(52), "Uzman Üç")], ka, { tarih: "2026-12-11" });
  const uz = r.sayfalar.find(x => x.ad === "Uzman").satirlar;
  const bi = uz[0].indexOf("Katip sözleşme başlangıcı");
  assert.ok(bi > 0); assert.strictEqual(uz.find(x => x[4] === S(52))[bi], "04.11.2024");
  const ca = r.sayfalar.find(x => x.ad === "Çoklu Atama").satirlar;
  assert.strictEqual(ca.length, 3, "yalnız 51'in iki uzmanı; 52 tek uzman");
  const eski = ca.find(x => x[5] === "Eski Uzman"), yeni = ca.find(x => x[5] === "Yeni Uzman");
  assert.match(eski[11], /eski atama olabilir/); assert.strictEqual(eski[7], "02.02.2024"); assert.strictEqual(eski[10], "Yeni Uzman");
  assert.match(yeni[11], /^CRM'deki kişi/);
  const ei = ca.indexOf(eski);
  assert.ok((r.vurgu["Çoklu Atama"] || []).some(v => v[0] === ei && v[2] === "kirmizi"));
  assert.deepStrictEqual([r.sayilar.coklu.sicil, r.sayilar.coklu.igu], [1, 1]);
  const sd = C.sadelestir(r);
  assert.ok(sd.sayfalar.find(x => x.ad === "Özet").satirlar.some(x => x[0] === "Çoklu atama" && /1 işyerinde/.test(x[1])));
  assert.ok(!JSON.stringify(sd).includes(tc), "T.C. rapora geçmez");
  // İSG Hizmet Sözleşmeleri dışa aktarımı yüklendiyse tam liste ve sözleşme ID oradan gelir; sonlanmış sözleşme sayılmaz.
  const HB = ["Sözleşme Süreç ID", "Sözleşme ID", "Otomatik Güncelleme Onay İzni Var Mı", "Görevlendirilen Kişi Ad Soyad", "Görevlendirilen Kişi Sertifika Tipi",
    "Çalışma Süresi", "Hizmet Alan İşyeri SGK/DETSİS No", "Sözleşme Başlangıç Tarihi", "Sözleşme Statü", "Sözleşme Onay Durumu"];
  const hz = C.hizmetSozlesmeOku([{ ad: "Devam Eden", aoa: [HB,
    ["p1", "ID71", "Evet", "Hekim Bir", "İşyeri Hekimi", 50, S(52), "01.03.2025", "Devam Ediyor", "Onaylandı"],
    ["p2", "ID72", "Evet", "Hekim İki", "İşyeri Hekimi", 50, S(52), "05.12.2026", "Devam Ediyor", "Onay Bekleniyor"],
    ["p3", "ID73", "Evet", "Hekim Üç", "İşyeri Hekimi", 50, S(52), "01.01.2023", "Sonlandırıldı", "Onaylandı"]] }]);
  const r2 = C.raporHazirla([pr(152, S(52), "Uzman Üç")], ka, { tarih: "2026-12-11", hizmet: hz });
  const ca2 = r2.sayfalar.find(x => x.ad === "Çoklu Atama").satirlar.filter(x => x[0] === "Hekim");
  assert.deepStrictEqual(ca2.map(x => [x[5], x[9], x[7]]), [["Hekim Bir", "ID71", "01.03.2025"], ["Hekim İki", "ID72", "05.12.2026"]]);
  assert.match(ca2[0][11], /CRM'de bu rolde kişi yok/);
});
t("Katip içi aşağı çekme listesi: rapordan çekilecekler ve onay izni olmayanlar, pano metni, satır eşleme", () => {
  if (!DEN) return;
  const pr = (id, sc) => C.crmKaydi(crmProje(id, sc, { "Proje Türü": "İş Güvenliği Uzmanı", "Proje Tehlike Sınıfı": "Tehlikeli", "Çalışan Sayısı": "15" }));
  const esl0 = C.kolonEsle(katipBaslik, C.KATIP_ALANLAR);
  const ka = C.katipKayitlari([
    [S(52), "B ÖRNEK", 15, "Tehlikeli", "Uzman Bir", 400, "Onaylandı", "", "", "", "", "", "", ""],
    [S(51), "A ÖRNEK", 15, "Tehlikeli", "Uzman Bir", 360, "Onaylandı", "", "", "", "", "", "", ""],
    [S(53), "C ÖRNEK", 15, "Tehlikeli", "Uzman Bir", 300, "Onaylandı", "", "", "", "", "", "", ""]], esl0);
  const r = C.raporHazirla([pr(152, S(52)), pr(151, S(51)), pr(153, S(53))], ka, { tarih: "2026-12-11" });
  const l = C.cekListesi(r);
  assert.deepStrictEqual(l.map(x => [x.sicil, x.rol, x.simdi, x.asgari, x.cek]), [[S(51), "Uzman", 360, 300, true], [S(52), "Uzman", 400, 300, true]], "uygun olan listede yok");
  const v = C.cekOku("çöp\n" + C.cekMetni(l, "2026-12-11"));
  assert.strictEqual(v.tarih, "2026-12-11"); assert.strictEqual(v.liste.length, 2);
  assert.throws(() => C.cekOku("başka metin"), /aşağı çekme listesi değil/);
  assert.ok(C.satirSicilVar("SGK: " + S(51).slice(0, 10) + "-" + S(51).slice(10), S(51)));
  assert.strictEqual(C.satirRolu("A Sınıfı İş Güvenliği Uzmanı"), "Uzman"); assert.strictEqual(C.satirRolu("İşyeri Hekimi"), "Hekim"); assert.strictEqual(C.satirRolu("Diğer Sağlık Personeli"), "DSP");
});
t("gerekliRoller: CRM Proje Türü belirler (OSGB, İş Güvenliği Uzmanı, İşyeri Hekimi, Diğer Sağlık Personeli)", () => {
  const g = tur => C.gerekliRoller(C.crmKaydi(crmProje(200, S(20), { "Proje Türü": tur, "Proje Tehlike Sınıfı": "Az Tehlikeli", "Çalışan Sayısı": "5" })), 5);
  const ozet = r => [r.igu, r.ih, r.dsp];
  assert.deepStrictEqual(ozet(g("OSGB")), [true, true, false]);
  assert.deepStrictEqual(ozet(g("İş Güvenliği Uzmanı")), [true, false, false]);
  assert.deepStrictEqual(ozet(g("İşyeri Hekimi")), [false, true, false], "yalnız hekim projesinde uzman eksik sayılmaz");
  assert.deepStrictEqual(ozet(g("Diğer Sağlık Personeli")), [false, false, true]);
  const alanli = C.crmKaydi(crmProje(201, S(21), { "Proje Türü": "OSGB", "Proje Tehlike Sınıfı": "Tehlikeli", "Çalışan Sayısı": "5", "Atanan Diğer Sağ. Per.": "" }));
  if (!DEN) assert.strictEqual(C.gerekliRoller(alanli, 5).dsp, true, "CRM'de DSP alanı açılmışsa DSP beklenir");
  else {
    assert.strictEqual(C.gerekliRoller(alanli, 5).dsp, false, "boş DSP alanı ve tehlikeli sınıf: DSP gerekmez");
    const cok = n => C.gerekliRoller(C.crmKaydi(crmProje(202, S(22), { "Proje Türü": "OSGB", "Proje Tehlike Sınıfı": "Çok Tehlikeli", "Çalışan Sayısı": String(n), "Atanan Diğer Sağ. Per.": "Dsp Biri" })), n).dsp;
    assert.deepStrictEqual([cok(9), cok(10), cok(749), cok(750)], [false, true, true, false], "DSP: çok tehlikeli 10 ve üzeri; tam zamanlı hekim (750) gerekince gerekmez");
    const isg = C.crmKaydi(crmProje(203, S(23), { "Proje Türü": "İş Güvenliği Uzmanı", "Proje Tehlike Sınıfı": "Çok Tehlikeli", "Çalışan Sayısı": "30" }));
    assert.strictEqual(C.gerekliRoller(isg, 30).dsp, false, "yalnız uzman projesinde DSP bizden değil");
    const bos = C.crmKaydi(crmProje(204, S(24), { "Proje Türü": "OSGB", "Proje Tehlike Sınıfı": "1", "Çalışan Sayısı": "12" }));
    assert.strictEqual(C.gerekliRoller(bos, 12, null, "cok").dsp, true, "CRM sınıfı okunamazsa Katip sınıfı");
  }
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
  assert.strictEqual(u2[0], "Yetersiz: yukarı güncellenecek"); assert.strictEqual(u2[DEN ? 12 : 11], -100);
  if (DEN) {
    assert.strictEqual(u2[11], 15, "300 dk ÷ 20 dk = 15 çalışana denk");
    assert.match(u2[13], /15 çalışana göre, Katip'te bugün 20 çalışan var/); assert.match(u2[13], /Katip Otomasyonu çalışan sayısını gecikmeli alabilir/);
  }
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
  assert.ok(r.sayfalar[0].satirlar.find(x => x[0] === "Ad soyad").slice(2, 10).every(h => /\bdk\b/.test(h)), "personel raporunda süre başlıkları dakika");
  const uz = r.sayfalar.find(s => s.ad === "İş Güvenliği Uzmanları").satirlar;
  assert.strictEqual(uz[1][0], "A sınıfı");
  const ub = uz.find(x => x[0] === "Uzman Bir");
  assert.strictEqual(ub[8], 1830); assert.strictEqual(ub[10], "Evet"); assert.strictEqual(ub[12], "222******22"); assert.ok(!JSON.stringify(ub).includes("22222222222"));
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
  assert.match(x[11], /önceki çalıştırmada 8 idi, şimdi 11/); assert.match(x[11], DEN ? /İSG Hizmetleri Yönetmeliği md\.5/ : /İlker'in kuralı/);
  assert.ok(r2.vurgu["DSP Uyarısı"].some(([r, c, k]) => r === d.indexOf(x) && k === "kirmizi"));
  assert.ok(d.some(r => r[5] === A(51, "007") && r[0] === "Kontrol et: tehlike sınıfı yok"));
  assert.ok(!d.some(r => r[5] === A(51, "000")), "6 çalışan eşiğin altında");
});
t("Sözleşme durumu: çalışan 0 ama onaylı kontrol listesinde, başka şantiye adı işaretli", () => {
  const sd = s2("Sözleşme Durumu");
  if (DEN) {
    // Deneme (İlker, 11 Aralık 21:48): sicil ya da rol Katip'te yoksa Sözleşme Durumu satırı üretilmez (yalnız CRM onay alanına bakılmaz).
    assert.ok(!sd.some(r => r[7] === A(50, "002")), "Katip'te olmayan sicil yok");
    assert.ok(!sd.some(r => r[7] === A(51, "007")), "Katip'te olmayan DSP yok");
    assert.ok(sd.some(r => r[7] === A(50, "000") && r[0] === "Sözleşme çekilebilir" && r[9] === "Uzman"));
    return;
  }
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

// ---------- v0.11: Katip "Atama Durumu" düzeni (durum hücre renginde), ek sayfalar, Atanacaklar ----------
// Uydurma Katip dosyası: başlıklar Katip'in düzeninde; T.C. kolonları uydurma 11 haneli sayılarla doludur ve çıktıya geçmemelidir.
const AB = ["Hizmet Alan İşyeri Unvanı", "Hizmet Alan İşyeri SGK/DETSİS No", "Hizmet Alan İşyeri ID", "Hizmet Alan İşyeri Çalışan Sayısı", "Hizmet Alan İşyeri Tehlike Sınıfı",
  "İGU", "İGU Çalışma Süresi", "İGU Sözleşme Başlangıç Tarihi", "İGU TCKN", "İH", "İH Çalışma Süresi", "İH Sözleşme Başlangıç Tarihi", "İH TCKN",
  "DSP", "DSP Çalışma Süresi", "DSP Sözleşme Başlangıç Tarihi", "DSP TCKN", "Hizmet Alan İşyeri NACE Kodu", null, "Renk Göstergeleri", null];
const KR = "FF0000", YS = "00FF00", SR = "FFFF00", BY = "FFFFFF", ZM = "E3E3E3";
const ab = [AB], abRenk = [AB.map(() => "4472C4")];
const sat = (n, ad, calisan, sinif, igu, ih, dsp, renk) => { ab.push([ad, S(n), "ID" + n, calisan, sinif, igu, igu ? 100 : "", igu ? "01.01.2026" : "", igu ? "10000000001" : "",
  ih, ih ? 50 : "", ih ? "01.01.2026" : "", ih ? "10000000002" : "", dsp, dsp ? 30 : "", "", dsp ? "10000000003" : "", "01.02.03", null, null, null]); abRenk.push(renk); };
const rr = (igu, ih, dsp) => { const r = AB.map(() => ZM); r[5] = igu; r[9] = ih; r[13] = dsp; return r; };
sat(61, "UYDURMA HEKIM APT", 3, "Az Tehlikeli", "", "Hekim Bir", "", rr(KR, YS, ZM));          // yalnız hekim alan yer: uzman kırmızı
sat(62, "UYDURMA OSGB A.Ş.", 20, "Az Tehlikeli", "", "Hekim İki", "", rr(KR, YS, ZM));        // OSGB: uzman eksik
sat(63, "UYDURMA ÇOK TEHLİKELİ", 12, "Çok Tehlikeli", "Uzman Üç", "Hekim Üç", "", rr(SR, BY, KR)); // DSP kırmızı, uzman sarı, hekim beyaz
sat(64, "UYDURMA KATIP YALNIZ", 4, "Tehlikeli", "", "Hekim Dört", "", rr(KR, YS, ZM));        // CRM'de yok
sat(65, "UYDURMA DSP CRM", 3, "Az Tehlikeli", "Uzman Beş", "Hekim Beş", "", rr(YS, YS, ZM));  // CRM'de DSP yazıyor, kural istemiyor
// Renk göstergesi satırları (Katip dosyasında sağdaki kolonlarda)
ab[1][19] = "■"; ab[1][20] = "Kırmızı: Hizmet Alan İşyerinin İSG Profesyoneli Sözleşmesi Yok."; abRenk[1][19] = KR;
ab[2][19] = "■"; ab[2][20] = "Beyaz: Hizmet Alan İşyerinin İSG Profesyoneli Sözleşmesi Yapıldı, İSG Profesyoneli Tarafından Sözleşme Onayı Bekleniyor."; abRenk[2][19] = BY;
ab[3][19] = "■"; ab[3][20] = "Sarı: İSG Profesyoneli Tarafından Sözleşme Onaylandı, Hizmet Alan İşyerinin Sözleşme Onayı Bekleniyor."; abRenk[3][19] = SR;
ab[4][19] = "■"; ab[4][20] = "Yeşil: İSG Profesyoneli ve Hizmet Alan İşyeri Tarafından Sözleşme Onaylandı."; abRenk[4][19] = YS;
const tamam = [["Hizmet Alan İşyeri Unvanı", "Hizmet Alan İşyeri SGK/DETSİS No", "Hizmet Alan İşyeri Çalışan Sayısı", "İGU", "İGU Çalışma Süresi", "İGU Sözleşme Bitiş Tarihi",
  "İH", "İH Çalışma Süresi", "İH Sözleşme Bitiş Tarihi", "DSP", "DSP Çalışma Süresi", "DSP Sözleşme Bitiş Tarihi"],
  ["UYDURMA OSGB A.Ş.", S(62), 20, "Eski Uzman", 100, "05.12.2026", "", "", "", "", "", ""]];
const sifir = [["Hizmet Alan İşyeri Unvanı", "Hizmet Alan İşyeri SGK/DETSİS No", "Hizmet Alan İşyeri Tehlike Sınıfı", "Sözleşme Bitiş Tarihi", "Sözleşme Sonlandırılma Nedeni"],
  ["UYDURMA BİTEN İŞ", S(66), "Tehlikeli", "01.12.2026", "Hizmet alan işyeri çalışan sayısının 0'a düşmüş olması"]];
const ae = C.kolonEsle(AB, C.KATIP_ALANLAR);
const soz = C.renkGostergesi(ab, abRenk);
const ks3 = C.katipKayitlari(ab.slice(1), ae, { basliklar: AB, renk: abRenk.slice(1), sozluk: soz });
const ek3 = C.katipEkSayfalar([{ ad: "Atama Durumu", aoa: ab }, { ad: "Tamamlanmayan Sözleşmeler", aoa: tamam }, { ad: "Çalışan Sayısı Sıfıra Düşenler", aoa: sifir }], ks3);
const k3 = n => ks3.kayitlar.find(k => k.sicil === S(n));

t("Katip Atama Durumu: SGK/DETSİS kolonu sicil olarak, TCKN kolonları hiç eşlenmez", () => {
  assert.strictEqual(ae.sicil, 1); assert.strictEqual(ae.igu_kisi, 5); assert.strictEqual(ae.ih_kisi, 9); assert.strictEqual(ae.dsp_kisi, 13);
  assert.ok(!Object.values(ae).some(i => i >= 0 && /TCKN/.test(AB[i])), "TCKN eşlenmemeli");
});
t("Renk göstergesi okunur; isim hücresinin rengi onay durumu olur, kırmızı boş hücre sözleşme yok", () => {
  assert.strictEqual(soz[KR].tip, "yok"); assert.strictEqual(soz[YS].tip, "aktif"); assert.match(soz[SR].metin, /İşyeri onayı/); assert.match(soz[BY].metin, /profesyoneli onayı/);
  assert.ok(k3(61).kirmizi.igu && !C.durumSinifi("") && k3(61).roller.igu.length === 0);
  assert.strictEqual(k3(61).roller.ih[0].ds, "aktif");
  assert.strictEqual(k3(63).roller.igu[0].ds, "bekliyor"); assert.strictEqual(k3(63).roller.ih[0].ds, "bekliyor"); assert.ok(k3(63).kirmizi.dsp);
  assert.ok(!k3(65).kirmizi.dsp, "zemin rengi (gri) durum değildir");
});
t("Katip düzeni kopyası T.C. kolonsuz; ek sayfalar okunur", () => {
  assert.ok(!ks3.hamBaslik.some(h => /TCKN|Renk/.test(h))); assert.strictEqual(ks3.hamBaslik.length, 15);
  assert.ok(!ks3.kayitlar.some(k => k.ham && k.ham.some(v => /^1000000000\d$/.test(String(v)))), "uydurma T.C. değerleri çıktıya geçmemeli");
  assert.deepStrictEqual(ek3, { tamamlanmayan: 1, sifir: 1 });
  assert.strictEqual(k3(62).sonlanan[0].rol, "igu");
  assert.strictEqual(k3(66).calisan, 0); assert.strictEqual(k3(66).sifir.bitis, "01.12.2026");
});
const crm3 = [
  proje(91, S(61), "Hekim Apt Müşteri", { "Proje Türü": "İşyeri Hekimi", "Çalışan Sayısı": "3", "Tehlike Sınıfı": "Az Tehlikeli" }),
  proje(92, S(62), "OSGB Müşteri", { "Çalışan Sayısı": "20", "Tehlike Sınıfı": "Az Tehlikeli", "Atanan Uzman": "Eski Uzman" }),
  proje(93, S(63), "Çok Tehlikeli Müşteri", { "Çalışan Sayısı": "12", "Tehlike Sınıfı": "Çok Tehlikeli - 40" }),
  proje(95, S(65), "DSP CRM Müşteri", { "Çalışan Sayısı": "3", "Tehlike Sınıfı": "Az Tehlikeli", "Atanan Diğer Sağ. Per.": "Dsp Kişi" }),
  proje(96, S(66), "Biten İş Müşteri", { "Çalışan Sayısı": "5", "Tehlike Sınıfı": "Tehlikeli" }),
  proje(97, S(67), "Katip'te Yok Müşteri", { "Çalışan Sayısı": "4", "Tehlike Sınıfı": "Az Tehlikeli" })];
const r3 = C.raporHazirla(crm3, ks3, { tarih: "2026-12-11" });
const at3 = r3.sayfalar.find(s => s.ad === "Atanacaklar").satirlar, L3 = at3[0].length;
// 0.24 deneme: ünvan ve adres "(Katip)" ve "(CRM)" diye iki kolon; sicil kolonu bir sağa kayar.
const IKI = at3[0].includes("Hizmet Alan İşyeri Unvanı (CRM)") ? 1 : 0, SI = 2 + IKI;
const atS = n => at3.filter(r => r[SI] === S(n));
// 0.23 deneme: "Bayi referans kanalı" kolonu Açıklama'dan önce.
const OF = at3[0].includes("Bayi referans kanalı") ? 1 : 0;
t("Atanacaklar: Katip düzeninde, ikinci sayfa, T.C. yok", () => {
  assert.strictEqual(r3.sayfalar[1].ad, "Atanacaklar");
  assert.deepStrictEqual(at3[0].slice(0, 3 + IKI), IKI ? ["Sonuç", "Hizmet Alan İşyeri Unvanı (Katip)", "Hizmet Alan İşyeri Unvanı (CRM)", "Hizmet Alan İşyeri SGK/DETSİS No"] : ["Sonuç", "Hizmet Alan İşyeri Unvanı", "Hizmet Alan İşyeri SGK/DETSİS No"]);
  assert.deepStrictEqual(at3[0].slice(-7 - OF), ["Atanacak rol", "Ne zamandan beri boş", "CRM müşteri adı", "Proje sipariş no", "CRM Proje Türü", "Hizmet kapsam alanı", ...(OF ? ["Bayi referans kanalı"] : []), "Açıklama"]);
  assert.ok(!JSON.stringify(r3.sayfalar).match(/1000000000\d/), "T.C. hiçbir sayfada yok");
});
t("Atanacaklar: yalnız hekim alan yerde kırmızı uzman sayılmaz; OSGB'de sayılır ve son sözleşme tarihi yazar", () => {
  assert.strictEqual(atS(61).length, 0);
  const x = atS(62)[0]; assert.strictEqual(x[0], "Atanacak"); assert.strictEqual(x[L3 - 7 - OF], "Uzman");
  assert.match(x[L3 - 6 - OF], /05\.12\.2026.*süresi içinde onaylanmadı/); assert.match(x[L3 - 1], /CRM'de Uzman: Eski Uzman/);
  assert.ok(r3.vurgu.Atanacaklar.some(([r, c, k]) => r === at3.indexOf(x) && c === at3[0].indexOf("İGU") && k === "kirmizi"), "uzman hücresi kırmızı");
});
t("Atanacaklar: çok tehlikeli 12 çalışanda DSP atanacak; onay bekleyen uzman/hekim atanacak sayılmaz", () => {
  const x = atS(63); assert.strictEqual(x.length, 1); assert.strictEqual(x[0][L3 - 7 - OF], "DSP"); assert.match(x[0][L3 - 1], DEN ? /mevzuat: 10 ve üzeri/ : /Katip'in de notu/);
});
t("Atanacaklar: CRM'de DSP yazıp kural istemiyorsa Kontrol et; çalışanı 0'a düşen firma listelenmez; sicili Katip'te olmayan atanacak", () => {
  if (DEN) {
    // Deneme: Atanacaklar'da yalnız atama bekleyen roller kalır; gereksiz DSP adı CRM Uyarıları'na, CRM'de projesi olmayan kırmızı rol Eşleşmedi'ye gider.
    assert.strictEqual(atS(65).length, 0);
    const cu = r3.sayfalar.find(s => s.ad === "CRM Uyarıları").satirlar;
    // İlker (11 Aralık 21:48): mevzuat DSP istemiyorsa ve Katip'te DSP yoksa DSP rolü hiçbir sayfada uyarı üretmez.
    assert.ok(!cu.some(r => (r[3] === S(65) || String(r[3]).includes(S(65).slice(0, 10))) && /Diğer Sağ/.test(r[4])), "gereksiz DSP uyarısı yok");
    assert.strictEqual(atS(64).length, 0);
    const es = r3.sayfalar.find(s => s.ad === "Eşleşmedi").satirlar;
    assert.ok(es.some(r => /kırmızı \(yok\) gösteriyor/.test(r[6])), "kırmızı rol Eşleşmedi'de");
    assert.ok(r3.sayfalar.find(s => s.ad === "Atanacaklar").satirlar.slice(1).every(r => r[0] === "Atanacak"), "yalnız Atanacak satırları");
  } else {
    const d = atS(65); assert.strictEqual(d.length, 1); assert.strictEqual(d[0][0], "Kontrol et"); assert.match(d[0][L3 - 1], /kural DSP gerektirmiyor/);
    const kx = atS(64)[0]; assert.strictEqual(kx[0], "Kontrol et"); assert.match(kx[L3 - 1], /CRM'de bu sicille aktif proje yok/);
  }
  assert.strictEqual(atS(66).length, 0);
  const y = atS(67)[0]; assert.strictEqual(y[0], "Atanacak"); assert.strictEqual(y[L3 - 7 - OF], "Uzman + Hekim"); if (IKI) { assert.strictEqual(y[1], "Katip'te yok"); assert.strictEqual(y[2], "Katip'te Yok Müşteri", "CRM ünvanı kendi kolonunda"); } assert.match(y[L3 - 1], /Atama Durumu listesinde yok/);
  assert.deepStrictEqual(r3.sayilar.atanacak, { firma: 3, igu: 2, ih: 1, dsp: 1, kontrol: DEN ? 0 : 2, bolgeBos: 0 });
});
t("Haftalık Kontrol şablonu: proje başına tek satır, roller kolonlarda, üstte sayım", () => {
  if (!DEN) return;
  const b = [["Liste", "CRM", "Katip", "No", "Sicil", "Rol", "Ayrıntı"],
    ["1. CRM'de var, Katip'te ataması yok", "", "", "", "", "", ""],
    ["", "A Firma", "A KATİP", "P1", "S1", "Uzman", "x"], ["", "A Firma", "A KATİP", "P1", "S1", "DSP", "y"],
    ["", "B Firma", "B KATİP", "P2", "S2", "Hekim", "z"],
    ["4. Çalışan sayısı 0", "", "", "", "", "", ""], ["", "C", "C K", "P3", "S3", "", "w"]];
  const h = C.haftalikSablon(b);
  assert.strictEqual(h.satirlar.length, 4);
  const a = h.satirlar.find(r => r[4] === "S1"); assert.deepStrictEqual(a.slice(5, 8), ["Ata", "", "Ata"]);
  assert.deepStrictEqual(h.ustTablo[1], ["Atama yap", 2, 1, 1, 1]);
  assert.deepStrictEqual(h.ustTablo[h.ustTablo.length - 1], ["Toplam yapılacak atama (kırmızı)", 2, 1, 1, 1]);
  assert.ok(h.ustNot.some(m => /rol sayılarının toplamı proje sayısından büyük/.test(m)));
});
t("CRM Uyarıları: boş Proje Türü, çalışan farkı ve Katip'te olmayan sicil yazılır", () => {
  const c = [proje(98, S(62), "Uyarı Müşteri", { "Proje Türü": "", "Çalışan Sayısı": "18", "Tehlike Sınıfı": "Az Tehlikeli" }), proje(99, S(68), "Yok Müşteri", { "Tehlike Sınıfı": "Az Tehlikeli", "Çalışan Sayısı": "2" })];
  const cu = C.raporHazirla(c, ks3, { tarih: "2026-12-11" }).sayfalar.find(s => s.ad === "CRM Uyarıları").satirlar;
  assert.ok(cu.some(r => r[1] === "P98" && r[4] === "Proje Türü"));
  assert.ok(cu.some(r => r[1] === "P98" && r[4] === "Çalışan Sayısı" && r[5] === 18 && r[6] === 20));
  assert.ok(cu.some(r => r[1] === "P99" && /Katip Excel'inde yok/.test(r[7])));
});
t("Bölge: Hizmet Kapsam Alanı'nda NAZTEKNİK geçen ve boş olanlar ana raporda, başka bölge rapora alınmaz", () => {
  const bol = (id, v) => { const c = crm3.find(x => x.pid === "P" + id) || crm3[0]; return Object.assign({}, c, { bolge: v, bolgeEtiket: "Hizmet Kapsam Alanı" }); };
  assert.strictEqual(C.bolgeDurumu({ bolge: "Naztekni̇k Bölgesi" }, "NAZTEKNİK"), "ic");
  assert.strictEqual(C.bolgeDurumu({ bolge: "NAZTEKNIK BOLGESI" }, "naztekni̇k"), "ic");
  assert.strictEqual(C.bolgeDurumu({ bolge: "NAZ TEKNİK" }, "NAZTEKNİK"), "ic");
  assert.strictEqual(C.bolgeDurumu({ bolge: "Uydurma Bölge" }, "NAZTEKNİK"), "dis");
  assert.strictEqual(C.bolgeDurumu({ bolge: "" }, "NAZTEKNİK"), "bos");
  const liste = crm3.map((c, i) => Object.assign({}, c, { bolgeEtiket: "Hizmet Kapsam Alanı", bolge: c.sicil === S(67) ? "Uydurma Bölge" : c.sicil === S(62) ? "" : "NAZTEKNİK BÖLGESİ" }));
  const r = C.raporHazirla(liste, ks3, { tarih: "2026-12-11", bolge: "NAZTEKNİK" });
  assert.deepStrictEqual(r.sayfalar.slice(0, 2).map(s => s.ad), ["Özet", "Atanacaklar"]);
  assert.ok(!r.sayfalar.some(s => s.ad === "Diğer Bölgeler"), "ayrı bölge sayfası yok");
  const ana = r.sayfalar[1].satirlar;
  assert.ok(!ana.some(x => x[SI] === S(67)), "başka bölge Atanacaklar'da yok");
  const bos = ana.find(x => x[SI] === S(62)); assert.match(bos[bos.length - 2 - OF], /Boş/);
  assert.strictEqual(r.sayilar.bolge.dis, 1); assert.strictEqual(r.sayilar.atanacak.bolgeBos, 1);
  assert.ok(r.sayfalar[0].satirlar.some(x => x[0] === "Bölge (Hizmet Kapsam Alanı)" && /Başka bölgedeki 1 proje rapora alınmadı/.test(x[1])));
  const hepsi = C.raporHazirla(liste, ks3, { tarih: "2026-12-11", bolge: "" });
  assert.ok(hepsi.sayfalar[1].satirlar.some(x => x[SI] === S(67)), "bölge boşsa tümü raporda");
  const yok = C.raporHazirla(crm3, ks3, { tarih: "2026-12-11", bolge: "NAZTEKNİK" });
  assert.ok(yok.sayfalar[0].satirlar.some(x => /bulunamadı/.test(x[1]))); assert.ok(!yok.sayfalar.some(s => s.ad === "Diğer Bölgeler"));
  assert.strictEqual(C.crmKaydi({ pid: "1", alanlar: { "Hizmet Kapsam Alanı": "NAZTEKNİK BÖLGESİ" } }).bolge, "NAZTEKNİK BÖLGESİ");
});
t("sayfaAdlariOku: önceki Fuzul Excel'inden şantiye (sicil kökü) sayfa adları öğrenilir", () => {
  const m = C.sayfaAdlariOku([{ ad: "AVRASYA UYDURMA", aoa: [["Müşteri Adı", "Proje SGK Sicil No-1"], ["X", A(70, "000")], ["Y", A(70, "004")]] }, { ad: "Özet", aoa: [["a"]] }]);
  assert.deepStrictEqual(m, { [kok(70)]: "AVRASYA UYDURMA" });
});

t("Bölge: CRM'de kısaltılmış alan adı \"Hiz Kapsama Alanı\" da okunur", () => {
  for (const et of ["Hiz Kapsama Alanı", "Hiz. Kapsama Alanı", "Hizmet Kapsam Alanı"]) {
    const c = C.crmKaydi({ pid: "1", alanlar: { [et]: "Naz Teknik Bölgesi" } });
    assert.strictEqual(c.bolge, "Naz Teknik Bölgesi", et);
    assert.strictEqual(C.bolgeDurumu(c, "NAZTEKNİK"), "ic", et);
  }
  assert.strictEqual(C.crmKaydi({ pid: "2", alanlar: { "Hizmet Birleştirme": "X" } }).bolge, "");
});

// ---------- v0.15 deneme: sade rapor, bayi referans kanalı, "Planlanıyor" onaylı değil ----------
if (!process.env.KATIP_ANA) {
  t("durumSinifi: CRM'de Planlanıyor onaylı sayılmaz, boş anlamlı değerler durum değildir", () => {
    assert.strictEqual(C.durumSinifi("Planlanıyor"), "planli");
    assert.strictEqual(C.durumSinifi("Seçiniz"), "");
    assert.strictEqual(C.durumSinifi("Yok"), "");
    assert.strictEqual(C.durumSinifi("Tamamlandı"), "aktif");
  });
  const kb = C.katipKayitlari([[S(31), "BAYİ FİRMA", 6, "Tehlikeli", "", "", "", "", "", "", "", "", "", ""],
    [S(32), "NORMAL FİRMA", 6, "Tehlikeli", "", "", "", "", "", "", "", "", "", ""],
    [S(33), "DSP FİRMA", 12, "Çok Tehlikeli", "Uzman Bir", 300, "Onaylandı", "Hekim Bir", 100, "Onaylandı", "Dsp Bir", 50, "Onaylandı", ""]], esl);
  const cb = [crmProje(131, S(31), { "Çalışan Sayısı": "6", "Proje Tehlike Sınıfı": "Tehlikeli", "Proje Türü": "OSGB", "Bayi Referans Kanalı": "Örnek Bayi" }),
    crmProje(132, S(32), { "Çalışan Sayısı": "6", "Proje Tehlike Sınıfı": "Tehlikeli", "Proje Türü": "OSGB", "Bayi Referans Kanalı": "Seçiniz" }),
    crmProje(133, S(33), { "Çalışan Sayısı": "12", "Proje Tehlike Sınıfı": "Çok Tehlikeli", "Proje Türü": "OSGB", "Atanan Uzman": "Uzman Bir", "Atanan Doktor": "Hekim Bir", "Atanan Diğer Sağ. Per.": "Gerekli Değil" })].map(C.crmKaydi);
  const rb = C.raporHazirla(cb, kb, { tarih: "2026-12-11" });
  t("Bayi referans kanalı dolu proje Atanacaklar'a gelmez, Haftalık Kontrol'de listelenir", () => {
    const at = JSON.stringify(rb.sayfalar.find(s => s.ad === "Atanacaklar").satirlar);
    assert.ok(!at.includes("S131") && at.includes("S132"), "bayi projesi çıkmalı, 'Seçiniz' olan kalmalı");
    const hk = rb.sayfalar.find(s => s.ad === "Haftalık Kontrol").satirlar;
    assert.ok(hk.some(r => r[3] === "S131" && /Örnek Bayi/.test(r[6])));
    assert.strictEqual(rb.sayilar.bayi.cikarilan, 1);
  });
  t("Sözleşme Durumu ve DSP: Katip'te onaylı, CRM'de adı yok → kırmızı uyuşmazlık", () => {
    const sd = rb.sayfalar.find(s => s.ad === "Sözleşme Durumu").satirlar;
    const i = sd.findIndex(r => r[9] === "DSP" && r[5] === "S133");
    assert.ok(i > 0 && /^Uyuşmazlık: Katip'te DSP onaylı/.test(sd[i][11]));
    assert.ok(rb.vurgu["Sözleşme Durumu"].some(([r, c, k]) => r === i && c === 11 && k === "kirmizi"));
  });
  t("Sade rapor: 9 sayfa, Özet başta, her renkli sayfada renk açıklaması, T.C. yok", () => {
    const sd = C.sadelestir(rb);
    const beklenen = ["Özet", "Atanacaklar", "Uyuşmazlıklar", "CRM Uyarıları", "Sözleşme Durumu", "Süre Kontrolü", "Haftalık Kontrol", "Tüm Atamalar", "Eşleşmedi"];
    if (sd.sayfalar.some(s => s.ad === "Çoklu Atama")) beklenen.splice(3, 0, "Çoklu Atama");
    assert.deepStrictEqual(sd.sayfalar.map(s => s.ad), beklenen);
    for (const s of sd.sayfalar) if ((sd.vurgu[s.ad] || []).length) assert.ok(s.lejant && s.lejant.length, s.ad + " sayfasında renk açıklaması yok");
    const ta = sd.sayfalar.find(s => s.ad === "Tüm Atamalar").satirlar;
    assert.strictEqual(ta[0][0], "Rol"); assert.ok(ta.some(r => r[0] === "DSP"));
    assert.ok(JSON.stringify(sd.sayfalar[0].satirlar).includes("Bayi referans kanalı"));
  });
}

if (DEN) {
  t("Mevzuat tablosu: asgari süre, tam zamanlı kişi, DSP kademeleri", () => {
    assert.deepStrictEqual(C.asgariGorev("igu", "az", 19), { tam: 0, dk: 190, birim: 10 });
    assert.deepStrictEqual(C.asgariGorev("ih", "az", 19), { tam: 0, dk: 95, birim: 5 });
    assert.deepStrictEqual(C.asgariGorev("igu", "cok", 260), { tam: 1, dk: 400, birim: 40 });
    assert.strictEqual(C.asgariGorev("dsp", "cok", 60).dk, 900);
    assert.strictEqual(C.asgariGorev("dsp", "cok", 300).dk, 6000);
    assert.strictEqual(C.asgariGorev("dsp", "az", 30).gerekmez, true);
    const oz = rapor.sayfalar[0].satirlar.map(r => r.join(" ")).join("\n");
    assert.match(oz, /mevzuat\.gov\.tr/); assert.match(oz, /Okunma tarihi: 11\.12\.2026/); assert.doesNotMatch(oz, /henüz doğrulanmadı|İlker'in kuralı/);
  });
}

// ---------- 0.23 deneme: bayi referans kanalı kolonu, Katip'te sicili olmayan satırda ünvan/adres CRM'den ----------
if (DEN) {
  t("Bayi referans kanalı kolonu; ünvan ve adres Katip ve CRM için ayrı kolonda, Katip kolonu CRM'den doldurulmaz", () => {
    const hb = ["Hizmet Alan İşyeri Unvanı", "Hizmet Alan İşyeri SGK/DETSİS No", "Hizmet Alan İşyeri ID", "Hizmet Alan İşyeri Adresi", "Hizmet Alan İşyeri İli",
      "Hizmet Alan İşyeri Çalışan Sayısı", "Hizmet Alan İşyeri Tehlike Sınıfı", "İGU", "İGU Çalışma Süresi", "İGU Sözleşme Başlangıç Tarihi", "İGU TCKN",
      "İH", "İH Çalışma Süresi", "İH Sözleşme Başlangıç Tarihi", "İH TCKN", "DSP", "DSP Çalışma Süresi", "DSP Sözleşme Başlangıç Tarihi", "DSP TCKN"];
    const sat = (sic, ad, n, uz) => [ad, sic, "1", "Örnek Mah. 1. Sok. No:1", "İSTANBUL", n, "Tehlikeli", uz || "", uz ? 60 : "", uz ? "01.01.2026" : "", uz ? "99999999990" : "", "", "", "", "", "", "", "", ""];
    const ks = C.katipKayitlari([sat(S(81), "KATİPTE OLAN A.Ş.", 6, "Uzman Bir")], C.kolonEsle(hb, C.KATIP_ALANLAR), { basliklar: hb });
    const p = (pid, sic, mus, al) => C.crmKaydi({ pid, projeNo: "S" + pid, proje: "P" + pid, musteri: mus, bk: 2,
      alanlar: Object.assign({ "Proje SGK Sicil No-1": sic, "Çalışan Sayısı": "6", "Proje Tehlike Sınıfı": "Tehlikeli", "Proje Türü": "OSGB", "Atanan Uzman": "Uzman Bir" }, al) });
    const crm = [p(181, S(81), "Katipte Olan", { "Bayi Referans Kanalı": "Seçiniz" }),
      p(182, S(82), "Katipte Olmayan Ltd", { "Proje Adresi": "CRM Mah. 2. Sok. No:2", "İl": "KOCAELİ", "Satış Kanalı": "Doğrudan" })];
    const r = C.raporHazirla(crm, ks, { tarih: "2026-12-11" });
    const at = r.sayfalar.find(s => s.ad === "Atanacaklar").satirlar, h = at[0];
    const kb = h.indexOf("Bayi referans kanalı"); assert.ok(kb > 0 && h[kb + 1] === "Açıklama");
    const si = h.indexOf("Hizmet Alan İşyeri SGK/DETSİS No");
    const y = at.find(x => x[si] === S(82)); assert.ok(y, "Katip'te olmayan sicil Atanacaklar'da");
    assert.strictEqual(y[h.indexOf("Hizmet Alan İşyeri Unvanı (Katip)")], "Katip'te yok");
    assert.strictEqual(y[h.indexOf("Hizmet Alan İşyeri Unvanı (CRM)")], "Katipte Olmayan Ltd");
    assert.strictEqual(y[h.indexOf("Hizmet Alan İşyeri Adresi (Katip)")], "Katip'te yok");
    assert.strictEqual(y[h.indexOf("Hizmet Alan İşyeri Adresi (CRM)")], "CRM Mah. 2. Sok. No:2, KOCAELİ");
    assert.strictEqual(y[h.indexOf("Hizmet Alan İşyeri İli")], "", "Katip kolonu CRM'den doldurulmaz");
    assert.strictEqual(y[kb], "Doğrudan");
    const x81 = at.find(x => x[si] === S(81));
    if (x81) { assert.strictEqual(x81[h.indexOf("Hizmet Alan İşyeri Unvanı (Katip)")], "KATİPTE OLAN A.Ş."); assert.strictEqual(x81[h.indexOf("Hizmet Alan İşyeri Unvanı (CRM)")], "Katipte Olan"); }
    const ta = C.sadelestir(r).sayfalar.find(s => s.ad === "Tüm Atamalar").satirlar;
    const ti = ta[0].indexOf("Bayi referans kanalı"); assert.ok(ti > 0 && ta[0][ti + 1] === "CRM son okuma");
    assert.ok(ta.some(x => x[ti] === "Boş"), "Seçiniz → Boş");
    assert.ok(!JSON.stringify(r).includes("99999999990"), "T.C. yok");
  });
}

if (DEN) {
  t("Tedarikçi ili Tekirdağ: sicili Katip'te olmayan proje Atanacak sayılmaz, Eşleşmedi'de tedarikçi ili olarak görünür", () => {
    const hb = ["Hizmet Alan İşyeri Unvanı", "Hizmet Alan İşyeri SGK/DETSİS No", "Hizmet Alan İşyeri Adresi", "Hizmet Alan İşyeri Çalışan Sayısı", "Hizmet Alan İşyeri Tehlike Sınıfı", "İGU", "İGU Çalışma Süresi", "İH", "İH Çalışma Süresi"];
    const ks = C.katipKayitlari([["BAŞKA A.Ş.", S(91), "Adres", 6, "Tehlikeli", "Uzman Bir", 60, "", ""]], C.kolonEsle(hb, C.KATIP_ALANLAR), { basliklar: hb });
    const p = (pid, sic, il) => C.crmKaydi({ pid, projeNo: "S" + pid, proje: "P" + pid, musteri: "Firma " + pid, bk: 3,
      alanlar: { "Proje SGK Sicil No-1": sic, "Çalışan Sayısı": "6", "Proje Tehlike Sınıfı": "Tehlikeli", "Proje Türü": "OSGB", "Hizmet Verilen İl": il } });
    const pd = C.crmKaydi({ pid: 194, projeNo: "S194", proje: "Çorlu", musteri: "NE-SAÇ AYAKKABI TEKSTİL SAN.VE TİC.LTD.ŞTİ", bk: 3,
      alanlar: { "Proje SGK Sicil No-1": S(94), "Çalışan Sayısı": "6", "Proje Tehlike Sınıfı": "Tehlikeli", "Proje Türü": "OSGB", "Hizmet Verilen İl": "TEKİRDAĞ" } });
    const pu = (pid, sic, uz, dr) => C.crmKaydi({ pid, projeNo: "S" + pid, proje: "P" + pid, musteri: "Firma " + pid, bk: 3,
      alanlar: { "Proje SGK Sicil No-1": sic, "Çalışan Sayısı": "6", "Proje Tehlike Sınıfı": "Tehlikeli", "Proje Türü": "OSGB", "Hizmet Verilen İl": "TEKİRDAĞ", "Atanan Uzman": uz, "Atanan Doktor": dr } });
    const r = C.raporHazirla([p(191, S(91), "İSTANBUL"), p(192, S(92), "TEKİRDAĞ"), p(193, S(93), "KOCAELİ"), pd,
      pu(195, S(95), "Uzman Beş", ""), pu(196, S(96), "Kapsam Dışı", "Kapsam Dışı")], ks, { tarih: "2026-12-11" });
    const at = r.sayfalar.find(s => s.ad === "Atanacaklar").satirlar, si = at[0].indexOf("Hizmet Alan İşyeri SGK/DETSİS No");
    assert.ok(!at.some(x => x[si] === S(92)), "Tekirdağ Atanacak değil");
    assert.ok(at.some(x => x[si] === S(93)), "Kocaeli Katip'te yoksa Atanacak");
    assert.ok(at.some(x => x[si] === S(94)), "Tekirdağ'da doğrudan hizmet verilen firma (Ne-Saç) normal kontrol edilir");
    assert.ok(at.some(x => x[si] === S(95)), "Tekirdağ'da CRM'de uzman adı yazan proje bizim: normal kontrol");
    assert.ok(!at.some(x => x[si] === S(96)), "uzman/doktor Kapsam Dışı: tedarikçi, Atanacak değil");
    const es = r.sayfalar.find(s => s.ad === "Eşleşmedi").satirlar;
    const e92 = es.find(x => x[5] === S(92)); assert.strictEqual(e92[0], "CRM'de var, Katip'te yok (tedarikçi ili)"); assert.match(e92[6], /TEKİRDAĞ.*tedarikçi/);
    assert.strictEqual(es.find(x => x[5] === S(93))[0], "CRM'de var, Katip'te yok");
    const cu = r.sayfalar.find(s => s.ad === "CRM Uyarıları").satirlar;
    assert.ok(!cu.some(x => x[3] === S(92) && x[4] === "Proje SGK Sicil No"), "tedarikçi ili CRM uyarısı değil");
    assert.strictEqual(r.sayilar.tedarikci.proje, 2);
    const oz = C.sadelestir(r).sayfalar[0].satirlar.find(x => x[0] === "Tedarikçi ili"); assert.match(oz[1], /^2 proje hizmet verilen ili Tekirdağ/);
  });
}


if (DEN) {
  t("İsim: büyük/küçük harf, Türkçe harf, nokta/tire ve bitişik/ayrı yazım farkı aynı kişi sayılır", () => {
    assert.ok(C.ayniKisi("AYŞE NUR ÖRNEK", "Ayşenur Örnek"));
    assert.ok(C.ayniKisi("Ayşenur Örnek", "AYŞE NUR ÖRNEK"));
    assert.ok(C.ayniKisi("İSMAİL ŞAHİN-ÖRNEK", "ismail sahin ornek"));
    assert.ok(C.ayniKisi("Ali Han Deneme", "ALİHAN DENEME"));
    assert.ok(!C.ayniKisi("Ayşe Örnek", "Ayşe Deneme"), "soyadı farklı");
    assert.ok(!C.ayniKisi("Ali Deneme", "Veli Deneme"), "ad farklı");
  });
  t("Uyuşmazlıklar: mevzuat DSP istemiyorsa CRM'deki DSP adı 'Katip'te atama yok' sayılmaz; gizli DSP satırı okunmaz", () => {
    const hb = ["Hizmet Alan İşyeri Unvanı", "Hizmet Alan İşyeri SGK/DETSİS No", "Hizmet Alan İşyeri Çalışan Sayısı", "Hizmet Alan İşyeri Tehlike Sınıfı", "İGU", "İGU Çalışma Süresi", "İH", "İH Çalışma Süresi"];
    const ks = C.katipKayitlari([["AZ A.Ş.", S(81), 3, "Çok Tehlikeli", "AYŞE NUR ÖRNEK", 60, "Hekim Bir", 30],
      ["ÇOK A.Ş.", S(82), 12, "Çok Tehlikeli", "Uzman İki", 60, "Hekim İki", 30]], C.kolonEsle(hb, C.KATIP_ALANLAR), { basliklar: hb });
    const p = (pid, sic, n, ek) => C.crmKaydi(Object.assign({ pid, projeNo: "S" + pid, proje: "P" + pid, musteri: "Firma " + pid, bk: 3,
      alanlar: Object.assign({ "Proje SGK Sicil No-1": sic, "Çalışan Sayısı": String(n), "Proje Tehlike Sınıfı": "Çok Tehlikeli", "Proje Türü": "OSGB", "Atanan Diğer Sağ. Per.": "Dsp Kişi" }, ek) }));
    const r = C.raporHazirla([p(181, S(81), 3, { "Atanan Uzman": "Ayşenur Örnek", "Atanan Doktor": "Hekim Bir" }), p(182, S(82), 12, { "Atanan Uzman": "Uzman İki", "Atanan Doktor": "Hekim İki" })], ks, { tarih: "2026-12-11" });
    const su = r.sayfalar.find(s => s.ad === "Uyuşmazlıklar").satirlar;
    assert.ok(!su.some(x => x[5] === "S181" && x[2] === "DSP"), "3 çalışan: DSP uyuşmazlığı yok");
    assert.ok(!su.some(x => x[5] === "S181" && x[0] === "Farklı kişi atanmış"), "Ayşe Nur / Ayşenur aynı kişi");
    assert.ok(su.some(x => x[5] === "S182" && x[2] === "DSP" && x[0] === "Katip'te atama yok"), "12 çalışan: DSP uyuşmazlığı kalır");
    // Tehlikeli sınıf, DSP "Gerekli Değil", DSP onay alanı "Tamamlandı", sicil Katip'te yok: DSP hiçbir sayfada satır üretmez.
    const f = C.crmKaydi({ pid: 184, projeNo: "S184", proje: "P184", musteri: "Firma 184", bk: 3, alanlar: { "Proje SGK Sicil No-1": S(84), "Çalışan Sayısı": "17",
      "Proje Tehlike Sınıfı": "Tehlikeli", "Proje Türü": "OSGB", "Atanan Uzman": "Uzman Dört", "Atanan Doktor": "Hekim Dört", "Atanan Diğer Sağ. Per.": "Gerekli Değil", "İsg Katip Dsp Onay Durumu": "Tamamlandı" } });
    const rf = C.raporHazirla([f], ks, { tarih: "2026-12-11" });
    for (const sy of rf.sayfalar) assert.ok(!sy.satirlar.some(x => x.includes("S184") && x.includes("DSP")), sy.ad + ": DSP satırı yok");
    assert.ok(!rf.sayfalar.find(s => s.ad === "CRM Uyarıları").satirlar.some(x => x.includes("S184") && /Diğer Sağ/.test(x[4])), "CRM Uyarıları'nda DSP yok");
    assert.ok(!rf.sayfalar.find(s => s.ad === "Sözleşme Durumu").satirlar.some(x => x.includes("S184")), "Katip'te olmayan sicil Sözleşme Durumu'nda yok");
    const g = C.crmKaydi({ pid: 183, projeNo: "S183", bk: 3, gizli: ["Atanan Diğer Sağ. Per."], alanlar: { "Atanan Diğer Sağ. Per.": "Dsp Kişi" } });
    assert.strictEqual(g.kisi.dsp, ""); assert.ok(g.dspGizli);
  });
}

t("Katip'ten personel kalan süre ve çalışan sayısı (sentetik)", () => {
  if (!DEN || !C.pkPersonelSozlesmeleri) return;
  const PB = ["Sözleşme ID", "Sözleşme Yapılan Kişi TC Kimlik No", "Sözleşme Yapılan Kişi Ad Soyad", "Sözleşme Yapılan Kişi Sertifika Tipi", "Sözleşme Yapılan Kişi Sertifika No",
    "Sertifika Vize Geçerlilik Tarihi", "Sözleşme Tipi", "Çalışma Süresi", "Sözleşme Statüsü", "Sözleşme Onay Durumu"];
  assert.strictEqual(C.ktTabloTuru(PB), "personel");
  const ps = C.pkPersonelSozlesmeleri(PB, [
    ["1", "", "Uzman Bir", "A Sınıfı İş Güvenliği Uzmanı", "İGU-1", "31.12.2027", "Tam Süreli", "11700", "Sözleşme Devam Ediyor", "Onaylandı"],
    ["2", "", "Uzman Bir", "A Sınıfı İş Güvenliği Uzmanı", "İGU-1", "31.12.2027", "Tam Süreli", "500", "Sonlandırıldı", "Onaylandı"],
    ["3", "", "Hekim Bir", "İşyeri Hekimi", "İH-3", "", "Kısmi Süreli", "2000", "Sözleşme Devam Ediyor", "Onay Bekliyor"]]);
  const HB = ["Sözleşme ID", "Hizmet Alan İşyeri Unvanı", "Hizmet Alan İşyeri SGK/DETSİS No", "Hizmet Alan İşyeri Çalışan Sayısı", "Tehlike Sınıfı",
    "Görevlendirilen Kişi Ad Soyad", "Sertifika Tipi", "Çalışma Süresi", "Sözleşme Statüsü", "Sözleşme Onay Durumu"];
  assert.strictEqual(C.ktTabloTuru(HB), "hizmet");
  const hr = [["10", "A ÖRNEK", S(51), "40", "Çok Tehlikeli", "Uzman Bir", "A Sınıfı İş Güvenliği Uzmanı", "400", "Devam Ediyor", "Onaylandı"],
    ["11", "A ÖRNEK", S(51), "40", "Çok Tehlikeli", "Uzman Bir", "A Sınıfı İş Güvenliği Uzmanı", "50", "Onay Bekliyor", "İSG Profesyoneli Onayı Bekleniyor"],
    ["12", "B ÖRNEK", S(52), "9", "Az Tehlikeli", "Uzman Bir", "A Sınıfı İş Güvenliği Uzmanı", "30", "Onay Bekliyor", "Hizmet Alan İşyeri Onayı Bekleniyor"],
    ["13", "C ÖRNEK", S(53), "5", "Az Tehlikeli", "Uzman Bir", "A Sınıfı İş Güvenliği Uzmanı", "20", "Sonlandırıldı", "Onaylandı"]];
  const b = C.pkBirlestir(ps, C.pkSozlesmeler(HB, hr));
  assert.strictEqual(b.kisiler.length, 1, "onay bekleyen personel sözleşmesi toplama girmez");
  const p = b.kisiler[0];
  assert.deepStrictEqual([p.toplam, p.devam, p.isgBek, p.isvBek, p.kalan, p.onerilen, p.sinif], [11700, 400, 50, 30, 11300, 11220, "A"]);
  const cl = C.ktCalisanlar(HB, hr);
  assert.deepStrictEqual(cl.map(x => [x.firma, x.calisan]), [["A ÖRNEK", 40], ["B ÖRNEK", 9]], "aynı sicil bir kez, sonlanan yok");
  const g = C.calisanGecmis(C.calisanGecmis(null, cl, "2026-12-10"), [{ sicil: S(51), firma: "A ÖRNEK", calisan: 42 }], "2026-12-11");
  const ay = C.aylikSayfa(g, "2026-12"), a = ay.find(r => r[0] === S(51));
  assert.strictEqual(a[a.length - 1], 42); assert.strictEqual(a[a.length - 2], 41);
});

t("Bayi-Referans Kanalı şirket kartından; Onayda Bekleyen tablosu süre kolonu olmadan da hizmet sayılır", () => {
  if (!DEN || !C.ktTabloTuru) return;
  assert.strictEqual(C.ktTabloTuru(["Sözleşme ID", "Görevlendirilen Kişi Ad Soyad", "Hizmet Alan İşyeri Unvanı", "Hizmet Alan İşyeri SGK/DETSİS No", "Sözleşme Statüsü"]), "hizmet");
  const temel = { pid: "1", alanlar: { "Proje SGK Sicil No": S(1) }, bk: 4 };
  const dolu = C.crmKaydi(Object.assign({}, temel, { sirket: { id: "7", etiket: "Bayi-Referans Kanalı", deger: "Örnek Bayi" } }));
  assert.strictEqual(dolu.bayi.bayi, true); assert.strictEqual(dolu.kanal, "Örnek Bayi"); assert.strictEqual(dolu.bayiOkundu, true);
  const bos = C.crmKaydi(Object.assign({}, temel, { sirket: { id: "8", etiket: "Bayi-Referans Kanalı", deger: "Seçiniz" } }));
  assert.strictEqual(bos.bayi.bayi, false);
  const eski = C.crmKaydi(Object.assign({}, temel, { bk: 3 }));
  assert.strictEqual(eski.bayiOkundu, false, "şirket kartı okunmamış eski kayıt bir kez yeniden okunur");
  assert.strictEqual(C.crmKaydi(Object.assign({}, temel, { sirket: { yok: true } })).sirketYok, true);
});

console.log(`\n${gecen} test geçti${process.exitCode ? ", bazıları başarısız" : ""}.`);
