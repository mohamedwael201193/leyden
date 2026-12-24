import jsQR from 'jsqr';
import { X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

/** Reads a code with the camera. The picture never leaves the device. */
export function Scanner({ onCode, onClose }: { onCode: (text: string) => void; onClose: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [problem, setProblem] = useState<string | null>(null);
  // The parent renders often. The camera must not restart each time it does.
  const said = useRef({ onCode, onClose });
  said.current = { onCode, onClose };
  useEffect(() => {
    let raf = 0;
    let stream: MediaStream | undefined;
    let gone = false;
    const canvas = document.createElement('canvas');
    const x = canvas.getContext('2d', { willReadFrequently: true })!;
    const look = () => {
      const v = video.current;
      if (v && v.readyState >= 2) {
        const k = Math.min(1, 720 / v.videoWidth);
        canvas.width = v.videoWidth * k;
        canvas.height = v.videoHeight * k;
        x.drawImage(v, 0, 0, canvas.width, canvas.height);
        const found = jsQR(x.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height, { inversionAttempts: 'dontInvert' });
        if (found?.data) return said.current.onCode(found.data);
      }
      raf = requestAnimationFrame(look);
    };
    navigator.mediaDevices
      ?.getUserMedia({ video: { facingMode: 'environment' } })
      .then((s) => {
        if (gone) return s.getTracks().forEach((t) => t.stop());
        stream = s;
        video.current!.srcObject = s;
        void video.current!.play();
        raf = requestAnimationFrame(look);
      })
      .catch(() => setProblem('The camera did not open. Allow it in your browser, or paste the code.'));
    if (!navigator.mediaDevices) setProblem('This browser has no camera access. Paste the code instead.');
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && said.current.onClose();
    addEventListener('keydown', esc);
    return () => {
      gone = true;
      cancelAnimationFrame(raf);
      stream?.getTracks().forEach((t) => t.stop());
      removeEventListener('keydown', esc);
    };
  }, []);
  return (
    <div className="scan" role="dialog" aria-modal="true" aria-label="Scan a Lightning code">
      <button type="button" className="scan__x" onClick={onClose} aria-label="Close the camera" autoFocus>
        <X size={26} />
      </button>
      {problem ? <p>{problem}</p> : <video ref={video} playsInline muted />}
      {!problem && <span className="scan__frame" aria-hidden />}
    </div>
  );
}
