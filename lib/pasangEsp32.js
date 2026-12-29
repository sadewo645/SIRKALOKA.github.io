// Memasang program jadi ke ESP32 langsung dari browser (Chrome/Edge di laptop)
// lewat Web Serial, lalu mengirim WiFi dan kunci timbangan lewat kabel yang sama.
// WiFi dan kunci hanya lewat kabel USB ke ESP32, tidak dikirim ke server.

const INFO_PROGRAM = '/firmware/esp32/versi.json';
const tunggu = (ms) => new Promise((r) => setTimeout(r, ms));

export function webSerialTersedia() {
  return typeof navigator !== 'undefined' && 'serial' in navigator;
}

export async function infoProgramJadi() {
  const res = await fetch(INFO_PROGRAM, { cache: 'no-store' });
  if (!res.ok) return null;
  const info = await res.json().catch(() => null);
  if (!info?.versi || !Array.isArray(info.berkas) || info.berkas.length === 0) return null;
  return info;
}

function heks(buf) {
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
}

async function ambilBerkas(b) {
  if (!String(b.path).startsWith('/firmware/esp32/')) throw new Error('Alamat berkas program tidak valid.');
  const res = await fetch(b.path, { cache: 'no-store' });
  if (!res.ok) throw new Error(`Gagal mengambil ${b.path}.`);
  const buf = await res.arrayBuffer();
  if (b.ukuran && buf.byteLength !== b.ukuran) throw new Error(`Ukuran ${b.path} tidak cocok.`);
  if (b.sha256 && window.crypto?.subtle) {
    const h = heks(await window.crypto.subtle.digest('SHA-256', buf));
    if (h !== b.sha256) throw new Error(`Berkas ${b.path} rusak saat diunduh. Coba lagi.`);
  }
  return { alamat: Number(b.alamat), data: new Uint8Array(buf) };
}

function keStringBiner(u8) {
  let s = '';
  for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
  return s;
}

async function resetKeProgram(port) {
  // EN rendah sebentar dengan IO0 tinggi: ESP32 menyala ulang ke program biasa.
  try {
    await port.setSignals({ dataTerminalReady: false, requestToSend: true });
    await tunggu(120);
    await port.setSignals({ dataTerminalReady: false, requestToSend: false });
  } catch (e) {
    // Sebagian kabel/board tidak mendukung sinyal ini; tekan tombol EN kalau perlu.
  }
}

// Kirim perintah KONFIG berulang sampai ESP32 menjawab KONFIG_OK.
export async function kirimKonfig(port, konfig, { onLog = () => {}, batasMs = 60000 } = {}) {
  await port.open({ baudRate: 115200 });
  await resetKeProgram(port);
  const enc = new TextEncoder();
  const dec = new TextDecoder();
  const writer = port.writable.getWriter();
  const reader = port.readable.getReader();
  let sisa = '';
  let hasil = null;

  const baca = (async () => {
    try {
      while (!hasil) {
        const { value, done } = await reader.read();
        if (done) break;
        sisa += dec.decode(value, { stream: true });
        let i;
        while ((i = sisa.indexOf('\n')) >= 0) {
          const baris = sisa.slice(0, i).trim();
          sisa = sisa.slice(i + 1);
          if (!baris) continue;
          onLog(baris);
          if (baris.startsWith('KONFIG_OK')) hasil = { ok: true };
          else if (baris.startsWith('KONFIG_GAGAL')) hasil = { ok: false, pesan: baris };
        }
      }
    } catch (e) {
      // port ditutup
    }
  })();

  const perintah = `KONFIG ${JSON.stringify(konfig)}\n`;
  const mulai = Date.now();
  try {
    while (!hasil && Date.now() - mulai < batasMs) {
      await writer.write(enc.encode(perintah));
      for (let t = 0; t < 20 && !hasil; t++) await tunggu(100);
    }
  } finally {
    try { await reader.cancel(); } catch (e) { /* abaikan */ }
    await baca;
    reader.releaseLock();
    writer.releaseLock();
    await port.close().catch(() => {});
  }
  if (!hasil) throw new Error('ESP32 tidak menjawab. Tekan tombol EN di ESP32, lalu coba "Kirim pengaturan saja".');
  if (!hasil.ok) throw new Error(`ESP32 menolak pengaturan (${hasil.pesan}).`);
}

export async function pilihPort() {
  return navigator.serial.requestPort();
}

// Tulis program jadi ke ESP32, lalu kirim pengaturan.
export async function pasangKeEsp32({ port, info, konfig, onLog = () => {}, onProgres = () => {} }) {
  onLog(`Mengunduh program jadi versi ${info.versi}...`);
  const berkas = await Promise.all(info.berkas.map(ambilBerkas));
  const totalBita = berkas.reduce((n, b) => n + b.data.length, 0);

  const { ESPLoader, Transport } = await import('esptool-js');
  const transport = new Transport(port, true);
  const terminal = {
    clean() {},
    writeLine(t) { onLog(String(t)); },
    write(t) { const s = String(t).trim(); if (s) onLog(s); },
  };
  const loader = new ESPLoader({ transport, baudrate: 460800, romBaudrate: 115200, terminal });
  try {
    const chip = await loader.main();
    onLog(`Tersambung: ${chip}`);
    const nama = loader.chip?.CHIP_NAME || String(chip);
    if (nama !== 'ESP32' && !/^ESP32-D0/.test(String(chip))) {
      throw new Error(`Program ini untuk ESP32 biasa, bukan ${nama}.`);
    }
    const pakaiString = typeof loader.ui8ToBstr === 'function';
    const sebelum = [];
    let jalan = 0;
    for (const b of berkas) { sebelum.push(jalan); jalan += b.data.length; }
    await loader.writeFlash({
      fileArray: berkas.map((b) => ({ data: pakaiString ? keStringBiner(b.data) : b.data, address: b.alamat })),
      flashSize: 'keep',
      flashMode: 'keep',
      flashFreq: 'keep',
      eraseAll: false,
      compress: true,
      reportProgress: (i, ditulis) => onProgres(Math.min(1, (sebelum[i] + ditulis) / totalBita)),
    });
    onProgres(1);
    onLog('Program tertulis. Menyalakan ulang ESP32...');
  } finally {
    try { await transport.disconnect(); } catch (e) { /* abaikan */ }
  }

  onLog('Mengirim WiFi dan kunci timbangan ke ESP32...');
  await kirimKonfig(port, konfig, { onLog });
  onLog('Selesai. ESP32 menyala ulang dengan pengaturan baru.');
}
