# Timbangan portabel lewat hotspot HP pengepul

Alur satu kali timbang:

1. Pengepul masuk ke `sirkaloka.vercel.app` lewat tab **Pengepul**, lalu menyalakan hotspot HP-nya.
2. ESP32 di timbangan tersambung ke hotspot itu dan memeriksa server tiap 3 detik.
3. Pengepul menekan **Scan QR Warga** dan memindai QR warga dengan kamera HP
   (atau mengetik kodenya, mis. `S-7K2M9Q`). Server membuka *sesi timbang* untuk timbangan itu.
4. ESP32 menerima sesi (ID sesi, ID dan nama warga), lalu menampilkan nama warga di LCD.
5. Sampah ditaruh, operator menekan tombol **Selesai** di timbangan.
6. ESP32 mengirim berat ke server. Server menulis baris baru di `Log_Setoran` dengan status `Pending`,
   dan halaman pengepul langsung menampilkan "Tercatat".

Kalau sinyal putus setelah langkah 4, ESP32 menyimpan hasil ke microSD dan mengirimnya lagi nanti.
Server menolak kiriman ganda berdasarkan ID sesi, jadi aman dikirim ulang.

## Persiapan di dasbor Admin

- **Anggota:** setiap warga otomatis punya kode `S-xxxxxx`. Tombol **QR** membuka kartu QR yang bisa
  diunduh atau dicetak. Warga juga melihat QR-nya sendiri di dasbor warga.
- **Anggota → Daftarkan Pengepul:** nama, HP, password. Pengepul tidak bisa membuka Google Sheet,
  tidak menerima ID Sheet, dan tidak punya endpoint untuk mengubah angka.
- **IoT → Timbangan Portabel:** daftarkan timbangan, lalu salin **kunci** yang muncul (hanya tampil sekali)
  ke program ESP32. Tombol **Buat kunci baru** langsung mencabut kunci lama.

## Wi-Fi di ESP32

Pilihan paling mudah: semua pengepul memberi nama dan password hotspot yang sama,
misalnya `SIRKALOKA-TIMBANG`. ESP32 cukup menyimpan satu SSID.

Kalau nama hotspot berbeda-beda, pakai `WiFiMulti` dengan daftar beberapa SSID, atau `WiFiManager`
(tahan tombol saat menyalakan untuk membuka portal pengaturan dan menambah hotspot baru).

## API untuk ESP32

Semua permintaan memakai HTTPS dan header `X-Kunci-Timbangan: <kunci dari dasbor>`.

### `GET /api/timbangan/sesi`

```json
{
  "status": "success",
  "waktu_server": "2026-12-23 21:00:05",
  "kode_timbangan": "T-Y638MG",
  "sesi": {
    "id_sesi": "W-4G5DBWU2",
    "id_supplier": "S-N3T2P6",
    "nama_supplier": "Ibu Siti",
    "id_pengepul": "P-CHDRQW",
    "nama_pengepul": "Pak Budi",
    "mulai": "2026-12-23 20:59:40"
  }
}
```

`sesi` bernilai `null` kalau tidak ada yang menunggu (belum ada scan, sudah selesai, dibatalkan,
atau lewat 15 menit). Kalau `sesi` hilang saat sedang menimbang, batalkan timbangan di ESP32.
`waktu_server` (WIB) bisa dipakai untuk menyetel RTC DS3231.

### `POST /api/timbangan/setoran`

Satu data:

```json
{ "id_sesi": "W-4G5DBWU2", "id_supplier": "S-N3T2P6", "id_pengepul": "P-CHDRQW",
  "berat_kg": 12.4, "waktu": "2026-12-23 21:01:10" }
```

Atau banyak sekaligus dari antrean microSD (maksimal 50): `{ "records": [ {...}, {...} ] }`.

Jawaban:

```json
{ "status": "success", "diterima": ["W-4G5DBWU2"], "duplikat": [], "ditolak": [] }
```

Hapus dari microSD setiap ID yang ada di `diterima` atau `duplikat`. Data di `ditolak`
membawa `alasan` (ID warga tidak dikenal, berat di luar 0 sampai 500 kg, atau ID warga tidak sama
dengan hasil scan) dan sebaiknya dipindah ke file terpisah untuk dicek admin.

`waktu` boleh kosong. Kalau terlalu jauh dari waktu server (lebih dari 10 menit di depan
atau lebih dari 60 hari ke belakang), server memakai waktu server.

## Kerangka program ESP32 (belum diuji di alat)

```cpp
#include <WiFi.h>
#include <HTTPClient.h>
#include <WiFiClientSecure.h>
#include <ArduinoJson.h>

const char* SSID_HOTSPOT = "SIRKALOKA-TIMBANG";
const char* PASS_HOTSPOT = "ganti-password";
const char* SERVER = "https://sirkaloka.vercel.app";
const char* KUNCI_TIMBANGAN = "SKT1....";   // dari dasbor Admin > IoT > Timbangan Portabel

String sesiId, supplierId, supplierNama, pengepulId;

bool ambilSesi() {
  WiFiClientSecure tls; tls.setInsecure();          // prototipe; nanti pakai sertifikat root
  HTTPClient http;
  http.begin(tls, String(SERVER) + "/api/timbangan/sesi");
  http.addHeader("X-Kunci-Timbangan", KUNCI_TIMBANGAN);
  int kode = http.GET();
  if (kode != 200) { http.end(); return false; }
  JsonDocument doc; deserializeJson(doc, http.getString()); http.end();
  if (doc["sesi"].isNull()) { sesiId = ""; return true; }
  sesiId = doc["sesi"]["id_sesi"].as<String>();
  supplierId = doc["sesi"]["id_supplier"].as<String>();
  supplierNama = doc["sesi"]["nama_supplier"].as<String>();
  pengepulId = doc["sesi"]["id_pengepul"].as<String>();
  return true;
}

bool kirimSetoran(const String& jsonData) {
  WiFiClientSecure tls; tls.setInsecure();
  HTTPClient http;
  http.begin(tls, String(SERVER) + "/api/timbangan/setoran");
  http.addHeader("Content-Type", "application/json");
  http.addHeader("X-Kunci-Timbangan", KUNCI_TIMBANGAN);
  int kode = http.POST(jsonData);
  http.end();
  return kode == 200;                                // cek juga isi "diterima"/"duplikat"
}

void loop() {
  // 1. Tiap 3 detik: ambilSesi(). Kalau sesiId terisi, tampilkan supplierNama di LCD.
  // 2. Operator menekan Selesai: baca berat neto dari HX711, susun JSON
  //    {id_sesi, id_supplier, id_pengepul, berat_kg, waktu dari RTC}.
  // 3. Tulis JSON itu sebagai satu baris di /antrian.jsonl (microSD) lebih dulu.
  // 4. Kirim isi antrean (maks 50 baris per kiriman). Hapus baris yang diterima atau duplikat.
  // 5. Kalau gagal, biarkan di microSD dan coba lagi saat Wi-Fi tersambung.
}
```

Batas kuota Google Sheets sekitar 60 baca per menit per akun. Cek sesi tiap 3 detik dari satu timbangan
ditambah satu HP pengepul masih aman. Jangan cek lebih cepat dari itu.
