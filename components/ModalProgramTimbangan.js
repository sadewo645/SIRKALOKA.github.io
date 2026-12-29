import { useEffect, useState } from 'react';
import {
  NAMA_FILE_PROGRAM,
  buatProgram,
  buatPanduanPdf,
  namaFilePanduan,
  periksaWiFi,
  unduhFile,
} from '../lib/programTimbangan';
import { infoProgramJadi, kirimKonfig, pasangKeEsp32, pilihPort, webSerialTersedia } from '../lib/pasangEsp32';

// Jendela setelah timbangan didaftarkan (atau saat admin menekan Unduh program):
// isi nama dan password WiFi, lalu unduh program ESP32 dan panduannya.
// Password WiFi tidak dikirim ke server; file disusun di browser ini.
export default function ModalProgramTimbangan({ info, onTutup, tampilkanPesan }) {
  const [ssid, setSsid] = useState('');
  const [password, setPassword] = useState('');
  const [lihatPassword, setLihatPassword] = useState(false);
  const [lihatKunci, setLihatKunci] = useState(Boolean(info.baru));
  const [sudahUnduh, setSudahUnduh] = useState(false);
  const [sibuk, setSibuk] = useState(false);

  const server = typeof window !== 'undefined' ? window.location.origin : 'https://sirkaloka.vercel.app';

  // Pasang langsung ke ESP32 lewat USB
  const [programJadi, setProgramJadi] = useState(undefined); // undefined = memuat, null = belum ada
  const [bisaUsb, setBisaUsb] = useState(false);
  const [memasang, setMemasang] = useState(false);
  const [progres, setProgres] = useState(0);
  const [log, setLog] = useState([]);
  const [selesaiPasang, setSelesaiPasang] = useState(false);

  useEffect(() => {
    setBisaUsb(webSerialTersedia());
    infoProgramJadi().then(setProgramJadi).catch(() => setProgramJadi(null));
  }, []);

  const tambahLog = (t) => setLog((l) => [...l.slice(-5), t]);

  const konfigUntukEsp = () => ({ ssid, pass: password, server, kunci: info.kunci, nama: info.nama });

  const pasangUsb = async (hanyaPengaturan) => {
    const salah = periksaWiFi(ssid, password);
    if (salah) {
      tampilkanPesan(salah, true);
      return;
    }
    let port;
    try {
      port = await pilihPort();
    } catch (err) {
      return; // admin menutup pilihan port
    }
    setMemasang(true);
    setSelesaiPasang(false);
    setProgres(0);
    setLog([]);
    try {
      if (hanyaPengaturan) {
        tambahLog('Mengirim WiFi dan kunci timbangan ke ESP32...');
        await kirimKonfig(port, konfigUntukEsp(), { onLog: tambahLog });
      } else {
        await pasangKeEsp32({ port, info: programJadi, konfig: konfigUntukEsp(), onLog: tambahLog, onProgres: setProgres });
      }
      setSelesaiPasang(true);
      setSudahUnduh(true);
      tampilkanPesan(`${info.nama} siap. LCD akan menampilkan nama timbangan setelah tersambung WiFi.`);
    } catch (err) {
      tambahLog(err.message || String(err));
      tampilkanPesan(err.message || 'Gagal memasang program.', true);
    } finally {
      setMemasang(false);
    }
  };

  const unduhProgram = async (e) => {
    e.preventDefault();
    const salah = periksaWiFi(ssid, password);
    if (salah) {
      tampilkanPesan(salah, true);
      return;
    }
    setSibuk(true);
    try {
      const isi = await buatProgram({ ssid, password, kunci: info.kunci, kode: info.kode, nama: info.nama, server });
      unduhFile(NAMA_FILE_PROGRAM, isi, 'text/plain;charset=utf-8');
      setSudahUnduh(true);
      tampilkanPesan(`Program untuk ${info.nama} diunduh.`);
    } catch (err) {
      tampilkanPesan(err.message || 'Gagal membuat program.', true);
    } finally {
      setSibuk(false);
    }
  };

  const unduhPanduan = () => {
    try {
      const pdf = buatPanduanPdf({ nama: info.nama, kode: info.kode, server });
      unduhFile(namaFilePanduan(info.kode), new Blob([pdf], { type: 'application/pdf' }));
    } catch (err) {
      tampilkanPesan('Gagal membuat panduan PDF.', true);
    }
  };

  const salinKunci = async () => {
    try {
      await navigator.clipboard.writeText(info.kunci || '');
      tampilkanPesan('Kunci disalin.');
    } catch (err) {
      tampilkanPesan('Tidak bisa menyalin otomatis. Pilih teks kunci lalu salin manual.', true);
    }
  };

  const tutup = () => {
    if (info.baru && !sudahUnduh &&
      !window.confirm('Program belum diunduh. Kunci tetap bisa diambil lagi lewat tombol Unduh program. Tutup sekarang?')) {
      return;
    }
    onTutup();
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
      <div className="bg-white rounded-3xl p-6 w-full max-w-lg space-y-4 max-h-[92vh] overflow-y-auto">
        <div>
          <h3 className="text-base font-extrabold">Program untuk {info.nama}</h3>
          <p className="text-[11px] text-gray-400">{info.kode}</p>
        </div>

        <form onSubmit={unduhProgram} className="space-y-3">
          <p className="text-xs text-gray-600">
            Isi WiFi atau hotspot yang dipakai timbangan ini. Program ESP32 diunduh sudah berisi WiFi, kunci
            timbangan, dan alamat web. Password WiFi tidak dikirim ke server.
          </p>
          <input
            type="text"
            required
            autoComplete="off"
            placeholder="Nama WiFi / hotspot, mis. SIRKALOKA-TIMBANG"
            value={ssid}
            onChange={(e) => setSsid(e.target.value)}
            className="w-full px-4 py-2.5 rounded-xl border border-gray-300 text-sm focus:ring-2 focus:ring-emerald-600 outline-none"
          />
          <div className="flex gap-2">
            <input
              type={lihatPassword ? 'text' : 'password'}
              autoComplete="new-password"
              placeholder="Password WiFi (kosongkan kalau tanpa password)"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="flex-1 px-4 py-2.5 rounded-xl border border-gray-300 text-sm focus:ring-2 focus:ring-emerald-600 outline-none"
            />
            <button
              type="button"
              onClick={() => setLihatPassword((v) => !v)}
              className="px-3 rounded-xl border border-gray-300 text-xs font-bold text-slate-700"
            >
              {lihatPassword ? 'Sembunyikan' : 'Lihat'}
            </button>
          </div>
          <div className="flex flex-col sm:flex-row gap-2">
            <button
              type="submit"
              disabled={sibuk}
              className="flex-1 px-4 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 text-white text-xs font-extrabold"
            >
              {sibuk ? 'Menyiapkan...' : 'Unduh program (.ino)'}
            </button>
            <button
              type="button"
              onClick={unduhPanduan}
              className="flex-1 px-4 py-2.5 rounded-xl border border-emerald-700 text-emerald-800 text-xs font-extrabold"
            >
              Unduh panduan (PDF)
            </button>
          </div>
          <p className="text-[11px] text-gray-500">
            File program berisi password WiFi dan kunci timbangan, jadi simpan untuk admin dan teknisi saja. Panduan
            PDF tidak berisi keduanya dan boleh dicetak.
          </p>
        </form>

        <div className="border-t border-gray-100 pt-3 space-y-2">
          <h4 className="text-sm font-extrabold text-slate-800">Pasang langsung ke ESP32 (USB)</h4>
          {!bisaUsb ? (
            <p className="text-[11px] text-gray-500">
              Buka halaman ini di Chrome atau Edge di laptop atau komputer, lalu colok ESP32 dengan kabel USB data.
              HP tidak bisa memasang program lewat USB.
            </p>
          ) : programJadi === undefined ? (
            <p className="text-[11px] text-gray-500">Memeriksa program jadi...</p>
          ) : programJadi === null ? (
            <p className="text-[11px] text-gray-500">
              Program jadi belum tersedia di web ini. Pakai tombol Unduh program di atas lalu unggah lewat Arduino IDE.
            </p>
          ) : (
            <>
              <p className="text-[11px] text-gray-500">
                Colok ESP32 ke laptop, isi WiFi di atas, lalu tekan Pasang. Program versi {programJadi.versi} ditulis ke
                ESP32, lalu WiFi dan kunci dikirim lewat kabel yang sama. Tidak perlu Arduino IDE. Kalau muncul
                &quot;Connecting...&quot; terlalu lama, tahan tombol BOOT di ESP32.
              </p>
              <div className="flex flex-col sm:flex-row gap-2">
                <button
                  type="button"
                  disabled={memasang}
                  onClick={() => pasangUsb(false)}
                  className="flex-1 px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-900 disabled:opacity-60 text-white text-xs font-extrabold"
                >
                  {memasang ? 'Memasang...' : 'Pasang ke ESP32'}
                </button>
                <button
                  type="button"
                  disabled={memasang}
                  onClick={() => pasangUsb(true)}
                  className="flex-1 px-4 py-2.5 rounded-xl border border-gray-300 disabled:opacity-60 text-slate-700 text-xs font-bold"
                >
                  Kirim pengaturan saja
                </button>
              </div>
              {(memasang || log.length > 0) && (
                <div className="space-y-2">
                  <div className="h-2 w-full bg-gray-100 rounded-full overflow-hidden">
                    <div className="h-2 bg-emerald-600 transition-all" style={{ width: `${Math.round(progres * 100)}%` }} />
                  </div>
                  <pre className="text-[10px] bg-gray-50 rounded-xl p-2 whitespace-pre-wrap break-all max-h-28 overflow-y-auto">
                    {log.join('\n')}
                  </pre>
                </div>
              )}
              {selesaiPasang && (
                <p className="text-[11px] font-semibold text-emerald-700">
                  Terpasang. Program berikutnya diperbarui otomatis lewat WiFi.
                </p>
              )}
              <p className="text-[11px] text-gray-500">
                Kirim pengaturan saja: untuk ESP32 yang sudah berisi program jadi, misalnya saat WiFi diganti.
              </p>
            </>
          )}
        </div>

        <div className="border-t border-gray-100 pt-3 space-y-2">
          <button
            type="button"
            onClick={() => setLihatKunci((v) => !v)}
            className="text-xs font-bold text-slate-600 underline"
          >
            {lihatKunci ? 'Sembunyikan kunci' : 'Lihat kunci timbangan'}
          </button>
          {lihatKunci && (
            <>
              <p className="text-[11px] text-gray-500">
                {info.baru
                  ? 'Kunci ini sudah tertanam di program yang diunduh. Membuat kunci baru langsung mencabut kunci lama.'
                  : 'Kunci ini setara dengan kunci yang sudah terpasang, jadi timbangan lama tetap jalan.'}
              </p>
              <textarea
                readOnly
                value={info.kunci}
                rows={4}
                className="w-full p-3 rounded-xl border border-gray-300 text-[11px] font-mono break-all"
                onFocus={(e) => e.target.select()}
              />
              <button
                type="button"
                onClick={salinKunci}
                className="px-4 py-2 rounded-xl border border-gray-300 text-xs font-bold text-slate-700"
              >
                Salin kunci
              </button>
            </>
          )}
        </div>

        <div className="flex justify-end">
          <button
            type="button"
            onClick={tutup}
            className="px-5 py-2.5 rounded-xl bg-slate-800 text-white text-xs font-extrabold"
          >
            Selesai
          </button>
        </div>
      </div>
    </div>
  );
}
