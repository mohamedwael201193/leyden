// A button for any web page: whoever presses it pays your Lightning code with dollars on Stellar, and you get bitcoin.
//
//   <script src="https://leyden-pay.vercel.app/button.js"></script>
//   <leyden-pay code="you@your-wallet.com" dollars="2"></leyden-pay>
//
// `code` is a Lightning address, an LNURL code, or an invoice that your own wallet has made. When it is paid the element says so
// with a "paid" event, and `event.detail` has { invoice, hash, secret }. The secret is the receipt: sha256(secret) is the hash.
//
// A visitor can make their own browser say anything. So before you hand something over, let your server compare the secret with an
// invoice that it asked your own wallet for. Nobody can know that secret before the invoice is paid.
//
// No account, no key, no cookie, and nothing is loaded before somebody presses the button.
(() => {
  if (customElements.get('leyden-pay')) return;
  const home = new URL(document.currentScript?.src ?? 'https://leyden-pay.vercel.app/').origin;
  const hex = (bytes) => Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join('');
  const bytes = (text) => Uint8Array.from(text.match(/../g) ?? [], (b) => parseInt(b, 16));
  const fits = async (secret, hash) => /^[0-9a-f]{64}$/.test(secret) && hex(await crypto.subtle.digest('SHA-256', bytes(secret))) === hash;

  class LeydenPay extends HTMLElement {
    static observedAttributes = ['code', 'dollars', 'label'];
    #button;
    #words;
    #window = null;
    #paid = false;
    #hear = (e) => void this.#answer(e);

    constructor() {
      super();
      const root = this.attachShadow({ mode: 'open' });
      root.innerHTML = `<style>
        :host { display: inline-block }
        button { display: inline-flex; align-items: center; gap: 10px; min-height: 52px; padding: 0 24px 0 18px; border: 2px solid #17202b; border-radius: 999px;
          background: #ffd21f; color: #17202b; font: 650 17px/1.2 system-ui, sans-serif; cursor: pointer; transition: background-color .2s, color .2s, transform .15s }
        button:hover { background: #17202b; color: #ffd21f }
        button:active { transform: scale(.98) }
        button:focus-visible { outline: 3px solid #1444c9; outline-offset: 3px }
        button[data-paid] { background: #0b7a43; border-color: #0b7a43; color: #fff; cursor: default }
        svg { flex: none }
      </style><button type="button" part="button"><svg viewBox="0 0 48 48" width="26" height="26" fill="currentColor" aria-hidden="true"><circle cx="24" cy="5.2" r="4.2"/><path d="M22.4 8h3.2v5h-3.2zM11.4 12.6h25.2a2.4 2.4 0 0 1 2.4 2.4v.8a2.4 2.4 0 0 1-2.4 2.4H11.4A2.4 2.4 0 0 1 9 15.8V15a2.4 2.4 0 0 1 2.4-2.4z"/><path d="M11 21h15.5l-8 11.2h6.1L21 45h-4a6 6 0 0 1-6-6zM31 21h6v18a6 6 0 0 1-6 6h-4.6l7-16.4h-6.8z"/></svg><span></span></button>`;
      this.#button = root.querySelector('button');
      this.#words = root.querySelector('span');
      this.#button.addEventListener('click', () => this.#open());
    }
    connectedCallback() {
      addEventListener('message', this.#hear);
      this.#say();
    }
    disconnectedCallback() {
      removeEventListener('message', this.#hear);
    }
    attributeChangedCallback() {
      this.#paid = false;
      this.#say();
    }

    #say() {
      const dollars = this.getAttribute('dollars');
      this.#words.textContent = this.#paid ? 'Paid' : this.getAttribute('label') || (dollars ? `Pay $${dollars} from Stellar` : 'Pay from Stellar');
      this.#button.toggleAttribute('data-paid', this.#paid);
    }
    #open() {
      const code = this.getAttribute('code');
      if (!code || this.#paid) return;
      const to = new URL('/app', home);
      to.searchParams.set('code', code);
      if (this.getAttribute('dollars')) to.searchParams.set('amount', this.getAttribute('dollars'));
      // Only this page gets the receipt.
      to.searchParams.set('for', location.origin);
      this.#window = open(to, 'leyden', 'popup,width=480,height=860');
    }
    async #answer(e) {
      if (e.origin !== home || !this.#window || e.source !== this.#window || e.data?.leyden !== 'paid') return;
      const { invoice, hash, secret } = e.data;
      if (!(await fits(String(secret), String(hash)))) return;
      this.#paid = true;
      this.#say();
      this.dispatchEvent(new CustomEvent('paid', { bubbles: true, composed: true, detail: { invoice, hash, secret } }));
    }
  }
  customElements.define('leyden-pay', LeydenPay);
})();
