// Pembuat PDF teks sederhana tanpa pustaka luar (A4, Helvetica, Courier).
// Blok yang didukung: judul, sub, paragraf, poin, langkah, kode, catatan, jarak.

const LEBAR_HELV = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556,
  556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833,
  722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556,
  556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334,
  260, 334, 584,
];
const LEBAR_HELV_TEBAL = [
  278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556,
  556, 556, 556, 333, 333, 584, 584, 584, 611, 975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833,
  722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556, 333, 556, 611, 556, 611,
  556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611, 611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389,
  280, 389, 584,
];

const HALAMAN_L = 595.28;
const HALAMAN_T = 841.89;
const TEPI = 56;
const LEBAR_ISI = HALAMAN_L - 2 * TEPI;

// Hanya ASCII yang bisa dicetak, supaya aman di font standar PDF.
export function asciiSaja(s) {
  return String(s ?? '')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u2026/g, '...')
    .replace(/\u2192/g, '->')
    .replace(/[\u2212]/g, '-')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\x20-\x7e\n]/g, '?');
}

export function lebarTeks(teks, ukuran, font = 'F1') {
  if (font === 'F3') return teks.length * 600 * ukuran / 1000;
  const tabel = font === 'F2' ? LEBAR_HELV_TEBAL : LEBAR_HELV;
  let total = 0;
  for (const c of teks) total += tabel[c.charCodeAt(0) - 32] || 556;
  return (total * ukuran) / 1000;
}

export function bungkus(teks, ukuran, lebar, font = 'F1') {
  const baris = [];
  for (const paragraf of asciiSaja(teks).split('\n')) {
    const kata = paragraf.split(/ +/);
    let skr = '';
    for (const k of kata) {
      const coba = skr ? `${skr} ${k}` : k;
      if (lebarTeks(coba, ukuran, font) <= lebar || !skr) {
        skr = coba;
      } else {
        baris.push(skr);
        skr = k;
      }
    }
    baris.push(skr);
  }
  return baris;
}

function escPdf(s) {
  return s.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

export function buatPdf(blok) {
  const halaman = [];
  let ops = [];
  let y = HALAMAN_T - TEPI;

  const halamanBaru = () => {
    if (ops.length) halaman.push(ops);
    ops = [];
    y = HALAMAN_T - TEPI;
  };
  const pastikan = (tinggi) => {
    if (y - tinggi < TEPI) halamanBaru();
  };
  const tulis = (teks, x, ukuran, font) => {
    ops.push(`BT /${font} ${ukuran} Tf ${x.toFixed(2)} ${y.toFixed(2)} Td (${escPdf(teks)}) Tj ET`);
  };
  const tulisBaris = (daftar, x, ukuran, font, jarak) => {
    for (const b of daftar) {
      pastikan(jarak);
      y -= jarak;
      tulis(b, x, ukuran, font);
    }
  };

  for (const b of blok) {
    if (b.jenis === 'judul') {
      const baris = bungkus(b.teks, 18, LEBAR_ISI, 'F2');
      tulisBaris(baris, TEPI, 18, 'F2', 24);
      y -= 6;
    } else if (b.jenis === 'sub') {
      pastikan(60);
      y -= 10;
      tulisBaris(bungkus(b.teks, 13, LEBAR_ISI, 'F2'), TEPI, 13, 'F2', 18);
      y -= 2;
    } else if (b.jenis === 'paragraf' || b.jenis === 'catatan') {
      const ukuran = b.jenis === 'catatan' ? 9.5 : 10.5;
      tulisBaris(bungkus(b.teks, ukuran, LEBAR_ISI, 'F1'), TEPI, ukuran, 'F1', ukuran + 4.5);
      y -= 4;
    } else if (b.jenis === 'poin' || b.jenis === 'langkah') {
      b.isi.forEach((item, i) => {
        const tanda = b.jenis === 'langkah' ? `${i + 1}.` : '-';
        const baris = bungkus(item, 10.5, LEBAR_ISI - 18, 'F1');
        baris.forEach((t, j) => {
          pastikan(15);
          y -= 15;
          if (j === 0) tulis(tanda, TEPI + 2, 10.5, 'F1');
          tulis(t, TEPI + 18, 10.5, 'F1');
        });
      });
      y -= 4;
    } else if (b.jenis === 'kode') {
      const baris = [];
      for (const t of asciiSaja(b.teks).split('\n')) {
        const maks = Math.floor((LEBAR_ISI - 12) / (600 * 9 / 1000));
        for (let i = 0; i < Math.max(t.length, 1); i += maks) baris.push(t.slice(i, i + maks));
      }
      tulisBaris(baris, TEPI + 8, 9, 'F3', 12);
      y -= 6;
    } else if (b.jenis === 'jarak') {
      y -= b.tinggi || 8;
    }
  }
  halamanBaru();

  // Susun berkas PDF
  const objek = [];
  objek[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  objek[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>';
  objek[4] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>';
  objek[5] = '<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding >>';
  const kids = [];
  halaman.forEach((h, i) => {
    const nomor = `Halaman ${i + 1} dari ${halaman.length}`;
    const isi = [
      ...h,
      `BT /F1 8.5 Tf ${(HALAMAN_L - TEPI - lebarTeks(nomor, 8.5)).toFixed(2)} 30 Td (${nomor}) Tj ET`,
    ].join('\n');
    const nPage = 6 + i * 2;
    const nIsi = nPage + 1;
    kids.push(`${nPage} 0 R`);
    objek[nPage] =
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${HALAMAN_L} ${HALAMAN_T}] ` +
      `/Resources << /Font << /F1 3 0 R /F2 4 0 R /F3 5 0 R >> >> /Contents ${nIsi} 0 R >>`;
    objek[nIsi] = `<< /Length ${isi.length} >>\nstream\n${isi}\nendstream`;
  });
  objek[2] = `<< /Type /Pages /Kids [${kids.join(' ')}] /Count ${kids.length} >>`;

  let keluaran = '%PDF-1.4\n';
  const posisi = [];
  for (let n = 1; n < objek.length; n++) {
    posisi[n] = keluaran.length;
    keluaran += `${n} 0 obj\n${objek[n]}\nendobj\n`;
  }
  const xref = keluaran.length;
  keluaran += `xref\n0 ${objek.length}\n0000000000 65535 f \n`;
  for (let n = 1; n < objek.length; n++) keluaran += `${String(posisi[n]).padStart(10, '0')} 00000 n \n`;
  keluaran += `trailer\n<< /Size ${objek.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;

  const bytes = new Uint8Array(keluaran.length);
  for (let i = 0; i < keluaran.length; i++) bytes[i] = keluaran.charCodeAt(i) & 0xff;
  return bytes;
}
