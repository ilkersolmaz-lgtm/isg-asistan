/* İSG Görev Asistanı: yeni görünüm katmanı (İlker'in beğendiği önizleme, 11 Aralık).
   Yalnız görünümü değiştirir: isg-asistan.js'e, düğmelere ve işleve dokunmaz.
   Açık İSG Asistanı panelinin Shadow DOM'una bir <style> ekler. İkinci kez çalışırsa eskisini değiştirir.
   Canlıya almak için (İlker onaylayınca): isg-asistan.js paneli kurduktan sonra bu dosyayı yükler ya da
   ISG_TEMA_CSS metnini kendi <style>'ının sonuna ekler. */
(function () {
  "use strict";
  const ISG_TEMA_CSS = `
  .p{width:760px;max-width:96vw;background:#F7FAFA;color:#1F2D3A;border:1px solid #DFE7E9;border-radius:20px;box-shadow:0 12px 40px rgba(31,45,58,.16);
    font:14px/1.45 Inter,system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif}
  .p.k{width:340px}
  .h{background:#fff;color:#1F2D3A;padding:12px 16px;border-bottom:1px solid #E8EEF0;gap:10px}
  .h>b{display:flex;align-items:center;gap:12px;font-size:16px;font-weight:600}
  .h>b::before{content:"";width:40px;height:40px;border-radius:12px;flex:none;background:#E2F1EE url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='22' height='22' viewBox='0 0 24 24' fill='none' stroke='%232F8F83' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M12 3l7 3v5c0 4.5-3 8.3-7 10-4-1.7-7-5.5-7-10V6z'/%3E%3Cpath d='M9 12l2 2 4-4'/%3E%3C/svg%3E") center/22px no-repeat}
  .h>span{display:flex;align-items:center;gap:8px}
  #say{color:#226E65}
  #cnt{font-size:12px;font-weight:500;padding:5px 12px;border-radius:999px;background:#EEF3F2;color:#3F5060}
  #cnt:empty{display:none}
  .sp{color:#2F8F83}
  .b{padding:16px 18px}
  button{height:44px;padding:0 18px;margin:0 8px 8px 0;border:1px solid transparent;border-radius:12px;background:#2F8F83;color:#fff;font:inherit;font-weight:600;box-shadow:0 2px 6px rgba(47,143,131,.3);transition:background .15s}
  button:hover{background:#226E65}
  button:focus-visible{outline:2px solid #9FD3CB;outline-offset:1px}
  button:disabled{opacity:.55;cursor:not-allowed;box-shadow:none}
  button.g{background:#fff;color:#3F5060;border-color:#D5DFE2;font-weight:500;box-shadow:none}
  button.g:hover{background:#F1F5F6}
  button.w{background:#FFF4E3;color:#7A4600;border-color:#F1CF9C;box-shadow:none}
  button.w:hover{background:#FDEACB}
  #min{height:36px;padding:0 12px!important;margin:0!important;font-size:13px}
  .m{color:#5D6C7A;font-size:12px;line-height:1.5}
  details.m{margin:12px 0!important;padding:10px 14px;background:#fff;border:1px solid #E3EBED;border-radius:12px;font-size:12px}
  details.m summary{cursor:pointer;color:#3F5060;font-size:13px;font-weight:500}
  details.m[open] summary{margin-bottom:6px}
  #statw{margin-top:12px}
  .barw{width:100%;height:8px;background:#E6EEEF;border-radius:999px;margin:6px 0 8px}
  .bar{height:8px;background:#2F8F83;border-radius:999px}
  .t{margin-top:12px;max-height:380px;background:#fff;border:1px solid #E3EBED;border-radius:16px}
  table{width:100%;font-size:13px}
  th{position:sticky;top:0;background:#F4F7F8;color:#5D6C7A;font-size:12px;font-weight:600;padding:10px 12px;border-bottom:1px solid #E3EBED}
  td{padding:10px 12px;border-bottom:1px solid #EDF2F3}
  tr:last-child td{border-bottom:0}
  .ok,.el,.er{font-weight:600}
  .ok{color:#1E6B4F}.el{color:#8A5300}.er{color:#A3322A}
  td.ok::before,td.el::before,td.er::before{content:"";display:inline-block;width:8px;height:8px;border-radius:50%;background:currentColor;margin-right:6px;vertical-align:1px}
  select{height:34px;padding:0 8px;border:1px solid #D5DFE2;border-radius:10px;background:#fff;font:inherit;font-size:13px;color:#1F2D3A}
  textarea{border:1px solid #D5DFE2;border-radius:10px;padding:6px 8px;font-family:inherit;font-size:12px;line-height:1.4}
  pre{margin:12px 0 0;padding:10px 12px;background:#F3F6F7;border-radius:12px;color:#3F5060;font:12px/1.5 ui-monospace,Menlo,Consolas,monospace}`;
  if (typeof module !== "undefined" && module.exports) { module.exports = { ISG_TEMA_CSS }; return; }
  const host = document.getElementById("isg-asistan-host");
  const kok = host && host.shadowRoot;
  if (!kok) { alert("Önce İSG Görev Asistanı'nı açın, sonra bu yer imine tekrar basın."); return; }
  let st = kok.getElementById("isg-tema");
  if (!st) { st = document.createElement("style"); st.id = "isg-tema"; kok.appendChild(st); }
  st.textContent = ISG_TEMA_CSS;
})();
