# İSG Görev Asistanı

MyBasicCRM (tr3.mybasiccrm.com) üzerinde EK görevlerini tarayan, proje dosyalarındaki belgeleri (e-imza, ıslak imza, kaşe, karekod, tarih ve mevzuat uygunluğu) kontrol eden ve kararları CRM'e kaydeden tarayıcı asistanı.

## Kurulum (bir kez)

1. Tarayıcıda yer imi çubuğuna yeni bir yer imi ekleyin, adı: `İSG Asistanı`
2. Adres (URL) alanına `yukleyici.txt` dosyasındaki tek satırı yapıştırın.
3. CRM'de yer imine tıklayın. İlk açılışta görevli adınız sorulur ve saklanır.

Kod güncellendiğinde yer imini değiştirmenize gerek yoktur; yükleyici her zaman `isg-asistan.js` dosyasının son sürümünü çalıştırır.

## Kullanılan ücretsiz açık kaynak araçlar

pdf.js (PDF okuma), Tesseract.js (Türkçe OCR), jsQR (karekod), JSZip (zip arşivleri).
