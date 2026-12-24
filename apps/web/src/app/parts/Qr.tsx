import QRCode from 'qrcode';
import { useState } from 'react';

/** A Lightning code as crisp squares, drawn here so no picture service ever sees the invoice. */
export function QrCode({ text, label = 'Lightning code to scan', className = 'till__qr' }: { text: string; label?: string; className?: string }) {
  const { modules } = QRCode.create(text.toUpperCase(), { errorCorrectionLevel: 'L' });
  const n = modules.size;
  let d = '';
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (modules.get(r, c)) d += `M${c} ${r}h1v1h-1z`;
  return (
    <svg className={className} viewBox={`-3 -3 ${n + 6} ${n + 6}`} role="img" aria-label={label} shapeRendering="crispEdges">
      <rect x="-3" y="-3" width={n + 6} height={n + 6} fill="#fff" />
      <path d={d} fill="#17202b" />
    </svg>
  );
}

export function CopyButton({ text, className = 'btn btn--sm' }: { text: string; className?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className={className}
      onClick={async () => {
        await navigator.clipboard.writeText(text);
        setDone(true);
        setTimeout(() => setDone(false), 1600);
      }}
    >
      {done ? 'Copied' : 'Copy the code'}
    </button>
  );
}
