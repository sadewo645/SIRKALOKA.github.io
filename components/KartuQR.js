import { useEffect, useRef, useState } from 'react';
import { muatSkrip, QR_PEMBUAT_SRC } from './muatSkrip';

// Kartu QR anggota: kode QR berisi ID anggota (mis. S-7K2M9Q), bisa diunduh
// sebagai PNG atau dicetak. Digambar sendiri ke canvas dari matriks QR.
export default function KartuQR({ kode, nama, keterangan = 'Kartu Anggota SIRKALOKA', ukuran = 260 }) {
  const canvasRef = useRef(null);
  const [galat, setGalat] = useState('');

  useEffect(() => {
    let batal = false;
    setGalat('');
    if (!kode) return undefined;
    muatSkrip(QR_PEMBUAT_SRC, 'qrcode')
      .then((qrcode) => {
        if (batal || !canvasRef.current) return;
        const qr = qrcode(0, 'M');
        qr.addData(kode);
        qr.make();
        gambarKartu(canvasRef.current, qr, kode, nama, keterangan);
      })
      .catch((e) => !batal && setGalat(e.message));
    return () => {
      batal = true;
    };
  }, [kode, nama, keterangan]);

  const unduh = () => {
    const c = canvasRef.current;
    if (!c) return;
    const a = document.createElement('a');
    a.href = c.toDataURL('image/png');
    a.download = `QR-${(nama || kode).replace(/[^\w-]+/g, '_')}-${kode}.png`;
    a.click();
  };

  const cetak = () => {
    const c = canvasRef.current;
    if (!c) return;
    const w = window.open('', '_blank');
    if (!w) return;
    w.document.write(
      `<html><head><title>QR ${kode}</title></head><body style="margin:0;display:flex;justify-content:center;padding:24px">` +
        `<img src="${c.toDataURL('image/png')}" style="width:7cm;height:auto" onload="window.print()" /></body></html>`
    );
    w.document.close();
  };

  if (!kode) {
    return (
      <p className="text-xs text-gray-500">
        Kode QR belum tersedia. Minta Admin membuka dasbor sekali supaya kode dibuat otomatis.
      </p>
    );
  }

  return (
    <div className="flex flex-col items-center gap-3">
      <canvas ref={canvasRef} style={{ width: ukuran, height: 'auto' }} className="rounded-2xl border border-gray-200 bg-white" />
      {galat && <p className="text-xs text-red-600 font-bold">{galat}</p>}
      <p className="text-sm font-extrabold tracking-widest text-slate-800">{kode}</p>
      <div className="flex gap-2">
        <button
          type="button"
          onClick={unduh}
          className="px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold"
        >
          Unduh PNG
        </button>
        <button
          type="button"
          onClick={cetak}
          className="px-4 py-2 rounded-xl border border-gray-300 text-slate-700 text-xs font-bold hover:bg-gray-50"
        >
          Cetak
        </button>
      </div>
    </div>
  );
}

function gambarKartu(canvas, qr, kode, nama, keterangan) {
  const modul = qr.getModuleCount();
  const sel = 10;
  const tepi = 4 * sel;
  const sisiQR = modul * sel + tepi * 2;
  const tinggiTeks = 110;
  canvas.width = sisiQR;
  canvas.height = sisiQR + tinggiTeks;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#000000';
  for (let r = 0; r < modul; r++) {
    for (let c = 0; c < modul; c++) {
      if (qr.isDark(r, c)) ctx.fillRect(tepi + c * sel, tepi + r * sel, sel, sel);
    }
  }
  ctx.textAlign = 'center';
  ctx.fillStyle = '#225808';
  ctx.font = 'bold 26px sans-serif';
  ctx.fillText(potong(nama || '', 22), canvas.width / 2, sisiQR + 18);
  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 30px monospace';
  ctx.fillText(kode, canvas.width / 2, sisiQR + 56);
  ctx.fillStyle = '#64748b';
  ctx.font = '18px sans-serif';
  ctx.fillText(keterangan, canvas.width / 2, sisiQR + 88);
}

function potong(s, n) {
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
}
