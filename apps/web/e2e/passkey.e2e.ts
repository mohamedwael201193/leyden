import { expect, test, type Page } from '@playwright/test';

/** A device with a fingerprint sensor. Its passkeys live as long as the browser tab. */
async function giveSensor(page: Page, saysYes = true) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, hasPrf: true, isUserVerified: saysYes, automaticPresenceSimulation: true },
  });
}

/** The account button in the corner. Its name says the balance, as a screen reader hears it. */
const account = (page: Page) => page.getByRole('button', { name: /^Your account/ }).filter({ visible: true });
const FULL = /^Your account, \$[1-9]/;
const onStellar = (page: Page) => page.getByRole('dialog').getByRole('link', { name: 'See it on Stellar' });

test('a fingerprint opens an account, sells, pays, survives a reload, signs out and comes back', async ({ page }) => {
  test.setTimeout(240_000);
  page.on('pageerror', (e) => console.log('page error:', e.message));
  await giveSensor(page);
  await page.goto('/app/shop');
  const began = Date.now();
  await page.getByRole('button', { name: /Use your fingerprint or face/ }).click();
  await expect(page.getByRole('button', { name: /^Charge/ })).toBeVisible();
  console.log(`account open with dollars after ${((Date.now() - began) / 1000).toFixed(1)} s`);
  await expect(account(page)).toHaveAccessibleName(FULL);

  // Receiving needs no fingerprint at all: the jar can only pay this account.
  await page.getByRole('button', { name: 'Charge $2.00' }).click();
  await page.getByRole('button', { name: 'Let our demo customer pay it' }).click();
  await expect(page.getByRole('heading', { name: 'Paid', exact: true })).toBeVisible();

  await page.goto('/app');
  await page.getByRole('button', { name: /An espresso/ }).click();
  await page.getByRole('button', { name: /in the jar$/ }).click();
  await expect(page.getByRole('heading', { name: /^Shop paid in/ })).toBeVisible();
  await page.getByRole('button', { name: 'Ask the shop' }).click();
  await expect(page.getByText('says: paid')).toBeVisible();

  await account(page).click();
  const address = await onStellar(page).getAttribute('href');
  expect(address).toMatch(/\/contract\/C[A-Z2-7]{55}$/);
  await page.getByRole('button', { name: 'Sign out' }).click();
  // As on another device that shares the passkey: nothing of this browser's memory is left.
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.getByRole('button', { name: 'I already have a Leyden passkey' }).click();
  await expect(account(page)).toHaveAccessibleName(FULL);
  await account(page).click();
  await expect(onStellar(page)).toHaveAttribute('href', address!);
});

test('a guest keeps the money by moving it to a fingerprint account', async ({ page }) => {
  test.setTimeout(150_000);
  await giveSensor(page);
  await page.goto('/app?start=guest');
  await expect(page.getByRole('heading', { name: 'Buy a test coffee' })).toBeVisible();
  await expect(account(page)).toHaveAccessibleName(FULL);
  const before = (await account(page).getAttribute('aria-label'))!;
  await account(page).click();
  await page.getByRole('button', { name: /Keep this money/ }).click();
  await expect(page.getByRole('dialog').getByText('Fingerprint account')).toBeVisible();
  await page.getByRole('button', { name: 'Close' }).click();
  await expect(account(page)).toHaveAccessibleName(before);
});

test('closing the prompt says so and breaks nothing', async ({ page }) => {
  await giveSensor(page, false);
  await page.goto('/app');
  await page.getByRole('button', { name: /Use your fingerprint or face/ }).click();
  await expect(page.getByRole('alert')).toContainText('nothing happened');
  await expect(page.getByRole('button', { name: /Just try it/ })).toBeVisible();
});

test('an owner gives an allowance, somebody else pays with it, and the owner takes it away', async ({ page, browser }) => {
  test.setTimeout(240_000);
  await giveSensor(page);
  await page.goto('/app/allowance');
  await page.getByRole('button', { name: /Use your fingerprint or face/ }).click();
  await page.getByRole('button', { name: '$1', exact: true }).click();
  await page.getByLabel('Who is it for?').fill('Shopping agent');
  await page.getByRole('button', { name: 'Give $1 a day' }).click();
  await expect(page.getByRole('heading', { name: 'Shopping agent can pay now' })).toBeVisible();
  const link = await page.getByRole('link', { name: /open it in a new tab/ }).getAttribute('href');

  const other = await (await browser.newContext()).newPage();
  await other.goto(link!);
  await other.getByRole('button', { name: 'Pay with it' }).click();
  // The key is no longer in the address bar.
  expect(other.url()).not.toContain('#');
  await other.goto('/app?code=refund@lnurl.mutinynet.com&amount=0.60');
  await other.getByRole('button', { name: 'Get a price for $0.60' }).click();
  await other.getByRole('button', { name: /in the jar$/ }).click();
  await expect(other.getByRole('heading', { name: /^Paid in/ })).toBeVisible();
  // What is left of the dollar. More than that is refused before anything is signed.
  await expect(account(other)).toHaveAccessibleName(/\$0\.3\d/);
  await other.goto('/app?code=refund@lnurl.mutinynet.com&amount=0.60');
  await other.getByRole('button', { name: 'Get a price for $0.60' }).click();
  await expect(other.getByText(/which is not enough/)).toBeVisible();

  await page.getByRole('button', { name: 'Done' }).click();
  await page.getByRole('button', { name: 'Take it away' }).click();
  await expect(page.getByRole('heading', { name: 'What such a key can do' })).toBeVisible();
});

test('one touch gives two signatures, and a heavy one opens a tab for many light purchases', async ({ page }) => {
  test.setTimeout(240_000);
  await giveSensor(page);
  await page.goto('/app/keys');
  await page.getByRole('button', { name: /Use your fingerprint or face/ }).click();
  await page.getByRole('button', { name: 'Add the quantum-safe key' }).click({ timeout: 60_000 });
  await expect(page.getByRole('heading', { name: 'Your account wants both keys now' })).toBeVisible({ timeout: 60_000 });
  console.log('second key added:', await page.getByRole('link', { name: /The moment it was added/ }).getAttribute('href'));

  await page.getByRole('link', { name: /too large for a payment of a cent/ }).click();
  await page.getByRole('button', { name: 'Put $1 on a tab' }).click();
  await page.getByRole('button', { name: 'Buy only the first line' }).click({ timeout: 60_000 });
  await expect(page.getByText('A word to the wise is enough.')).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: 'Buy the lines' }).or(page.getByRole('button', { name: 'Buy more lines' })).click();
  await expect(page.getByText('The sleeping fox catches no poultry.')).toBeVisible({ timeout: 60_000 });
  await page.getByRole('button', { name: 'Stop', exact: true }).click();
  await page.getByRole('button', { name: 'Close the tab' }).click();
  await expect(page.getByRole('heading', { name: /purchases, two transactions/ })).toBeVisible({ timeout: 60_000 });
  console.log('tab:', await page.evaluate(() => { const t = JSON.parse(localStorage.getItem('leyden.tab')!); return `${t.openTx} ${t.closeTx} ${t.count}`; }));

  // Signing in on another device finds the account with both keys, and only both of them can take the second one away.
  await page.evaluate(() => localStorage.clear());
  await page.goto('/app/keys');
  await page.getByRole('button', { name: 'I already have a Leyden passkey' }).click();
  await page.getByRole('button', { name: 'Take the second key away' }).click({ timeout: 60_000 });
  await expect(page.getByRole('heading', { name: 'Your account has one key' })).toBeVisible({ timeout: 60_000 });
});
