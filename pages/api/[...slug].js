import { google } from 'googleapis';
import {
  getOAuth2Client,
  loadCentralDb,
  saveCentralDb,
  setSessionCookie,
  clearSessionCookie,
  getSession,
  hashPassword,
  verifyPassword,
  safeFloat,
  getSheetsClientForTenant,
  ensureRequiredTabs,
  initializeTenantSpreadsheet,
  SCOPES,
} from '../../lib/google';

const NAMA_BULAN_ID = [
  '', 'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember',
];
const NAMA_BULAN_SINGKAT = [
  '', 'Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun',
  'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des',
];

import {
  TAB_PENGEPUL,
  TAB_TIMBANGAN,
  BERAT_MAKS_KG,
  buatKode,
  rapikanKode,
  waktuWIB,
  waktuSetoran,
  buatKunciTimbangan,
  bacaKunciTimbangan,
  pastikanSkemaPengepul,
  isiIdSupplierKosong,
  bacaBarisTimbangan,
  rangeSesi,
  TAB_SIDIK_JARI,
  STATUS_JARI,
  SLOT_MAKS,
  bacaBarisSidikJari,
  barisSidikJariKeNilai,
  rangeSidikJari,
  perintahBerikutnya,
} from '../../lib/pengepul';

function parseDateFlexible(dateStr) {
  if (!dateStr) return null;
  const part = String(dateStr).trim().split(' ')[0];
  if (/^\d{4}-\d{2}-\d{2}$/.test(part)) {
    const [y, m, d] = part.split('-').map(Number);
    return new Date(y, m - 1, d);
  }
  if (/^\d{1,2}\/\d{1,2}\/\d{4}$/.test(part)) {
    const [d, m, y] = part.split('/').map(Number);
    return new Date(y, m - 1, d);
  }
  const parsed = new Date(dateStr);
  return isNaN(parsed.getTime()) ? null : parsed;
}

function formatNow() {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
}

async function bacaDaftarSupplier(sheets, spreadsheetId) {
  const r = await sheets.spreadsheets.values.get({
    spreadsheetId,
    range: 'Data_Supplier!A2:D',
    valueRenderOption: 'UNFORMATTED_VALUE',
  });
  return (r.data.values || [])
    .filter((x) => x && x[0])
    .map((x) => ({
      nama: String(x[0]).trim(),
      no_hp: x[1] ? String(x[1]).trim() : '-',
      id: String(x[3] || '').trim(),
    }));
}

async function bacaDaftarTimbangan(sheets, spreadsheetId) {
  const r = await sheets.spreadsheets.values.get({
    spreadsheetId,
    range: `${TAB_TIMBANGAN}!A2:L`,
    valueRenderOption: 'UNFORMATTED_VALUE',
  });
  return (r.data.values || [])
    .map((row, i) => bacaBarisTimbangan(row, i))
    .filter((t) => t.kode);
}

async function bacaDaftarSidikJari(sheets, spreadsheetId) {
  const r = await sheets.spreadsheets.values.get({
    spreadsheetId,
    range: `${TAB_SIDIK_JARI}!A2:I`,
    valueRenderOption: 'UNFORMATTED_VALUE',
  });
  return (r.data.values || [])
    .map((row, i) => bacaBarisSidikJari(row, i))
    .filter((j) => j.id_perintah && j.id_pengepul && j.kode_timbangan);
}

async function simpanBarisSidikJari(sheets, spreadsheetId, daftarJari) {
  if (daftarJari.length === 0) return;
  await sheets.spreadsheets.values.batchUpdate({
    spreadsheetId,
    requestBody: {
      valueInputOption: 'RAW',
      data: daftarJari.map((j) => ({ range: rangeSidikJari(j.baris), values: [barisSidikJariKeNilai(j)] })),
    },
  });
}

// Membuat (atau mengulang) perintah daftar sidik jari untuk satu pengepul
// di beberapa timbangan. Baris yang sudah ada untuk pasangan pengepul dan
// timbangan yang sama dipakai lagi, supaya daftar ulang memakai slot lama.
async function mintaDaftarSidikJari(sheets, spreadsheetId, pengepul, daftarKode, { lewatiTerdaftar = false } = {}) {
  const semua = await bacaDaftarSidikJari(sheets, spreadsheetId);
  const sudahAda = new Set(semua.map((j) => j.id_perintah));
  const sekarang = waktuWIB();
  const diubah = [];
  const baru = [];
  const hasil = [];

  for (const kode of daftarKode) {
    const lama = semua.find((j) => j.id_pengepul === pengepul.id && j.kode_timbangan === kode);
    const idPerintah = buatKode('F', 8, sudahAda);
    sudahAda.add(idPerintah);
    if (lama && lama.status === STATUS_JARI.MENUNGGU_DAFTAR) {
      hasil.push({ kode, status: 'sudah_menunggu' });
      continue;
    }
    if (lewatiTerdaftar && lama && (lama.status === STATUS_JARI.TERDAFTAR || lama.status === STATUS_JARI.MENUNGGU_HAPUS)) {
      hasil.push({ kode, status: 'sudah_terdaftar' });
      continue;
    }
    if (lama) {
      const masihTerpasang = lama.status === STATUS_JARI.TERDAFTAR || lama.status === STATUS_JARI.MENUNGGU_HAPUS;
      diubah.push({
        ...lama,
        id_perintah: idPerintah,
        nama_pengepul: pengepul.nama,
        slot: masihTerpasang ? lama.slot : 0,
        status: STATUS_JARI.MENUNGGU_DAFTAR,
        diminta: sekarang,
        selesai: '',
        pesan: masihTerpasang ? 'Daftar ulang' : '',
      });
    } else {
      baru.push(
        barisSidikJariKeNilai({
          id_perintah: idPerintah,
          id_pengepul: pengepul.id,
          nama_pengepul: pengepul.nama,
          kode_timbangan: kode,
          slot: 0,
          status: STATUS_JARI.MENUNGGU_DAFTAR,
          diminta: sekarang,
        })
      );
    }
    hasil.push({ kode, status: 'menunggu', id_perintah: idPerintah });
  }

  await simpanBarisSidikJari(sheets, spreadsheetId, diubah);
  if (baru.length > 0) {
    await sheets.spreadsheets.values.append({
      spreadsheetId,
      range: `${TAB_SIDIK_JARI}!A:I`,
      valueInputOption: 'RAW',
      requestBody: { values: baru },
    });
  }
  return hasil;
}

// Pilihan timbangan dari web admin: satu kode, 'SEMUA', atau kosong.
function pilihTimbangan(daftarTimbangan, pilihan) {
  const aktif = daftarTimbangan.filter((t) => t.aktif);
  const p = String(pilihan || '').trim().toUpperCase();
  if (!p || p === 'NANTI') return { kode: [] };
  if (p === 'SEMUA') {
    if (aktif.length === 0) return { error: 'Belum ada timbangan aktif. Daftarkan timbangan di menu IoT dulu.' };
    return { kode: aktif.map((t) => t.kode) };
  }
  const t = aktif.find((x) => x.kode === rapikanKode(p));
  if (!t) return { error: 'Timbangan tidak ditemukan atau tidak aktif.' };
  return { kode: [t.kode] };
}

// Timbangan mengirim kuncinya di header X-Kunci-Timbangan.
async function autentikasiTimbangan(req) {
  const kunci = req.headers['x-kunci-timbangan'] || req.body?.kunci;
  const info = bacaKunciTimbangan(kunci);
  if (!info) return { error: [401, 'Kunci timbangan tidak valid.'] };
  const { sheets, spreadsheetId } = await getSheetsClientForTenant(info);
  await pastikanSkemaPengepul(sheets, spreadsheetId);
  // Satu permintaan baca untuk data timbangan dan perintah sidik jari,
  // supaya cek tiap 3 detik tetap hemat kuota Google Sheets.
  const batch = await sheets.spreadsheets.values.batchGet({
    spreadsheetId,
    ranges: [`${TAB_TIMBANGAN}!A2:L`, `${TAB_SIDIK_JARI}!A2:I`],
    valueRenderOption: 'UNFORMATTED_VALUE',
  });
  const vr = batch.data.valueRanges || [];
  const daftar = (vr[0]?.values || []).map((row, i) => bacaBarisTimbangan(row, i)).filter((t) => t.kode);
  const timbangan = daftar.find((t) => t.kode === info.kode);
  if (!timbangan) return { error: [403, 'Timbangan tidak terdaftar.'] };
  if (!timbangan.aktif || timbangan.versi !== info.versi) {
    return { error: [403, 'Kunci timbangan sudah diganti atau timbangan dinonaktifkan.'] };
  }
  const sidikJari = (vr[1]?.values || [])
    .map((row, i) => bacaBarisSidikJari(row, i))
    .filter((j) => j.id_perintah && j.kode_timbangan === timbangan.kode);
  return { info, sheets, spreadsheetId, timbangan, sidikJari };
}

export default async function handler(req, res) {
  const { slug } = req.query;
  const routePath = Array.isArray(slug) ? slug.join('/') : slug;

  try {
    // =================================================================
    // 1. GOOGLE OAUTH2 LOGIN & REGISTER
    // =================================================================
    if (routePath.startsWith('auth/google')) {
      const oauth2Client = getOAuth2Client();
      const url = oauth2Client.generateAuthUrl({
        access_type: 'offline',
        prompt: 'consent',
        include_granted_scopes: true,
        scope: SCOPES,
      });
      return res.redirect(url);
    }

    // =================================================================
    // 2. OAUTH2 CALLBACK DARI GOOGLE
    // =================================================================
    if (routePath === 'oauth2callback') {
      const { code } = req.query;
      if (!code) return res.status(400).send('Kode OAuth tidak ditemukan.');

      const oauth2Client = getOAuth2Client();
      const { tokens } = await oauth2Client.getToken(code);
      oauth2Client.setCredentials(tokens);

      const oauth2 = google.oauth2({ version: 'v2', auth: oauth2Client });
      const userInfo = await oauth2.userinfo.get();
      const adminEmail = (userInfo.data.email || '').toLowerCase();
      const adminName = userInfo.data.name || adminEmail.split('@')[0];

      const db = loadCentralDb();
      const existing = db[adminEmail] || {};

      const refreshToken = tokens.refresh_token || existing.refresh_token;
      const spreadsheetId = await initializeTenantSpreadsheet(oauth2Client, adminName);

      const tenantData = {
        admin_email: adminEmail,
        admin_name: adminName,
        spreadsheet_id: spreadsheetId,
        refresh_token: refreshToken,
        access_token: tokens.access_token,
      };

      db[adminEmail] = tenantData;
      saveCentralDb(db);

      setSessionCookie(res, {
        role: 'admin',
        ...tenantData,
      });

      return res.redirect('/admin');
    }

    // =================================================================
    // 3. LOGOUT
    // =================================================================
    if (routePath === 'logout') {
      clearSessionCookie(res);
      return res.redirect('/');
    }

    // =================================================================
    // 4. LOGIN SUPPLIER (WARGA)
    // =================================================================
    if (routePath === 'login/supplier' && req.method === 'POST') {
      const { admin_email, supplier_name, password } = req.body || {};
      const emailKey = (admin_email || '').trim().toLowerCase();
      const supName = (supplier_name || '').trim();
      const pass = (password || '').trim();

      if (!emailKey || !supName || !pass) {
        return res.status(400).json({ status: 'error', message: 'Semua kolom wajib diisi.' });
      }

      const db = loadCentralDb();
      const tenant = db[emailKey];
      if (!tenant) {
        return res.status(404).json({
          status: 'error',
          message: 'Email Admin belum terdaftar atau sesi server perlu disinkronkan oleh Admin.',
        });
      }

      const { sheets, spreadsheetId } = await getSheetsClientForTenant(tenant);
      const supRes = await sheets.spreadsheets.values.get({
        spreadsheetId,
        range: 'Data_Supplier!A2:C',
        valueRenderOption: 'UNFORMATTED_VALUE',
      });

      const rows = supRes.data.values || [];

      for (const row of rows) {
        if (row.length >= 3) {
          const rName = String(row[0]).trim();
          const rHp = String(row[1]).trim();
          const rPass = String(row[2]).trim();

          if (rName.toLowerCase() === supName.toLowerCase()) {
            const isValid = verifyPassword(pass, rPass);
            if (isValid) {
              setSessionCookie(res, {
                role: 'supplier',
                admin_email: emailKey,
                admin_name: tenant.admin_name,
                spreadsheet_id: tenant.spreadsheet_id,
                refresh_token: tenant.refresh_token,
                access_token: tenant.access_token,
                supplier_name: rName,
                supplier_hp: rHp,
              });
              return res.json({ status: 'success', redirect: '/supplier' });
            } else {
              return res.status(401).json({ status: 'error', message: 'Password salah.' });
            }
          }
        }
      }

      return res.status(404).json({ status: 'error', message: 'Nama Supplier tidak ditemukan.' });
    }

    // =================================================================
    // 4b. LOGIN PENGEPUL
    // =================================================================
    if (routePath === 'login/pengepul' && req.method === 'POST') {
      const { admin_email, nama, password } = req.body || {};
      const emailKey = (admin_email || '').trim().toLowerCase();
      const namaPgl = (nama || '').trim();
      const pass = (password || '').trim();

      if (!emailKey || !namaPgl || !pass) {
        return res.status(400).json({ status: 'error', message: 'Semua kolom wajib diisi.' });
      }

      const db = loadCentralDb();
      const tenant = db[emailKey];
      if (!tenant) {
        return res.status(404).json({
          status: 'error',
          message: 'Email Admin belum terdaftar atau sesi server perlu disinkronkan oleh Admin.',
        });
      }

      const { sheets, spreadsheetId } = await getSheetsClientForTenant(tenant);
      let rows = [];
      try {
        const pglRes = await sheets.spreadsheets.values.get({
          spreadsheetId,
          range: `${TAB_PENGEPUL}!A2:E`,
          valueRenderOption: 'UNFORMATTED_VALUE',
        });
        rows = pglRes.data.values || [];
      } catch (e) {
        return res.status(404).json({ status: 'error', message: 'Belum ada pengepul yang didaftarkan Admin.' });
      }

      const row = rows.find((r) => r && String(r[0] || '').trim().toLowerCase() === namaPgl.toLowerCase());
      if (!row) {
        return res.status(404).json({ status: 'error', message: 'Nama Pengepul tidak ditemukan.' });
      }
      if (String(row[4] || '').trim().toUpperCase() === 'TIDAK') {
        return res.status(403).json({ status: 'error', message: 'Akun pengepul ini dinonaktifkan Admin.' });
      }
      if (!verifyPassword(pass, String(row[2] || '').trim())) {
        return res.status(401).json({ status: 'error', message: 'Password salah.' });
      }

      setSessionCookie(res, {
        role: 'pengepul',
        admin_email: emailKey,
        admin_name: tenant.admin_name,
        spreadsheet_id: tenant.spreadsheet_id,
        refresh_token: tenant.refresh_token,
        access_token: tenant.access_token,
        pengepul_name: String(row[0]).trim(),
        pengepul_id: String(row[3] || '').trim(),
      });
      return res.json({ status: 'success', redirect: '/pengepul' });
    }

    // =================================================================
    // 4c. ENDPOINT TIMBANGAN PORTABEL (ESP32 lewat hotspot HP pengepul)
    // =================================================================
    // GET  /api/timbangan/sesi     -> sesi timbang yang dibuka pengepul (hasil scan QR)
    // POST /api/timbangan/setoran  -> kirim hasil timbang (satu atau banyak dari microSD)
    if (routePath === 'timbangan/sesi' && req.method === 'GET') {
      const auth = await autentikasiTimbangan(req);
      if (auth.error) return res.status(auth.error[0]).json({ status: 'error', message: auth.error[1] });
      const s = auth.timbangan.sesi;
      return res.json({
        status: 'success',
        waktu_server: waktuWIB(),
        kode_timbangan: auth.timbangan.kode,
        nama_timbangan: auth.timbangan.nama,
        // Perintah sidik jari dari web admin (daftar atau hapus), atau null.
        perintah: perintahBerikutnya(auth.sidikJari, auth.timbangan.kode),
        sesi:
          s.status === 'MENUNGGU'
            ? {
                id_sesi: s.id,
                id_supplier: s.id_supplier,
                nama_supplier: s.nama_supplier,
                id_pengepul: s.id_pengepul,
                nama_pengepul: s.nama_pengepul,
                mulai: s.mulai,
              }
            : null,
      });
    }

    if (routePath === 'timbangan/setoran' && req.method === 'POST') {
      const auth = await autentikasiTimbangan(req);
      if (auth.error) return res.status(auth.error[0]).json({ status: 'error', message: auth.error[1] });
      const { sheets, spreadsheetId, timbangan } = auth;

      const body = req.body || {};
      const records = Array.isArray(body.records) ? body.records : [body];
      if (records.length === 0 || records.length > 50) {
        return res.status(400).json({ status: 'error', message: 'Kirim 1 sampai 50 data per permintaan.' });
      }

      const batch = await sheets.spreadsheets.values.batchGet({
        spreadsheetId,
        ranges: ['Data_Supplier!A2:D', 'Log_Setoran!K2:K', 'Pengaturan_Sistem!A2:B', `${TAB_PENGEPUL}!A2:E`],
        valueRenderOption: 'UNFORMATTED_VALUE',
      });
      const vr = batch.data.valueRanges || [];
      const namaSupplier = {};
      for (const r of vr[0]?.values || []) {
        if (r && r[0] && r[3]) namaSupplier[String(r[3]).trim()] = String(r[0]).trim();
      }
      const sesiTercatat = new Set((vr[1]?.values || []).map((r) => String(r?.[0] || '').trim()).filter(Boolean));
      let hargaPerKg = 1000;
      for (const r of vr[2]?.values || []) {
        if (r && r[0] === 'Harga_Per_Kg') hargaPerKg = safeFloat(r[1], 1000);
      }
      const namaPengepul = {};
      for (const r of vr[3]?.values || []) {
        if (r && r[0] && r[3]) namaPengepul[String(r[3]).trim()] = String(r[0]).trim();
      }

      const sesiAktif = timbangan.sesi.status === 'MENUNGGU' ? timbangan.sesi : null;
      const diterima = [];
      const duplikat = [];
      const ditolak = [];
      const barisBaru = [];
      let hasilSesiAktif = null;

      for (const rec of records) {
        const idSesi = rapikanKode(rec?.id_sesi);
        if (!idSesi || !idSesi.startsWith('W-')) {
          ditolak.push({ id_sesi: rec?.id_sesi || '', alasan: 'id_sesi tidak valid' });
          continue;
        }
        if (sesiTercatat.has(idSesi)) {
          duplikat.push(idSesi);
          continue;
        }
        const idSup = rapikanKode(rec?.id_supplier);
        const namaSup = namaSupplier[idSup];
        if (!namaSup) {
          ditolak.push({ id_sesi: idSesi, alasan: 'ID supplier tidak dikenal' });
          continue;
        }
        const berat = Number(safeFloat(rec?.berat_kg, -1).toFixed(2));
        if (!(berat > 0 && berat <= BERAT_MAKS_KG)) {
          ditolak.push({ id_sesi: idSesi, alasan: `berat harus di atas 0 dan maksimal ${BERAT_MAKS_KG} kg` });
          continue;
        }

        let idPgl = rapikanKode(rec?.id_pengepul);
        let namaPgl = namaPengepul[idPgl] || '';
        if (sesiAktif && sesiAktif.id === idSesi) {
          if (sesiAktif.id_supplier !== idSup) {
            ditolak.push({ id_sesi: idSesi, alasan: 'ID supplier tidak sama dengan hasil scan' });
            continue;
          }
          idPgl = sesiAktif.id_pengepul;
          namaPgl = sesiAktif.nama_pengepul;
          hasilSesiAktif = berat;
        }

        barisBaru.push([
          waktuSetoran(rec?.waktu),
          namaSup,
          berat,
          Math.round(berat * hargaPerKg),
          'Pending',
          berat,
          idSup,
          namaPgl,
          idPgl,
          `Timbangan ${timbangan.kode}`,
          idSesi,
        ]);
        sesiTercatat.add(idSesi);
        diterima.push(idSesi);
      }

      if (barisBaru.length > 0) {
        await sheets.spreadsheets.values.append({
          spreadsheetId,
          range: 'Log_Setoran!A:K',
          valueInputOption: 'RAW',
          requestBody: { values: barisBaru },
        });
      }

      if (hasilSesiAktif !== null) {
        const s = sesiAktif;
        await sheets.spreadsheets.values.update({
          spreadsheetId,
          range: rangeSesi(timbangan.baris),
          valueInputOption: 'RAW',
          requestBody: {
            values: [[s.id, s.id_supplier, s.nama_supplier, s.id_pengepul, s.nama_pengepul, s.mulai, 'SELESAI', hasilSesiAktif.toFixed(2)]],
          },
        });
      }

      return res.json({ status: 'success', diterima, duplikat, ditolak });
    }

    // GET  /api/timbangan/sidik-jari -> daftar jari yang terdaftar di timbangan ini (untuk sinkron)
    // POST /api/timbangan/sidik-jari -> hasil perintah daftar/hapus jari dari ESP32
    if (routePath === 'timbangan/sidik-jari' && req.method === 'GET') {
      const auth = await autentikasiTimbangan(req);
      if (auth.error) return res.status(auth.error[0]).json({ status: 'error', message: auth.error[1] });
      const jari = auth.sidikJari
        .filter((j) => j.slot > 0 && (j.status === STATUS_JARI.TERDAFTAR || j.status === STATUS_JARI.MENUNGGU_HAPUS ||
          (j.status === STATUS_JARI.MENUNGGU_DAFTAR && j.pesan === 'Daftar ulang')))
        .map((j) => ({ slot: j.slot, id_pengepul: j.id_pengepul, nama_pengepul: j.nama_pengepul }));
      return res.json({ status: 'success', kode_timbangan: auth.timbangan.kode, jari });
    }

    if (routePath === 'timbangan/sidik-jari' && req.method === 'POST') {
      const auth = await autentikasiTimbangan(req);
      if (auth.error) return res.status(auth.error[0]).json({ status: 'error', message: auth.error[1] });
      const { sheets, spreadsheetId, timbangan, sidikJari } = auth;
      const body = req.body || {};
      const idPerintah = rapikanKode(body.id_perintah);
      const j = sidikJari.find((x) => x.id_perintah === idPerintah);
      if (!j) return res.status(404).json({ status: 'error', message: 'Perintah tidak ditemukan untuk timbangan ini.' });

      const menunggu = j.status === STATUS_JARI.MENUNGGU_DAFTAR || j.status === STATUS_JARI.MENUNGGU_HAPUS;
      if (!menunggu) {
        // Kiriman ulang dari ESP32 (misalnya jawaban pertama tidak sampai).
        return res.json({ status: 'success', sudah_diproses: true, status_jari: j.status, slot: j.slot });
      }

      const berhasil = body.berhasil === true || body.berhasil === 'true' || body.berhasil === 1;
      const pesan = String(body.pesan || '').slice(0, 120);
      const sekarang = waktuWIB();
      const diubah = [];

      if (j.status === STATUS_JARI.MENUNGGU_HAPUS) {
        if (berhasil) {
          diubah.push({ ...j, status: STATUS_JARI.DIHAPUS, selesai: sekarang, pesan: '' });
        } else {
          diubah.push({ ...j, status: STATUS_JARI.TERDAFTAR, selesai: sekarang, pesan: `Gagal menghapus: ${pesan || 'tanpa keterangan'}` });
        }
      } else if (berhasil) {
        const slot = parseInt(body.slot, 10);
        if (!(slot >= 1 && slot <= SLOT_MAKS)) {
          return res.status(400).json({ status: 'error', message: `Slot harus 1 sampai ${SLOT_MAKS}.` });
        }
        diubah.push({ ...j, slot, status: STATUS_JARI.TERDAFTAR, selesai: sekarang, pesan: '' });
        // Slot yang sama di timbangan ini tidak lagi milik pengepul lain.
        for (const lain of sidikJari) {
          if (lain.id_perintah !== j.id_perintah && lain.slot === slot &&
            (lain.status === STATUS_JARI.TERDAFTAR || lain.status === STATUS_JARI.MENUNGGU_HAPUS)) {
            diubah.push({ ...lain, status: STATUS_JARI.DIHAPUS, selesai: sekarang, pesan: `Slot ${slot} dipakai ${j.nama_pengepul}` });
          }
        }
      } else {
        const adaSlotLama = j.slot > 0 && j.pesan === 'Daftar ulang';
        diubah.push({
          ...j,
          // Gagal daftar ulang: jari lama di sensor masih ada dan tetap dipakai.
          status: adaSlotLama ? STATUS_JARI.TERDAFTAR : STATUS_JARI.GAGAL,
          slot: adaSlotLama ? j.slot : 0,
          selesai: sekarang,
          pesan: `${adaSlotLama ? 'Daftar ulang gagal: ' : ''}${pesan || 'Gagal tanpa keterangan'}`,
        });
      }

      await simpanBarisSidikJari(sheets, spreadsheetId, diubah);
      return res.json({ status: 'success', status_jari: diubah[0].status, slot: diubah[0].slot, kode_timbangan: timbangan.kode });
    }

    // =================================================================
    // 5. WEBHOOK / ENDPOINT KHUSUS PERANGKAT IoT (ESP32)
    // =================================================================
    if (routePath === 'iot/esp32') {
      // ESP32 dapat mengirim data sensor via POST atau membaca status pompa via GET
      const adminEmail = String(req.query.admin_email || req.body?.admin_email || '').toLowerCase();
      const db = loadCentralDb();
      const tenant = db[adminEmail] || Object.values(db)[0];

      if (!tenant) {
        return res.status(404).json({ status: 'error', message: 'Tenant aktif tidak ditemukan.' });
      }

      const { sheets, spreadsheetId } = await getSheetsClientForTenant(tenant);
      await ensureRequiredTabs(sheets, spreadsheetId);

      if (req.method === 'POST') {
        const {
          berat_kg,
          suhu_maggot,
          kelembaban_maggot,
          suhu_kebun,
          kelembaban_tanah,
        } = req.body || {};

        const iotGet = await sheets.spreadsheets.values.get({
          spreadsheetId,
          range: 'IoT_Monitoring!A2:B14',
          valueRenderOption: 'UNFORMATTED_VALUE',
        });

        const map = {};
        for (const r of iotGet.data.values || []) {
          if (r[0]) map[String(r[0]).trim()] = r[1];
        }

        if (berat_kg !== undefined) map['Berat_LoadCell_Kg'] = safeFloat(berat_kg, 0);
        if (suhu_maggot !== undefined) map['Suhu_Maggot_C'] = safeFloat(suhu_maggot, 29);
        if (kelembaban_maggot !== undefined) map['Kelembaban_Maggot_Persen'] = safeFloat(kelembaban_maggot, 68);
        if (suhu_kebun !== undefined) map['Suhu_Kebun_C'] = safeFloat(suhu_kebun, 28);
        if (kelembaban_tanah !== undefined) map['Kelembaban_Tanah_Persen'] = safeFloat(kelembaban_tanah, 45);

        // Logika Auto Pompa Air jika Mode_Pompa == AUTO
        const modePompa = String(map['Mode_Pompa'] || 'AUTO').toUpperCase();
        const batasKering = safeFloat(map['Batas_Kering_Tanah_Persen'], 40);
        const tanahSekarang = safeFloat(map['Kelembaban_Tanah_Persen'], 45);

        if (modePompa === 'AUTO') {
          map['Status_Pompa'] = tanahSekarang < batasKering ? 'ON' : 'OFF';
        }
        map['Terakhir_Update'] = formatNow();

        const orderedKeys = [
          'Nama_Sistem', 'Status_Koneksi', 'IoT_Spreadsheet_ID',
          'Berat_LoadCell_Kg', 'Status_Timbangan', 'Suhu_Maggot_C',
          'Kelembaban_Maggot_Persen', 'Suhu_Kebun_C', 'Kelembaban_Tanah_Persen',
          'Mode_Pompa', 'Status_Pompa', 'Batas_Kering_Tanah_Persen', 'Terakhir_Update',
        ];

        const valuesToWrite = orderedKeys.map((k) => [k, map[k] ?? '']);
        await sheets.spreadsheets.values.update({
          spreadsheetId,
          range: 'IoT_Monitoring!A2:B14',
          valueInputOption: 'RAW',
          requestBody: { values: valuesToWrite },
        });

        return res.json({
          status: 'success',
          mode_pompa: map['Mode_Pompa'],
          status_pompa: map['Status_Pompa'],
          status_timbangan: map['Status_Timbangan'],
        });
      }

      // Jika GET dari ESP32
      const iotGet = await sheets.spreadsheets.values.get({
        spreadsheetId,
        range: 'IoT_Monitoring!A2:B14',
        valueRenderOption: 'UNFORMATTED_VALUE',
      });
      const map = {};
      for (const r of iotGet.data.values || []) {
        if (r[0]) map[String(r[0]).trim()] = r[1];
      }
      return res.json({ status: 'success', iot: map });
    }

    // =================================================================
    // VALIDASI SESI UNTUK ENDPOINT ADMIN & SUPPLIER
    // =================================================================
    const session = getSession(req);
    if (!session) {
      return res.status(401).json({ status: 'error', message: 'Sesi telah berakhir. Silakan login kembali.' });
    }

    // Setiap peran hanya boleh memanggil endpoint miliknya sendiri.
    // Pengepul dan warga tidak pernah bisa memanggil endpoint admin
    // (yang membuka ID Sheet atau mengubah angka).
    const peranEndpoint = routePath.split('/')[0];
    const peranWajib = { admin: 'admin', supplier: 'supplier', pengepul: 'pengepul' }[peranEndpoint];
    if (peranWajib && session.role !== peranWajib) {
      return res.status(403).json({ status: 'error', message: 'Akun ini tidak punya akses ke halaman tersebut.' });
    }

    // Simpan ulang ke cache lokal/tmp agar login supplier selalu terhubung
    if (session.role === 'admin') {
      const db = loadCentralDb();
      db[session.admin_email] = {
        admin_email: session.admin_email,
        admin_name: session.admin_name,
        spreadsheet_id: session.spreadsheet_id,
        refresh_token: session.refresh_token,
        access_token: session.access_token,
      };
      saveCentralDb(db);
    }

    const { sheets, spreadsheetId } = await getSheetsClientForTenant(session);

    // =================================================================
    // 6. ENDPOINT INIT DATA DASHBOARD ADMIN + GRAFIK + IoT
    // =================================================================
    if (routePath === 'admin/init-data' && req.method === 'GET') {
      await ensureRequiredTabs(sheets, spreadsheetId);
      await pastikanSkemaPengepul(sheets, spreadsheetId);

      const batchRes = await sheets.spreadsheets.values.batchGet({
        spreadsheetId,
        ranges: [
          'Pengaturan_Sistem!A2:B',
          'Data_Supplier!A2:D',
          'Log_Setoran!A2:K',
          'Log_Keuangan!A2:E',
          'IoT_Monitoring!A2:B14',
          `${TAB_PENGEPUL}!A2:E`,
          `${TAB_TIMBANGAN}!A2:L`,
          `${TAB_SIDIK_JARI}!A2:I`,
        ],
        valueRenderOption: 'UNFORMATTED_VALUE',
      });

      const valueRanges = batchRes.data.valueRanges || [];
      const sidikJari = (valueRanges[7]?.values || [])
        .map((r, i) => bacaBarisSidikJari(r, i))
        .filter((j) => j.id_perintah && j.id_pengepul && j.kode_timbangan)
        .map(({ baris, ...j }) => j);

      // 1. Harga Per Kg
      let hargaPerKg = 1000;
      for (const row of valueRanges[0]?.values || []) {
        if (row[0] === 'Harga_Per_Kg') hargaPerKg = safeFloat(row[1], 1000);
      }

      // 2. Daftar Anggota Supplier (anggota lama otomatis diberi ID untuk kode QR)
      const supplierRows = await isiIdSupplierKosong(sheets, spreadsheetId, valueRanges[1]?.values || []);
      const suppliers = supplierRows
        .filter((r) => r && r[0])
        .map((r) => ({
          nama: String(r[0]).trim(),
          no_hp: r[1] ? String(r[1]).trim() : '-',
          id: String(r[3] || '').trim(),
        }));

      // 2b. Daftar Pengepul & Timbangan Portabel
      const pengepul = (valueRanges[5]?.values || [])
        .filter((r) => r && r[0])
        .map((r) => ({
          nama: String(r[0]).trim(),
          no_hp: r[1] ? String(r[1]).trim() : '-',
          id: String(r[3] || '').trim(),
          aktif: String(r[4] || '').trim().toUpperCase() !== 'TIDAK',
        }));
      const timbangan = (valueRanges[6]?.values || [])
        .map((r, i) => bacaBarisTimbangan(r, i))
        .filter((t) => t.kode)
        .map((t) => ({ kode: t.kode, nama: t.nama, aktif: t.aktif, sesi: t.sesi }));

      // 3. Log Setoran & Data Grafik (Harian, 1 Bulan, 1 Tahun)
      const now = new Date();
      const currYear = now.getFullYear();
      const prevYear = currYear - 1;
      const currMonth = now.getMonth() + 1;

      const dailyDates = [];
      const dailyLabels = [];
      const dailyLayakMap = {};
      const dailyDiterimaMap = {};

      for (let i = 6; i >= 0; i--) {
        const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
        const key = `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
        dailyDates.push(key);
        dailyLabels.push(`${d.getDate()} ${NAMA_BULAN_SINGKAT[d.getMonth() + 1]}`);
        dailyLayakMap[key] = 0;
        dailyDiterimaMap[key] = 0;
      }

      const daysInMonth = new Date(currYear, currMonth, 0).getDate();
      const monthlyLabels = Array.from({ length: daysInMonth }, (_, i) => `${i + 1}`);
      const monthlyLayak = Array(daysInMonth).fill(0);
      const monthlyDiterima = Array(daysInMonth).fill(0);

      const yearlyLabels = NAMA_BULAN_SINGKAT.slice(1);
      const yearlyCurr = Array(12).fill(0);
      const yearlyPrev = Array(12).fill(0);

      let limbahDiterimaBulanIni = 0;
      let limbahLayakBulanIni = 0;
      let limbahHariIni = 0;
      const todayKey = `${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()}`;

      const rawSetoran = valueRanges[2]?.values || [];
      const allLogs = [];

      for (let i = rawSetoran.length - 1; i >= 0; i--) {
        const row = rawSetoran[i];
        if (!row || row.length < 3) continue;

        const tglStr = String(row[0] || '');
        const namaSup = String(row[1] || '-');
        const beratDiterima = safeFloat(row[2], 0);
        const bagiHasil = safeFloat(row[3], 0);
        const statusStr = String(row[4] || 'Dibayar');
        const beratLayak = row.length > 5 && row[5] !== '' ? safeFloat(row[5], beratDiterima) : beratDiterima;

        const dt = parseDateFlexible(tglStr);
        if (dt) {
          const dKey = `${dt.getFullYear()}-${dt.getMonth() + 1}-${dt.getDate()}`;
          if (dKey in dailyLayakMap) {
            dailyLayakMap[dKey] += beratLayak;
            dailyDiterimaMap[dKey] += beratDiterima;
          }
          if (dKey === todayKey) limbahHariIni += beratLayak;

          const y = dt.getFullYear();
          const m = dt.getMonth() + 1;
          if (y === currYear) {
            yearlyCurr[m - 1] += beratLayak;
            if (m === currMonth) {
              limbahDiterimaBulanIni += beratDiterima;
              limbahLayakBulanIni += beratLayak;
              const dayIdx = dt.getDate() - 1;
              if (dayIdx >= 0 && dayIdx < daysInMonth) {
                monthlyLayak[dayIdx] += beratLayak;
                monthlyDiterima[dayIdx] += beratDiterima;
              }
            }
          } else if (y === prevYear) {
            yearlyPrev[m - 1] += beratLayak;
          }
        }

        allLogs.push({
          tanggal: tglStr,
          nama_supplier: namaSup,
          berat_kg: Number(beratDiterima.toFixed(2)),
          berat_layak_kg: Number(beratLayak.toFixed(2)),
          bagi_hasil_rp: Math.round(bagiHasil),
          status: statusStr,
          id_supplier: String(row[6] || ''),
          nama_pengepul: String(row[7] || ''),
          sumber: String(row[9] || ''),
        });
      }

      const persenLayak =
        limbahDiterimaBulanIni > 0
          ? Math.min(100, Math.round((limbahLayakBulanIni / limbahDiterimaBulanIni) * 100))
          : 0;

      // 4. Log Keuangan (Sayur, Telur, Ekowisata & Bagi Hasil 80:20)
      const rawKeuangan = valueRanges[3]?.values || [];
      const pendapatanKategori = { Sayur: 0, Telur: 0, Ekowisata: 0 };
      let pendapatanBulanIni = 0;
      let pengeluaranBulanIni = 0;
      const labaPerBulan = {};
      const keuanganLogs = [];

      for (let i = rawKeuangan.length - 1; i >= 0; i--) {
        const row = rawKeuangan[i];
        if (!row || row.length < 4) continue;
        const tglK = String(row[0] || '');
        const jenis = String(row[1] || 'Pendapatan');
        const kategori = String(row[2] || 'Sayur');
        const nominal = Math.round(safeFloat(row[3], 0));
        const ket = String(row[4] || '-');

        const dtK = parseDateFlexible(tglK);
        if (dtK) {
          const ymKey = `${dtK.getFullYear()}-${dtK.getMonth() + 1}`;
          if (!labaPerBulan[ymKey]) labaPerBulan[ymKey] = { year: dtK.getFullYear(), net: 0 };

          if (jenis.toLowerCase() === 'pendapatan') {
            labaPerBulan[ymKey].net += nominal;
          } else {
            labaPerBulan[ymKey].net -= nominal;
          }

          if (dtK.getFullYear() === currYear && dtK.getMonth() + 1 === currMonth) {
            if (jenis.toLowerCase() === 'pendapatan') {
              pendapatanBulanIni += nominal;
              if (kategori in pendapatanKategori) pendapatanKategori[kategori] += nominal;
            } else {
              pengeluaranBulanIni += nominal;
            }
          }
        }

        keuanganLogs.push({
          tanggal: tglK,
          jenis,
          kategori,
          nominal_rp: nominal,
          keterangan: ket,
        });
      }

      const labaBersih = Math.max(0, pendapatanBulanIni - pengeluaranBulanIni);
      const kasCadangan20 = Math.round(labaBersih * 0.2);
      const dibagikanWarga80 = Math.round(labaBersih * 0.8);

      let totalKasCadangan = 0;
      let totalKembaliWargaTahunIni = 0;
      Object.values(labaPerBulan).forEach((item) => {
        if (item.net > 0) {
          totalKasCadangan += Math.round(item.net * 0.2);
          if (item.year === currYear) totalKembaliWargaTahunIni += Math.round(item.net * 0.8);
        }
      });

      // 5. Data IoT Monitoring
      const iotMap = {
        Nama_Sistem: 'Unit Biopond & Kebun Utama',
        Status_Koneksi: 'Aktif',
        IoT_Spreadsheet_ID: spreadsheetId,
        Berat_LoadCell_Kg: 0,
        Status_Timbangan: 'IDLE',
        Suhu_Maggot_C: 29.5,
        Kelembaban_Maggot_Persen: 68,
        Suhu_Kebun_C: 28.0,
        Kelembaban_Tanah_Persen: 45,
        Mode_Pompa: 'AUTO',
        Status_Pompa: 'OFF',
        Batas_Kering_Tanah_Persen: 40,
        Terakhir_Update: formatNow(),
      };

      for (const r of valueRanges[4]?.values || []) {
        if (r && r[0]) iotMap[String(r[0]).trim()] = r[1];
      }

      return res.json({
        status: 'success',
        admin_name: session.admin_name,
        admin_email: session.admin_email,
        spreadsheet_id: spreadsheetId,
        harga_per_kg: hargaPerKg,
        suppliers,
        pengepul,
        timbangan,
        sidik_jari: sidikJari,
        today_logs: allLogs.slice(0, 30),
        keuangan_logs: keuanganLogs.slice(0, 30),
        iot: iotMap,
        analytics: {
          curr_year: currYear,
          prev_year: prevYear,
          bulan_nama: NAMA_BULAN_ID[currMonth],
          limbah_hari_ini_kg: Number(limbahHariIni.toFixed(2)),
          limbah_layak_kg: Number(limbahLayakBulanIni.toFixed(2)),
          limbah_diterima_kg: Number(limbahDiterimaBulanIni.toFixed(2)),
          persen_layak: persenLayak,
          pendapatan_bulan_ini: pendapatanBulanIni,
          pengeluaran_bulan_ini: pengeluaranBulanIni,
          pendapatan_sayur: pendapatanKategori.Sayur,
          pendapatan_telur: pendapatanKategori.Telur,
          pendapatan_ekowisata: pendapatanKategori.Ekowisata,
          laba_bersih: labaBersih,
          kas_cadangan_20: kasCadangan20,
          dibagikan_warga_80: dibagikanWarga80,
          total_kas_cadangan: totalKasCadangan,
          total_kembali_warga_tahun_ini: totalKembaliWargaTahunIni,
          charts: {
            daily: {
              labels: dailyLabels,
              layak: dailyDates.map((k) => Number(dailyLayakMap[k].toFixed(2))),
              diterima: dailyDates.map((k) => Number(dailyDiterimaMap[k].toFixed(2))),
            },
            monthly: {
              labels: monthlyLabels,
              layak: monthlyLayak.map((x) => Number(x.toFixed(2))),
              diterima: monthlyDiterima.map((x) => Number(x.toFixed(2))),
            },
            yearly: {
              labels: yearlyLabels,
              curr_year: yearlyCurr.map((x) => Number(x.toFixed(2))),
              prev_year: yearlyPrev.map((x) => Number(x.toFixed(2))),
            },
          },
        },
      });
    }

    // =================================================================
    // 7. UPDATE HARGA PER KG
    // =================================================================
    if (routePath === 'admin/update-harga' && req.method === 'POST') {
      const val = safeFloat(req.body?.harga_per_kg, -1);
      if (val < 0) return res.status(400).json({ status: 'error', message: 'Harga tidak valid.' });

      await sheets.spreadsheets.values.update({
        spreadsheetId,
        range: 'Pengaturan_Sistem!A2:B2',
        valueInputOption: 'RAW',
        requestBody: { values: [['Harga_Per_Kg', Math.round(val)]] },
      });
      return res.json({ status: 'success', message: 'Harga per Kg berhasil disimpan.' });
    }

    // =================================================================
    // 8. TAMBAH ANGGOTA / SUPPLIER BARU
    // =================================================================
    if (routePath === 'admin/supplier' && req.method === 'POST') {
      const { nama, no_hp, password } = req.body || {};
      if (!nama || !no_hp || !password) {
        return res.status(400).json({ status: 'error', message: 'Semua kolom wajib diisi.' });
      }

      await pastikanSkemaPengepul(sheets, spreadsheetId);
      const lama = await bacaDaftarSupplier(sheets, spreadsheetId);
      const idBaru = buatKode('S', 6, new Set(lama.map((x) => x.id).filter(Boolean)));

      const hashed = hashPassword(String(password).trim());
      await sheets.spreadsheets.values.append({
        spreadsheetId,
        range: 'Data_Supplier!A:D',
        valueInputOption: 'RAW',
        requestBody: { values: [[String(nama).trim(), String(no_hp).trim(), hashed, idBaru]] },
      });
      return res.json({
        status: 'success',
        message: `Anggota ${nama} berhasil didaftarkan dengan kode ${idBaru}.`,
        id: idBaru,
      });
    }

    // =================================================================
    // 8b. TAMBAH PENGEPUL
    // =================================================================
    if (routePath === 'admin/pengepul' && req.method === 'POST') {
      const { nama, no_hp, password } = req.body || {};
      if (!nama || !no_hp || !password) {
        return res.status(400).json({ status: 'error', message: 'Semua kolom wajib diisi.' });
      }
      await pastikanSkemaPengepul(sheets, spreadsheetId);
      const lamaRes = await sheets.spreadsheets.values.get({
        spreadsheetId,
        range: `${TAB_PENGEPUL}!A2:E`,
        valueRenderOption: 'UNFORMATTED_VALUE',
      });
      const lama = lamaRes.data.values || [];
      const namaBersih = String(nama).trim();
      if (lama.some((r) => String(r?.[0] || '').trim().toLowerCase() === namaBersih.toLowerCase())) {
        return res.status(409).json({ status: 'error', message: 'Nama pengepul ini sudah terdaftar.' });
      }
      // Pilihan timbangan untuk pendaftaran sidik jari (kosong = nanti saja).
      const daftarTimbangan = await bacaDaftarTimbangan(sheets, spreadsheetId);
      const pilihan = pilihTimbangan(daftarTimbangan, req.body?.sidik_jari);
      if (pilihan.error) return res.status(400).json({ status: 'error', message: pilihan.error });

      const idBaru = buatKode('P', 6, new Set(lama.map((r) => String(r?.[3] || '').trim()).filter(Boolean)));
      await sheets.spreadsheets.values.append({
        spreadsheetId,
        range: `${TAB_PENGEPUL}!A:E`,
        valueInputOption: 'RAW',
        requestBody: {
          values: [[namaBersih, String(no_hp).trim(), hashPassword(String(password).trim()), idBaru, 'YA']],
        },
      });

      let message = `Pengepul ${namaBersih} berhasil didaftarkan.`;
      if (pilihan.kode.length > 0) {
        await mintaDaftarSidikJari(sheets, spreadsheetId, { id: idBaru, nama: namaBersih }, pilihan.kode);
        const nama = pilihan.kode.map((k) => daftarTimbangan.find((t) => t.kode === k)?.nama || k).join(', ');
        message += ` Minta ${namaBersih} menempelkan jari di ${nama} saat LCD menampilkan "Tempelkan jari".`;
      }
      return res.json({ status: 'success', message, id: idBaru, sidik_jari: pilihan.kode });
    }

    // =================================================================
    // 8c. DAFTARKAN TIMBANGAN PORTABEL / BUAT KUNCI BARU
    // =================================================================
    // Kunci hanya ditampilkan sekali. Membuat kunci baru membuat kunci lama
    // langsung tidak berlaku.
    if (
      (routePath === 'admin/timbangan' || routePath === 'admin/timbangan/kunci-baru') &&
      req.method === 'POST'
    ) {
      if (!session.refresh_token) {
        return res.status(400).json({
          status: 'error',
          message: 'Sesi Google belum lengkap. Silakan keluar lalu masuk lagi sebagai Admin.',
        });
      }
      await pastikanSkemaPengepul(sheets, spreadsheetId);
      const daftar = await bacaDaftarTimbangan(sheets, spreadsheetId);
      const versi = buatKode('V', 8);
      let kode;
      let nama;

      if (routePath === 'admin/timbangan') {
        nama = String(req.body?.nama || '').trim() || `Timbangan ${daftar.length + 1}`;
        kode = buatKode('T', 6, new Set(daftar.map((t) => t.kode)));
        await sheets.spreadsheets.values.append({
          spreadsheetId,
          range: `${TAB_TIMBANGAN}!A:D`,
          valueInputOption: 'RAW',
          requestBody: { values: [[kode, nama, versi, 'YA']] },
        });
      } else {
        const t = daftar.find((x) => x.kode === rapikanKode(req.body?.kode));
        if (!t) return res.status(404).json({ status: 'error', message: 'Timbangan tidak ditemukan.' });
        kode = t.kode;
        nama = t.nama;
        await sheets.spreadsheets.values.update({
          spreadsheetId,
          range: `${TAB_TIMBANGAN}!C${t.baris}:D${t.baris}`,
          valueInputOption: 'RAW',
          requestBody: { values: [[versi, 'YA']] },
        });
      }

      const kunci = buatKunciTimbangan({
        admin_email: session.admin_email,
        spreadsheet_id: spreadsheetId,
        refresh_token: session.refresh_token,
        kode,
        versi,
      });
      return res.json({ status: 'success', message: `Kunci untuk ${nama} siap.`, kode, nama, kunci });
    }

    // =================================================================
    // 8d. KUNCI UNTUK UNDUH ULANG PROGRAM (kunci lama tetap berlaku)
    // =================================================================
    // Dipakai saat admin mengunduh program lagi, misalnya karena WiFi diganti.
    // Versi kunci tidak berubah, jadi ESP32 yang sudah terpasang tetap jalan.
    if (routePath === 'admin/timbangan/program' && req.method === 'POST') {
      if (!session.refresh_token) {
        return res.status(400).json({
          status: 'error',
          message: 'Sesi Google belum lengkap. Silakan keluar lalu masuk lagi sebagai Admin.',
        });
      }
      const daftar = await bacaDaftarTimbangan(sheets, spreadsheetId);
      const t = daftar.find((x) => x.kode === rapikanKode(req.body?.kode));
      if (!t) return res.status(404).json({ status: 'error', message: 'Timbangan tidak ditemukan.' });
      if (!t.aktif || !t.versi) {
        return res.status(400).json({ status: 'error', message: 'Timbangan nonaktif. Buat kunci baru dulu.' });
      }
      const kunci = buatKunciTimbangan({
        admin_email: session.admin_email,
        spreadsheet_id: spreadsheetId,
        refresh_token: session.refresh_token,
        kode: t.kode,
        versi: t.versi,
      });
      return res.json({ status: 'success', kode: t.kode, nama: t.nama, kunci, kunci_lama_berlaku: true });
    }

    // =================================================================
    // 8e. SIDIK JARI PENGEPUL (daftar, hapus, batal, status)
    // =================================================================
    if (routePath === 'admin/sidik-jari' && req.method === 'GET') {
      await pastikanSkemaPengepul(sheets, spreadsheetId);
      const jari = await bacaDaftarSidikJari(sheets, spreadsheetId);
      return res.json({ status: 'success', sidik_jari: jari.map(({ baris, ...j }) => j) });
    }

    if (routePath === 'admin/sidik-jari' && req.method === 'POST') {
      await pastikanSkemaPengepul(sheets, spreadsheetId);
      const batch = await sheets.spreadsheets.values.batchGet({
        spreadsheetId,
        ranges: [`${TAB_PENGEPUL}!A2:E`, `${TAB_TIMBANGAN}!A2:L`],
        valueRenderOption: 'UNFORMATTED_VALUE',
      });
      const vr = batch.data.valueRanges || [];
      const idPgl = rapikanKode(req.body?.id_pengepul);
      const barisPgl = (vr[0]?.values || []).find((r) => String(r?.[3] || '').trim() === idPgl);
      if (!idPgl || !barisPgl) return res.status(404).json({ status: 'error', message: 'Pengepul tidak ditemukan.' });
      if (String(barisPgl[4] || '').trim().toUpperCase() === 'TIDAK') {
        return res.status(400).json({ status: 'error', message: 'Pengepul ini nonaktif.' });
      }
      const daftarTimbangan = (vr[1]?.values || []).map((r, i) => bacaBarisTimbangan(r, i)).filter((t) => t.kode);
      const pilihan = pilihTimbangan(daftarTimbangan, req.body?.kode_timbangan);
      if (pilihan.error) return res.status(400).json({ status: 'error', message: pilihan.error });
      if (pilihan.kode.length === 0) return res.status(400).json({ status: 'error', message: 'Pilih timbangan dulu.' });

      const nama = String(barisPgl[0]).trim();
      const semuaTimbangan = String(req.body?.kode_timbangan || '').trim().toUpperCase() === 'SEMUA';
      const hasil = await mintaDaftarSidikJari(sheets, spreadsheetId, { id: idPgl, nama }, pilihan.kode, {
        lewatiTerdaftar: semuaTimbangan,
      });
      const namaT = (k) => daftarTimbangan.find((t) => t.kode === k)?.nama || k;
      const menunggu = hasil.filter((h) => h.status === 'menunggu').map((h) => namaT(h.kode));
      const sudah = hasil.filter((h) => h.status === 'sudah_menunggu').map((h) => namaT(h.kode));
      const terdaftar = hasil.filter((h) => h.status === 'sudah_terdaftar').map((h) => namaT(h.kode));
      const bagian = [];
      if (menunggu.length) {
        bagian.push(`Minta ${nama} menempelkan jari di ${menunggu.join(', ')} saat LCD menampilkan "Tempelkan jari".`);
      }
      if (sudah.length) bagian.push(`${sudah.join(', ')} sudah menunggu jari ${nama}.`);
      if (terdaftar.length) bagian.push(`Di ${terdaftar.join(', ')} jari ${nama} sudah terdaftar.`);
      const message = bagian.join(' ');
      return res.json({ status: 'success', message, hasil });
    }

    if ((routePath === 'admin/sidik-jari/hapus' || routePath === 'admin/sidik-jari/batal') && req.method === 'POST') {
      await pastikanSkemaPengepul(sheets, spreadsheetId);
      const semua = await bacaDaftarSidikJari(sheets, spreadsheetId);
      const sekarang = waktuWIB();
      const diubah = [];

      if (routePath === 'admin/sidik-jari/batal') {
        const j = semua.find((x) => x.id_perintah === rapikanKode(req.body?.id_perintah));
        if (!j) return res.status(404).json({ status: 'error', message: 'Perintah tidak ditemukan.' });
        if (j.status === STATUS_JARI.MENUNGGU_DAFTAR) {
          const adaSlotLama = j.slot > 0 && j.pesan === 'Daftar ulang';
          diubah.push({
            ...j,
            status: adaSlotLama ? STATUS_JARI.TERDAFTAR : STATUS_JARI.DIBATALKAN,
            selesai: sekarang,
            pesan: adaSlotLama ? '' : 'Dibatalkan admin',
          });
        } else if (j.status === STATUS_JARI.MENUNGGU_HAPUS) {
          diubah.push({ ...j, status: STATUS_JARI.TERDAFTAR, selesai: sekarang, pesan: '' });
        } else {
          return res.status(400).json({ status: 'error', message: 'Tidak ada perintah yang menunggu.' });
        }
        await simpanBarisSidikJari(sheets, spreadsheetId, diubah);
        return res.json({ status: 'success', message: 'Perintah dibatalkan.' });
      }

      // Hapus sidik jari pengepul di satu timbangan atau di semua timbangan.
      const idPgl = rapikanKode(req.body?.id_pengepul);
      const target = String(req.body?.kode_timbangan || '').trim().toUpperCase();
      const cocok = semua.filter(
        (j) => j.id_pengepul === idPgl && (target === 'SEMUA' || j.kode_timbangan === rapikanKode(target))
      );
      for (const j of cocok) {
        if (j.status === STATUS_JARI.TERDAFTAR && j.slot > 0) {
          diubah.push({ ...j, status: STATUS_JARI.MENUNGGU_HAPUS, diminta: sekarang, selesai: '', pesan: '' });
        } else if (j.status === STATUS_JARI.MENUNGGU_DAFTAR && j.slot > 0 && j.pesan === 'Daftar ulang') {
          diubah.push({ ...j, status: STATUS_JARI.MENUNGGU_HAPUS, diminta: sekarang, selesai: '', pesan: '' });
        } else if (j.status === STATUS_JARI.MENUNGGU_DAFTAR || j.status === STATUS_JARI.GAGAL) {
          diubah.push({ ...j, status: STATUS_JARI.DIBATALKAN, selesai: sekarang, pesan: 'Dibatalkan admin' });
        }
      }
      if (diubah.length === 0) {
        return res.status(400).json({ status: 'error', message: 'Tidak ada sidik jari yang bisa dihapus.' });
      }
      await simpanBarisSidikJari(sheets, spreadsheetId, diubah);
      return res.json({
        status: 'success',
        message: 'Sidik jari akan dihapus saat timbangan tersambung ke internet.',
      });
    }

    // =================================================================
    // 9. SIMPAN SETORAN LIMBAH
    // =================================================================
    if (routePath === 'admin/setoran' && req.method === 'POST') {
      const { nama_supplier, berat_kg, berat_layak_kg, status } = req.body || {};
      const beratDiterima = safeFloat(berat_kg, 0);
      const beratLayak =
        berat_layak_kg !== '' && berat_layak_kg !== undefined
          ? safeFloat(berat_layak_kg, beratDiterima)
          : beratDiterima;

      if (!nama_supplier || beratDiterima <= 0) {
        return res.status(400).json({ status: 'error', message: 'Pilih anggota dan masukkan berat > 0 Kg.' });
      }

      const setRes = await sheets.spreadsheets.values.get({
        spreadsheetId,
        range: 'Pengaturan_Sistem!A2:B2',
        valueRenderOption: 'UNFORMATTED_VALUE',
      });
      const hargaPerKg = safeFloat(setRes.data.values?.[0]?.[1], 1000);
      const bagiHasilRp = Math.round(beratLayak * hargaPerKg);

      await sheets.spreadsheets.values.append({
        spreadsheetId,
        range: 'Log_Setoran!A:F',
        valueInputOption: 'RAW',
        requestBody: {
          values: [[formatNow(), nama_supplier, beratDiterima, bagiHasilRp, status || 'Dibayar', beratLayak]],
        },
      });

      return res.json({ status: 'success', message: 'Setoran limbah berhasil disimpan ke Google Sheet.' });
    }

    // =================================================================
    // 10. SIMPAN TRANSAKSI KEUANGAN
    // =================================================================
    if (routePath === 'admin/keuangan' && req.method === 'POST') {
      const { jenis, kategori, nominal_rp, keterangan } = req.body || {};
      const nominal = Math.round(safeFloat(nominal_rp, 0));
      if (nominal <= 0) return res.status(400).json({ status: 'error', message: 'Nominal harus > 0.' });

      await sheets.spreadsheets.values.append({
        spreadsheetId,
        range: 'Log_Keuangan!A:E',
        valueInputOption: 'RAW',
        requestBody: {
          values: [[formatNow(), jenis || 'Pendapatan', kategori || 'Sayur', nominal, keterangan || '-']],
        },
      });

      return res.json({ status: 'success', message: 'Transaksi keuangan berhasil dicatat.' });
    }

    // =================================================================
    // 11. PENGATURAN & KONTROL SISTEM IoT (POMPA, TIMBANGAN, SETTING)
    // =================================================================
    if (routePath === 'admin/iot-control' && req.method === 'POST') {
      const updates = req.body || {};

      const iotGet = await sheets.spreadsheets.values.get({
        spreadsheetId,
        range: 'IoT_Monitoring!A2:B14',
        valueRenderOption: 'UNFORMATTED_VALUE',
      });

      const map = {};
      for (const r of iotGet.data.values || []) {
        if (r[0]) map[String(r[0]).trim()] = r[1];
      }

      Object.keys(updates).forEach((k) => {
        map[k] = updates[k];
      });

      // Jika Mode_Pompa diubah ke AUTO, evaluasi langsung status pompa terhadap batas kelembaban tanah
      if (String(map['Mode_Pompa']).toUpperCase() === 'AUTO') {
        const tanah = safeFloat(map['Kelembaban_Tanah_Persen'], 45);
        const batas = safeFloat(map['Batas_Kering_Tanah_Persen'], 40);
        map['Status_Pompa'] = tanah < batas ? 'ON' : 'OFF';
      }

      map['Terakhir_Update'] = formatNow();

      const orderedKeys = [
        'Nama_Sistem', 'Status_Koneksi', 'IoT_Spreadsheet_ID',
        'Berat_LoadCell_Kg', 'Status_Timbangan', 'Suhu_Maggot_C',
        'Kelembaban_Maggot_Persen', 'Suhu_Kebun_C', 'Kelembaban_Tanah_Persen',
        'Mode_Pompa', 'Status_Pompa', 'Batas_Kering_Tanah_Persen', 'Terakhir_Update',
      ];

      const valuesToWrite = orderedKeys.map((k) => [k, map[k] ?? '']);
      await sheets.spreadsheets.values.update({
        spreadsheetId,
        range: 'IoT_Monitoring!A2:B14',
        valueInputOption: 'RAW',
        requestBody: { values: valuesToWrite },
      });

      return res.json({
        status: 'success',
        message: 'Konfigurasi sistem IoT berhasil disinkronkan ke Google Sheet.',
        iot: map,
      });
    }

    // =================================================================
    // 11b. HALAMAN PENGEPUL (HANYA BACA + MEMBUKA SESI TIMBANG)
    // =================================================================
    // Pengepul tidak pernah menerima ID Sheet, dan tidak ada endpoint pengepul
    // yang menulis angka berat. Berat hanya datang dari timbangan.
    if (routePath.startsWith('pengepul/')) {
      const idSaya = String(session.pengepul_id || '').trim();
      const namaSaya = String(session.pengepul_name || '').trim();
      if (!idSaya) {
        return res.status(400).json({ status: 'error', message: 'Akun pengepul belum punya ID. Hubungi Admin.' });
      }

      if (routePath === 'pengepul/data' && req.method === 'GET') {
        const batch = await sheets.spreadsheets.values.batchGet({
          spreadsheetId,
          ranges: ['Log_Setoran!A2:K', `${TAB_TIMBANGAN}!A2:L`],
          valueRenderOption: 'UNFORMATTED_VALUE',
        });
        const vr = batch.data.valueRanges || [];
        const hariIni = waktuWIB().slice(0, 10);
        const bulanIni = hariIni.slice(0, 7);
        let totalHariIni = 0;
        let jumlahHariIni = 0;
        let totalBulanIni = 0;
        const logs = [];
        const rows = vr[0]?.values || [];
        for (let i = rows.length - 1; i >= 0; i--) {
          const r = rows[i];
          if (!r || String(r[8] || '').trim() !== idSaya) continue;
          const tgl = String(r[0] || '');
          const berat = safeFloat(r[2], 0);
          if (tgl.startsWith(hariIni)) {
            totalHariIni += berat;
            jumlahHariIni += 1;
          }
          if (tgl.startsWith(bulanIni)) totalBulanIni += berat;
          if (logs.length < 50) {
            logs.push({
              tanggal: tgl,
              nama_supplier: String(r[1] || '-'),
              id_supplier: String(r[6] || ''),
              berat_kg: Number(berat.toFixed(2)),
              sumber: String(r[9] || ''),
            });
          }
        }
        const timbangan = (vr[1]?.values || [])
          .map((r, i) => bacaBarisTimbangan(r, i))
          .filter((t) => t.kode && t.aktif)
          .map((t) => ({
            kode: t.kode,
            nama: t.nama,
            dipakai_orang_lain: t.sesi.status === 'MENUNGGU' && t.sesi.id_pengepul !== idSaya,
          }));

        return res.json({
          status: 'success',
          pengepul_name: namaSaya,
          pengepul_id: idSaya,
          admin_name: session.admin_name,
          total_hari_ini_kg: Number(totalHariIni.toFixed(2)),
          jumlah_hari_ini: jumlahHariIni,
          total_bulan_ini_kg: Number(totalBulanIni.toFixed(2)),
          logs,
          timbangan,
        });
      }

      const kodeTimbangan = rapikanKode(req.body?.kode_timbangan || req.query.kode);
      const daftar = await bacaDaftarTimbangan(sheets, spreadsheetId);
      const t = daftar.find((x) => x.kode === kodeTimbangan && x.aktif);
      if (!t) return res.status(404).json({ status: 'error', message: 'Timbangan tidak ditemukan.' });
      const milikSaya = t.sesi.id_pengepul === idSaya;

      if (routePath === 'pengepul/mulai' && req.method === 'POST') {
        const idSup = rapikanKode(req.body?.id_supplier);
        if (!idSup || !idSup.startsWith('S-')) {
          return res.status(400).json({ status: 'error', message: 'Kode QR ini bukan kode anggota Sirkaloka.' });
        }
        const supplier = (await bacaDaftarSupplier(sheets, spreadsheetId)).find((x) => x.id === idSup);
        if (!supplier) {
          return res.status(404).json({ status: 'error', message: `Kode ${idSup} tidak terdaftar.` });
        }
        if (t.sesi.status === 'MENUNGGU' && !milikSaya) {
          return res.status(409).json({
            status: 'error',
            message: `${t.nama} sedang dipakai ${t.sesi.nama_pengepul || 'pengepul lain'}. Tunggu sampai selesai.`,
          });
        }
        const idSesi = buatKode('W', 8);
        const mulai = waktuWIB();
        await sheets.spreadsheets.values.update({
          spreadsheetId,
          range: rangeSesi(t.baris),
          valueInputOption: 'RAW',
          requestBody: { values: [[idSesi, idSup, supplier.nama, idSaya, namaSaya, mulai, 'MENUNGGU', '']] },
        });
        return res.json({
          status: 'success',
          message: `${supplier.nama} siap ditimbang di ${t.nama}.`,
          sesi: { id: idSesi, id_supplier: idSup, nama_supplier: supplier.nama, mulai, status: 'MENUNGGU', hasil_kg: '' },
        });
      }

      if (routePath === 'pengepul/sesi' && req.method === 'GET') {
        if (!milikSaya || !t.sesi.id) return res.json({ status: 'success', sesi: null });
        const s2 = t.sesi;
        return res.json({
          status: 'success',
          sesi: {
            id: s2.id,
            id_supplier: s2.id_supplier,
            nama_supplier: s2.nama_supplier,
            mulai: s2.mulai,
            status: s2.status,
            hasil_kg: s2.hasil_kg,
          },
        });
      }

      if (routePath === 'pengepul/batal' && req.method === 'POST') {
        if (!milikSaya || t.sesi.status !== 'MENUNGGU') {
          return res.json({ status: 'success', message: 'Tidak ada sesi yang perlu dibatalkan.' });
        }
        const s2 = t.sesi;
        await sheets.spreadsheets.values.update({
          spreadsheetId,
          range: rangeSesi(t.baris),
          valueInputOption: 'RAW',
          requestBody: {
            values: [[s2.id, s2.id_supplier, s2.nama_supplier, s2.id_pengepul, s2.nama_pengepul, s2.mulai, 'BATAL', '']],
          },
        });
        return res.json({ status: 'success', message: 'Sesi timbang dibatalkan.' });
      }
    }

    // =================================================================
    // 12. ENDPOINT RIWAYAT SUPPLIER (SERVER-SIDE FILTERING)
    // =================================================================
    if (routePath === 'supplier/logs' && req.method === 'GET') {
      const supName = (session.supplier_name || '').trim().toLowerCase();
      const logBatch = await sheets.spreadsheets.values.batchGet({
        spreadsheetId,
        ranges: ['Log_Setoran!A2:F', 'Data_Supplier!A2:D'],
        valueRenderOption: 'UNFORMATTED_VALUE',
      });
      const rows = logBatch.data.valueRanges?.[0]?.values || [];
      const barisSaya = (logBatch.data.valueRanges?.[1]?.values || []).find(
        (r) => r && String(r[0] || '').trim().toLowerCase() === supName
      );
      const idSupplier = barisSaya ? String(barisSaya[3] || '').trim() : '';
      const logs = [];
      let totalBerat = 0;
      let totalBagiHasil = 0;

      for (let i = rows.length - 1; i >= 0; i--) {
        const r = rows[i];
        if (r && r.length >= 3) {
          if (String(r[1] || '').trim().toLowerCase() === supName) {
            const b = safeFloat(r[2], 0);
            const rp = safeFloat(r[3], 0);
            totalBerat += b;
            totalBagiHasil += rp;
            logs.push({
              tanggal: String(r[0] || ''),
              berat_kg: Number(b.toFixed(2)),
              bagi_hasil_rp: Math.round(rp),
              status: String(r[4] || 'Dibayar'),
            });
          }
        }
      }

      return res.json({
        status: 'success',
        supplier_name: session.supplier_name,
        id_supplier: idSupplier,
        admin_name: session.admin_name,
        total_berat_kg: Number(totalBerat.toFixed(2)),
        total_bagi_hasil_rp: Math.round(totalBagiHasil),
        logs,
      });
    }

    return res.status(404).json({ status: 'error', message: 'Endpoint tidak ditemukan.' });
  } catch (err) {
    console.error('API Error:', err);
    return res.status(500).json({ status: 'error', message: err.message || 'Internal Server Error' });
  }
}