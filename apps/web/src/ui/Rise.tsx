import { motion, useReducedMotion } from 'framer-motion';

/** A headline whose words rise out of a line, once. `\n` begins a new line. Screen readers get the whole sentence. */
export function Rise({ text, as = 'h2', className, delay = 0, now = false }: { text: string; as?: 'h1' | 'h2' | 'h3'; className?: string; delay?: number; now?: boolean }) {
  const still = useReducedMotion();
  const Tag = motion[as];
  const play = now ? { animate: 'show' } : { whileInView: 'show', viewport: { once: true, amount: 0.3 } };
  return (
    <Tag className={className} aria-label={text.replace('\n', ' ')} initial={still ? 'show' : 'hide'} {...play}>
      <span aria-hidden>
        {text.split(/ |(?=\n)/).map((word, i) => (
          <span key={i}>
            {word.startsWith('\n') && <br />}
            <span className="rise-mask">
              <motion.span
                style={{ display: 'inline-block' }}
                variants={{ hide: { y: '108%' }, show: { y: '0%', transition: { duration: 0.8, ease: [0.16, 1, 0.3, 1], delay: delay + i * 0.045 } } }}
              >
                {word.trim()}
              </motion.span>
            </span>{' '}
          </span>
        ))}
      </span>
    </Tag>
  );
}
