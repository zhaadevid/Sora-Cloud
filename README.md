# Clint XD - Website

Landing page, referensi command, dokumentasi, login, dan dashboard untuk **Clint XD**, WhatsApp multifunction bot. Tema **Liquid Glass** dengan palet susu dan terracotta. Login hanya melalui Google dengan Supabase, dan koneksi WhatsApp memakai QR Baileys.

Clint XD adalah nama situs; Clint XD adalah produk bot yang dipresentasikan di dalamnya.

## Menjalankan

```bash
cp .env.example .env     # opsional
npm install             # memasang Baileys, qrcode, pino
npm run build:data      # membuat bundel data + konfigurasi Supabase
npm start               # http://localhost:3000
```

Port dapat diubah:

```bash
PORT=8080 npm start
```

Node.js **20 atau lebih baru** dibutuhkan oleh Baileys.

## Halaman

| Halaman | Isi |
| --- | --- |
| `index.html` | Landing page, hero, fitur, ringkasan command, CTA. |
| `docs.html` | Dokumentasi dengan sidebar dan hash routing. |
| `login.html` | Login Google (Supabase). |
| `dashboard.html` | Dashboard pengguna: konektor WhatsApp QR, menu `.vmenu`, status. |
| `lirik.html` | Pemutar lirik tersinkron dengan teks karaoke dan tema Liquid Glass. |
| `privacy-policy.html` | Kebijakan Privasi di `/privacy-policy`. |
| `terms-of-service.html` | Ketentuan Layanan di `/terms-of-service`. |
| `404.html` | Halaman salah masuk untuk rute yang tidak ada. |

URL bersih (tanpa `.html`) dipakai di seluruh situs: Vercel memakai `cleanUrls`, dan server lokal memetakan `/docs` ke `docs.html`.

Tombol **Connect WhatsApp** di landing page menuju `login.html`; setelah login pengguna diarahkan ke `dashboard.html`.

URL publik:

- `https://sora-cloud.vercel.app/`
- `https://sora-cloud.vercel.app/privacy-policy`
- `https://sora-cloud.vercel.app/terms-of-service`

## Struktur

```text
.
├── index.html                 # Landing page
├── docs.html                  # Dokumentasi dengan sidebar dan hash routing
├── login.html                 # Login Google via Supabase
├── dashboard.html             # Dashboard + konektor WhatsApp
├── privacy-policy.html        # Kebijakan Privasi
├── terms-of-service.html      # Ketentuan Layanan
├── 404.html                   # Halaman salah masuk
├── favicon.ico / favicon.png   # Ikon situs
├── sitemap.xml                # Peta URL publik
├── server.js                  # Server statis + API lokal + konektor WhatsApp
├── vercel.json                # Konfigurasi fungsi, rewrite, dan header Vercel
├── api/
│   ├── gateway.js             # Proxy API dengan allowlist endpoint
│   ├── status.js
│   ├── features.js
│   ├── commands.js
│   ├── vmenu.js               # Menu ASCII untuk hosting statis
│   └── wa/                    # Jembatan konektor WhatsApp (status, connect, logout)
├── lib/
│   ├── gateway.js             # Validasi parameter, allowlist, failover multi-provider
│   ├── whatsapp.js            # Konektor Baileys: QR, sesi, `.vmenu`, `.v<command>`
│   ├── whatsapp-cloud.js      # Konektor WhatsApp Cloud API: kirim pesan, webhook, signature
│   ├── lyrics.js              # Pencarian lagu, lirik LRCLIB, audio YT Music, pesan .lirikvid
│   ├── wa-proxy.js            # Jembatan ke SORA_WA_URL atau status offline yang jelas
│   ├── command-args.js        # Parser argumen command bersama
│   ├── vmenu.js               # Generator menu ASCII `.vmenu`
│   └── ai-reaction.js         # Reaksi jam saat AI memproses, centang setelah selesai
├── config/
│   ├── bot.json               # Nama, versi, kontak, nomor WhatsApp
│   └── supabase.json          # URL dan anon key Supabase
├── data/
│   ├── features.json          # 12 kategori dan seluruh subfitur
│   ├── commands.json          # 100 command
│   ├── api-map.json           # Pemetaan command ke endpoint API
│   └── api-endpoints.json     # Katalog endpoint
├── supabase/
│   └── schema.sql             # Tabel profil, preferensi, RLS, trigger
├── scripts/
│   └── build-data.js          # Validasi JSON + generate bundel frontend
├── tests/
│   ├── ai-reaction.test.js
│   ├── gateway.test.js
│   └── vmenu.test.js
└── assets/
    ├── css/
    │   ├── styles.css         # Layout dan komponen dasar
    │   └── liquid-glass.css   # Skin Liquid Glass (susu & terracotta)
    ├── js/
    │   ├── data.generated.js
    │   ├── supabase-config.generated.js
    │   ├── site.js
    │   ├── login.js           # Login Google Supabase
    │   ├── dashboard.js       # Guard sesi, polling QR, menu vmenu
    │   ├── home.js
    │   ├── docs.js
    │   └── effects.js
    ├── lottie/chrome-pulse.json
    ├── vendor/                # FontAwesome, three.js, Vanta Clouds, lottie-web, supabase-js
    └── img/favicon.svg
```

## API Gateway

Gateway hanya menerima endpoint dari katalog dan tidak pernah menerima URL arbitrer.

```bash
curl 'http://localhost:3000/api/gateway?catalog=1'
curl 'http://localhost:3000/api/gateway?cmd=brat&text=Halo'
curl 'http://localhost:3000/api/gateway?cmd=sholat&provinsi=Jawa%20Barat&kabkota=Kab.%20Kuningan'
curl 'http://localhost:3000/api/gateway?endpoint=cv1&text=Halo'
```

| Variabel | Keterangan |
| --- | --- |
| `SORA_API_KEY` | API key upstream. Hanya dibaca di server/serverless. |
| `SORA_API_URL` | Base URL gateway upstream. Opsional. |
| `SORA_API_URLS` | Daftar base URL dipisah koma untuk failover berurutan. |
| `SORA_API_KEYS` | Daftar key dipisah koma, dipasangkan dengan `SORA_API_URLS`. |
| `SORA_ALLOW_UNSAFE` | `1` hanya jika pemilik sengaja mengizinkan endpoint spam/manipulasi. |

Jika satu provider mengembalikan `429` atau `5xx`, gateway otomatis mencoba provider berikutnya. Sebagian endpoint gratis; sebagian membutuhkan key. Jika endpoint membutuhkan key dan tidak ada key yang dikonfigurasi, gateway mengembalikan `503`. Endpoint spam dan manipulasi engagement diblokir dengan `403` secara default.

Nama provider upstream tidak pernah ditampilkan di situs, dokumentasi, maupun respons publik.

## Konektor WhatsApp (Baileys)

`lib/whatsapp.js` menjalankan koneksi WhatsApp lewat Baileys dari server Node lokal:

- QR dibuat sebagai PNG data URL dan ditampilkan di dashboard.
- Alternatif QR: masukkan nomor WhatsApp di dashboard lalu tekan **Minta kode** untuk mendapatkan kode pairing 8 digit (WhatsApp > Perangkat tertaut > Tautkan dengan nomor telepon).
- Akun WhatsApp biasa paling andal untuk Baileys. Beberapa akun WhatsApp Business (Android) saat ini ditolak server Meta setelah `pair-success` (`stream:error 516`, bug sisi server yang belum ada fix di Baileys mana pun); untuk nomor Business gunakan mode WhatsApp Cloud API.
- Sesi disimpan di `.wa-auth/` (jangan di-commit). Saat server restart, sesi yang tersimpan otomatis dilanjutkan.
- Reconnect otomatis; logout menghapus folder sesi.
- Pesan `.vmenu` membalas menu ASCII berisi semua command dengan prefiks `.v`.
- Pesan `.v<command>` diteruskan ke gateway API.

Karena Baileys membutuhkan koneksi persisten dan penyimpanan sesi, jalankan konektor di server Node (VPS/Rumah), bukan di Vercel serverless.

Di Vercel, endpoint `/api/wa/*` tetap tersedia tetapi hanya sebagai jembatan:

- Tanpa `SORA_WA_URL`, dashboard menampilkan status "Konektor offline" dengan penjelasan (bukan 404).
- Dengan `SORA_WA_URL` diisi alamat server Node konektor, permintaan (termasuk bearer token Supabase) diteruskan ke server itu, sehingga QR tetap bisa dipakai dari situs yang di-host Vercel.

## WhatsApp Cloud API (opsional)

Sebagai alternatif Baileys, proyek mendukung WhatsApp Cloud API resmi (Meta). Cocok untuk hosting serverless karena tidak butuh socket persisten.

| Variabel | Keterangan |
| --- | --- |
| `WA_ACCESS_TOKEN` | Access token Meta Cloud API (mode langsung ke Meta). |
| `WA_API_KEY` | API key penyedia proxy Cloud API (mode alternatif). |
| `WA_PHONE_NUMBER_ID` | ID nomor WhatsApp Business yang terhubung. |
| `WA_VERIFY_TOKEN` | Token verifikasi webhook (bebas kamu tentukan, harus sama dengan yang diisi di dashboard penyedia). |
| `WA_WEBHOOK_SECRET` | Secret untuk memvalidasi `X-Hub-Signature-256`. |
| `WA_APP_SECRET` | Alternatif secret signature dari Meta. |
| `WA_API_BASE` | Opsional. Base URL Cloud API. Default: `graph.facebook.com/v23.0` jika hanya ada access token. |

Di server Node persisten (Pterodactyl/VPS), **Baileys adalah default**. Set `WA_MODE=cloud` untuk memakai Cloud API. Di Vercel, Cloud API otomatis dipakai jika `WA_PHONE_NUMBER_ID` dan salah satu dari `WA_ACCESS_TOKEN`/`WA_API_KEY` terisi. Dashboard menyesuaikan mode (Cloud API tanpa QR). URL webhook yang didaftarkan di dashboard Meta atau penyedia:

```text
https://domain-anda/api/wa/webhook
```

Webhook menerima pesan teks, memvalidasi signature, lalu menjalankan `.vmenu` atau `.v<command>` seperti konektor Baileys. Baileys tetap dipakai untuk pengembangan lokal bila variabel Cloud API kosong.

## Command dan VMenu

Semua command memakai prefiks `.v`, misalnya `.vmenu`, `.vbrat`, `.vsticker`. `.vmenu` menampilkan seluruh command dalam kotak box-drawing yang dikelompokkan per kategori. Generator ada di `lib/vmenu.js` dan diuji di `tests/vmenu.test.js`.

## Lyric player (`.lirikvid`)

Command `.lirikvid <judul lagu>` (juga `.vlirikvid`) mencari lagu, mengambil lirik tersinkron dari LRCLIB, dan membalas cuplikan lirik plus tautan ke `lirik.html`.

Halaman `lirik.html` menampilkan artwork, judul, dan artis di atas daftar lirik pada panggung gelap dengan teks putih. Baris aktif diperbesar dan teksnya terisi mengikuti waktu lagu (efek karaoke) memakai `clip-path`, bukan gradien. Jika LRCLIB menyediakan timing per kata, tiap kata terisi sendiri secara halus. Audio diambil dari endpoint YouTube Music gateway bila tersedia; jika tidak, lirik tetap tampil tanpa sinkronisasi. Bilah progres dapat diklik untuk seek, dan setiap baris lirik dapat diklik untuk melompat ke waktunya.

## Video lirik terminal (`.vcodelyrics`)

Command `.vcodelyrics <judul lagu>` merender video MP4 vertikal (720x1280) bergaya terminal: artwork lagu, panel terminal, lirik dengan isi karaoke per kata, dan status bar waktu/progres.

- Membutuhkan **ffmpeg + ffprobe** dengan `libass` dan `libx264` di server.
- Durasi dibatasi `SORA_CODELYRICS_MAX_SECONDS` (default 90 detik) agar file dan proses tetap wajar.
- Tema (header, warna aksen, baris kode) dapat dibuat AI jika `XKIRO_API_KEY` diisi. Default model: `meta/muse-ember-1.1:free`, base URL `XKIRO_BASE_URL` (opsional) dan `XKIRO_MODEL` dapat diubah. Tanpa key, dipakai tema bawaan.
- Video dikirim lewat konektor Baileys. Konektor Cloud API hanya membalas teks.

## System dan Inspect di WhatsApp

- `.vping` mengirim menu box-drawing berisi platform, CPU, load, RAM, storage, uptime, versi Node, dan latensi ping jaringan.
- `.vinspect <url>` mengambil status HTTP, judul, meta description, H1, server, ukuran, dan waktu respons. Jika Playwright/Chromium tersedia di server, bot juga mengirim screenshot; jika tidak, informasi teks tetap dikirim.
- URL privat/localhost ditolak (SSRF), hanya `http`/`https`, dan redirect akhir divalidasi.

Catatan: MCP Chrome DevTools adalah alat agen/IDE, bukan bagian runtime bot. Di server bot, fungsi screenshot memakai browser headless langsung melalui Playwright.

## Login Google dengan Supabase

Login di situs hanya melalui Google. Supabase menangani OAuth, sesi, dan database profil.

1. Buat proyek Supabase.
2. Buat OAuth Client ID/Secret tipe Web Application di Google Cloud Console.
3. Di Supabase: Authentication > Providers > Google, isi Client ID dan Secret.
4. Di Authentication > URL Configuration, tambahkan URL situs dan redirect URL (`https://sora-cloud.vercel.app` dan `http://localhost:3000`).
5. Jalankan `supabase/schema.sql` di SQL Editor.
6. Isi `SUPABASE_URL` dan `SUPABASE_ANON_KEY` di `.env`, atau isi `config/supabase.json`.
7. Jalankan `npm run build:data`.

Anon key memang publik di frontend. Jangan pernah memakai service role key di browser. Data dilindungi Row Level Security: pengguna hanya dapat membaca dan mengubah profil serta preferensinya sendiri.

Jika konfigurasi kosong, halaman login menampilkan status konfigurasi dan tidak membuat sesi. Route dashboard dan WhatsApp memerlukan bearer token Supabase yang valid; tidak ada jalur autentikasi alternatif.

## Deploy ke Vercel

1. Impor folder proyek ke Vercel.
2. Tambahkan `SORA_API_KEY`, `SUPABASE_URL`, dan `SUPABASE_ANON_KEY` di Project Settings > Environment Variables.
3. Deploy. Folder `api/` menjadi serverless endpoint; HTML dan aset disajikan statis.
4. `404.html` dipakai otomatis untuk rute yang salah.
5. Jalankan `npm run build:data` sebelum deploy jika JSON atau konfigurasi berubah.

Vercel cocok untuk situs, gateway, dan login. Konektor WhatsApp Baileys sebaiknya dijalankan di server Node persisten.

## Hosting di panel Pterodactyl

Pterodactyl menjalankan proyek ini sebagai server Node di dalam container, bukan sebagai situs statis. Cara ini cocok untuk konektor Baileys karena proses tetap hidup dan folder sesi tersimpan di volume server.

1. **Egg/runtime**: buat server dengan egg Node.js dan pilih Node **20 atau 22** (Baileys membutuhkan Node >= 20). Alokasikan minimal **1 GB RAM**.
2. **Upload**: masukkan isi proyek (bukan folder pembungkusnya) ke `/home/container`, lalu unzip.
3. **Install dependency** dari console panel:
   ```bash
   npm install --omit=dev
   ```
4. **Konfigurasi**: buat `.env` dari `.env.example`, lalu isi `SUPABASE_URL`, `SUPABASE_ANON_KEY`, dan (opsional) `WA_*` atau `SORA_API_KEY`.
5. **Startup command**: `node server.js` (atau `npm start`).
6. **Port**: cukup satu alokasi port. `server.js` membaca `PORT`, `SERVER_PORT`, atau `MAIN_PORT` dari panel, dan listen di `0.0.0.0`. Jika egg tidak menyediakan variabel itu, tambahkan `PORT=<port alokasi>` ke `.env`.
7. **Domain/OAuth**: Supabase Site URL dan Redirect URLs harus memuat alamat panel yang dibuka pengguna, misalnya `http://IP:PORT` atau `https://wa.domain-anda/dashboard.html` jika memakai reverse proxy.
8. **Sesi WhatsApp**: `.wa-auth/` berada di `/home/container` dan bertahan selama volume server tidak dihapus. Jangan hapus folder itu kecuali ingin logout.

Console panel adalah pengganti terminal lokal: `npm run build:data` juga bisa dijalankan di sana setelah mengubah konfigurasi Supabase. Backup server dari panel sudah mencakup file proyek dan sesi WhatsApp.

### Akses dari luar dan domain

- Alamat default: `http://<IP-node>:<port-alokasi>`. Port yang dicetak server (misalnya `26531`) harus sama dengan allocation yang terpasang di server panel. Jika berbeda, set `PORT=<port-alokasi>` di `.env`.
- Jika `IP:port` tidak bisa dibuka, periksa allocation di menu Network, firewall host, dan apakah port itu memang port publik node (bukan IP internal Docker).
- Pterodactyl tidak memberi domain. Sambungkan domain lewat reverse proxy di mesin yang bisa menjangkau port tersebut, misalnya Caddy:
  ```caddy
  wa.domain-anda.com {
    reverse_proxy 127.0.0.1:26531
  }
  ```
  Jika tidak ada IP publik, gunakan Cloudflare Tunnel (`cloudflared tunnel --url http://127.0.0.1:26531`) atau layanan serupa.
- Setelah domain HTTPS aktif, perbarui Supabase Site URL dan Redirect URLs ke `https://wa.domain-anda.com` dan `https://wa.domain-anda.com/dashboard.html`.

Fork Baileys (`vendor/baileys`) dan `libsignal` (`vendor/libsignal`) sudah divendorkan, jadi instalasi tidak membutuhkan akses `git` ke GitHub. Jika panel memblokir install-scripts untuk `whatsapp-rust-bridge`, setujui script itu lewat kebijakan npm panel.

Peringatan `npm warn install-scripts ... blocked` bukan error fatal. Jika Baileys gagal dimuat saat QR dibuat, jalankan `npm rebuild @whiskeysockets/baileys protobufjs` atau setujui script-nya dengan `npm install-scripts approve @whiskeysockets/baileys protobufjs`.

Base URL resmi: `https://sora-cloud.vercel.app`.

Jika halaman menampilkan "This page is unavailable" / `404: NOT_FOUND` di Vercel:

1. Pastikan `index.html` berada tepat di Root Directory proyek (bukan di dalam subfolder) dan namanya huruf kecil semua.
2. Di Project Settings > Build and Deployment, pilih Framework Preset **Other**, kosongkan Build Command, dan isi Output Directory dengan `.` (atau kosongkan jika root sudah benar).
3. Buka tab Source/Output pada deployment untuk memastikan `index.html` benar-benar ada di output.
4. Pastikan URL yang dibuka adalah domain proyek yang benar (Project > Domains), bukan URL deployment lama yang sudah dihapus. Tambahkan `sora-cloud.vercel.app` di menu Domains jika tersedia.
5. Situs multi-halaman seperti ini tidak memerlukan rewrite catch-all; rewrite ke `index.html` justru akan menutupi `404.html`.

## Konfigurasi

### `config/bot.json`

| Kunci | Keterangan |
| --- | --- |
| `version` | Versi yang tampil di hero dan halaman About. |
| `whatsappNumber` | Digit nomor dengan kode negara. Kosong = tombol Connect hanya menampilkan penjelasan. |
| `githubUrl` | URL GitHub/Repo. Kosong = footer menampilkan "Belum tersedia". |
| `contactEmail` | Email kontak. Kosong = footer menampilkan "Belum tersedia". |

### `data/features.json`

Array kategori dengan `name`, `icon`, `description`, dan `features`.

### `data/commands.json`

Command sumber: `name`, `category`, `description`, `usage`, `status`.

### `data/api-map.json`

Memetakan command ke endpoint API:

```json
{
  "commands": {
    ".vbrat": { "endpoint": "cv1", "params": { "text": "text" } }
  },
  "local": [".vprofile"]
}
```

Status akhir dihitung oleh `scripts/build-data.js`: `api` jika dipetakan, `local` jika ada di daftar lokal, `planned` jika belum dipetakan.

Setelah mengubah JSON:

```bash
npm run build:data
```

## API

| Endpoint | Isi |
| --- | --- |
| `GET /api/status` | Status koneksi bot, versi, konfigurasi API, waktu pemeriksaan. |
| `GET /api/features` | Jumlah dan seluruh kategori fitur. |
| `GET /api/commands` | Jumlah command dan ringkasan pemetaan API. |
| `GET /api/gateway` | Gateway API, katalog, atau pemanggilan command/endpoint. |
| `GET /api/vmenu` | Teks menu ASCII dan jumlah command. |
| `GET /api/lyrics?song=` | Metadata lagu, lirik tersinkron, artwork, dan audio bila tersedia. |
| `GET /api/wa/status` | Status konektor WhatsApp, QR, dan pengguna. |
| `POST /api/wa/connect` | Memulai koneksi dan pembuatan QR. |
| `POST /api/wa/pair` | Minta kode pairing untuk nomor WhatsApp. |
| `POST /api/wa/logout` | Logout dan hapus sesi. |
| `GET|POST /api/wa/webhook` | Verifikasi dan penerimaan webhook WhatsApp Cloud API. |

Route `/api/wa/*` memerlukan bearer token Supabase. Di Vercel route ini menjadi jembatan ke `SORA_WA_URL`; tanpa variabel itu status konektor dilaporkan offline.

`/api/status` mengembalikan `online: false` karena instalasi ini belum terhubung ke koneksi WhatsApp. Status API hanya melaporkan apakah key sudah dikonfigurasi, bukan klaim bahwa semua endpoint aktif.

## Pengujian

```bash
npm test
```

Mencakup reaksi AI, failover gateway multi-provider, dan generator VMenu.

## Prinsip konten

- Tidak ada emoji. Ikon memakai FontAwesome yang divendorkan lokal.
- Tidak ada gradien; tema memakai warna solid susu dan terracotta dengan efek kaca.
- Tidak ada statistik, nomor WhatsApp, tautan GitHub, atau status online yang dikarang.
- Tidak ada antarmuka tiruan, data rekaan, atau jalur autentikasi alternatif; satu-satunya animasi dekoratif adalah Vanta dan Lottie.
- Jumlah fitur dan command dihitung dari data konfigurasi.
- Status command dibedakan: Via API, Bot-side, dan Belum dipetakan.

## Aksesibilitas dan responsivitas

- HTML semantik, skip link, fokus yang terlihat, `aria-expanded`, dan dialog native.
- Mendukung `prefers-reduced-motion`; Vanta dan Lottie tidak berjalan saat reduced motion.
- Audit axe-core WCAG A/AA: 0 pelanggaran pada desktop dan mobile.
- Tidak ada horizontal overflow pada lebar 320-1440 px.
