# 🧬 Hücre.io — Çok Oyunculu

## Dosyalar
- `server.js` — Node.js WebSocket sunucusu (tüm oyun fiziği burada)
- `index.html` — Oyuncu client'ı (tarayıcıda açılır)
- `package.json` — Bağımlılıklar

---

## 🚀 Railway'e Deploy (Ücretsiz)

### 1. GitHub'a yükle
```bash
git init
git add .
git commit -m "hucre.io multiplayer"
```
GitHub'da yeni bir repo aç (github.com/new), sonra:
```bash
git remote add origin https://github.com/KULLANICI_ADIN/hucre-io.git
git push -u origin main
```

### 2. Railway'de deploy et
1. **railway.app** adresine git → "Start a New Project"
2. "Deploy from GitHub repo" seç
3. Az önce oluşturduğun repoyu seç
4. Railway otomatik olarak `npm start` çalıştırır ve deploy eder
5. Deploy bittikten sonra **Settings → Networking → Generate Domain** tıkla
6. Sana `https://hucre-io-xxxx.up.railway.app` gibi bir URL verir

### 3. Oyna!
- O URL'yi arkadaşlarınla paylaş
- Herkes aynı sunucuya bağlanır, gerçek zamanlı oynarlar

---

## 🛠 Alternatif: Render.com (de ücretsiz)
1. render.com → "New Web Service"
2. GitHub reposunu bağla
3. Build Command: `npm install`
4. Start Command: `node server.js`
5. Deploy!

---

## Yerel test (kendi bilgisayarında)
```bash
npm install
node server.js
```
Sonra tarayıcıda: `http://localhost:3000`

Aynı ağdaki başka cihazlar: `http://BİLGİSAYAR_IP:3000`
