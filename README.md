# GameCloud

Haqiqiy Counter-Strike 1.6 (Xash3D WebAssembly) va brauzerda keshlash (`IndexedDB`) tizimiga ega yagona PC + Telefon Chrome veb-platformasi.

## Tuzilma
- `index.html`, `style.css`, `app.js`, `manifest.json` — PC va Telefon Chrome uchun yagona GameCloud ilovasi (qurilmani avtomatik aniqlaydi, sifat/bot tanlovi, sensorli tugmalar, giroskop, 1–9 menyu)
- `games/device-storage.js`, `games/unzip-worker.js` — `IndexedDB` orqali o‘yin fayllarini qurilmada saqlash va Web Worker ichida `fflate` bilan ochish
- `games/xash-launcher.js` — `Xash3D` WebAssembly dvigatelini ishga tushirish
- `games/mobile-controls.js` — Moslashtiriladigan sensorli tugmalar (drag-and-drop) va giroskop
- `vendor/cs16-wasm/` — CS 1.6 WebAssembly modullari (`xash.wasm`, `cs_emscripten_wasm32.so`, `client_emscripten_wasm32.wasm`, `menu_emscripten_wasm32.wasm`, `extras.pk3`)
- `assets/cs16-data.zip` — PC uchun CS 1.6 paketi (10 ta xarita)
- `assets/cs16-mobile.zip` — Telefon uchun yengillashtirilgan CS 1.6 paketi (6 ta xarita)
- `server.mjs` — HTTP (8080) va HTTPS (8443, giroskop uchun) lokal LAN server

## Ishga tushirish
```bash
npm run dev
```
- PC va Telefon Chrome uchun yagona manzil (bir xil Wi-Fi, giroskop bilan): `https://<KOMPYUTER-LAN-IP>:8443/`
- Kompyuterning o‘zida: `http://127.0.0.1:8080/`
