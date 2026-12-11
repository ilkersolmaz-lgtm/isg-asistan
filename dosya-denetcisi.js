/* CRM Dosya Denetçisi — İSG ajan ekibi, 5. ajan
 * MyBasicCRM (tr3.mybasiccrm.com) içinde yer işaretinden çalışır. API anahtarı ve token kullanmaz.
 * Aktif projeleri tarar; her projede evrak durum alanlarını (Planlanıyor / Tamamlandı / İmza / Onay Bekliyor)
 * yüklü evrak adlarıyla karşılaştırır ve uyumsuzlukları Excel'de açılan CSV raporu olarak verir.
 * Hiçbir CRM kaydını DEĞİŞTİRMEZ; yalnızca okur.
 */
(() => {
  "use strict";
  if (window.__dosyaDenetcisi) { window.__dosyaDenetcisi.goster(); return; }
  if (!/mybasiccrm\.com$/.test(location.hostname)) { alert("CRM Dosya Denetçisi yalnızca MyBasicCRM içinde çalışır."); return; }

  // ---------- ayrı pencere (CRM sekmesi serbest kalsın, tarama arkada sürsün) ----------
  const PENCERE = "dosyaDenetcisiPencere";
  const kaynak = (document.currentScript && document.currentScript.src) || window.__denetciSrc || "";
  if (kaynak) window.__denetciSrc = kaynak;
  if (window.name !== PENCERE && !window.__denetciBuSekme && kaynak) {
    const eski = document.getElementById("denetci-secim");
    if (eski) { eski.style.display = "block"; return; }
    const sec = document.createElement("div"); sec.id = "denetci-secim";
    sec.style.cssText = "position:fixed;z-index:2147483647;top:60px;right:16px;max-width:390px;background:#fff;color:#1f2933;border:2px solid #1f3a5f;border-radius:10px;padding:12px 14px;font:14px/1.4 Roboto,Arial,sans-serif;box-shadow:0 10px 40px rgba(0,0,0,.25)";
    const bs = "border:0;border-radius:6px;padding:7px 11px;margin:0 6px 6px 0;cursor:pointer;font-weight:600";
    sec.innerHTML = `<b>CRM Dosya Denetçisi</b>
      <div style="margin:6px 0 10px">Ayrı pencerede açarsanız bu sekmede CRM'de rahatça gezinebilirsiniz. O pencere arkada kalsa da tarama devam eder.</div>
      <div><button data-s="ayri" style="${bs};background:#1f3a5f;color:#fff">Ayrı pencerede aç (önerilir)</button><button data-s="burada" style="${bs};background:#eef1f5">Bu sekmede çalıştır</button></div>
      <div data-s="izle" style="margin-top:4px;color:#3e4c59"></div>
      <div data-s="izbtn" style="display:none;margin-top:6px"><button data-s="goster" style="${bs};background:#eef1f5">Pencereyi öne getir</button><button data-s="gizle" style="${bs};background:#eef1f5">Bu kutuyu gizle</button></div>`;
    document.body.appendChild(sec);
    const q = k => sec.querySelector(`[data-s="${k}"]`);
    let pencere = null, izSayac = null;
    const izlemeBaslat = w => {
      pencere = w; q("izbtn").style.display = "block"; if (izSayac) clearInterval(izSayac);
      const yaz = () => {
        try {
          if (w.closed) { q("izle").textContent = "Denetçi penceresi kapalı. Yeniden açmak için düğmeye basın."; q("izbtn").style.display = "none"; clearInterval(izSayac); return; }
          q("izle").textContent = "Denetçi penceresi: " + (w.document.title || "yükleniyor…");
        } catch (e) { q("izle").textContent = "Denetçi penceresi yükleniyor…"; }
      };
      yaz(); izSayac = setInterval(yaz, 5000);
    };
    q("ayri").onclick = () => {
      let w = null; try { w = window.open("", PENCERE, "width=900,height=800"); } catch (e) {}
      if (!w) { q("izle").textContent = "Tarayıcı açılır pencereyi engelledi. Adres çubuğunun sağındaki engelleme simgesinden bu siteye izin verip tekrar basın."; return; }
      let hazir = false, bos = false;
      try { hazir = !!w.__dosyaDenetcisi; bos = w.location.href === "about:blank"; } catch (e) {}
      if (!hazir) {
        if (bos) { try { w.location.href = location.href; } catch (e) {} }
        const t0 = Date.now();
        const iv = setInterval(() => {
          try {
            if (w.closed || Date.now() - t0 > 90000) { clearInterval(iv); return; }
            const d = w.document;
            if (w.location.href !== "about:blank" && d.readyState === "complete" && d.body && !w.__dosyaDenetcisi && !w.__denetciEnjekte) {
              w.__denetciEnjekte = 1; const sc = d.createElement("script"); sc.src = kaynak; d.documentElement.appendChild(sc); clearInterval(iv);
            }
          } catch (e) {}
        }, 500);
      }
      try { w.focus(); } catch (e) {}
      izlemeBaslat(w);
    };
    q("burada").onclick = () => { window.__denetciBuSekme = 1; sec.remove(); const sc = document.createElement("script"); sc.src = kaynak; document.documentElement.appendChild(sc); };
    q("goster").onclick = () => { try { pencere && pencere.focus(); } catch (e) {} };
    q("gizle").onclick = () => { sec.style.display = "none"; };
    return;
  }
  const saat = () => new Date().toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit" });

  const SURUM = "1.1";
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
    { alan: /^isg egitim katilim formlari/, evrak: /katilim|egitim formu|temel isg egitim|isg egitim/ , haric: /acil durum|risk|destek|temsilci/ },
    { alan: /^egitim sertifikalari/, evrak: /sertifika|^[a-z ]+ \d{2} \d{2} \d{4} \d{2} \d{2} \d{4}( \d+)? pdf$/, haric: /acil|risk|plan|prosedur|analiz|katilim|atama|rapor|katip/ }, // "egitim" çıkarıldı: "Temel İSG Eğitim Sertifikası" gibi adlar eşleşsin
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
    const dosyalar = [...html(evr).querySelectorAll("a")].map(a => a.textContent.replace(/\s+/g, " ").trim())
      .filter(s => /\.[a-z0-9]{2,5}$/i.test(s));
    return { pid, proje: m ? m[1] : "", musteri: m ? m[2] : "", alanlar, dosyalar: [...new Set(dosyalar)] };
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
      if (!ev.length && birlesik.length) notlar.push("Birleşik dosyada olabilir: " + birlesik.slice(0, 2).join(", "));
      bulgular.push({ etiket, durum, tur, oncelik, evrak: ev.slice(0, 4).join(" | "), not: notlar.join(" · ") });
    }
    return { bulgular, kuralsiz };
  }

  // ---------- önbellek ----------
  const obOku = () => { try { return JSON.parse(localStorage.getItem(OB_ANAHTAR) || "{}"); } catch (e) { return {}; } };
  const obYaz = o => { try { localStorage.setItem(OB_ANAHTAR, JSON.stringify(o)); } catch (e) {} };

  // ---------- arayüz ----------
  const kutu = document.createElement("div");
  kutu.style.cssText = "position:fixed;z-index:2147483647;top:60px;right:16px;width:760px;max-width:96vw;max-height:84vh;display:flex;flex-direction:column;background:#fff;border:1px solid #cfd6e0;border-radius:10px;box-shadow:0 10px 40px rgba(0,0,0,.25);font:13px/1.4 Roboto,Arial,sans-serif;color:#1f2933";
  kutu.innerHTML = `
  <div style="padding:10px 14px;background:#1f3a5f;color:#fff;border-radius:10px 10px 0 0;display:flex;align-items:center;gap:8px">
    <b style="flex:1">CRM Dosya Denetçisi <span style="opacity:.6;font-weight:400">v${SURUM}</span></b>
    <button data-k="kapat" style="background:none;border:0;color:#fff;font-size:18px;cursor:pointer">×</button></div>
  <div style="padding:10px 14px;display:flex;flex-wrap:wrap;gap:8px;align-items:center;border-bottom:1px solid #eef1f5">
    <label>Uzman: <input data-k="uzman" placeholder="boş = tümü" style="width:150px;padding:4px 6px;border:1px solid #cfd6e0;border-radius:6px"></label>
    <label><input type="checkbox" data-k="kapsam"> Kapsam Dışı projeler de</label>
    <label><input type="checkbox" data-k="yeniden"> Önbelleği yok say</label>
    <button data-k="basla" style="background:#e8711c;color:#fff;border:0;border-radius:6px;padding:6px 14px;cursor:pointer">Taramayı başlat</button>
    <button data-k="dur" disabled style="border:1px solid #cfd6e0;background:#fff;border-radius:6px;padding:6px 10px;cursor:pointer">Durdur</button>
    <button data-k="indir" disabled style="border:1px solid #1f3a5f;color:#1f3a5f;background:#fff;border-radius:6px;padding:6px 10px;cursor:pointer">Excel (CSV) indir</button>
  </div>
  <div data-k="durum" style="padding:6px 14px;color:#52606d">Hazır. Tarama yalnızca okur, CRM'de hiçbir şeyi değiştirmez.</div>
  <div data-k="ozet" style="padding:0 14px"></div>
  <div data-k="tablo" style="overflow:auto;padding:0 14px 12px"></div>`;
  document.body.appendChild(kutu);
  const $ = k => kutu.querySelector(`[data-k="${k}"]`);
  const durumYaz = m => { $("durum").textContent = m; document.title = "⏳ " + m + " · " + saat(); };
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  $("uzman").value = localStorage.getItem(OB_ANAHTAR + "_uzman") || "";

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
    let kilitBirak = () => {};
    try { if (navigator.locks) navigator.locks.request("dosya-denetcisi-" + simdi, () => new Promise(r => { kilitBirak = r; })); } catch (e) {}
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
      durumYaz((durdur ? "Durduruldu" : "Bitti") + `: ${bitti}/${ids.length} proje okundu, ${bitti - atlandi} proje denetlendi, ${satirlar.length} bulgu.`);
      document.title = (durdur ? "⏸ Dosya denetimi durduruldu · " : "✅ Dosya denetimi bitti · ") + saat();
      if (window.name !== PENCERE) setTimeout(() => { document.title = baslikEski; }, 15000);
    } catch (e) { durumYaz("Hata: " + e.message); document.title = "⚠️ Dosya denetimi hata · " + saat(); }
    kilitBirak();
    calisiyor = false; $("basla").disabled = false; $("dur").disabled = true; $("indir").disabled = !satirlar.length;
  }

  function csvIndir() {
    const c = v => '"' + String(v == null ? "" : v).replace(/"/g, '""') + '"';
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
  window.__dosyaDenetcisi = { goster: () => { kutu.style.display = "flex"; }, _denetle: denetle, _norm: norm, _kural: kuralBul };
})();
