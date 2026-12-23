// Memuat pustaka dari CDN sekali saja (pola sama dengan Chart.js di dasbor).
const janji = {};

export const QR_PEMBUAT_SRC = 'https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/qrcode.min.js';
export const QR_PEMBACA_SRC = 'https://cdn.jsdelivr.net/npm/jsqr@1.4.0/dist/jsQR.min.js';

export function muatSkrip(src, namaGlobal) {
  if (typeof window === 'undefined') return Promise.reject(new Error('Hanya di browser'));
  if (window[namaGlobal]) return Promise.resolve(window[namaGlobal]);
  if (!janji[src]) {
    janji[src] = new Promise((resolve, reject) => {
      const el = document.createElement('script');
      el.src = src;
      el.async = true;
      el.onload = () => (window[namaGlobal] ? resolve(window[namaGlobal]) : reject(new Error('Pustaka gagal dimuat')));
      el.onerror = () => {
        delete janji[src];
        reject(new Error('Pustaka gagal dimuat. Periksa koneksi internet.'));
      };
      document.head.appendChild(el);
    });
  }
  return janji[src];
}
