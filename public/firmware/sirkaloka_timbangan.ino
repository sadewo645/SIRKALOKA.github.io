/*
  Program timbangan Sirkaloka (ESP32)
  Untuk: @@NAMA_TIMBANGAN@@ (@@KODE_TIMBANGAN@@)

  File ini dibuat oleh web Sirkaloka dan sudah berisi nama WiFi, password WiFi,
  dan kunci timbangan. Jangan bagikan file ini ke orang lain.

  Alur menimbang:
  1. Pengepul membuka halaman Pengepul di web, lalu scan QR supplier.
  2. LCD menampilkan nama supplier dan meminta jari pengepul.
  3. Jari cocok, LCD menampilkan berat. Taruh sampah, lalu tekan tombol sebentar.
  4. Berat disimpan ke microSD lalu dikirim ke web. LCD menampilkan "Tercatat".
     Tahan tombol 2 detik untuk membatalkan timbang di alat.

  Daftar sidik jari:
  Admin menekan "Daftarkan sidik jari" di web (menu Anggota). Saat timbangan
  tidak sedang menimbang, LCD menampilkan "Tempelkan jari". Pengepul menempelkan
  jari dua kali, lalu hasilnya dikirim balik ke web.

  Sambungan (sesuai rancangan timbangan portabel):
  HX711 DT -> GPIO 16, SCK -> GPIO 4 (lewat level shifter kalau HX711 dicatu 5V)
  Sidik jari AS608: TX sensor -> GPIO 26, RX sensor -> GPIO 27, VCC 3V3
  LCD 16x2 I2C dan RTC DS3231: SDA -> GPIO 21, SCL -> GPIO 22
  microSD: CS -> GPIO 5, SCK -> 18, MISO -> 19, MOSI -> 23
  Tombol: GPIO 13 ke GND. Buzzer: GPIO 2.

  Library (Arduino IDE > Library Manager):
  - Adafruit Fingerprint Sensor Library (Adafruit)
  - ArduinoJson (Benoit Blanchon), versi 7
  - HX711 (Bogdan Necula)
  - LiquidCrystal I2C (Frank de Brabander)
  - RTClib (Adafruit)
  WiFi, HTTPClient, WiFiClientSecure, Preferences, SD, dan SPI ikut paket board ESP32.

  Serial Monitor 115200, akhiran "Newline". Ketik "bantuan" untuk daftar perintah.
*/

#include <Adafruit_Fingerprint.h>
#include <ArduinoJson.h>
#include <HTTPClient.h>
#include <HX711.h>
#include <LiquidCrystal_I2C.h>
#include <Preferences.h>
#include <RTClib.h>
#include <SD.h>
#include <SPI.h>
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <Wire.h>

// ================= Diisi otomatis oleh web Sirkaloka =================
const char* WIFI_SSID = "@@WIFI_SSID@@";
const char* WIFI_PASS = "@@WIFI_PASS@@";
const char* SERVER = "@@SERVER@@";
const char* KUNCI_TIMBANGAN = "@@KUNCI_TIMBANGAN@@";
const char* NAMA_TIMBANGAN = "@@NAMA_TIMBANGAN@@";

// ================= Sesuaikan dengan alatmu =================
// Faktor kalibrasi HX711. Cara paling mudah: taruh beban yang beratnya pasti,
// lalu ketik di Serial Monitor misalnya "kalibrasi 5" untuk beban 5 kg.
// Angka baru disimpan otomatis di memori ESP32.
float FAKTOR_KALIBRASI = 21000.0;

// true kalau HX711 belum terpasang: berat diketik di Serial Monitor.
const bool BERAT_DARI_SERIAL = false;

const uint8_t ALAMAT_LCD = 0x27;  // ganti ke 0x3F kalau LCD kosong
const int KEYAKINAN_MIN = 50;      // batas kecocokan sidik jari

// ================= Pin =================
const int PIN_HX_DT = 16;
const int PIN_HX_SCK = 4;
const int PIN_FP_RX = 26;  // ke TX sensor
const int PIN_FP_TX = 27;  // ke RX sensor
const int PIN_SD_CS = 5;
const int PIN_TOMBOL = 13;
const int PIN_BUZZER = 2;

// ================= Waktu =================
const unsigned long JEDA_CEK_MS = 3000;        // jangan lebih cepat dari 3 detik
const unsigned long JEDA_CEK_TIMBANG_MS = 6000;
const unsigned long JEDA_ANTREAN_MS = 60000;
const unsigned long BATAS_JARI_MS = 30000;
const float BERAT_MAKS_KG = 40.0;              // Maxmech MA-836: maksimal 40 kg

const char* FILE_ANTREAN = "/antrian.jsonl";
const char* FILE_DITOLAK = "/ditolak.jsonl";

// ================= Objek =================
HardwareSerial fpSerial(2);
Adafruit_Fingerprint finger(&fpSerial);
HX711 timbangan;
LiquidCrystal_I2C lcd(ALAMAT_LCD, 16, 2);
RTC_DS3231 rtc;
Preferences memJari;   // slot jari -> "P-xxxxxx|Nama"
Preferences memAlat;   // faktor kalibrasi, laporan tertunda

bool adaSensorJari = false;
bool adaSD = false;
bool adaRTC = false;
bool rtcDisetel = false;
bool perluSinkron = true;
uint16_t kapasitasJari = 127;

enum Tahap { SIAP, MENUNGGU_JARI, MENIMBANG };
Tahap tahap = SIAP;

String sesiId, sesiDiabaikan, supplierId, supplierNama, pengepulId, pengepulNama;
String tertundaTanpaSD;  // satu data kalau microSD tidak terpasang

struct Perintah {
  bool ada = false;
  String id;
  String jenis;  // DAFTAR atau HAPUS
  String idPengepul;
  String namaPengepul;
  int slot = 0;
};
Perintah perintah;

void tampilSiap();

unsigned long cekTerakhir = 0;
unsigned long antreanTerakhir = 0;
unsigned long tampilBeratTerakhir = 0;
unsigned long tombolTurun = 0;
bool tombolDitekan = false;

// ================= Bantu =================
void bunyi(int kali, int lama = 80) {
  for (int i = 0; i < kali; i++) {
    digitalWrite(PIN_BUZZER, HIGH);
    delay(lama);
    digitalWrite(PIN_BUZZER, LOW);
    if (i + 1 < kali) delay(lama);
  }
}

String potong16(String s) {
  if (s.length() > 16) s = s.substring(0, 16);
  while (s.length() < 16) s += ' ';
  return s;
}

void tampil(const String& baris1, const String& baris2) {
  lcd.setCursor(0, 0);
  lcd.print(potong16(baris1));
  lcd.setCursor(0, 1);
  lcd.print(potong16(baris2));
  Serial.print("[LCD] ");
  Serial.print(baris1);
  Serial.print(" | ");
  Serial.println(baris2);
}

String dua(int n) { return n < 10 ? "0" + String(n) : String(n); }

// Waktu dari RTC dalam WIB, atau kosong (server memakai waktunya sendiri).
String waktuSekarang() {
  if (!adaRTC || !rtcDisetel) return "";
  DateTime t = rtc.now();
  if (t.year() < 2025) return "";
  return String(t.year()) + "-" + dua(t.month()) + "-" + dua(t.day()) + " " + dua(t.hour()) + ":" +
         dua(t.minute()) + ":" + dua(t.second());
}

void setelRTC(const String& w) {
  // w: "YYYY-MM-DD HH:MM:SS" (WIB dari server)
  if (!adaRTC || w.length() < 19) return;
  DateTime server(w.substring(0, 4).toInt(), w.substring(5, 7).toInt(), w.substring(8, 10).toInt(),
                  w.substring(11, 13).toInt(), w.substring(14, 16).toInt(), w.substring(17, 19).toInt());
  if (server.year() < 2025) return;
  DateTime sekarang = rtc.now();
  long selisih = (long)sekarang.unixtime() - (long)server.unixtime();
  if (!rtcDisetel || selisih > 30 || selisih < -30) {
    rtc.adjust(server);
    if (!rtcDisetel) Serial.println("Jam RTC disetel dari waktu web.");
    rtcDisetel = true;
  }
}

String kunciSlot(int slot) { return "s" + String(slot); }

String pengepulDariSlot(int slot) {
  String isi = memJari.getString(kunciSlot(slot).c_str(), "");
  int garis = isi.indexOf('|');
  return garis < 0 ? isi : isi.substring(0, garis);
}

String namaDariSlot(int slot) {
  String isi = memJari.getString(kunciSlot(slot).c_str(), "");
  int garis = isi.indexOf('|');
  return garis < 0 ? "" : isi.substring(garis + 1);
}

void simpanSlot(int slot, const String& id, String nama) {
  nama.replace("|", " ");
  memJari.putString(kunciSlot(slot).c_str(), id + "|" + nama);
}

// ================= WiFi dan web =================
void sambungWiFi(bool tunggu) {
  if (WiFi.status() == WL_CONNECTED) return;
  Serial.print("Menyambung ke WiFi ");
  Serial.println(WIFI_SSID);
  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASS);
  if (!tunggu) return;
  for (int i = 0; i < 30 && WiFi.status() != WL_CONNECTED; i++) delay(500);
  if (WiFi.status() == WL_CONNECTED) {
    Serial.print("WiFi tersambung, IP ");
    Serial.println(WiFi.localIP());
  } else {
    Serial.println("WiFi belum tersambung. Cek nama dan password WiFi atau hotspot.");
  }
}

// Mengembalikan kode HTTP (negatif kalau gagal tersambung). Isi jawaban di 'isi'.
int mintaWeb(const char* metode, const String& jalur, const String& body, String& isi) {
  if (WiFi.status() != WL_CONNECTED) return -1;
  WiFiClientSecure tls;
  tls.setInsecure();  // prototipe; nanti bisa diganti sertifikat root
  HTTPClient http;
  http.setTimeout(15000);
  if (!http.begin(tls, String(SERVER) + jalur)) return -2;
  http.addHeader("X-Kunci-Timbangan", KUNCI_TIMBANGAN);
  int kode;
  if (strcmp(metode, "POST") == 0) {
    http.addHeader("Content-Type", "application/json");
    kode = http.POST(body);
  } else {
    kode = http.GET();
  }
  isi = kode > 0 ? http.getString() : String("");
  http.end();
  if (kode == 401 || kode == 403) {
    Serial.print("Web menolak kunci (");
    Serial.print(kode);
    Serial.println("). Unduh ulang program dari web admin.");
    tampil("Kunci ditolak", "Unduh ulang prog");
  }
  return kode;
}

// Ambil daftar jari yang terdaftar di web untuk timbangan ini.
void sinkronJari() {
  String isi;
  int kode = mintaWeb("GET", "/api/timbangan/sidik-jari", "", isi);
  if (kode != 200) return;
  JsonDocument doc;
  if (deserializeJson(doc, isi)) return;
  memJari.clear();
  int jumlah = 0;
  for (JsonVariant v : doc["jari"].as<JsonArray>()) {
    int slot = v["slot"] | 0;
    String id = v["id_pengepul"] | "";
    String nama = v["nama_pengepul"] | "";
    if (slot > 0 && id.length() > 0) {
      simpanSlot(slot, id, nama);
      jumlah++;
    }
  }
  perluSinkron = false;
  Serial.print("Sinkron sidik jari dari web: ");
  Serial.print(jumlah);
  Serial.println(" jari.");
}

// ================= Laporan perintah sidik jari =================
// Laporan disimpan dulu di memori, supaya tetap terkirim walau WiFi putus
// atau ESP32 dinyalakan ulang.
void simpanLaporan(const String& id, bool berhasil, int slot, const String& pesan) {
  JsonDocument d;
  d["id_perintah"] = id;
  d["berhasil"] = berhasil;
  d["slot"] = slot;
  d["pesan"] = pesan;
  String body;
  serializeJson(d, body);
  memAlat.putString("lapor", body);
  memAlat.putString("lapor_id", id);
}

bool kirimLaporan() {
  String body = memAlat.getString("lapor", "");
  if (body.length() == 0) return true;
  String isi;
  int kode = mintaWeb("POST", "/api/timbangan/sidik-jari", body, isi);
  if (kode == 200 || kode == 404) {  // 404: perintah sudah dibatalkan admin
    memAlat.remove("lapor");
    memAlat.remove("lapor_id");
    Serial.println("Hasil sidik jari terkirim ke web.");
    return true;
  }
  Serial.print("Hasil sidik jari belum terkirim (kode ");
  Serial.print(kode);
  Serial.println("), dicoba lagi nanti.");
  return false;
}

// ================= Sidik jari =================
// Tunggu jari ditempel lalu ubah ke buffer. 1 = OK, 0 = waktu habis, -1 = gambar buruk.
int ambilJari(uint8_t buffer, unsigned long batasMs) {
  unsigned long mulai = millis();
  while (true) {
    uint8_t p = finger.getImage();
    if (p == FINGERPRINT_OK) break;
    if (millis() - mulai > batasMs) return 0;
    delay(50);
  }
  return finger.image2Tz(buffer) == FINGERPRINT_OK ? 1 : -1;
}

void tungguJariDiangkat(unsigned long batasMs = 10000) {
  unsigned long mulai = millis();
  while (finger.getImage() != FINGERPRINT_NOFINGER && millis() - mulai < batasMs) delay(50);
}

int cariSlotKosong() {
  for (int i = 1; i <= kapasitasJari; i++) {
    if (finger.loadModel(i) != FINGERPRINT_OK) return i;
  }
  return 0;
}

void jalankanDaftar() {
  int slot = perintah.slot > 0 ? perintah.slot : cariSlotKosong();
  if (slot <= 0 || slot > kapasitasJari) {
    simpanLaporan(perintah.id, false, 0, "Memori sensor penuh");
    tampil("Memori sensor", "penuh");
    bunyi(3);
    return;
  }

  String nama = perintah.namaPengepul;
  String pesanGagal = "Waktu habis, jari tidak ditempel";
  bool berhasil = false;

  for (int percobaan = 1; percobaan <= 3 && !berhasil; percobaan++) {
    tampil("Daftar: " + nama, "Tempelkan jari");
    bunyi(1);
    int h = ambilJari(1, BATAS_JARI_MS);
    if (h == 0) { pesanGagal = "Waktu habis, jari tidak ditempel"; break; }
    if (h < 0) { pesanGagal = "Gambar jari kurang jelas"; tampil("Kurang jelas", "Ulangi"); delay(1200); continue; }

    // Tolak jari yang sudah dipakai di slot lain.
    if (finger.fingerFastSearch() == FINGERPRINT_OK && finger.confidence >= KEYAKINAN_MIN &&
        finger.fingerID != slot) {
      String pemilik = namaDariSlot(finger.fingerID);
      pesanGagal = "Jari sudah terdaftar di slot " + String(finger.fingerID) +
                   (pemilik.length() ? String(" (" + pemilik + ")") : String(""));
      tampil("Jari sudah ada", pemilik.length() ? pemilik : String("slot ") + String(finger.fingerID));
      bunyi(3);
      delay(2500);
      tungguJariDiangkat();
      break;
    }

    tampil("Angkat jari", "");
    tungguJariDiangkat();
    delay(400);
    tampil("Tempel lagi", "jari yang sama");
    bunyi(1);
    h = ambilJari(2, BATAS_JARI_MS);
    if (h == 0) { pesanGagal = "Waktu habis di tempelan kedua"; break; }
    if (h < 0) { pesanGagal = "Gambar jari kurang jelas"; tampil("Kurang jelas", "Ulangi"); delay(1200); continue; }

    if (finger.createModel() != FINGERPRINT_OK) {
      pesanGagal = "Dua tempelan tidak cocok";
      tampil("Tidak cocok", "Ulangi dari awal");
      bunyi(2);
      tungguJariDiangkat();
      delay(1200);
      continue;
    }
    if (finger.storeModel(slot) != FINGERPRINT_OK) {
      pesanGagal = "Gagal menyimpan ke sensor";
      break;
    }
    berhasil = true;
  }

  tungguJariDiangkat();
  if (berhasil) {
    simpanSlot(slot, perintah.idPengepul, nama);
    simpanLaporan(perintah.id, true, slot, "");
    tampil("Jari terdaftar", nama);
    bunyi(2, 60);
  } else {
    simpanLaporan(perintah.id, false, 0, pesanGagal);
    tampil("Gagal daftar", pesanGagal);
    bunyi(3);
  }
  delay(2000);
}

void jalankanHapus() {
  int slot = perintah.slot;
  bool berhasil = true;
  String pesan = "";
  if (slot > 0 && slot <= kapasitasJari) {
    if (finger.deleteModel(slot) != FINGERPRINT_OK && finger.loadModel(slot) == FINGERPRINT_OK) {
      berhasil = false;
      pesan = "Sensor tidak bisa menghapus slot " + String(slot);
    }
  }
  if (berhasil && slot > 0) memJari.remove(kunciSlot(slot).c_str());
  simpanLaporan(perintah.id, berhasil, slot, pesan);
  tampil(berhasil ? "Jari dihapus" : "Gagal hapus", perintah.namaPengepul);
  delay(1500);
}

void jalankanPerintah() {
  if (!perintah.ada) return;
  // Kalau hasil perintah ini sudah ada tapi belum terkirim, cukup kirim ulang.
  if (memAlat.getString("lapor_id", "") == perintah.id) {
    kirimLaporan();
    perintah.ada = false;
    return;
  }
  if (!kirimLaporan()) return;  // selesaikan laporan lama dulu
  if (!adaSensorJari) {
    simpanLaporan(perintah.id, false, 0, "Sensor sidik jari tidak terdeteksi");
  } else if (perintah.jenis == "HAPUS") {
    jalankanHapus();
  } else {
    jalankanDaftar();
  }
  perintah.ada = false;
  kirimLaporan();
  tampilSiap();
}

// Jari yang ditempel saat menimbang: slot, 0 kalau tidak ada jari, -1 tidak dikenal.
int cariJari() {
  if (finger.getImage() != FINGERPRINT_OK) return 0;
  if (finger.image2Tz() != FINGERPRINT_OK) return -1;
  if (finger.fingerFastSearch() != FINGERPRINT_OK) return -1;
  if (finger.confidence < KEYAKINAN_MIN) return -1;
  return finger.fingerID;
}

// ================= Berat =================
float bacaBerat(int kali = 3) {
  if (BERAT_DARI_SERIAL) return 0;
  if (!timbangan.wait_ready_timeout(500)) return NAN;
  return timbangan.get_units(kali);
}

// Rata-rata 5 bacaan berturut-turut yang selisihnya kecil. NAN kalau tidak stabil.
float beratStabil() {
  const int N = 5;
  float data[N];
  int ada = 0;
  unsigned long mulai = millis();
  tampil("Menunggu stabil", "");
  while (millis() - mulai < 10000) {
    float b = bacaBerat(3);
    if (isnan(b)) return NAN;
    if (ada < N) {
      data[ada++] = b;
    } else {
      for (int i = 1; i < N; i++) data[i - 1] = data[i];
      data[N - 1] = b;
    }
    if (ada == N) {
      float kecil = data[0], besar = data[0], total = 0;
      for (int i = 0; i < N; i++) {
        kecil = min(kecil, data[i]);
        besar = max(besar, data[i]);
        total += data[i];
      }
      if (besar - kecil <= 0.05) return total / N;
    }
    delay(150);
  }
  return NAN;
}

// ================= Antrean setoran (microSD) =================
String barisSetoran(float beratKg) {
  JsonDocument d;
  d["id_sesi"] = sesiId;
  d["id_supplier"] = supplierId;
  d["id_pengepul"] = pengepulId;
  d["berat_kg"] = round(beratKg * 100) / 100.0;
  d["waktu"] = waktuSekarang();
  String s;
  serializeJson(d, s);
  return s;
}

void tambahAntrean(const String& baris) {
  if (adaSD) {
    File f = SD.open(FILE_ANTREAN, FILE_APPEND);
    if (f) {
      f.println(baris);
      f.close();
      return;
    }
    Serial.println("Gagal menulis ke microSD, data disimpan sementara di memori.");
  }
  tertundaTanpaSD = baris;
}

bool idAda(JsonArray arr, const String& id) {
  for (JsonVariant v : arr) {
    if (id == v.as<String>()) return true;
  }
  return false;
}

String idSesiDari(const String& baris) {
  JsonDocument d;
  if (deserializeJson(d, baris)) return "";
  return d["id_sesi"] | "";
}

// Kirim isi antrean. Mengembalikan "diterima", "duplikat", "ditolak", atau ""
// untuk ID sesi yang diminta (kosong kalau belum terkirim).
String kirimAntrean(const String& sesiDicari) {
  if (WiFi.status() != WL_CONNECTED) return "";
  const int MAKS = 50;
  String baris[MAKS];
  int jumlah = 0;
  bool masihAda = false;

  if (adaSD) {
    File f = SD.open(FILE_ANTREAN, FILE_READ);
    if (f) {
      while (f.available()) {
        String b = f.readStringUntil('\n');
        b.trim();
        if (b.length() == 0) continue;
        if (jumlah < MAKS) baris[jumlah++] = b; else { masihAda = true; break; }
      }
      f.close();
    }
  }
  if (tertundaTanpaSD.length() > 0 && jumlah < MAKS) baris[jumlah++] = tertundaTanpaSD;
  if (jumlah == 0) return "";

  String body = "{\"records\":[";
  for (int i = 0; i < jumlah; i++) {
    if (i) body += ",";
    body += baris[i];
  }
  body += "]}";

  String isi;
  int kode = mintaWeb("POST", "/api/timbangan/setoran", body, isi);
  if (kode != 200) {
    Serial.print("Kirim setoran gagal, kode ");
    Serial.println(kode);
    return "";
  }
  JsonDocument jawab;
  if (deserializeJson(jawab, isi)) return "";
  JsonArray diterima = jawab["diterima"].as<JsonArray>();
  JsonArray duplikat = jawab["duplikat"].as<JsonArray>();
  JsonArray ditolak = jawab["ditolak"].as<JsonArray>();

  String hasil = "";
  String sisa = "";
  for (int i = 0; i < jumlah; i++) {
    String id = idSesiDari(baris[i]);
    String status = "";
    if (idAda(diterima, id)) status = "diterima";
    else if (idAda(duplikat, id)) status = "duplikat";
    else {
      for (JsonVariant v : ditolak) {
        if (id == (v["id_sesi"] | "")) {
          status = "ditolak";
          Serial.print("Ditolak web: ");
          Serial.println(v["alasan"].as<String>());
          if (adaSD) {
            File f = SD.open(FILE_DITOLAK, FILE_APPEND);
            if (f) { f.println(baris[i]); f.close(); }
          }
        }
      }
    }
    if (id == sesiDicari) hasil = status;
    if (status.length() == 0) sisa += baris[i] + "\n";
  }

  // Tulis ulang antrean: yang belum terjawab, ditambah baris setelah 50 pertama.
  if (adaSD) {
    String lanjutan = "";
    if (masihAda) {
      File f = SD.open(FILE_ANTREAN, FILE_READ);
      if (f) {
        int lewati = 0;
        while (f.available()) {
          String b = f.readStringUntil('\n');
          b.trim();
          if (b.length() == 0) continue;
          if (lewati < MAKS) { lewati++; continue; }
          lanjutan += b + "\n";
        }
        f.close();
      }
    }
    SD.remove(FILE_ANTREAN);
    if (sisa.length() + lanjutan.length() > 0) {
      File f = SD.open(FILE_ANTREAN, FILE_WRITE);
      if (f) { f.print(sisa); f.print(lanjutan); f.close(); }
    }
  }
  tertundaTanpaSD = "";
  if (!adaSD && sisa.length() > 0) {
    tertundaTanpaSD = sisa;
    tertundaTanpaSD.trim();
  }
  return hasil;
}

// ================= Alur menimbang =================
void tampilSiap() {
  tahap = SIAP;
  String baris2 = WiFi.status() == WL_CONNECTED ? "Scan QR di HP" : "WiFi terputus";
  tampil(NAMA_TIMBANGAN, baris2);
}

void cekWeb() {
  String isi;
  int kode = mintaWeb("GET", "/api/timbangan/sesi", "", isi);
  if (kode != 200) return;
  JsonDocument doc;
  if (deserializeJson(doc, isi)) return;
  setelRTC(doc["waktu_server"] | "");

  // Perintah sidik jari hanya dijalankan saat tidak sedang menimbang.
  // Diperbarui setiap kali cek, supaya perintah yang dibatalkan admin tidak dijalankan.
  if (tahap == SIAP) perintah.ada = false;
  if (!doc["perintah"].isNull() && tahap == SIAP) {
    perintah.ada = true;
    perintah.id = doc["perintah"]["id_perintah"] | "";
    perintah.jenis = doc["perintah"]["jenis"] | "DAFTAR";
    perintah.idPengepul = doc["perintah"]["id_pengepul"] | "";
    perintah.namaPengepul = doc["perintah"]["nama_pengepul"] | "";
    perintah.slot = doc["perintah"]["slot"] | 0;
  }

  if (doc["sesi"].isNull()) {
    if (tahap != SIAP) {
      Serial.println("Sesi di web sudah ditutup atau dibatalkan.");
      tampil("Dibatalkan", "dari web");
      bunyi(2);
      delay(1500);
      tampilSiap();
    }
    sesiId = "";
    sesiDiabaikan = "";
    return;
  }

  String idBaru = doc["sesi"]["id_sesi"] | "";
  if (idBaru == sesiId || idBaru == sesiDiabaikan) return;
  if (tahap != SIAP) return;
  perintah.ada = false;  // sesi timbang didahulukan, perintah diambil lagi nanti
  sesiId = idBaru;
  supplierId = doc["sesi"]["id_supplier"] | "";
  supplierNama = doc["sesi"]["nama_supplier"] | "";
  pengepulId = doc["sesi"]["id_pengepul"] | "";
  pengepulNama = doc["sesi"]["nama_pengepul"] | "";
  Serial.println("Sesi baru: " + supplierNama + " oleh " + pengepulNama);
  bunyi(1);
  tahap = MENUNGGU_JARI;
  tampil(supplierNama, "Jari pengepul");
}

void mulaiMenimbang() {
  tahap = MENIMBANG;
  bunyi(1);
  if (BERAT_DARI_SERIAL) {
    tampil(supplierNama, "Ketik berat Ser.");
    Serial.println("Ketik berat dalam kg, contoh 3.25, lalu Enter.");
  } else {
    tampil(supplierNama, "Taruh, tekan tbl");
  }
}

void selesaiMenimbang(float berat) {
  if (isnan(berat)) {
    tampil("Berat belum", "stabil, ulangi");
    bunyi(2);
    delay(1500);
    mulaiMenimbang();
    return;
  }
  if (berat < 0.2 || berat > BERAT_MAKS_KG) {
    tampil("Berat " + String(berat, 2) + " kg", "di luar batas");
    bunyi(2);
    delay(1500);
    mulaiMenimbang();
    return;
  }
  String baris = barisSetoran(berat);
  tambahAntrean(baris);
  tampil(String(berat, 2) + " kg", "Mengirim...");
  String hasil = kirimAntrean(sesiId);
  if (hasil == "diterima" || hasil == "duplikat") {
    tampil(String(berat, 2) + " kg", "Tercatat");
    bunyi(2, 60);
  } else if (hasil == "ditolak") {
    tampil("Ditolak web", "Cek Serial");
    bunyi(3);
  } else {
    tampil(String(berat, 2) + " kg", adaSD ? "Disimpan di SD" : "Belum terkirim");
    bunyi(1);
  }
  antreanTerakhir = millis();
  sesiDiabaikan = sesiId;  // sesi ini sudah selesai di alat
  delay(2500);
  tampilSiap();
}

void batalkanDiAlat() {
  Serial.println("Timbang dibatalkan di alat. Sesi di web bisa dibatalkan dari halaman pengepul.");
  sesiDiabaikan = sesiId;
  tampil("Dibatalkan", "di alat");
  bunyi(2);
  delay(1500);
  tampilSiap();
}

void tare() {
  if (BERAT_DARI_SERIAL) return;
  tampil("Nol-kan...", "papan kosong");
  if (timbangan.wait_ready_timeout(1000)) {
    timbangan.tare(15);
    tampil("Siap ditimbang", "Nol: OK");
  } else {
    tampil("HX711 tidak", "terbaca");
  }
  delay(1000);
  tampilSiap();
}

// ================= Tombol =================
// 1 = tekan sebentar, 2 = tahan 2 detik, 0 = tidak ada
int bacaTombol() {
  bool turun = digitalRead(PIN_TOMBOL) == LOW;
  if (turun && !tombolDitekan) {
    tombolDitekan = true;
    tombolTurun = millis();
  } else if (!turun && tombolDitekan) {
    tombolDitekan = false;
    unsigned long lama = millis() - tombolTurun;
    if (lama >= 2000) return 2;
    if (lama >= 40) return 1;
  }
  return 0;
}

// ================= Perintah Serial =================
void bantuan() {
  Serial.println("Perintah Serial:");
  Serial.println("  status          kondisi WiFi, sensor, dan sesi");
  Serial.println("  tare            nol-kan timbangan (papan kosong)");
  Serial.println("  kalibrasi <kg>  hitung faktor dari beban yang diketahui, contoh: kalibrasi 5");
  Serial.println("  daftar-jari     jari pengepul yang tersimpan di alat ini");
  Serial.println("  sinkron         ambil ulang daftar jari dari web");
  Serial.println("  <angka>         berat dalam kg saat diminta, contoh 3.25");
  Serial.println("  batal           batalkan timbang di alat");
  Serial.println("  kosongkan-sensor  hapus SEMUA jari di sensor (mis. jari uji coba dari program lama)");
}

void prosesSerial(String baris) {
  baris.trim();
  if (baris.length() == 0) return;
  String kecil = baris;
  kecil.toLowerCase();

  if (tahap == MENIMBANG && (isDigit(baris[0]) || baris[0] == '.')) {
    String angka = baris;
    angka.replace(",", ".");
    selesaiMenimbang(angka.toFloat());
  } else if (kecil == "status") {
    Serial.print("WiFi: ");
    Serial.println(WiFi.status() == WL_CONNECTED ? "tersambung" : "belum tersambung");
    Serial.print("Sensor jari: ");
    Serial.println(adaSensorJari ? String("ada, kapasitas ") + String(kapasitasJari) : String("tidak terdeteksi"));
    Serial.print("microSD: ");
    Serial.println(adaSD ? "ada" : "tidak ada");
    Serial.print("RTC: ");
    Serial.println(adaRTC ? (rtcDisetel ? waktuSekarang() : String("ada, belum disetel")) : String("tidak ada"));
    Serial.print("Faktor kalibrasi: ");
    Serial.println(FAKTOR_KALIBRASI, 1);
    Serial.print("Sesi: ");
    Serial.println(sesiId.length() ? String(sesiId + " " + supplierNama + " / " + pengepulNama) : String("-"));
  } else if (kecil == "tare") {
    tare();
  } else if (kecil.startsWith("kalibrasi")) {
    String angka = baris.substring(9);
    angka.trim();
    angka.replace(",", ".");
    float kg = angka.toFloat();
    if (kg <= 0 || BERAT_DARI_SERIAL) {
      Serial.println("Format: kalibrasi <kg>, misalnya kalibrasi 5. Lakukan tare dengan papan kosong dulu.");
      return;
    }
    if (!timbangan.wait_ready_timeout(1000)) {
      Serial.println("HX711 tidak terbaca.");
      return;
    }
    float mentah = timbangan.get_value(20);
    FAKTOR_KALIBRASI = mentah / kg;
    timbangan.set_scale(FAKTOR_KALIBRASI);
    memAlat.putFloat("faktor", FAKTOR_KALIBRASI);
    Serial.print("Faktor baru: ");
    Serial.println(FAKTOR_KALIBRASI, 1);
  } else if (kecil == "daftar-jari") {
    bool ada = false;
    for (int i = 1; i <= kapasitasJari; i++) {
      String id = pengepulDariSlot(i);
      if (id.length()) {
        Serial.println("Slot " + String(i) + ": " + id + " " + namaDariSlot(i));
        ada = true;
      }
    }
    if (!ada) Serial.println("Belum ada jari. Daftarkan dari web admin, menu Anggota.");
  } else if (kecil == "sinkron") {
    sinkronJari();
  } else if (kecil == "kosongkan-sensor") {
    if (adaSensorJari && finger.emptyDatabase() == FINGERPRINT_OK) {
      memJari.clear();
      Serial.println("Semua jari di sensor dihapus. Jari yang tercatat Terdaftar di web perlu didaftarkan ulang dari web.");
    } else {
      Serial.println("Gagal mengosongkan sensor.");
    }
  } else if (kecil == "batal") {
    if (tahap != SIAP) batalkanDiAlat();
  } else {
    bantuan();
  }
}

// ================= setup dan loop =================
void setup() {
  Serial.begin(115200);
  delay(300);
  pinMode(PIN_TOMBOL, INPUT_PULLUP);
  pinMode(PIN_BUZZER, OUTPUT);
  digitalWrite(PIN_BUZZER, LOW);

  Wire.begin(21, 22);
  lcd.init();
  lcd.backlight();
  tampil("Sirkaloka", "Menyalakan...");

  memJari.begin("jari", false);
  memAlat.begin("alat", false);
  FAKTOR_KALIBRASI = memAlat.getFloat("faktor", FAKTOR_KALIBRASI);

  fpSerial.begin(57600, SERIAL_8N1, PIN_FP_RX, PIN_FP_TX);
  finger.begin(57600);
  adaSensorJari = finger.verifyPassword();
  if (adaSensorJari) {
    if (finger.getParameters() == FINGERPRINT_OK && finger.capacity > 0) {
      kapasitasJari = min((int)finger.capacity, 1000);
    }
    Serial.println("Sensor sidik jari terdeteksi.");
  } else {
    Serial.println("Sensor sidik jari tidak terdeteksi. Cek kabel, coba tukar TX dan RX.");
    tampil("Sensor jari", "tidak terdeteksi");
    delay(2000);
  }

  if (!BERAT_DARI_SERIAL) {
    timbangan.begin(PIN_HX_DT, PIN_HX_SCK);
    timbangan.set_scale(FAKTOR_KALIBRASI);
    if (timbangan.wait_ready_timeout(1000)) {
      timbangan.tare(15);
    } else {
      Serial.println("HX711 tidak terbaca. Cek kabel DT dan SCK.");
      tampil("HX711 tidak", "terbaca");
      delay(2000);
    }
  }

  adaRTC = rtc.begin();
  if (adaRTC && !rtc.lostPower()) rtcDisetel = true;

  adaSD = SD.begin(PIN_SD_CS);
  Serial.println(adaSD ? "microSD terbaca." : "microSD tidak terbaca, data hanya disimpan sementara.");

  sambungWiFi(true);
  if (WiFi.status() == WL_CONNECTED) {
    kirimLaporan();
    sinkronJari();
    kirimAntrean("");
  }
  bantuan();
  tampilSiap();
}

void loop() {
  if (Serial.available()) prosesSerial(Serial.readStringUntil('\n'));

  static unsigned long cobaWiFi = 0;
  if (WiFi.status() != WL_CONNECTED) {
    perluSinkron = true;
    if (millis() - cobaWiFi > 15000) {
      cobaWiFi = millis();
      sambungWiFi(false);
      if (tahap == SIAP) tampilSiap();
    }
  } else if (perluSinkron && tahap == SIAP) {
    tampilSiap();
    kirimLaporan();
    sinkronJari();
  }

  unsigned long jeda = tahap == SIAP ? JEDA_CEK_MS : JEDA_CEK_TIMBANG_MS;
  if (WiFi.status() == WL_CONNECTED && millis() - cekTerakhir >= jeda) {
    cekTerakhir = millis();
    cekWeb();
  }
  if (perintah.ada && tahap == SIAP) jalankanPerintah();

  if (WiFi.status() == WL_CONNECTED && tahap == SIAP && millis() - antreanTerakhir >= JEDA_ANTREAN_MS) {
    antreanTerakhir = millis();
    kirimAntrean("");
  }

  int tombol = bacaTombol();

  if (tahap == SIAP) {
    if (tombol == 1) tare();
  } else if (tahap == MENUNGGU_JARI) {
    if (tombol == 2) {
      batalkanDiAlat();
    } else if (adaSensorJari) {
      int slot = cariJari();
      if (slot > 0) {
        String id = pengepulDariSlot(slot);
        if (id == pengepulId) {
          mulaiMenimbang();
        } else {
          String nama = namaDariSlot(slot);
          tampil("Bukan " + pengepulNama, nama.length() ? String("Jari: " + nama) : String("Jari blm di web"));
          bunyi(3);
          delay(1500);
          tampil(supplierNama, "Jari pengepul");
        }
        tungguJariDiangkat();
      } else if (slot < 0) {
        tampil("Jari tidak", "dikenal");
        bunyi(3);
        tungguJariDiangkat();
        delay(800);
        tampil(supplierNama, "Jari pengepul");
      }
    }
  } else if (tahap == MENIMBANG) {
    if (tombol == 2) {
      batalkanDiAlat();
    } else if (tombol == 1 && !BERAT_DARI_SERIAL) {
      selesaiMenimbang(beratStabil());
    } else if (!BERAT_DARI_SERIAL && millis() - tampilBeratTerakhir > 400) {
      tampilBeratTerakhir = millis();
      float b = bacaBerat(2);
      tampil(supplierNama, isnan(b) ? String("HX711 ?") : String(String(b, 2) + " kg  tekan"));
    }
  }
  delay(20);
}
