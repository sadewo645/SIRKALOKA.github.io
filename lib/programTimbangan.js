// Membuat file program ESP32 dan panduan PDF di browser admin.
// Password WiFi dan kunci timbangan hanya dipakai di browser ini untuk
// menyusun file, tidak dikirim ke server dan tidak disimpan di mana pun.
import { buatPdf } from './pdfSederhana';
import { isiPanduan } from './panduanTimbangan';

export const NAMA_FILE_PROGRAM = 'sirkaloka_timbangan.ino';
const SUMBER_PROGRAM = '/firmware/sirkaloka_timbangan.ino';

// Isi string C: hanya huruf yang bisa dicetak, tanpa baris baru.
export function teksC(s) {
  return String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

function adaKarakterKendali(s) {
  return /[\u0000-\u001f\u007f]/.test(String(s));
}

export function periksaWiFi(ssid, password) {
  const n = String(ssid || '');
  const p = String(password || '');
  if (!n.trim()) return 'Isi nama WiFi atau hotspot.';
  if (new TextEncoder().encode(n).length > 32) return 'Nama WiFi maksimal 32 karakter.';
  if (adaKarakterKendali(n) || adaKarakterKendali(p)) return 'Nama atau password WiFi berisi karakter yang tidak didukung.';
  if (p.length > 0 && p.length < 8) return 'Password WiFi minimal 8 karakter (kosongkan kalau WiFi tanpa password).';
  if (p.length > 63) return 'Password WiFi maksimal 63 karakter.';
  return '';
}

export function isiTemplate(template, nilai) {
  let hasil = template;
  for (const [nama, isi] of Object.entries(nilai)) {
    hasil = hasil.split(`@@${nama}@@`).join(isi);
  }
  const sisa = hasil.match(/@@[A-Z_]+@@/);
  if (sisa) throw new Error(`Template program belum lengkap (${sisa[0]}).`);
  return hasil;
}

export async function buatProgram({ ssid, password, kunci, kode, nama, server }) {
  const salah = periksaWiFi(ssid, password);
  if (salah) throw new Error(salah);
  if (!String(kunci || '').startsWith('SKT1.')) throw new Error('Kunci timbangan tidak valid.');
  const res = await fetch(SUMBER_PROGRAM, { cache: 'no-store' });
  if (!res.ok) throw new Error('Gagal mengambil template program dari web.');
  const template = await res.text();
  const namaAman = String(nama || kode).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\*\//g, '* /');
  return isiTemplate(template, {
    WIFI_SSID: teksC(ssid),
    WIFI_PASS: teksC(password),
    SERVER: teksC(server.replace(/\/+$/, '')),
    KUNCI_TIMBANGAN: teksC(kunci),
    NAMA_TIMBANGAN: teksC(namaAman),
    KODE_TIMBANGAN: teksC(kode),
    // Program dari kode sumber tidak diperbarui otomatis lewat WiFi.
    VERSI_FIRMWARE: `sumber-${new Date().toISOString().slice(0, 10)}`,
  });
}

export function unduhFile(namaFile, isi, mime) {
  const blob = isi instanceof Blob ? isi : new Blob([isi], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = namaFile;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export function buatPanduanPdf({ nama, kode, server }) {
  return buatPdf(isiPanduan({ nama, kode, server }));
}

export function namaFilePanduan(kode) {
  return `Panduan_Timbangan_Sirkaloka_${String(kode || '').replace(/[^A-Za-z0-9-]/g, '')}.pdf`;
}
