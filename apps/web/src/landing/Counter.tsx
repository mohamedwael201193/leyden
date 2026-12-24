import { Reveal } from '../ui/Reveal';

export function Counter() {
  return (
    <section className="counter" aria-labelledby="counter-title">
      <picture>
        <source media="(max-width: 700px)" srcSet="/photos/tray-phone.webp" />
        <img src="/photos/tray.webp" srcSet="/photos/tray-960.webp 960w, /photos/tray.webp 1920w" sizes="100vw" alt="A waiter carries a tray of four coffees along a wooden bar" loading="lazy" />
      </picture>
      <div className="wrap">
        <Reveal className="counter__card">
          <h2 id="counter-title">The shop only sees a paid code</h2>
          <p>It keeps its till, its app and its habits. It never has to hear the word Stellar.</p>
        </Reveal>
      </div>
    </section>
  );
}
