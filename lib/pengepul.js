// Fitur pengepul, kode QR anggota, dan timbangan portabel (hotspot HP pengepul).
// Semua data tetap di Google Sheet milik admin. Pengepul dan timbangan hanya
// bisa menulis lewat endpoint server, tidak pernah mendapat ID atau akses Sheet.
import crypto from 'crypto';

export const TAB_PENGEPUL = 'Data_Pengepul';
export const TAB_TIMBANGAN = 'Perangkat_Timbangan';
export const TAB_SIDIK_JARI = 'Sidik_Jari_Pengepul';

// Sesi timbang yang tidak diselesaikan dianggap kedaluwarsa setelah 15 menit.
export const BATAS_SESI_MENIT = 15;
export const BERAT_MAKS_KG = 500;

// Huruf tanpa 0/O, 1/I/L supaya kode mudah dibaca dan diketik manual.
const ALFABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';

export function buatKode(prefix, panjang = 6, sudahAda = new Set()) {
  for (let percobaan = 0; percobaan < 50; percobaan++) {
    const bytes = crypto.randomBytes(panjang);
    let s = '';
    for (const b of bytes) s += ALFABET[b % ALFABET.length];
    const kode = `${prefix}-${s}`;
    if (!sudahAda.has(kode)) return kode;
  }
  throw new Error('Gagal membuat kode unik.');
}

// Kode dari scan QR atau ketikan: "s-7k2m 9q" -> "S-7K2M9Q".
export function rapikanKode(input) {
  let s = String(input || '').trim().toUpperCase().replace(/\s+/g, '');
  if (/^[A-Z][A-Z0-9]{4,12}$/.test(s)) s = `${s[0]}-${s.slice(1)}`;
  return /^[A-Z]-[A-Z0-9]{4,12}$/.test(s) ? s : '';
}

// ---------------------------------------------------------------------------
// Waktu WIB (Asia/Jakarta), format "YYYY-MM-DD HH:mm:ss"
// ---------------------------------------------------------------------------
export function waktuWIB(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const p = Object.fromEntries(parts.map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}:${p.second}`;
}

export function parseWIB(str) {
  const m = String(str || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/);
  if (!m) return null;
  const [, y, mo, d, h, mi, s] = m.map(Number);
  const ms = Date.UTC(y, mo - 1, d, h - 7, mi, s || 0);
  return isNaN(ms) ? null : new Date(ms);
}

// Waktu dari timbangan (RTC) dipakai bila masuk akal; selain itu waktu server.
export function waktuSetoran(waktuPerangkat, sekarang = new Date()) {
  const dt = parseWIB(waktuPerangkat);
  if (!dt) return waktuWIB(sekarang);
  const selisih = dt.getTime() - sekarang.getTime();
  const enamPuluhHari = 60 * 24 * 60 * 60 * 1000;
  if (selisih > 10 * 60 * 1000 || selisih < -enamPuluhHari) return waktuWIB(sekarang);
  return waktuWIB(dt);
}

// ---------------------------------------------------------------------------
// Kunci timbangan: dienkripsi AES-256-GCM dengan SECRET_KEY server.
// Isinya kredensial tenant, sehingga timbangan tetap tersambung walau cache
// server Vercel (/tmp) terhapus. Versi kunci dicek ke Sheet supaya admin bisa
// mencabut kunci lama dengan membuat kunci baru.
// ---------------------------------------------------------------------------
const KUNCI_ENKRIPSI = crypto
  .createHash('sha256')
  .update(`sirkaloka-timbangan:${process.env.SECRET_KEY || 'ecocycle_secret_key'}`)
  .digest();

export function buatKunciTimbangan({ admin_email, spreadsheet_id, refresh_token, kode, versi }) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', KUNCI_ENKRIPSI, iv);
  const json = JSON.stringify({ e: admin_email, s: spreadsheet_id, r: refresh_token, k: kode, v: versi });
  const ct = Buffer.concat([cipher.update(json, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `SKT1.${Buffer.concat([iv, tag, ct]).toString('base64url')}`;
}

export function bacaKunciTimbangan(kunci) {
  try {
    const s = String(kunci || '').trim();
    if (!s.startsWith('SKT1.')) return null;
    const buf = Buffer.from(s.slice(5), 'base64url');
    if (buf.length < 29) return null;
    const decipher = crypto.createDecipheriv('aes-256-gcm', KUNCI_ENKRIPSI, buf.subarray(0, 12));
    decipher.setAuthTag(buf.subarray(12, 28));
    const json = Buffer.concat([decipher.update(buf.subarray(28)), decipher.final()]).toString('utf8');
    const d = JSON.parse(json);
    if (!d.e || !d.s || !d.r || !d.k || !d.v) return null;
    return {
      admin_email: d.e,
      spreadsheet_id: d.s,
      refresh_token: d.r,
      kode: d.k,
      versi: d.v,
    };
  } catch (e) {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Skema Sheet tambahan (dibuat otomatis, data lama tidak diubah)
// ---------------------------------------------------------------------------
export const HEADER_PENGEPUL = ['Nama_Pengepul', 'No_HP', 'Password', 'ID_Pengepul', 'Aktif'];
export const HEADER_TIMBANGAN = [
  'Kode_Timbangan', 'Nama_Timbangan', 'Versi_Kunci', 'Aktif',
  'Sesi_ID', 'Sesi_ID_Supplier', 'Sesi_Nama_Supplier', 'Sesi_ID_Pengepul',
  'Sesi_Nama_Pengepul', 'Sesi_Mulai', 'Sesi_Status', 'Sesi_Hasil_Kg',
];
// Satu baris = satu pengepul di satu timbangan. Kolom Status sekaligus menjadi
// perintah untuk ESP32 (MENUNGGU_DAFTAR / MENUNGGU_HAPUS).
export const HEADER_SIDIK_JARI = [
  'ID_Perintah', 'ID_Pengepul', 'Nama_Pengepul', 'Kode_Timbangan', 'Slot',
  'Status', 'Diminta', 'Selesai', 'Pesan',
];
export const STATUS_JARI = {
  MENUNGGU_DAFTAR: 'MENUNGGU_DAFTAR',
  MENUNGGU_HAPUS: 'MENUNGGU_HAPUS',
  TERDAFTAR: 'TERDAFTAR',
  GAGAL: 'GAGAL',
  DIHAPUS: 'DIHAPUS',
  DIBATALKAN: 'DIBATALKAN',
};
export const SLOT_MAKS = 1000;
// Kolom tambahan di Log_Setoran (G sampai K)
export const HEADER_LOG_TAMBAHAN = ['ID_Supplier', 'Nama_Pengepul', 'ID_Pengepul', 'Sumber', 'ID_Sesi'];

const skemaSiap = new Set();

export async function pastikanSkemaPengepul(sheets, spreadsheetId) {
  if (skemaSiap.has(spreadsheetId)) return;

  const meta = await sheets.spreadsheets.get({ spreadsheetId, fields: 'sheets.properties.title' });
  const ada = new Set((meta.data.sheets || []).map((s) => s.properties.title));
  const tabBaru = [TAB_PENGEPUL, TAB_TIMBANGAN, TAB_SIDIK_JARI].filter((t) => !ada.has(t));
  if (tabBaru.length > 0) {
    await sheets.spreadsheets.batchUpdate({
      spreadsheetId,
      requestBody: { requests: tabBaru.map((title) => ({ addSheet: { properties: { title } } })) },
    });
  }

  const head = await sheets.spreadsheets.values.batchGet({
    spreadsheetId,
    ranges: [
      'Data_Supplier!D1',
      'Log_Setoran!G1:K1',
      `${TAB_PENGEPUL}!A1:E1`,
      `${TAB_TIMBANGAN}!A1:L1`,
      `${TAB_SIDIK_JARI}!A1:I1`,
    ],
  });
  const vr = head.data.valueRanges || [];
  const kosong = (i) => !(vr[i]?.values?.[0]?.[0]);

  const data = [];
  if (kosong(0)) data.push({ range: 'Data_Supplier!D1', values: [['ID_Supplier']] });
  if (kosong(1)) data.push({ range: 'Log_Setoran!G1:K1', values: [HEADER_LOG_TAMBAHAN] });
  if (kosong(2)) data.push({ range: `${TAB_PENGEPUL}!A1:E1`, values: [HEADER_PENGEPUL] });
  if (kosong(3)) data.push({ range: `${TAB_TIMBANGAN}!A1:L1`, values: [HEADER_TIMBANGAN] });
  if (kosong(4)) data.push({ range: `${TAB_SIDIK_JARI}!A1:I1`, values: [HEADER_SIDIK_JARI] });
  if (data.length > 0) {
    await sheets.spreadsheets.values.batchUpdate({
      spreadsheetId,
      requestBody: { valueInputOption: 'RAW', data },
    });
  }
  skemaSiap.add(spreadsheetId);
}

// Beri ID ke anggota lama yang belum punya (kolom D Data_Supplier kosong).
// rows = hasil Data_Supplier!A2:D
export async function isiIdSupplierKosong(sheets, spreadsheetId, rows) {
  const sudahAda = new Set(rows.map((r) => String(r?.[3] || '').trim()).filter(Boolean));
  const data = [];
  rows.forEach((r, i) => {
    if (r && r[0] && !String(r[3] || '').trim()) {
      const id = buatKode('S', 6, sudahAda);
      sudahAda.add(id);
      r[3] = id;
      data.push({ range: `Data_Supplier!D${i + 2}`, values: [[id]] });
    }
  });
  if (data.length > 0) {
    await sheets.spreadsheets.values.batchUpdate({
      spreadsheetId,
      requestBody: { valueInputOption: 'RAW', data },
    });
  }
  return rows;
}

// Baris Perangkat_Timbangan (A2:L) -> objek
export function bacaBarisTimbangan(r = [], indeks = 0) {
  const t = (i) => String(r[i] ?? '').trim();
  const mulai = t(9);
  let status = t(10) || 'KOSONG';
  if (status === 'MENUNGGU') {
    const dt = parseWIB(mulai);
    if (!dt || Date.now() - dt.getTime() > BATAS_SESI_MENIT * 60 * 1000) status = 'KEDALUWARSA';
  }
  return {
    baris: indeks + 2,
    kode: t(0),
    nama: t(1) || t(0),
    versi: t(2),
    aktif: t(3).toUpperCase() !== 'TIDAK',
    sesi: {
      id: t(4),
      id_supplier: t(5),
      nama_supplier: t(6),
      id_pengepul: t(7),
      nama_pengepul: t(8),
      mulai,
      status,
      hasil_kg: t(11),
    },
  };
}

export function rangeSesi(baris) {
  return `${TAB_TIMBANGAN}!E${baris}:L${baris}`;
}

// ---------------------------------------------------------------------------
// Sidik jari pengepul per timbangan
// ---------------------------------------------------------------------------
// Baris Sidik_Jari_Pengepul (A2:I) -> objek
export function bacaBarisSidikJari(r = [], indeks = 0) {
  const t = (i) => String(r[i] ?? '').trim();
  const slot = parseInt(t(4), 10);
  return {
    baris: indeks + 2,
    id_perintah: t(0),
    id_pengepul: t(1),
    nama_pengepul: t(2),
    kode_timbangan: t(3),
    slot: Number.isFinite(slot) && slot > 0 ? slot : 0,
    status: t(5) || STATUS_JARI.MENUNGGU_DAFTAR,
    diminta: t(6),
    selesai: t(7),
    pesan: t(8),
  };
}

export function barisSidikJariKeNilai(j) {
  return [
    j.id_perintah,
    j.id_pengepul,
    j.nama_pengepul,
    j.kode_timbangan,
    j.slot > 0 ? j.slot : '',
    j.status,
    j.diminta || '',
    j.selesai || '',
    j.pesan || '',
  ];
}

export function rangeSidikJari(baris) {
  return `${TAB_SIDIK_JARI}!A${baris}:I${baris}`;
}

// Perintah tertua yang menunggu untuk satu timbangan, atau null.
export function perintahBerikutnya(daftarJari, kodeTimbangan) {
  const j = daftarJari.find(
    (x) =>
      x.kode_timbangan === kodeTimbangan &&
      (x.status === STATUS_JARI.MENUNGGU_DAFTAR || x.status === STATUS_JARI.MENUNGGU_HAPUS)
  );
  if (!j) return null;
  return {
    id_perintah: j.id_perintah,
    jenis: j.status === STATUS_JARI.MENUNGGU_HAPUS ? 'HAPUS' : 'DAFTAR',
    id_pengepul: j.id_pengepul,
    nama_pengepul: j.nama_pengepul,
    slot: j.slot,
  };
}
