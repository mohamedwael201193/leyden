export type ScreenState = 'code' | 'paid';

const FONT = '"Bricolage Grotesque Variable", "Bricolage Grotesque", system-ui, sans-serif';

function sheet(w: number, h: number) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return { c, x: c.getContext('2d')! };
}

/** One dollar: the USDC mark on a milled blue face. */
export function drawCoinFace(mark: CanvasImageSource) {
  const { c, x } = sheet(512, 512);
  x.fillStyle = '#0b53bf';
  x.fillRect(0, 0, 512, 512);
  x.strokeStyle = '#6fa3f5';
  x.lineWidth = 6;
  for (let i = 0; i < 84; i++) {
    const a = (i / 84) * Math.PI * 2;
    x.beginPath();
    x.moveTo(256 + Math.cos(a) * 234, 256 + Math.sin(a) * 234);
    x.lineTo(256 + Math.cos(a) * 252, 256 + Math.sin(a) * 252);
    x.stroke();
  }
  x.beginPath();
  x.arc(256, 256, 224, 0, 7);
  x.stroke();
  x.drawImage(mark, -24, -24, 560, 560);
  return c;
}

/** The tin band around the foot of the jar, with the name pressed into it. */
export function drawFoil() {
  const { c, x } = sheet(4096, 256);
  x.fillStyle = '#dfe5ea';
  x.fillRect(0, 0, 4096, 256);
  for (let i = 0; i < 900; i++) {
    const at = (i * 911) % 4096;
    x.fillStyle = i % 2 ? 'rgba(255,255,255,.16)' : 'rgba(70,90,110,.09)';
    x.fillRect(at, 0, 2 + (i % 5), 256);
  }
  x.font = `800 150px ${FONT}`;
  x.textBaseline = 'middle';
  x.textAlign = 'center';
  for (let i = 0; i < 3; i++) {
    const at = 4096 * ((i + 0.5) / 3);
    x.fillStyle = 'rgba(255,255,255,.95)';
    x.fillText('Leyden', at + 3, 136);
    x.fillStyle = '#17202b';
    x.fillText('Leyden', at, 132);
  }
  return c;
}

/** The shop's screen. The code on it is a real one and opens this site. */
export function drawScreen(x: CanvasRenderingContext2D, state: ScreenState, code: boolean[][], price: string) {
  const W = 640;
  const H = 800;
  x.textAlign = 'center';
  x.textBaseline = 'alphabetic';
  if (state === 'paid') {
    x.fillStyle = '#0f8a4c';
    x.fillRect(0, 0, W, H);
    x.strokeStyle = '#ffffff';
    x.lineWidth = 46;
    x.lineCap = 'round';
    x.lineJoin = 'round';
    x.beginPath();
    x.moveTo(190, 330);
    x.lineTo(285, 425);
    x.lineTo(460, 230);
    x.stroke();
    x.fillStyle = '#ffffff';
    x.font = `800 118px ${FONT}`;
    x.fillText('Paid', W / 2, 610);
    x.font = `600 62px ${FONT}`;
    x.fillText(price, W / 2, 700);
    return;
  }
  x.fillStyle = '#ffffff';
  x.fillRect(0, 0, W, H);
  x.fillStyle = '#17202b';
  x.font = `800 104px ${FONT}`;
  x.fillText(price, W / 2, 138);
  const n = code.length;
  const size = 500;
  const cell = size / n;
  const left = (W - size) / 2;
  const top = 190;
  for (let r = 0; r < n; r++) {
    for (let k = 0; k < n; k++) {
      if (code[r]![k]) x.fillRect(left + k * cell, top + r * cell, cell + 0.6, cell + 0.6);
    }
  }
  x.font = `600 46px ${FONT}`;
  x.fillText('Scan to pay', W / 2, 758);
}
