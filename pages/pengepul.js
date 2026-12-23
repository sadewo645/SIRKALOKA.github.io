import { useCallback, useEffect, useState } from 'react';
import Head from 'next/head';
import PemindaiQR from '../components/PemindaiQR';

// Halaman khusus pengepul. Pengepul hanya bisa:
// 1. memindai QR warga untuk membuka sesi di timbangan,
// 2. melihat riwayat setoran yang ia kumpulkan.
// Tidak ada tautan ke Google Sheet dan tidak ada kolom untuk mengetik berat.
export default function PengepulDashboard() {
  const [data, setData] = useState(null);
  const [kodeTimbangan, setKodeTimbangan] = useState('');
  const [sesi, setSesi] = useState(null);
  const [scanTerbuka, setScanTerbuka] = useState(false);
  const [kodeManual, setKodeManual] = useState('');
  const [toast, setToast] = useState(null);
  const [sibuk, setSibuk] = useState(false);

  const tampilkan = (message, isError = false) => {
    setToast({ message, isError });
    setTimeout(() => setToast(null), 5000);
  };

  const muatData = useCallback(async () => {
    const res = await fetch('/api/pengepul/data');
    if (res.status === 401 || res.status === 403) {
      window.location.href = '/';
      return;
    }
    const json = await res.json();
    if (json.status === 'success') {
      setData(json);
      setKodeTimbangan((k) => k || json.timbangan?.[0]?.kode || '');
    } else {
      tampilkan(json.message || 'Gagal memuat data.', true);
    }
  }, []);

  const muatSesi = useCallback(async (kode) => {
    if (!kode) return;
    const res = await fetch(`/api/pengepul/sesi?kode=${encodeURIComponent(kode)}`);
    const json = await res.json().catch(() => ({}));
    if (json.status === 'success') setSesi(json.sesi);
  }, []);

  useEffect(() => {
    muatData();
  }, [muatData]);

  useEffect(() => {
    muatSesi(kodeTimbangan);
  }, [kodeTimbangan, muatSesi]);

  // Selama menunggu timbangan, cek status tiap 3 detik.
  useEffect(() => {
    if (sesi?.status !== 'MENUNGGU') return undefined;
    const t = setInterval(() => muatSesi(kodeTimbangan), 3000);
    return () => clearInterval(t);
  }, [sesi?.status, kodeTimbangan, muatSesi]);

  useEffect(() => {
    if (sesi?.status === 'SELESAI') muatData();
  }, [sesi?.status, sesi?.id, muatData]);

  const mulaiSesi = useCallback(
    async (teks) => {
      setScanTerbuka(false);
      if (!kodeTimbangan) {
        tampilkan('Belum ada timbangan yang didaftarkan Admin.', true);
        return;
      }
      setSibuk(true);
      try {
        const res = await fetch('/api/pengepul/mulai', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ kode_timbangan: kodeTimbangan, id_supplier: teks }),
        });
        const json = await res.json();
        if (res.ok) {
          setSesi(json.sesi);
          setKodeManual('');
          tampilkan(json.message);
        } else {
          tampilkan(json.message || 'Gagal membuka sesi timbang.', true);
        }
      } catch (e) {
        tampilkan('Gagal menghubungi server. Periksa data internet HP.', true);
      } finally {
        setSibuk(false);
      }
    },
    [kodeTimbangan]
  );

  const tutupScan = useCallback(() => setScanTerbuka(false), []);

  const batalkan = async () => {
    const res = await fetch('/api/pengepul/batal', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kode_timbangan: kodeTimbangan }),
    });
    const json = await res.json().catch(() => ({}));
    tampilkan(json.message || 'Sesi dibatalkan.');
    muatSesi(kodeTimbangan);
  };

  const timbanganAktif = (data?.timbangan || []).find((t) => t.kode === kodeTimbangan);

  return (
    <>
      <Head>
        <title>Dasbor Pengepul - SIRKALOKA</title>
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <script src="https://cdn.tailwindcss.com"></script>
        <script
          dangerouslySetInnerHTML={{
            __html: `tailwind.config = { theme: { extend: { colors: { emerald: {
              50: '#EBF7A9', 100: '#BBD394', 200: '#C4CC82', 300: '#B6D455',
              400: '#99BD49', 500: '#88B43A', 600: '#8ABB63', 700: '#518123',
              800: '#225808', 900: '#225808', 950: '#0C1805'
            } } } } };`,
          }}
        />
      </Head>

      <div className="bg-[#f4f7ec] min-h-screen text-slate-900">
        <nav className="bg-[#225808] text-white px-4 py-4 shadow">
          <div className="max-w-4xl mx-auto flex justify-between items-center gap-3">
            <div className="flex items-center gap-2">
              <img src="/sirkaloka-mark.png" alt="" className="w-10 h-10 object-contain" />
              <div>
                <p className="text-base font-extrabold tracking-tight">SIRKALOKA</p>
                <p className="text-[10px] text-emerald-200">Dasbor Pengepul</p>
              </div>
            </div>
            <div className="flex items-center gap-3">
              <div className="text-right">
                <p className="text-sm font-extrabold">{data?.pengepul_name || 'Pengepul'}</p>
                <p className="text-xs text-emerald-200">Unit: {data?.admin_name}</p>
              </div>
              <a href="/api/logout" className="text-xs bg-red-600 hover:bg-red-700 px-3.5 py-2 rounded-xl font-bold">
                Keluar
              </a>
            </div>
          </div>
        </nav>

        <main className="max-w-4xl mx-auto p-4 sm:p-6 space-y-5">
          {toast && (
            <div
              className={`p-4 rounded-2xl text-sm font-bold ${
                toast.isError
                  ? 'bg-red-50 text-red-700 border border-red-200'
                  : 'bg-emerald-50 text-emerald-900 border border-emerald-200'
              }`}
            >
              {toast.message}
            </div>
          )}

          {/* ===================== TIMBANG ===================== */}
          <section className="bg-white rounded-3xl p-5 shadow-sm border border-gray-100 space-y-4">
            <div className="flex justify-between items-center gap-3">
              <h2 className="text-base font-extrabold">Timbang Setoran Warga</h2>
              {(data?.timbangan || []).length > 1 && (
                <select
                  value={kodeTimbangan}
                  onChange={(e) => setKodeTimbangan(e.target.value)}
                  className="px-3 py-2 rounded-xl border border-gray-300 text-xs font-bold bg-white"
                >
                  {data.timbangan.map((t) => (
                    <option key={t.kode} value={t.kode}>
                      {t.nama}
                    </option>
                  ))}
                </select>
              )}
            </div>

            {data && (data.timbangan || []).length === 0 && (
              <p className="text-sm text-gray-500">Belum ada timbangan yang didaftarkan Admin.</p>
            )}

            {timbanganAktif?.dipakai_orang_lain && sesi?.status !== 'MENUNGGU' && (
              <p className="text-xs font-bold text-amber-700 bg-amber-50 border border-amber-200 rounded-xl p-3">
                {timbanganAktif.nama} sedang dipakai pengepul lain.
              </p>
            )}

            {sesi?.status === 'MENUNGGU' ? (
              <div className="rounded-2xl bg-emerald-50 border border-emerald-200 p-4 space-y-2">
                <p className="text-xs font-bold uppercase text-emerald-800">Menunggu timbangan</p>
                <p className="text-xl font-extrabold">{sesi.nama_supplier}</p>
                <p className="text-xs text-gray-600">
                  Kode {sesi.id_supplier}. Nama ini juga tampil di layar timbangan. Letakkan sampah, lalu operator
                  menekan tombol Selesai di timbangan.
                </p>
                <button
                  type="button"
                  onClick={batalkan}
                  className="text-xs font-bold text-red-700 bg-white border border-red-200 px-3 py-2 rounded-xl"
                >
                  Batalkan
                </button>
              </div>
            ) : (
              <>
                {sesi?.status === 'SELESAI' && (
                  <div className="rounded-2xl bg-emerald-700 text-white p-4">
                    <p className="text-xs font-bold uppercase text-emerald-100">Tercatat</p>
                    <p className="text-lg font-extrabold">
                      {sesi.nama_supplier}: {sesi.hasil_kg} kg
                    </p>
                  </div>
                )}
                <button
                  type="button"
                  disabled={sibuk || !kodeTimbangan}
                  onClick={() => setScanTerbuka(true)}
                  className="w-full bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white font-bold py-4 rounded-2xl shadow text-sm"
                >
                  {sesi?.status === 'SELESAI' ? 'Scan QR warga berikutnya' : 'Scan QR Warga'}
                </button>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (kodeManual.trim()) mulaiSesi(kodeManual);
                  }}
                  className="flex gap-2"
                >
                  <input
                    value={kodeManual}
                    onChange={(e) => setKodeManual(e.target.value)}
                    placeholder="Atau ketik kode, mis. S-7K2M9Q"
                    className="flex-1 px-4 py-3 rounded-xl border border-gray-300 text-sm uppercase"
                  />
                  <button
                    type="submit"
                    disabled={sibuk || !kodeTimbangan}
                    className="px-4 rounded-xl border border-emerald-700 text-emerald-800 text-sm font-bold disabled:opacity-50"
                  >
                    Pakai
                  </button>
                </form>
              </>
            )}
            <p className="text-[11px] text-gray-400">
              Angka berat hanya datang dari timbangan. Halaman ini tidak bisa mengubah data setoran.
            </p>
          </section>

          {/* ===================== RINGKASAN ===================== */}
          <div className="grid grid-cols-2 gap-4">
            <div className="bg-white p-5 rounded-3xl shadow-sm border border-gray-100">
              <p className="text-xs font-bold uppercase text-gray-400">Hari ini</p>
              <h3 className="text-2xl font-extrabold mt-1">{data?.total_hari_ini_kg || 0} kg</h3>
              <p className="text-xs text-gray-500">{data?.jumlah_hari_ini || 0} setoran</p>
            </div>
            <div className="bg-white p-5 rounded-3xl shadow-sm border border-gray-100">
              <p className="text-xs font-bold uppercase text-gray-400">Bulan ini</p>
              <h3 className="text-2xl font-extrabold mt-1">{data?.total_bulan_ini_kg || 0} kg</h3>
            </div>
          </div>

          {/* ===================== RIWAYAT ===================== */}
          <section className="bg-white rounded-3xl p-5 shadow-sm border border-gray-100">
            <h3 className="text-base font-extrabold mb-3">Setoran yang Anda kumpulkan</h3>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs sm:text-sm">
                <thead>
                  <tr className="border-b text-gray-500 uppercase text-xs">
                    <th className="py-3 px-2">Waktu</th>
                    <th className="py-3 px-2">Warga</th>
                    <th className="py-3 px-2">Berat</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {(data?.logs || []).map((l, i) => (
                    <tr key={i}>
                      <td className="py-3 px-2 text-gray-500">{l.tanggal}</td>
                      <td className="py-3 px-2">
                        <p className="font-bold">{l.nama_supplier}</p>
                        <p className="text-[11px] text-gray-400">{l.id_supplier}</p>
                      </td>
                      <td className="py-3 px-2 font-bold">{l.berat_kg} kg</td>
                    </tr>
                  ))}
                  {data && (data.logs || []).length === 0 && (
                    <tr>
                      <td colSpan={3} className="py-4 px-2 text-gray-400">
                        Belum ada setoran.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </main>
      </div>

      {scanTerbuka && <PemindaiQR onHasil={mulaiSesi} onTutup={tutupScan} />}
    </>
  );
}
