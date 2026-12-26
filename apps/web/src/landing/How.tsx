import { motion, useMotionValueEvent, useScroll, useTransform } from 'framer-motion';
import { useRef, useState } from 'react';

import { Machine, type Moment } from '../figures/Machine';

const STEPS: { title: string; text: string; moment: Moment; label: string }[] = [
  { title: 'Your dollars go in the jar', text: 'You approve the exact amount once. The contract reads the shop’s own bill and locks the dollars under it.', moment: 'lock', label: 'Dollars move from a phone into the jar' },
  { title: 'A provider pays the shop', text: 'It promises first, with money of its own behind the promise. Then it pays the Lightning code within seconds.', moment: 'pay', label: 'The provider sends a spark to the shop' },
  { title: 'The shop’s receipt opens the jar', text: 'Every Lightning payment gives back a secret. That secret is the only key.', moment: 'secret', label: 'The shop turns green and a key travels back' },
  { title: 'You keep the proof', text: 'The provider gets its dollars. You get a receipt that anyone can check.', moment: 'open', label: 'The jar opens and the dollars reach the provider' },
];

export function How() {
  const ref = useRef<HTMLElement>(null);
  const { scrollYProgress } = useScroll({ target: ref, offset: ['start start', 'end end'] });
  const [step, setStep] = useState(0);
  const bar = useTransform(scrollYProgress, [0.02, 0.96], [0, 1]);
  useMotionValueEvent(scrollYProgress, 'change', (p) => setStep(Math.min(STEPS.length - 1, Math.max(0, Math.floor(p * STEPS.length)))));
  const go = (i: number) => {
    const el = ref.current;
    if (!el) return;
    const room = el.offsetHeight - innerHeight;
    scrollTo({ top: el.offsetTop + (room * (i + 0.5)) / STEPS.length, behavior: 'smooth' });
  };
  return (
    <section className="how" id="how" ref={ref} aria-labelledby="how-title">
      <div className="how__pin">
        <div className="wrap how__grid">
          <div className="how__copy">
            <h2 id="how-title">Four steps, one signature</h2>
            <ol>
              <motion.span className="how__bar" style={{ scaleY: bar }} aria-hidden />
              {STEPS.map((s, i) => (
                <li key={s.title} className={i === step ? 'is-on' : i < step ? 'is-done' : ''}>
                  <button type="button" onClick={() => go(i)} aria-current={i === step ? 'step' : undefined}>
                    <span className="how__n num">{i + 1}</span>
                    <span>
                      <strong>{s.title}</strong>
                      <motion.span className="how__text" initial={false} animate={{ height: i === step ? 'auto' : 0, opacity: i === step ? 1 : 0 }} transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}>
                        <span>{s.text}</span>
                      </motion.span>
                    </span>
                  </button>
                </li>
              ))}
            </ol>
          </div>
          <div className="how__stage">
            <Machine moment={STEPS[step]!.moment} label={STEPS[step]!.label} />
          </div>
        </div>
      </div>
    </section>
  );
}
