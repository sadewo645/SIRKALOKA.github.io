import { useEffect, useRef, useState } from 'react';
import { muatSkrip, QR_PEMBACA_SRC } from './muatSkrip';

// Memindai QR lewat kamera HP. Pakai BarcodeDetector bawaan browser bila ada
// (Chrome Android), selain itu jsQR. Kamera hanya bisa dibuka lewat HTTPS.
export default function PemindaiQR({ onHasil, onTutup }) {
  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const [pesan, setPesan] = useState('Membuka kamera...');

  useEffect(() => {
    let stream = null;
    let berhenti = false;
    let timer = null;

    const selesai = (teks) => {
      if (berhenti) return;
      berhenti = true;
      onHasil(String(teks || '').trim());
    };

    const mulai = async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        setPesan('Browser ini tidak bisa membuka kamera. Ketik kode secara manual.');
        return;
      }
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' } },
          audio: false,
        });
      } catch (e) {
        setPesan(
          e?.name === 'NotAllowedError'
            ? 'Izin kamera ditolak. Izinkan kamera di pengaturan browser, atau ketik kode secara manual.'
            : 'Kamera tidak bisa dibuka. Ketik kode secara manual.'
        );
        return;
      }
      if (berhenti) return;
      const video = videoRef.current;
      video.srcObject = stream;
      video.setAttribute('playsinline', 'true');
      await video.play().catch(() => {});
      setPesan('Arahkan kamera ke kode QR warga.');

      let detektor = null;
      if ('BarcodeDetector' in window) {
        try {
          const format = await window.BarcodeDetector.getSupportedFormats();
          if (format.includes('qr_code')) detektor = new window.BarcodeDetector({ formats: ['qr_code'] });
        } catch (e) {
          detektor = null;
        }
      }
      let jsQR = null;
      if (!detektor) {
        try {
          jsQR = await muatSkrip(QR_PEMBACA_SRC, 'jsQR');
        } catch (e) {
          setPesan(e.message);
          return;
        }
      }

      const pindai = async () => {
        if (berhenti) return;
        try {
          if (video.readyState >= 2) {
            if (detektor) {
              const hasil = await detektor.detect(video);
              if (hasil && hasil[0]?.rawValue) return selesai(hasil[0].rawValue);
            } else {
              const c = canvasRef.current;
              const w = video.videoWidth;
              const h = video.videoHeight;
              if (w && h) {
                const skala = Math.min(1, 640 / Math.max(w, h));
                c.width = Math.round(w * skala);
                c.height = Math.round(h * skala);
                const ctx = c.getContext('2d', { willReadFrequently: true });
                ctx.drawImage(video, 0, 0, c.width, c.height);
                const img = ctx.getImageData(0, 0, c.width, c.height);
                const kode = jsQR(img.data, c.width, c.height, { inversionAttempts: 'dontInvert' });
                if (kode?.data) return selesai(kode.data);
              }
            }
          }
        } catch (e) {
          // abaikan frame yang gagal dibaca
        }
        timer = setTimeout(pindai, 200);
      };
      pindai();
    };

    mulai();
    return () => {
      berhenti = true;
      if (timer) clearTimeout(timer);
      if (stream) stream.getTracks().forEach((t) => t.stop());
    };
  }, [onHasil]);

  return (
    <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4">
      <div className="bg-white rounded-3xl p-4 w-full max-w-sm space-y-3">
        <div className="relative rounded-2xl overflow-hidden bg-black aspect-square">
          <video ref={videoRef} className="w-full h-full object-cover" muted playsInline />
          <div className="absolute inset-8 border-4 border-white/80 rounded-2xl pointer-events-none" />
        </div>
        <canvas ref={canvasRef} className="hidden" />
        <p className="text-xs text-center text-gray-600 font-semibold">{pesan}</p>
        <button
          type="button"
          onClick={onTutup}
          className="w-full py-3 rounded-2xl border border-gray-300 text-sm font-bold text-slate-700"
        >
          Tutup
        </button>
      </div>
    </div>
  );
}
