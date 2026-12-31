import { NWCClient } from '@getalby/sdk';
import { checkReceipt, decodeInvoice, invoiceFrom, openAddress, readCode } from '@leyden/pay';
import { devices, expect, test, type Page } from '@playwright/test';

/** Every test is a new person: a fresh browser without a wallet. */
async function getWallet(page: Page) {
  await page.getByRole('button', { name: /Just try it/ }).click();
}

function watch(page: Page) {
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(e.message));
  return problems;
}

for (const [name, width, height] of [['phone', 390, 844], ['small phone', 360, 640], ['old phone', 375, 667], ['tablet', 768, 1024], ['desktop', 1440, 900]] as const) {
  test(`the landing page fits a ${name} and throws nothing`, async ({ browser }) => {
    const page = await browser.newPage({ viewport: { width, height } });
    const problems = watch(page);
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1 })).toContainText('The shop wants bitcoin');
    // On the smaller screens the picture is below the words, and no line may run into it.
    const words = (await page.locator('.hero__net').boundingBox())!;
    const picture = (await page.locator('.hero__scene').boundingBox())!;
    const card = await page.locator('.hero .live').boundingBox();
    if (width <= 1000) {
      expect(words.y + words.height).toBeLessThanOrEqual(picture.y);
      expect(words.x).toBeGreaterThanOrEqual(12);
      if (card) {
        expect(picture.y + picture.height).toBeLessThanOrEqual(card.y + 1);
        expect(card.x).toBeGreaterThanOrEqual(12);
      }
    } else expect((await page.locator('.hero h1').boundingBox())!.x).toBeLessThan(picture.x);
    await page.locator('#who').scrollIntoViewIfNeeded();
    await expect(page.locator('#who')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    expect(problems).toEqual([]);
    await page.close();
  });
}

test('a stranger buys an espresso, and the shop’s own wallet confirms it', async ({ page }) => {
  const problems = watch(page);
  await page.goto('/app');
  await getWallet(page);
  await page.getByRole('button', { name: /An espresso/ }).click();
  await expect(page.getByRole('heading', { name: 'The contract has read the bill' })).toBeVisible();
  await expect(page.getByText('Your browser reads the same.')).toBeVisible();
  await page.getByRole('button', { name: /in the jar$/ }).click();
  await expect(page.getByRole('heading', { name: /^Shop paid in/ })).toBeVisible();
  await page.getByRole('button', { name: 'Ask the shop' }).click();
  await expect(page.getByText('says: paid')).toBeVisible();
  await expect(page.getByRole('link', { name: /See it on Stellar/ })).toHaveAttribute('href', /stellar\.expert\/explorer\/testnet\/tx\/[0-9a-f]{64}/);
  expect(problems).toEqual([]);
});

test('the live contract reads a bill on the landing page, and refuses it with one letter changed', async ({ page }) => {
  await page.goto('/?nolenis');
  const section = page.locator('#read');
  await section.scrollIntoViewIfNeeded();
  await expect(section.getByText('1,636 sats')).toBeVisible();
  await section.locator('.bill__text i').nth(90).click();
  await expect(section.getByText('Refused by the contract')).toBeVisible();
  await section.getByRole('button', { name: 'Put the letter back' }).click();
  await expect(section.getByText('1,636 sats')).toBeVisible();
});

test('a second provider offers its price for an address, and is paid only when somebody picks it', async ({ page }) => {
  await page.goto('/app?code=refund@lnurl.mutinynet.com&amount=0.20');
  await getWallet(page);
  await page.getByRole('button', { name: 'Get a price for $0.20' }).click();
  await page.getByRole('button', { name: 'Ask the other providers for their price' }).click();
  const other = page.getByRole('listitem').filter({ hasText: 'no broken promise' });
  await other.getByRole('button', { name: 'Choose' }).click();
  await expect(other.getByText('Chosen')).toBeVisible();
  await page.getByRole('button', { name: /in the jar$/ }).click();
  await expect(page.getByRole('heading', { name: /^Paid in/ })).toBeVisible();
});

test('a link fills in a Lightning address and an amount, and pays nothing by itself', async ({ page }) => {
  await page.goto('/app?code=refund@lnurl.mutinynet.com&amount=1.50');
  await getWallet(page);
  await expect(page.getByRole('heading', { name: 'How much should it get?' })).toBeVisible();
  await expect(page.getByLabel(/Or type the dollars/)).toHaveValue('1.50');
  await page.getByRole('button', { name: 'Get a price for $1.50' }).click();
  await expect(page.getByRole('button', { name: /in the jar$/ })).toBeVisible();
});

test.describe('on a phone', () => {
  const { viewport, userAgent, deviceScaleFactor, isMobile, hasTouch } = devices['Pixel 7'];
  test.use({ viewport, userAgent, deviceScaleFactor, isMobile, hasTouch });

  test('a shopkeeper sells for $1.25, closes the page in the middle, and still gets the dollars', async ({ page }) => {
    await page.goto('/app/shop');
    await getWallet(page);
    for (const key of ['1', '.', '2', '5']) await page.getByRole('button', { name: key, exact: true }).click();
    await page.getByRole('button', { name: 'Charge $1.25' }).click();
    await expect(page.getByText('Scan with a Lightning wallet on Mutinynet')).toBeVisible();
    await page.reload();
    await expect(page.getByText('Scan with a Lightning wallet on Mutinynet')).toBeVisible();
    await page.getByRole('button', { name: 'Let our demo customer pay it' }).click();
    await expect(page.getByRole('heading', { name: 'Paid', exact: true })).toBeVisible();
    await expect(page.getByText(/^1 payment, already in your wallet/)).toBeVisible();
    const file = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Save as CSV' }).click();
    expect((await file).suggestedFilename()).toMatch(/^leyden-sales-.*\.csv$/);
  });
});

test('the first screen shows a payment and a refused forgery before anybody presses anything', async ({ page }) => {
  await page.goto('/');
  const live = page.getByRole('list', { name: 'What this page has checked while it opened' });
  await expect(live.getByText(/sats arrived/)).toBeVisible();
  await expect(live.getByText('A bill with one wrong letter was refused')).toBeVisible();
});

test("the visitor's own browser checks every claim", async ({ page }) => {
  await page.goto('/app/proof');
  await page.getByRole('button', { name: 'Check it all now' }).click();
  await expect(page.getByRole('button', { name: 'Check again' })).toBeVisible({ timeout: 90_000 });
  await expect(page.locator('.self__sum')).toHaveText(/^\d+ of \d+ checks hold(, and \d+ could not be made from here)?\.$/);
  expect(await page.locator('.self li.is-ok').count()).toBeGreaterThan(40);
});

test('the contract refuses every way to cheat, in front of the visitor', async ({ page }) => {
  await page.goto('/app/proof');
  const tries = page.locator('.try');
  await expect(tries).toHaveCount(6);
  // An honest payment has to pass, or refusing everything would look just as good.
  await tries.first().getByRole('button').click();
  await expect(tries.first().getByRole('status')).toHaveText('The contract would take it');
  for (const [i, answer] of ['WrongChecksum', 'TooExpensive', 'WrongSecret', 'Closed', 'Closed'].entries()) {
    await tries.nth(i + 1).getByRole('button').click();
    await expect(tries.nth(i + 1).getByRole('status')).toHaveText(`Refused by the contract: ${answer}`);
  }
});

test('the provider stays silent, and the dollars come home', async ({ page }) => {
  test.setTimeout(260_000);
  await page.goto('/app?try=refund');
  await getWallet(page);
  await page.getByRole('button', { name: /An espresso/ }).click();
  await page.getByRole('button', { name: /in the jar$/ }).click();
  await expect(page.getByRole('heading', { name: 'Nobody answers' })).toBeVisible();
  // Nobody has to press anything, and a reload changes nothing.
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Nobody answers' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Your dollars are home' })).toBeVisible({ timeout: 200_000 });
});

test('whoever walks away from a silent provider gets the dollars back on any page', async ({ page }) => {
  test.setTimeout(260_000);
  await page.goto('/app?try=refund');
  await getWallet(page);
  await page.getByRole('button', { name: /An espresso/ }).click();
  await page.getByRole('button', { name: /in the jar$/ }).click();
  await expect(page.getByRole('heading', { name: 'Nobody answers' })).toBeVisible();
  await page.goto('/app/proof');
  await expect(page.locator('.in-jar')).toContainText(/in the jar\. If nobody promises, they go home in \d:\d\d/);
  await expect(page.locator('.in-jar')).toContainText('came home', { timeout: 200_000 });
});

test('a reload in the middle of a payment ends at the receipt', async ({ page }) => {
  await page.goto('/app');
  await getWallet(page);
  await page.getByRole('button', { name: /An espresso/ }).click();
  await page.getByRole('button', { name: /in the jar$/ }).click();
  // Remembered before it leaves the browser.
  await expect.poll(() => page.evaluate(() => localStorage.getItem('leyden.payments') ?? '')).toContain('lockTx');
  await page.reload();
  await expect(page.getByRole('heading', { name: /^Shop paid in \d+ seconds$/ })).toBeVisible({ timeout: 90_000 });
});

test('somebody else’s Lightning library pays from the tab, and cannot spend more than is on it', async ({ page }) => {
  await page.goto('/app/tab');
  await page.getByRole('button', { name: /Just try it/ }).click();
  await page.getByRole('button', { name: 'Put $1 on a tab' }).click();
  await page.getByText('Pay from another Lightning app').click();
  await page.getByRole('button', { name: 'Make a link' }).click();
  await expect(page.getByText('Waiting for the app')).toBeVisible();
  // The page gives the link to the clipboard. The test reads it there.
  await page.evaluate(() => (navigator.clipboard.writeText = (t) => Promise.resolve(void ((window as unknown as { link: string }).link = t))));
  await page.getByRole('button', { name: 'Copy the link' }).click();
  const app = new NWCClient({ nostrWalletConnectUrl: await page.evaluate(() => (window as unknown as { link: string }).link) });

  expect(await app.getInfo()).toMatchObject({ alias: 'Leyden', network: 'signet' });
  const before = (await app.getBalance()).balance;
  const code = readCode('refund@lnurl.mutinynet.com');
  if (code.kind !== 'address') throw new Error('That is an address.');
  const shop = await openAddress(code);
  const { invoice } = await invoiceFrom(shop, 21_000n);
  const { preimage } = await app.payInvoice({ invoice: invoice.text });
  expect(await checkReceipt(preimage, invoice.hash)).toBe(true);
  expect((await app.getBalance()).balance).toBeLessThan(before);
  await expect(page.getByRole('img', { name: '1 purchase' })).toBeVisible();

  const { invoice: dear } = await invoiceFrom(shop, 5_000_000n);
  await expect(app.payInvoice({ invoice: dear.text })).rejects.toMatchObject({ code: 'INSUFFICIENT_BALANCE' });
  await page.getByRole('button', { name: 'Take it back' }).click();
  await expect(page.getByRole('button', { name: 'Make a link' })).toBeVisible();
  app.close();
});

test('an open tab pays an ordinary address in a moment, and the slate counts it', async ({ page }) => {
  await page.goto('/app/tab');
  await page.getByRole('button', { name: /Just try it/ }).click();
  // Not one of the three buttons, and too much is said before it is sent.
  const amount = page.getByLabel('Or type any amount in dollars');
  await amount.fill('26');
  await expect(page.getByText('A tab can be from $0.50 to $25.')).toBeVisible();
  await amount.fill('2.50');
  await page.getByRole('button', { name: 'Put $2.50 on a tab' }).click();
  await expect(page.getByText('left of $2.50')).toBeVisible();

  await page.getByRole('link', { name: 'Pay', exact: true }).filter({ visible: true }).click();
  await page.getByRole('button', { name: 'refund@lnurl.mutinynet.com' }).click();
  await page.getByLabel('Or type the dollars it should get').fill('0.05');
  await page.getByRole('button', { name: /Get a price for/ }).click();
  await page.getByRole('button', { name: 'Pay from your tab' }).click();
  const paid = page.getByRole('heading', { name: /^Paid in [\d.]+ seconds/ });
  await expect(paid).toBeVisible();
  console.log(await paid.innerText());
  await page.getByRole('button', { name: 'Ask them' }).click();
  await expect(page.getByText('says: paid')).toBeVisible();

  await page.getByRole('link', { name: 'See your tab' }).click();
  await expect(page.getByRole('img', { name: '1 purchase' })).toBeVisible();
  await page.getByRole('button', { name: 'Close the tab' }).click();
  await expect(page.getByRole('heading', { name: 'One purchase, two transactions' })).toBeVisible();
  await expect(page.getByText('Settled', { exact: true })).toBeVisible();
  // It stays in the list of what this browser paid, as the one transaction that it became.
  await page.goto('/app/payments');
  await expect(page.getByRole('link', { name: /A tab, [1-9]\d* purchases?.*Settled/ })).toHaveAttribute('href', /\/tx\/[0-9a-f]{64}$/);
});

test('a button on another web page pays, and that page checks the receipt by itself', async ({ page, context, baseURL }) => {
  // Somebody else's page, at an address of its own. It has only the two lines.
  const shop = baseURL?.startsWith('http://localhost') ? 'http://localhost:5999' : 'https://shop.example';
  await context.route(`${shop}/**`, (r) =>
    r.fulfill({ contentType: 'text/html', body: `<!doctype html><title>A shop</title><script src="${baseURL}/button.js"></script><leyden-pay code="refund@lnurl.mutinynet.com" dollars="0.20"></leyden-pay><script>addEventListener('paid', (e) => (window.receipt = e.detail))</script>` }),
  );
  await page.goto(`${shop}/`);
  const opened = page.waitForEvent('popup');
  await page.getByRole('button', { name: 'Pay $0.20 from Stellar' }).click();
  const app = await opened;
  await getWallet(app);
  await expect(app.getByText(new URL(shop).host, { exact: true })).toBeVisible();
  await app.getByRole('button', { name: 'Get a price for $0.20' }).click();
  await app.getByRole('button', { name: /in the jar$/ }).click();
  await expect(page.getByRole('button', { name: 'Paid' })).toBeVisible({ timeout: 90_000 });
  const { invoice, hash, secret } = await page.evaluate(() => (window as unknown as { receipt: { invoice: string; hash: string; secret: string } }).receipt);
  expect(decodeInvoice(invoice).hash).toBe(hash);
  expect(await checkReceipt(secret, hash)).toBe(true);
  await app.getByRole('button', { name: 'Back to the page' }).click();
  await expect.poll(() => app.isClosed()).toBe(true);
});
