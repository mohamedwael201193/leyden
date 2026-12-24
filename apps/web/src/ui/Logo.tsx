/** The mark is the jar itself. The spark is the space left between its two halves. */
export function Mark({ size = 34 }: { size?: number }) {
  return (
    <svg viewBox="0 0 48 48" width={size} height={size} aria-hidden>
      <circle cx="24" cy="5.2" r="4.2" fill="currentColor" />
      <rect x="22.4" y="8" width="3.2" height="6" fill="currentColor" />
      <rect x="9" y="12.6" width="30" height="5.6" rx="2.4" fill="currentColor" />
      <path d="M11 21 H26.5 L18.5 32.2 H24.6 L21 45 H17 A6 6 0 0 1 11 39 Z" fill="currentColor" />
      <path d="M31 21 H37 V39 A6 6 0 0 1 31 45 H26.4 L33.4 28.6 H26.6 Z" fill="currentColor" />
    </svg>
  );
}

export function Logo({ size = 34 }: { size?: number }) {
  return (
    <span className="logo">
      <Mark size={size} />
      <span>Leyden</span>
    </span>
  );
}
