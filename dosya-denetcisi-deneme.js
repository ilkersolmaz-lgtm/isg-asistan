/* CRM Dosya Denetçisi — İSG ajan ekibi, 5. ajan
 * MyBasicCRM (tr3.mybasiccrm.com) içinde yer işaretinden çalışır. API anahtarı ve token kullanmaz.
 * Aktif projeleri tarar; her projede evrak durum alanlarını (Planlanıyor / Tamamlandı / İmza / Onay Bekliyor)
 * yüklü evrak adlarıyla karşılaştırır ve uyumsuzlukları Excel'de açılan CSV raporu olarak verir.
 * Hiçbir CRM kaydını DEĞİŞTİRMEZ; yalnızca okur.
 */
(() => {
  "use strict";
  if (window.__dosyaDenetcisi) { window.__dosyaDenetcisi.goster(); return; }
  if (!/(^|\.)mybasiccrm\.com$/.test(location.hostname) || location.protocol !== "https:") { alert("CRM Dosya Denetçisi yalnızca MyBasicCRM içinde çalışır."); return; }

  const SURUM = "1.0-deneme";
  const ESZAMANLI = 4;                 // aynı anda açılan proje sayısı
  const ONBELLEK_SAAT = 20;            // bu süreden yeni taranan proje tekrar indirilmez
  const OB_ANAHTAR = "dosyaDenetcisi_v1";

  // "Evrak Kontrol Raporu_Yeni_1" ile aynı filtre: aktif + OSGB / İGU / PEŞİN-OSGB projeleri
  const SORGU = {
    "Proje Aktivasyon Durumu | Aktif": { val: "Aktif", ftype: "0", id: "66", unit: "list", endval: null, option: null, mx: 0 },
    "Proje Türü | OSGB": { val: "OSGB", ftype: "0", id: "9", unit: "list", endval: null, option: null, mx: 0 },
    "Proje Türü | İş Güvenliği Uzmanı": { val: "İş Güvenliği Uzmanı", ftype: "0", id: "9", unit: "list", endval: null, option: null, mx: 0 },
    "Proje Türü | PEŞİN-OSGB": { val: "PEŞİN-OSGB", ftype: "0", id: "9", unit: "list", endval: null, option: null, mx: 0 }
  };

  // ---------- metin yardımcıları ----------
  const norm = s => (s || "").toLocaleLowerCase("tr").replace(/ı/g, "i").replace(/ğ/g, "g").replace(/ü/g, "u")
    .replace(/ş/g, "s").replace(/ö/g, "o").replace(/ç/g, "c").replace(/İ/g, "i").normalize("NFD").replace(/[̀-ͯ]/g, "")
    .replace(/[_\-.,()\/]/g, " ").replace(/\s+/g, " ").trim();
  const DURUMLAR = { "planlaniyor": "Planlanıyor", "tamamlandi": "Tamamlandı", "imza onay bekliyor": "İmza / Onay Bekliyor" };
  const durumOf = v => DURUMLAR[norm(v)] || null;
  const ATLA = /onay durumu|aktivasyon|uzman gorev|doktor gorev|tehlike|^proje |^isg katip onay/; // belge olmayan durum alanları

  // Durum alanı (etiket) -> evrak adı eşleştirme kuralları. Hepsi norm() uygulanmış metne bakar.
  const KURALLAR = [
    { alan: /^risk degerlendirme raporu/, evrak: /risk (deg|degerlendirme|analiz)|\brda?\b|risk prosedur/, haric: /ekib/ },
    { alan: /^risk degerlendirmesi ekibi/, evrak: /risk deg\w* ekib/ },
    { alan: /^acil durum eylem plani/, evrak: /acil durum eylem|\badep\b/ },
    { alan: /^acil durum ekipleri/, evrak: /acil durum ekip/ },
    { alan: /^acil durum krokileri/, evrak: /kroki|tahliye plan/ },
    { alan: /^acil durum tahliye tatbikati/, evrak: /tatbikat/ },
    { alan: /^calisan temsilcisi/, evrak: /calisan temsilci/ },
    { alan: /^destek elemani/, evrak: /destek eleman/ },
    { alan: /^isveren vekili/, evrak: /isveren vekil/ },
    { alan: /^yillik calisma plani/, evrak: /yillik calisma|\bycp\b|yillik plan|\byp\b/, yil: [0, 1] },
    { alan: /^yillik egitim plani/, evrak: /yillik egitim|\byep\b|yillik plan|\byp\b/, yil: [0, 1] },
    { alan: /^yillik degerlendirme raporu/, evrak: /yillik degerlendirme|\bydr\b/, yil: [-1, 0] },
    // icerik: dosya adında bulunamazsa PDF'lerin içinde de aranır (İlker, 11 Aralık 23:19).
    { alan: /^isg egitim katilim formlari/, evrak: /katilim|egitim formu|temel isg egitim|isg egitim/ , haric: /acil durum|risk|destek|temsilci/, icerik: "katilim" },
    { alan: /^egitim sertifikalari/, evrak: /sertifika|^[a-z ]+ \d{2} \d{2} \d{4} \d{2} \d{2} \d{4}( \d+)? pdf$/, haric: /acil|risk|plan|prosedur|analiz|egitim|atama|rapor|katip/ },
    { alan: /^sinav kagitlari/, evrak: /sinav|on test|son test/ },
    { alan: /^kkd zimmet/, evrak: /\bkkd\b|zimmet/ },
    { alan: /^onayli defter/, evrak: /defter/ },
    { alan: /^talimatlar/, evrak: /talimat/ },
    { alan: /^periyodik muayene formu/, evrak: /\bek 2\b|ek2|periyodik muayene|saglik raporu|ise giris muayene/ },
    { alan: /^periyodik kontrollerin/, evrak: /periyodik kontrol|elektrik|topraklama|basincli|kaldirma|forklift/ },
    { alan: /^isg ortam olcumlerinin/, evrak: /olcum|ortam/ },
    { alan: /^yangin sistemleri periyodik/, evrak: /yangin.*(periyodik|tup|sistem|dolap)|yangin tup/ },
    { alan: /^yangin sistemleri yerinde/, evrak: /yangin.*(yerinde|kontrol formu|kontrol)/ },
    { alan: /^ecza dolabi/, evrak: /ecza|ilk yardim dolab/ },
    { alan: /^rutin saha gozetimi/, evrak: /saha gozetim|gozetim|tespit oneri|saha ziyaret/ },
    { alan: /^ozel politika/, evrak: /ozel politika/ },
    { alan: /^firma ile yap tic sozlesme/, evrak: /sozlesme|hizmet sozles/, haric: /katip/ },
    { alan: /^isg katip uzman sozlesmesi/, evrak: /katip.*(igu|uzman)|(igu|uzman).*katip/ },
    { alan: /^isg katip hekim sozlesmesi/, evrak: /katip.*(\bih\b|hekim)|(\bih\b|hekim).*katip/ },
    { alan: /^is kazasi kayitlari/, evrak: /kaza/ },
    { alan: /^isg kurul ekibi/, evrak: /kurul.*(ekip|atama|egitim)/ },
    { alan: /^isg kurul ic yonetmeligi/, evrak: /kurul.*yonetmelik|ic yonetmelik/ },
    { alan: /^isg kurul toplanti/, evrak: /kurul.*toplanti|toplanti tutana/ }
  ];
  const kuralBul = etiket => KURALLAR.find(k => k.alan.test(norm(etiket)));
  const eslesenler = (kural, dosyalar) => dosyalar.filter(d => { const n = norm(d); return kural.evrak.test(n) && !(kural.haric && kural.haric.test(n)); });

  // ---------- CRM okuma ----------
  const al = async (url, opt) => {
    for (let i = 0; i < 3; i++) {
      try { const r = await fetch(url, Object.assign({ credentials: "include" }, opt)); if (r.ok) return await r.text(); } catch (e) {}
      await new Promise(r => setTimeout(r, 800 * (i + 1)));
    }
    throw new Error("Okunamadı: " + url);
  };
  const html = t => new DOMParser().parseFromString(t, "text/html");

  async function projeListesi(durdu) {
    const liste = new Map(); let previous = 0, sayfa = 0;
    while (!durdu()) {
      const body = new URLSearchParams({ shownone: "", sortshowjob: "", qvdatesort: 0, scrolling: sayfa ? 1 : 0, previous,
        orgtypeid: 0, filterclose: "", query: encodeURI(JSON.stringify(SORGU)) });
      const t = await al("/qv_jobs_ajax.php", { method: "POST", body });
      const [govde, baslik = ""] = t.split(":-:-:");
      const ids = [...new Set((govde.match(/selectjob\.php\?aid=(\d+)/g) || []).map(s => s.split("=")[1]))];
      ids.forEach(id => liste.set(id, true));
      const m = baslik.match(/previous=(\d+)/); const endof = /endof=1/.test(baslik);
      durumYaz(`Proje listesi alınıyor… ${liste.size}`);
      if (!ids.length || endof || !m || +m[1] === previous) break;
      previous = +m[1]; sayfa++;
    }
    return [...liste.keys()];
  }

  async function projeOku(pid) {
    const [sayfa, evr] = await Promise.all([al("/selectjob.php?aid=" + pid), al("/showdoclist.php?cid=" + pid + "&src=j")]);
    const d = html(sayfa);
    const alanlar = {};
    d.querySelectorAll('[id^="Rowcust_"]').forEach(r => {
      const b = r.querySelector('[id^="custhead"]'), v = r.querySelector('[id^="custvalue"]');
      if (!b || !v) return;
      const c = v.cloneNode(true); c.querySelectorAll('script,style,input,[id^="lineno"]').forEach(x => x.remove());
      const etiket = b.textContent.replace(/\s+/g, " ").trim(), deger = c.textContent.replace(/\s+/g, " ").trim();
      if (etiket && !(etiket in alanlar)) alanlar[etiket] = deger;
    });
    const metin = (d.body ? d.body.textContent : "").replace(/\s+/g, " ");
    const m = metin.match(/gönder\s+(.*?)\s+S\d+\s+Müşteri\s+(.*?)\s+İlgili/);
    const baglar = [...html(evr).querySelectorAll("a")].map(a => ({ ad: a.textContent.replace(/\s+/g, " ").trim(),
      idr: +(((a.getAttribute("onclick") || "") + " " + (a.getAttribute("href") || "")).match(/idr=(\d+)/) || [])[1] || 0 }))
      .filter(x => /\.[a-z0-9]{2,5}$/i.test(x.ad));
    const dref = []; baglar.forEach(x => { if (x.idr && !dref.some(y => y.idr === x.idr)) dref.push(x); });
    return { pid, proje: m ? m[1] : "", musteri: m ? m[2] : "", alanlar, dosyalar: [...new Set(baglar.map(x => x.ad))], dref };
  }

  // ---------- dosya içinde arama (yalnız okur: CRM'den dosyayı indirir, metnini tarayıcıda okur) ----------
  // Eğitim katılım formu çoğu zaman "firma adı.pdf" gibi birleşik dosyaların içinde ya da başka adla yüklü.
  // Adında bulunamayınca projenin PDF'leri açılır, her sayfanın başında katılım formu başlığı aranır.
  // Taranmış (resim) PDF'lerde metin yoktur; bunlar okunamadı diye nota yazılır, OCR yapılmaz.
  const ICERIK_MAX_DOSYA = 8, ICERIK_MAX_SAYFA = 40, ICERIK_MAX_MB = 30;
  const ICERIK = {
    katilim: {
      bas: /egitim(e|i|ine)? katilim|katilim(ci)? (formu|listesi|tutanagi|cizelgesi|belgesi)|egitim (katilimci|tutanagi|katilim)|(is sagligi ve guvenligi|isg) egitim\w*( .{0,40})? katilim/,
      tamBas: /(is sagligi ve guvenligi|isg) egitim/, tamGovde: /katilimci|katilan|katilim/,
      haricBas: /acil durum ekip|risk degerlendirme ekib|destek eleman|calisan temsilci|yillik egitim plani|egitim plani|sertifika|checklist|kontrol listesi|ziyaret/
    }
  };
  const sayfaUyar = (tur, t) => { const n = norm(t), b = n.slice(0, 600); if (tur.haricBas.test(n.slice(0, 300))) return false;
    return tur.bas.test(b) || (tur.tamBas.test(b) && tur.tamGovde.test(n.slice(0, 4000))); };
  let pdfjsHazir = null, pdfjsYok = false;
  function pdfjsYukle() {
    if (window.pdfjsLib) return Promise.resolve(true); if (pdfjsHazir) return pdfjsHazir;
    pdfjsHazir = new Promise(res => { const sc = document.createElement("script"); sc.integrity = "sha384-/1qUCSGwTur9vjf/z9lmu/eCUYbpOTgSjmpbMQZ1/CtX2v/WcAIKqRv+U1DUCG6e"; sc.crossOrigin = "anonymous"; sc.src = "https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.min.js";
      sc.onload = () => { try { window.pdfjsLib.GlobalWorkerOptions.workerSrc = "https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.worker.min.js"; res(true); } catch (e) { res(false); } };
      sc.onerror = () => res(false); document.head.appendChild(sc); });
    return pdfjsHazir.then(v => { if (!v) pdfjsYok = true; return v; });
  }
  async function pdfAl(idr) {
    for (const u of ["/file/download.php?showpdf=1&idr=", "/file/download.php?idr="]) {
      try { const r = await fetch(u + idr, { credentials: "include" }); if (!r.ok) continue; const ab = await r.arrayBuffer();
        const h = new Uint8Array(ab.slice(0, 4)); if (h[0] === 0x25 && h[1] === 0x50 && h[2] === 0x44 && h[3] === 0x46) return ab; } catch (e) {}
    }
    return null;
  }
  // Bir dosyanın sayfa metinleri: { sayfa: [...], taranmis, hata }
  async function pdfMetin(idr) {
    const out = { sayfa: [], taranmis: false, hata: "" };
    try {
      if (!(await pdfjsYukle())) throw new Error("PDF okuyucu yüklenemedi");
      const ab = await pdfAl(idr); if (!ab) throw new Error("PDF değil ya da indirilemedi");
      if (ab.byteLength > ICERIK_MAX_MB * 1048576) throw new Error("dosya çok büyük");
      const pdf = await window.pdfjsLib.getDocument({ data: new Uint8Array(ab) }).promise;
      const mx = Math.min(pdf.numPages, ICERIK_MAX_SAYFA);
      for (let p = 1; p <= mx; p++) {
        const tc = await (await pdf.getPage(p)).getTextContent(); out.sayfa.push(tc.items.map(i => i.str).join(" "));
        if (p === 3 && !out.sayfa.some(t => t.replace(/\s+/g, "").length > 30)) { out.taranmis = true; break; }
      }
      if (!out.sayfa.some(t => t.replace(/\s+/g, "").length > 30)) out.taranmis = true;
      try { pdf.destroy(); } catch (e) {}
    } catch (e) { out.hata = String((e && e.message) || e).slice(0, 60); }
    return out;
  }
  // Proje için içerik aramasını yapar, sonucu p.icerik[tür] = { t, bulunan: [{ad, sayfalar}], okunamayan: [ad] } olarak saklar.
  async function icerikAra(p, tur, durdu) {
    p.icerik = p.icerik || {};
    if (p.icerik[tur] && Date.now() - p.icerik[tur].t < ONBELLEK_SAAT * 3600e3) return p.icerik[tur];
    const sonuc = { t: Date.now(), bulunan: [], okunamayan: [], bakilan: 0 };
    let dref = p.dref;
    if (!dref) { try { const t = await al("/showdoclist.php?cid=" + p.pid + "&src=j");
      dref = []; html(t).querySelectorAll("a").forEach(a => { const ad = a.textContent.replace(/\s+/g, " ").trim(); const m = ((a.getAttribute("onclick") || "") + " " + (a.getAttribute("href") || "")).match(/idr=(\d+)/);
        if (m && /\.[a-z0-9]{2,5}$/i.test(ad) && !dref.some(y => y.idr === +m[1])) dref.push({ ad, idr: +m[1] }); }); p.dref = dref; } catch (e) { dref = []; } }
    // Önce kurala uymayan (birleşik olabilecek) PDF'ler, sonra diğerleri; en son yüklenenler önce.
    const pdfler = dref.filter(x => /\.pdf$/i.test(x.ad) && !/checklist|kontrol listesi/.test(norm(x.ad)));
    const kuralsizMi = x => !KURALLAR.some(k => eslesenler(k, [x.ad]).length);
    pdfler.sort((a, b) => (kuralsizMi(b) - kuralsizMi(a)) || (b.idr - a.idr));
    for (const x of pdfler.slice(0, ICERIK_MAX_DOSYA)) {
      if (durdu()) break;
      const m = await pdfMetin(x.idr); sonuc.bakilan++;
      if (m.hata || m.taranmis) { sonuc.okunamayan.push(x.ad + (m.taranmis ? " (taranmış)" : " (" + m.hata + ")")); continue; }
      const sy = []; m.sayfa.forEach((t, i) => { if (sayfaUyar(ICERIK[tur], t)) sy.push(i + 1); });
      if (sy.length) sonuc.bulunan.push({ ad: x.ad, sayfalar: sy });
    }
    if (pdfler.length > ICERIK_MAX_DOSYA) sonuc.fazla = pdfler.length - ICERIK_MAX_DOSYA;
    p.icerik[tur] = sonuc; return sonuc;
  }
  const aralik = l => { const o = []; let i = 0; while (i < l.length) { let j = i; while (j + 1 < l.length && l[j + 1] === l[j] + 1) j++; o.push(i === j ? "" + l[i] : l[i] + "-" + l[j]); i = j + 1; } return o.join(", "); };
  // Denetimden önce: içerik araması gereken alanlar (durum işaretli, adında dosya yok) için PDF'leri oku.
  async function icerikHazirla(p, durdu) {
    if (!icerikAcik()) return;
    for (const [etiket, deger] of Object.entries(p.alanlar)) {
      if (!durumOf(deger) || ATLA.test(norm(etiket))) continue;
      const k = kuralBul(etiket); if (!k || !k.icerik) continue;
      if (eslesenler(k, p.dosyalar).length) continue;
      await icerikAra(p, k.icerik, durdu);
    }
  }

  // ---------- karşılaştırma ----------
  const yil = new Date().getFullYear();
  // Hiçbir kurala uymayan dosyalar (ör. "firma adı.pdf") birleşik dosya olabilir; eksik görünen evrak bunların içinde olabilir.
  const birlesikler = dosyalar => dosyalar.filter(d => !KURALLAR.some(k => eslesenler(k, [d]).length) && !/checklist|kontrol listesi/.test(norm(d)));
  function denetle(p) {
    const bulgular = [], kuralsiz = [], birlesik = birlesikler(p.dosyalar);
    for (const [etiket, deger] of Object.entries(p.alanlar)) {
      const durum = durumOf(deger); if (!durum) continue;
      if (ATLA.test(norm(etiket))) continue;
      const kural = kuralBul(etiket);
      if (!kural) { kuralsiz.push(etiket); continue; }
      let ev = eslesenler(kural, p.dosyalar), notlar = [];
      const ic = !ev.length && kural.icerik && p.icerik && p.icerik[kural.icerik];
      if (ic) {                             // adında yok; dosyaların içinde arandı
        ic.bulunan.forEach(b => ev.push(b.ad + " › sayfa " + aralik(b.sayfalar)));
        if (ic.bulunan.length) notlar.push("Dosya adında yok, içinde bulundu");
        else if (ic.bakilan) notlar.push(ic.bakilan + " PDF'in içine bakıldı, bulunamadı");
        if (ic.okunamayan.length) notlar.push("İçi okunamadı (elle bakın): " + ic.okunamayan.slice(0, 3).join(", ") + (ic.okunamayan.length > 3 ? " …" : ""));
        if (ic.fazla) notlar.push(ic.fazla + " PDF'e daha bakılmadı");
      }
      if (kural.yil) {                      // yıllık evrakta yalnızca geçerli yılın dosyası sayılır
        const gecerli = kural.yil.map(f => String(yil + f));
        const eski = ev.filter(f => !gecerli.some(y => f.includes(y)) && /20\d\d/.test(f));
        if (eski.length) { ev = ev.filter(f => !eski.includes(f)); notlar.push("Yalnızca eski yıl evrakı: " + eski.slice(0, 2).join(", ")); }
      }
      let tur = null, oncelik = 0;
      if (durum === "Tamamlandı" && !ev.length) { tur = "Tamamlandı ama evrak yok"; oncelik = 1; }
      else if (durum === "Planlanıyor" && ev.length) { tur = "Evrak var ama Planlanıyor"; oncelik = 2; notlar.push("İmzaları uygunsa Tamamlandı'ya alınabilir"); }
      else if (durum === "İmza / Onay Bekliyor" && ev.length) { tur = "İmza/Onay bekliyor, evrak yüklü"; oncelik = 3; notlar.push("Yüklü evrakta imzalar tamamlanmış olabilir"); }
      else if (durum === "İmza / Onay Bekliyor" && !ev.length) { tur = "İmza/Onay bekliyor, evrak yok"; oncelik = 4; }
      if (!tur) continue;
      if (!ev.length && birlesik.length && !ic) notlar.push("Birleşik dosyada olabilir: " + birlesik.slice(0, 2).join(", "));
      bulgular.push({ etiket, durum, tur, oncelik, evrak: ev.slice(0, 4).join(" | "), not: notlar.join(" · ") });
    }
    return { bulgular, kuralsiz };
  }

  // ---------- önbellek ----------
  const obOku = () => { try { return JSON.parse(localStorage.getItem(OB_ANAHTAR) || "{}"); } catch (e) { return {}; } };
  const obYaz = o => { try { localStorage.setItem(OB_ANAHTAR, JSON.stringify(o)); } catch (e) {} };

  // ---------- arayüz ----------
  const kutu = document.createElement("div");
  // Yeni görünüm (İlker, 11 Aralık 23:13: "panellerini aynı yapıyoruz"): Katip–CRM Eşleştirici panelindeki gibi açık başlık,
  // sürüm etiketi, küçült ve kapat, başlıktan sürükleme. İşlev ve düğme adları aynı.
  kutu.id = "crm-dd-panel";
  kutu.style.cssText = "position:fixed;z-index:2147483647;top:60px;right:16px;width:min(760px,96vw);max-height:84vh;display:flex;flex-direction:column;background:#fff;border:1px solid #CFE3DF;border-radius:14px;box-shadow:0 8px 28px rgba(0,0,0,.18);font:13px/1.4 system-ui,-apple-system,'Segoe UI',sans-serif;color:#24323F";
  kutu.innerHTML = `<style>
    #crm-dd-panel .dd-b{display:flex;align-items:center;gap:8px;padding:10px 12px;background:#F2FAF8;border-bottom:1px solid #CFE3DF;border-radius:14px 14px 0 0;cursor:move;user-select:none}
    #crm-dd-panel .dd-b b{flex:1;font-size:14px}#crm-dd-panel .dd-b small{display:block;font-weight:400;font-size:12px;color:#5B6B78}
    #crm-dd-panel .dd-chip{font-size:11px;background:#fff;border:1px solid #CFE3DF;border-radius:9px;padding:1px 7px}
    #crm-dd-panel .dd-x{border:0;background:none;font-size:18px;cursor:pointer;color:#3F5060;padding:0 4px}
    #crm-dd-panel .dd-a{padding:10px 12px;display:flex;flex-wrap:wrap;gap:8px;align-items:center;border-bottom:1px solid #E3ECEA}
    #crm-dd-panel input[data-k="uzman"]{width:160px;height:28px;padding:0 8px;border:1px solid #CFE3DF;border-radius:8px;font:inherit}
    #crm-dd-panel button.d{height:30px;padding:0 12px;border-radius:8px;border:1px solid #9FC9C2;background:#F2FAF8;color:#226E65;font:inherit;font-weight:600;cursor:pointer}
    #crm-dd-panel button.d.ana{background:#226E65;border-color:#226E65;color:#fff}
    #crm-dd-panel button.d[disabled]{opacity:.45;cursor:default}
    #crm-dd-panel [data-k="durum"]{padding:6px 12px;color:#5B6B78;font-size:12px}
    #crm-dd-panel [data-k="tablo"] table th{background:#F2FAF8;color:#3F5060;padding:6px 4px}
    #crm-dd-panel [data-k="tablo"] a{color:#226E65}
    #crm-dd-panel.kucuk .dd-g{display:none}
  </style>
  <div class="dd-b" data-k="bas"><b>CRM Dosya Denetçisi<small>Yalnız okur; CRM'de hiçbir şeyi değiştirmez</small></b>
    <span class="dd-chip">v${SURUM}</span><button class="dd-x" data-k="kucult" title="Küçült">–</button><button class="dd-x" data-k="kapat" title="Kapat">×</button></div>
  <div class="dd-g" style="display:flex;flex-direction:column;min-height:0;flex:1">
  <div class="dd-a">
    <label>Uzman: <input data-k="uzman" placeholder="boş = tümü"></label>
    <label><input type="checkbox" data-k="kapsam"> Kapsam Dışı projeler de</label>
    <label><input type="checkbox" data-k="yeniden"> Önbelleği yok say</label>
    <label title="Adında bulunamayan eğitim katılım formunu projenin PDF'lerinin içinde arar. Tarama uzar."><input type="checkbox" data-k="icerik" checked> Eğitim katılım formunu dosyaların içinde de ara</label>
    <button class="d ana" data-k="basla">Taramayı başlat</button>
    <button class="d" data-k="dur" disabled>Durdur</button>
    <button class="d" data-k="indir" disabled>Excel (CSV) indir</button>
  </div>
  <div data-k="durum">Hazır. Tarama yalnızca okur, CRM'de hiçbir şeyi değiştirmez.</div>
  <div data-k="ozet" style="padding:0 12px"></div>
  <div data-k="tablo" style="overflow:auto;padding:0 12px 12px"></div></div>`;
  document.body.appendChild(kutu);
  const $ = k => kutu.querySelector(`[data-k="${k}"]`);
  $("kucult").onclick = () => kutu.classList.toggle("kucuk");
  // Başlıktan sürükleme; konum bu tarayıcıda hatırlanır.
  try { const k = JSON.parse(localStorage.getItem("crmDdKonum") || "null"); if (k && typeof k.x === "number") { kutu.style.left = k.x + "px"; kutu.style.top = k.y + "px"; kutu.style.right = "auto"; } } catch (e) {}
  $("bas").addEventListener("pointerdown", e => {
    if (e.button !== 0 || (e.target.closest && e.target.closest("button"))) return;
    const r = kutu.getBoundingClientRect(), dx = e.clientX - r.left, dy = e.clientY - r.top;
    const tasi = ev => { kutu.style.left = Math.max(0, Math.min(ev.clientX - dx, (window.innerWidth || 1200) - 80)) + "px"; kutu.style.top = Math.max(0, Math.min(ev.clientY - dy, (window.innerHeight || 800) - 40)) + "px"; kutu.style.right = "auto"; };
    const birak = () => { document.removeEventListener("pointermove", tasi); document.removeEventListener("pointerup", birak);
      try { localStorage.setItem("crmDdKonum", JSON.stringify({ x: Math.round(parseFloat(kutu.style.left) || 0), y: Math.round(parseFloat(kutu.style.top) || 0) })); } catch (x) {} };
    document.addEventListener("pointermove", tasi); document.addEventListener("pointerup", birak); e.preventDefault();
  });
  const durumYaz = m => { $("durum").textContent = m; document.title = "⏳ " + m; };
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  $("uzman").value = localStorage.getItem(OB_ANAHTAR + "_uzman") || "";
  $("icerik").checked = localStorage.getItem(OB_ANAHTAR + "_icerik") !== "0";
  $("icerik").onchange = () => localStorage.setItem(OB_ANAHTAR + "_icerik", $("icerik").checked ? "1" : "0");
  function icerikAcik() { return $("icerik").checked; }

  let durdur = false, satirlar = [], calisiyor = false;
  const baslikEski = document.title;

  function ciz(proje, kuralsizSay) {
    const say = {}; satirlar.forEach(s => { say[s.tur] = (say[s.tur] || 0) + 1; });
    const uzmanSay = {}; satirlar.filter(s => s.oncelik <= 2).forEach(s => { uzmanSay[s.uzman || "—"] = (uzmanSay[s.uzman || "—"] || 0) + 1; });
    $("ozet").innerHTML = `<div style="margin:6px 0"><b>${proje}</b> proje tarandı · <b>${satirlar.length}</b> bulgu</div>
      <div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:6px">${Object.entries(say).map(([k, v]) => `<span style="background:#f1f4f8;border-radius:12px;padding:2px 10px">${esc(k)}: <b>${v}</b></span>`).join("")}</div>
      <div style="color:#52606d;margin-bottom:6px">Uzman bazında öncelikli bulgu: ${Object.entries(uzmanSay).sort((a, b) => b[1] - a[1]).slice(0, 12).map(([k, v]) => `${esc(k)} (${v})`).join(", ") || "—"}</div>
      ${kuralsizSay ? `<div style="color:#9a6700;margin-bottom:6px">Eşleştirme kuralı olmayan ${kuralsizSay} durum alanı atlandı (CSV'nin sonunda listelenir).</div>` : ""}`;
    const gos = satirlar.filter(s => s.oncelik <= 2).sort((a, b) => a.oncelik - b.oncelik || a.uzman.localeCompare(b.uzman, "tr")).slice(0, 300);
    $("tablo").innerHTML = `<table style="border-collapse:collapse;width:100%;font-size:12px">
      <tr style="background:#f1f4f8;text-align:left"><th style="padding:4px">Proje</th><th>Uzman</th><th>Alan</th><th>Durum</th><th>Bulgu</th><th>Evrak</th></tr>
      ${gos.map(s => `<tr style="border-top:1px solid #eef1f5"><td style="padding:4px"><a href="workzone.php?shownewtab=selectjob.php?aid=${s.pid}QPQ47" target="_blank">${esc(s.proje || s.pid)}</a><div style="color:#7b8794">${esc(s.musteri)}</div></td>
      <td>${esc(s.uzman)}</td><td>${esc(s.etiket)}</td><td>${esc(s.durum)}</td><td style="color:${s.oncelik === 1 ? "#c0392b" : "#9a6700"}">${esc(s.tur)}${s.not ? `<div style="color:#7b8794">${esc(s.not)}</div>` : ""}</td><td style="color:#52606d">${esc(s.evrak)}</td></tr>`).join("")}
      </table>${satirlar.filter(s => s.oncelik <= 2).length > 300 ? "<div style='padding:6px;color:#52606d'>İlk 300 öncelikli bulgu gösteriliyor; tamamı CSV'de.</div>" : ""}`;
  }

  let kuralsizTum = new Set();
  async function tara() {
    if (calisiyor) return; calisiyor = true; durdur = false; satirlar = []; kuralsizTum = new Set();
    $("basla").disabled = true; $("dur").disabled = false; $("indir").disabled = true;
    const uzmanFiltre = norm($("uzman").value); localStorage.setItem(OB_ANAHTAR + "_uzman", $("uzman").value);
    const kapsamDahil = $("kapsam").checked, yeniden = $("yeniden").checked;
    const ob = obOku(), simdi = Date.now();
    try {
      const ids = await projeListesi(() => durdur);
      if (!ids.length) throw new Error("Proje listesi boş geldi. Sipariş / Proje sayfasını bir kez açıp tekrar deneyin.");
      let i = 0, bitti = 0, atlandi = 0;
      const isci = async () => {
        while (!durdur && i < ids.length) {
          const pid = ids[i++];
          let p = !yeniden && ob[pid] && simdi - ob[pid].t < ONBELLEK_SAAT * 3600e3 ? ob[pid].p : null;
          if (!p) { try { p = await projeOku(pid); ob[pid] = { t: Date.now(), p }; } catch (e) { p = null; } }
          bitti++;
          if (p) {
            const uzman = (p.alanlar["Atanan Uzman"] || "").trim();
            const kapsamDisi = /kapsam disi/.test(norm(uzman));
            if ((kapsamDisi && !kapsamDahil) || (uzmanFiltre && !norm(uzman).includes(uzmanFiltre))) atlandi++;
            else {
              try { await icerikHazirla(p, () => durdur); ob[pid] = { t: ob[pid] ? ob[pid].t : Date.now(), p }; } catch (e) {}
              const { bulgular, kuralsiz } = denetle(p);
              kuralsiz.forEach(k => kuralsizTum.add(k));
              bulgular.forEach(b => satirlar.push(Object.assign({ pid, proje: p.proje, musteri: p.musteri, uzman: kapsamDisi ? "Kapsam Dışı" : uzman,
                doktor: p.alanlar["Atanan Doktor"] || "", sorumlu: "" }, b)));
            }
          }
          if (bitti % 10 === 0 || bitti === ids.length) { durumYaz(`Taranıyor: ${bitti}/${ids.length} proje · ${satirlar.length} bulgu`); ciz(bitti - atlandi, kuralsizTum.size); }
          if (bitti % 50 === 0) obYaz(ob);
        }
      };
      await Promise.all(Array.from({ length: ESZAMANLI }, isci));
      obYaz(ob);
      ciz(bitti - atlandi, kuralsizTum.size);
      durumYaz((durdur ? "Durduruldu" : "Bitti") + `: ${bitti}/${ids.length} proje okundu, ${bitti - atlandi} proje denetlendi, ${satirlar.length} bulgu.`
        + (pdfjsYok ? " PDF okuyucu yüklenemedi; dosyaların içinde arama yapılamadı." : ""));
      document.title = (durdur ? "⏸ " : "✅ ") + "Dosya denetimi";
      setTimeout(() => { document.title = baslikEski; }, 15000);
    } catch (e) { durumYaz("Hata: " + e.message); }
    calisiyor = false; $("basla").disabled = false; $("dur").disabled = true; $("indir").disabled = !satirlar.length;
  }

  function csvIndir() {
    const c = v => { let t = String(v == null ? "" : v); if (/^[=+\-@\t\r]/.test(t)) t = "'" + t; return '"' + t.replace(/"/g, '""') + '"'; }; // Excel'de formül olarak çalışmasın
    const b = ["Öncelik", "Bulgu", "Proje", "Proje No", "Müşteri", "Atanan Uzman", "Atanan Doktor", "Durum Alanı", "CRM Durumu", "Eşleşen Evrak", "Not", "Bağlantı"];
    const rows = satirlar.slice().sort((a, b) => a.oncelik - b.oncelik || a.uzman.localeCompare(b.uzman, "tr"))
      .map(s => [s.oncelik, s.tur, s.proje, "S" + s.pid, s.musteri, s.uzman, s.doktor, s.etiket, s.durum, s.evrak, s.not,
        location.origin + "/workzone.php?shownewtab=selectjob.php?aid=" + s.pid + "QPQ47"].map(c).join(";"));
    if (kuralsizTum.size) rows.push("", c("Eşleştirme kuralı olmayan durum alanları (denetlenmedi)"), ...[...kuralsizTum].map(c));
    const blob = new Blob(["﻿" + [b.map(c).join(";"), ...rows].join("\r\n")], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob);
    a.download = "Dosya_Denetimi_" + new Date().toISOString().slice(0, 10) + ".csv"; document.body.appendChild(a); a.click(); a.remove();
  }

  $("basla").onclick = tara;
  $("dur").onclick = () => { durdur = true; durumYaz("Durduruluyor…"); };
  $("indir").onclick = csvIndir;
  $("kapat").onclick = () => { kutu.style.display = "none"; };
  window.__dosyaDenetcisi = { goster: () => { kutu.style.display = "flex"; }, _denetle: denetle, _norm: norm, _kural: kuralBul, _sayfaUyar: t => sayfaUyar(ICERIK.katilim, t), _icerikAra: icerikAra };
})();
