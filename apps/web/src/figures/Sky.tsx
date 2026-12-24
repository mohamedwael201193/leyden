import { useEffect, useRef } from 'react';

const FRAGMENT = `#version 300 es
precision highp float;
uniform vec2 size;
uniform float time;
uniform vec2 pointer;
out vec4 color;

float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
float cloud(vec2 p) {
  float v = 0.0, a = 0.5;
  mat2 turn = mat2(0.8, 0.6, -0.6, 0.8);
  for (int i = 0; i < 6; i++) { v += a * noise(p); p = turn * p * 2.03; a *= 0.5; }
  return v;
}
float bolt(vec2 p, float seed, float x, float slope) {
  float n = 0.0, a = 0.16, f = 2.6;
  for (int i = 0; i < 5; i++) { n += (noise(vec2(p.y * f + seed * 17.0, seed)) - 0.5) * a; a *= 0.55; f *= 2.1; }
  return abs(p.x - x - slope * p.y - n);
}

void main() {
  vec2 p = (gl_FragCoord.xy - 0.5 * size) / size.y;
  float t = time;
  vec3 night = mix(vec3(0.043, 0.070, 0.125), vec3(0.070, 0.110, 0.195), smoothstep(-0.6, 0.7, p.y));
  float c = cloud(p * 1.7 + vec2(t * 0.018, t * 0.006));
  float d = cloud(p * 3.1 - vec2(t * 0.03, 0.0) + c);
  vec3 col = mix(night, vec3(0.165, 0.235, 0.390), smoothstep(0.30, 0.80, c * d * 2.0) * 0.95);

  float beat = 3.4;
  float k = floor(t / beat);
  float s = fract(t / beat) * beat;
  float on = exp(-s * 3.2) * step(s, 1.6) * (0.55 + 0.45 * sin(s * 60.0));
  float where = (hash(vec2(k, 3.1)) - 0.5) * 1.5 + pointer.x * 0.25;
  float line = bolt(p, k + 1.0, where, 0.12);
  float fork = bolt(p + vec2(0.0, 0.1), k + 9.0, where + 0.08, -0.38);
  float glow = 0.0052 / (line + 0.0012) + 0.0011 / (fork + 0.0014) * smoothstep(0.1, -0.25, p.y);
  col += vec3(1.0, 0.86, 0.35) * glow * on;
  col += vec3(0.42, 0.52, 0.80) * on * smoothstep(0.35, 0.9, c) * 0.55;
  color = vec4(col, 1.0);
}`;

/** A slow night sky with one real shader and an occasional strike. It rests off screen and under reduced motion. */
export function Sky() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    const gl = canvas?.getContext('webgl2', { antialias: false, powerPreference: 'low-power' });
    if (!canvas || !gl) return;
    const make = (type: number, source: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, source);
      gl.compileShader(s);
      return s;
    };
    const program = gl.createProgram()!;
    gl.attachShader(program, make(gl.VERTEX_SHADER, '#version 300 es\nvoid main(){vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);gl_Position=vec4(p*2.-1.,0,1);}'));
    gl.attachShader(program, make(gl.FRAGMENT_SHADER, FRAGMENT));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return;
    gl.useProgram(program);
    const [size, time, pointer] = ['size', 'time', 'pointer'].map((n) => gl.getUniformLocation(program, n));
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    let raf = 0;
    let seen = false;
    let last = 0;
    let px = 0;
    const draw = (now: number) => {
      gl.uniform2f(size!, canvas.width, canvas.height);
      gl.uniform1f(time!, now / 1000);
      gl.uniform2f(pointer!, px, 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };
    const fit = () => {
      const k = Math.min(devicePixelRatio || 1, 1.25) * 0.75;
      canvas.width = Math.max(1, Math.round(canvas.clientWidth * k));
      canvas.height = Math.max(1, Math.round(canvas.clientHeight * k));
      gl.viewport(0, 0, canvas.width, canvas.height);
      draw(still ? 2600 : performance.now());
    };
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      if (!seen || document.hidden || now - last < 30) return;
      last = now;
      draw(now);
    };
    const move = (e: PointerEvent) => {
      px = (e.clientX / innerWidth) * 2 - 1;
    };
    const ro = new ResizeObserver(fit);
    ro.observe(canvas);
    const io = new IntersectionObserver(([e]) => {
      seen = !!e?.isIntersecting;
    });
    io.observe(canvas);
    if (!still) {
      raf = requestAnimationFrame(loop);
      addEventListener('pointermove', move, { passive: true });
    }
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      io.disconnect();
      removeEventListener('pointermove', move);
    };
  }, []);
  return <canvas ref={ref} className="sky" aria-hidden />;
}
