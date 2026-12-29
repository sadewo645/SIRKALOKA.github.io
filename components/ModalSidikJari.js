import { useCallback, useEffect, useState } from 'react';

const MENUNGGU = ['MENUNGGU_DAFTAR', 'MENUNGGU_HAPUS'];

// Status sidik jari satu pengepul di satu timbangan, dalam kata-kata.
export function keteranganJari(j) {
  if (!j) return { teks: 'Belum terdaftar', nada: 'abu' };
  switch (j.status) {
    case 'TERDAFTAR':
      return { teks: `Terdaftar, slot ${j.slot}${j.pesan ? ` (${j.pesan})` : ''}`, nada: 'hijau' };
    case 'MENUNGGU_DAFTAR':
      return { teks: 'Menunggu jari ditempel di timbangan', nada: 'kuning' };
    case 'MENUNGGU_HAPUS':
      return { teks: 'Menunggu dihapus di timbangan', nada: 'kuning' };
    case 'GAGAL':
      return { teks: `Gagal: ${j.pesan || 'tanpa keterangan'}`, nada: 'merah' };
    default:
      return { teks: 'Belum terdaftar', nada: 'abu' };
  }
}

const WARNA = {
  hijau: 'bg-emerald-50 text-emerald-800',
  kuning: 'bg-amber-50 text-amber-800',
  merah: 'bg-red-50 text-red-700',
  abu: 'bg-gray-100 text-gray-500',
};

export function LabelJari({ j, nama }) {
  const k = keteranganJari(j);
  return (
    <span className={`inline-block text-[10px] font-semibold px-2 py-0.5 rounded-lg ${WARNA[k.nada]}`}>
      {nama ? `${nama}: ` : ''}
      {k.teks}
    </span>
  );
}

// Jendela pengaturan sidik jari satu pengepul di setiap timbangan.
export default function ModalSidikJari({ pengepul, timbangan, sidikJari, onTutup, tampilkanPesan, onBerubah }) {
  const [daftar, setDaftar] = useState(sidikJari || []);
  const [sibuk, setSibuk] = useState(false);
  const aktif = (timbangan || []).filter((t) => t.aktif !== false);

  const milik = daftar.filter((j) => j.id_pengepul === pengepul.id);
  const jariDi = (kode) => milik.find((j) => j.kode_timbangan === kode);
  const adaMenunggu = milik.some((j) => MENUNGGU.includes(j.status));

  const muat = useCallback(async () => {
    const res = await fetch('/api/admin/sidik-jari');
    const json = await res.json().catch(() => ({}));
    if (json.status === 'success') setDaftar(json.sidik_jari || []);
  }, []);

  useEffect(() => {
    muat();
  }, [muat]);

  // Selama ada perintah yang menunggu timbangan, cek tiap 4 detik.
  useEffect(() => {
    if (!adaMenunggu) return undefined;
    const t = setInterval(muat, 4000);
    return () => clearInterval(t);
  }, [adaMenunggu, muat]);

  const kirim = async (url, payload) => {
    setSibuk(true);
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = await res.json().catch(() => ({}));
      if (res.ok) {
        if (json.message) tampilkanPesan(json.message);
        await muat();
        onBerubah?.();
      } else {
        tampilkanPesan(json.message || 'Gagal memproses permintaan.', true);
      }
    } finally {
      setSibuk(false);
    }
  };

  const daftarkan = (kode) => kirim('/api/admin/sidik-jari', { id_pengepul: pengepul.id, kode_timbangan: kode });
  const hapus = (kode, namaT) => {
    if (!window.confirm(`Hapus sidik jari ${pengepul.nama} dari ${namaT}?`)) return;
    kirim('/api/admin/sidik-jari/hapus', { id_pengepul: pengepul.id, kode_timbangan: kode });
  };
  const batal = (j) => kirim('/api/admin/sidik-jari/batal', { id_perintah: j.id_perintah });

  const tombol = 'text-[11px] font-bold px-3 py-1.5 rounded-xl border disabled:opacity-50';

  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
      <div className="bg-white rounded-3xl p-6 w-full max-w-lg space-y-4 max-h-[92vh] overflow-y-auto">
        <div className="flex justify-between items-start gap-3">
          <div>
            <h3 className="text-base font-extrabold">Sidik jari {pengepul.nama}</h3>
            <p className="text-[11px] text-gray-400">{pengepul.id}</p>
          </div>
          <button type="button" onClick={onTutup} className="text-sm font-bold text-gray-500">
            Tutup
          </button>
        </div>

        <p className="text-xs text-gray-600">
          Setelah menekan Daftarkan, LCD timbangan menampilkan &quot;Tempelkan jari&quot; dalam beberapa detik, selama
          timbangan menyala, tersambung ke internet, dan tidak sedang menimbang. Sidik jari tersimpan di sensor
          masing-masing timbangan.
        </p>

        {aktif.length === 0 && (
          <p className="text-xs text-gray-500 bg-gray-50 rounded-xl p-3">
            Belum ada timbangan. Daftarkan timbangan dulu di menu IoT, bagian Timbangan Portabel.
          </p>
        )}

        <ul className="divide-y divide-gray-100">
          {aktif.map((t) => {
            const j = jariDi(t.kode);
            const k = keteranganJari(j);
            return (
              <li key={t.kode} className="py-3 space-y-2">
                <div className="flex justify-between items-center gap-2">
                  <div>
                    <p className="text-sm font-bold text-slate-800">{t.nama}</p>
                    <p className="text-[11px] text-gray-400">{t.kode}</p>
                  </div>
                  <span className={`text-[10px] font-semibold px-2 py-1 rounded-lg text-right ${WARNA[k.nada]}`}>
                    {k.teks}
                  </span>
                </div>
                <div className="flex flex-wrap gap-2 justify-end">
                  {(!j || ['GAGAL', 'DIHAPUS', 'DIBATALKAN'].includes(j.status)) && (
                    <button type="button" disabled={sibuk} onClick={() => daftarkan(t.kode)}
                      className={`${tombol} border-emerald-700 text-emerald-800`}>
                      {j?.status === 'GAGAL' ? 'Coba lagi' : 'Daftarkan'}
                    </button>
                  )}
                  {j?.status === 'TERDAFTAR' && (
                    <>
                      <button type="button" disabled={sibuk} onClick={() => daftarkan(t.kode)}
                        className={`${tombol} border-gray-300 text-slate-700`}>
                        Daftar ulang
                      </button>
                      <button type="button" disabled={sibuk} onClick={() => hapus(t.kode, t.nama)}
                        className={`${tombol} border-red-300 text-red-700`}>
                        Hapus
                      </button>
                    </>
                  )}
                  {j && MENUNGGU.includes(j.status) && (
                    <button type="button" disabled={sibuk} onClick={() => batal(j)}
                      className={`${tombol} border-gray-300 text-slate-700`}>
                      Batalkan
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>

        {aktif.length > 1 && (
          <button
            type="button"
            disabled={sibuk}
            onClick={() => daftarkan('SEMUA')}
            className="w-full px-4 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 text-white text-xs font-extrabold"
          >
            Daftarkan di semua timbangan
          </button>
        )}
      </div>
    </div>
  );
}
