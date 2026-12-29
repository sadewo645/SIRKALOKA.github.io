// Isi panduan PDF timbangan Sirkaloka. Tidak memuat password WiFi atau kunci,
// jadi panduan ini boleh dicetak dan dibagikan ke pengepul atau teknisi.
export function isiPanduan({ nama, kode, server }) {
  const tanggal = new Date().toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' });
  return [
    { jenis: 'judul', teks: 'Panduan Timbangan Sirkaloka' },
    { jenis: 'paragraf', teks: `Timbangan: ${nama} (${kode})\nWeb: ${server}\nDibuat: ${tanggal}` },
    {
      jenis: 'catatan',
      teks:
        'Panduan ini tidak berisi password WiFi atau kunci timbangan, jadi boleh dicetak. File program ' +
        '(sirkaloka_timbangan.ino) berisi keduanya, jadi simpan file itu untuk admin dan teknisi saja.',
    },

    { jenis: 'sub', teks: '1. Komponen' },
    {
      jenis: 'poin',
      isi: [
        'ESP32 DevKit dan kabel USB data.',
        'HX711 (dengan level shifter kalau HX711 dicatu 5V), disadap dari papan timbangan Maxmech MA-836.',
        'Sensor sidik jari AS608.',
        'LCD 16x2 dengan modul I2C (alamat 0x27 atau 0x3F).',
        'Modul RTC DS3231 dan modul microSD dengan kartu berformat FAT32.',
        'Tombol tekan dan buzzer (opsional).',
      ],
    },

    { jenis: 'sub', teks: '2. Sambungan kabel' },
    {
      jenis: 'kode',
      teks: [
        'Modul         Pin modul            Pin ESP32',
        'HX711         DT / SCK             GPIO 16 / GPIO 4',
        'HX711         A+ / A- / GND        S+ / S- / E- papan timbangan',
        'Sidik jari    TX / RX              GPIO 26 / GPIO 27',
        'Sidik jari    VCC / GND            3V3 / GND',
        'LCD I2C       SDA / SCL            GPIO 21 / GPIO 22 (VCC 5V)',
        'RTC DS3231    SDA / SCL            GPIO 21 / GPIO 22 (VCC 3V3)',
        'microSD       CS/SCK/MISO/MOSI     GPIO 5 / 18 / 19 / 23',
        'Tombol        satu kaki            GPIO 13, kaki lain ke GND',
        'Buzzer        +                    GPIO 2, - ke GND',
      ].join('\n'),
    },
    {
      jenis: 'catatan',
      teks:
        'Pad E+ papan timbangan tidak disambung ke HX711. Kalau berat terbaca minus, tukar kabel A+ dan A-. ' +
        'Semua GND disatukan.',
    },

    { jenis: 'sub', teks: '3. Cara cepat: pasang langsung dari web' },
    {
      jenis: 'langkah',
      isi: [
        'Buka web admin Sirkaloka di Chrome atau Edge di laptop (bukan HP), menu IoT, lalu tekan Unduh program pada timbangan ini.',
        'Colok ESP32 ke laptop dengan kabel USB data, lalu isi nama dan password WiFi.',
        'Tekan "Pasang ke ESP32" dan pilih port ESP32 (biasanya bertuliskan CP210x atau CH340). Kalau "Connecting..." terlalu lama, tahan tombol BOOT di ESP32.',
        'Tunggu sampai garis kemajuan penuh. Web lalu mengirim WiFi dan kunci timbangan ke ESP32 lewat kabel yang sama, dan ESP32 menyala ulang.',
        'Kalau hanya WiFi yang berganti, pakai tombol "Kirim pengaturan saja". Program tidak ditulis ulang.',
      ],
    },
    {
      jenis: 'catatan',
      teks:
        'Program yang dipasang dari web diperbarui otomatis lewat WiFi saat ada versi baru (dicek saat menyala dan ' +
        'setiap 6 jam, hanya saat tidak sedang menimbang). Pengaturan, kalibrasi, dan daftar jari tidak terhapus. ' +
        'Kalau cara cepat ini dipakai, bagian 4 dan 5 boleh dilewati. Untuk kalibrasi (bagian 6), Serial Monitor ' +
        'tetap bisa dibuka dari Arduino IDE tanpa memasang library.',
    },

    { jenis: 'sub', teks: '4. Cara lain: Arduino IDE' },
    {
      jenis: 'langkah',
      isi: [
        'Pasang Arduino IDE 2 dari arduino.cc.',
        'Buka Tools > Board > Boards Manager, cari "esp32", lalu pasang "esp32 by Espressif Systems".',
        'Buka Library Manager dan pasang: Adafruit Fingerprint Sensor Library, ArduinoJson (Benoit Blanchon, versi 7), HX711 (Bogdan Necula), LiquidCrystal I2C (Frank de Brabander), dan RTClib (Adafruit).',
      ],
    },

    { jenis: 'sub', teks: '5. Unggah program lewat Arduino IDE' },
    {
      jenis: 'langkah',
      isi: [
        'Buka file sirkaloka_timbangan.ino yang diunduh dari web. Kalau Arduino IDE menawarkan membuat folder sirkaloka_timbangan, pilih OK.',
        'Pilih Tools > Board > ESP32 Dev Module, lalu pilih port USB ESP32.',
        'Tekan Upload. Kalau tulisan "Connecting..." tidak berlanjut, tahan tombol BOOT di ESP32 sampai unggahan dimulai.',
        'Buka Serial Monitor di 115200 baud dengan akhiran "Newline". Ketik "status" untuk melihat WiFi, sensor, microSD, dan RTC.',
      ],
    },
    {
      jenis: 'catatan',
      teks:
        'Nama WiFi, password WiFi, alamat web, dan kunci timbangan sudah terisi di program. Kalau WiFi diganti, ' +
        'unduh ulang program dari web admin (menu IoT, tombol Unduh program) lalu unggah lagi.',
    },

    { jenis: 'sub', teks: '6. Kalibrasi berat' },
    {
      jenis: 'langkah',
      isi: [
        'Nyalakan alat dengan papan timbangan kosong. Alat otomatis menyetel nol.',
        'Taruh beban yang beratnya pasti, misalnya beras 5 kg.',
        'Ketik "kalibrasi 5" di Serial Monitor (ganti 5 dengan berat bebanmu dalam kg). Faktor baru tersimpan di ESP32.',
        'Cek dengan beban lain, lalu bandingkan dengan angka di layar bawaan timbangan.',
      ],
    },
    {
      jenis: 'catatan',
      teks:
        'Kalau HX711 belum terpasang, ketik "mode-ketik ya" di Serial Monitor. Berat lalu diketik di Serial Monitor. ' +
        'Ketik "mode-ketik tidak" untuk kembali memakai HX711.',
    },

    { jenis: 'sub', teks: '7. Daftarkan sidik jari pengepul' },
    {
      jenis: 'langkah',
      isi: [
        'Di web admin, buka menu Anggota. Saat menambah pengepul, pilih timbangan tempat sidik jarinya didaftarkan. Untuk pengepul yang sudah ada, tekan tombol Sidik jari di daftar pengepul.',
        'Pastikan timbangan menyala, tersambung ke internet, dan tidak sedang menimbang.',
        'Dalam beberapa detik LCD menampilkan "Daftar: nama" dan "Tempelkan jari". Pengepul menempelkan jari.',
        'Saat LCD menampilkan "Angkat jari" lalu "Tempel lagi", tempel jari yang sama sekali lagi.',
        'LCD menampilkan "Jari terdaftar", dan web menampilkan Terdaftar beserta nomor slot.',
      ],
    },
    {
      jenis: 'catatan',
      teks:
        'Sidik jari tersimpan di sensor masing-masing timbangan. Pengepul yang memakai lebih dari satu timbangan ' +
        'perlu didaftarkan di setiap timbangan itu, atau pilih "Semua timbangan" di web. Kalau sensor masih berisi ' +
        'jari uji coba dari program lama, ketik "kosongkan-sensor" di Serial Monitor sebelum mendaftar dari web.',
    },

    { jenis: 'sub', teks: '8. Cara menimbang' },
    {
      jenis: 'langkah',
      isi: [
        'Pengepul masuk ke web lewat tab Pengepul, memilih timbangan, lalu menekan Scan QR Warga dan memindai QR supplier.',
        'LCD menampilkan nama supplier dan "Jari pengepul". Pengepul yang membuka scan menempelkan jarinya.',
        'LCD menampilkan berat. Taruh sampah di papan, lalu tekan tombol sebentar.',
        'Alat menunggu angka stabil, menyimpan ke microSD, lalu mengirim ke web. LCD menampilkan "Tercatat".',
      ],
    },
    {
      jenis: 'poin',
      isi: [
        'Tekan tombol sebentar saat alat siap: menyetel nol (papan harus kosong).',
        'Tahan tombol 2 detik saat menimbang: membatalkan timbang di alat.',
        'Tanpa sinyal: data tersimpan di microSD dan dikirim otomatis saat WiFi tersambung lagi.',
      ],
    },

    { jenis: 'sub', teks: '9. Arti pesan di LCD' },
    {
      jenis: 'poin',
      isi: [
        'Belum diatur: WiFi dan kunci belum dikirim. Pakai "Kirim pengaturan saja" di menu IoT.',
        'Kunci ditolak: kunci timbangan sudah diganti di web. Kirim pengaturan lagi dari menu IoT.',
        'Memperbarui: program baru sedang dipasang lewat WiFi. Jangan matikan alat sampai selesai.',
        'WiFi terputus: cek hotspot atau WiFi, nama dan password harus sama dengan yang diisi di web.',
        'Sensor jari tidak terdeteksi: cek kabel, coba tukar kabel TX dan RX sensor.',
        'Jari tidak dikenal: jari belum didaftarkan di timbangan ini.',
        'Bukan (nama): jari milik pengepul lain, bukan pengepul yang membuka scan.',
        'Jari sudah ada: jari itu sudah terdaftar untuk slot lain di sensor ini.',
        'HX711 tidak terbaca: cek kabel DT, SCK, dan daya HX711.',
        'Berat belum stabil: papan masih bergerak, tunggu lalu tekan tombol lagi.',
        'LCD menyala tapi kosong: putar trimpot kontras di belakang LCD, atau ganti ALAMAT_LCD ke 0x3F.',
      ],
    },
  ];
}
