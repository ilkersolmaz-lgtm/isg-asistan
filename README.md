# İSG Görev Asistanı

MyBasicCRM (tr3.mybasiccrm.com) üzerinde EK görevlerini tarayan, proje dosyalarındaki belgeleri (e-imza, ıslak imza, kaşe, karekod, tarih ve mevzuat uygunluğu) kontrol eden ve kararları CRM'e kaydeden tarayıcı asistanı.

## Kurulum (bir kez)

1. Tarayıcıda yer imi çubuğuna yeni bir yer imi ekleyin, adı: `İSG Asistanı`
2. Adres (URL) alanına `yukleyici.txt` dosyasındaki tek satırı yapıştırın.
3. CRM'de yer imine tıklayın. İlk açılışta görevli adınız sorulur ve saklanır.

Kod güncellendiğinde yer imini değiştirmenize gerek yoktur; yükleyici her zaman `isg-asistan.js` dosyasının son sürümünü çalıştırır.

## Kullanılan ücretsiz açık kaynak araçlar

pdf.js (PDF okuma), Tesseract.js (Türkçe OCR), jsQR (karekod), JSZip (zip arşivleri).

## CRM Dosya Denetçisi (ayrı yer imi)

Aktif projelerin evrak durum alanlarını (Planlanıyor / Tamamlandı / İmza-Onay Bekliyor) yüklü evrak adlarıyla karşılaştırır, uyumsuzlukları uzman bazında listeler ve Excel'de açılan CSV raporu verir. CRM'de hiçbir şeyi değiştirmez, yalnızca okur.

1. Yer imi çubuğuna yeni yer imi ekleyin, adı: `Dosya Denetçisi`
2. Adres alanına `yukleyici-denetci.txt` dosyasındaki tek satırı yapıştırın.
3. CRM'de yer imine tıklayın → isterseniz uzman adı yazın (boş = tümü) → **Taramayı başlat**.

Bulgu türleri: 1) Tamamlandı ama evrak yok · 2) Evrak var ama Planlanıyor / yıllık evrak eski yıla ait · 3) İmza-Onay bekliyor, evrak yüklü · 4) İmza-Onay bekliyor, evrak yok.
Taranan projeler 20 saat önbellekte tutulur; ikinci tarama çok daha hızlıdır.

## Katip–CRM Eşleştirici (ayrı yer imi, 4. ajan)

CRM'deki aktif projeleri, İSG Katip Otomasyonu eklentisinin indirdiği Excel'le **tam SGK sicil numarasıyla** eşleştirir ve tek Excel raporu verir. CRM'de, Katip'te ve e-postada hiçbir şeyi değiştirmez; Excel dosyaları bilgisayardan çıkmaz.

1. Yer imi çubuğuna yeni yer imi ekleyin, adı: `Katip Eşleştirici`
2. Adres alanına `yukleyici-katip.txt` dosyasındaki tek satırı yapıştırın.
3. Katip Otomasyonu › **Hizmet Alan İşyerleri İSG Sözleşme Durumu** › "sonlanan sözleşmeler" ve "çalışan sayısı sıfır" kutularını işaretleyin › **Raporu Oluştur ve İndir**.
4. CRM'de yer imine tıklayın › **CRM projelerini oku** › indirdiğiniz Excel'i seçin › kolon eşleşmesine bir kez bakın › **Eşleştirme raporunu indir**.

Rapor sayfaları: Özet · Uzman · Hekim · DSP · Eşleşmedi · Haftalık Kontrol (4 liste) · Süre Kontrolü · Atama Süzgeci · Sicil Kontrolü.
Ek: Personel Kalan Dakikalar Excel'inden personel raporu (T.C. no yalnız indirilen Excel'e geçer, saklanmaz) ve aylık çalışan sayısı raporu.
Süre kuralları `kurallar.json` dosyasındadır; dosya değişince araç uyarı gösterir. Testler: `node test/katip-crm-eslestirici.test.js`
