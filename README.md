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
