import { expect, test, type Page } from '@playwright/test';

/** A device with a fingerprint sensor that always says yes. Its passkeys live as long as the browser tab. */
async function giveSensor(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
  });
}
const balance = (page: Page) => page.getByRole('button', { name: 'Your account' }).filter({ visible: true }).locator('b');

test('a fingerprint opens an account, sells, pays, survives a reload, signs out and comes back', async ({ page }) => {
  test.setTimeout(240_000);
  page.on('pageerror', (e) => console.log('page error:', e.message));
  await giveSensor(page);
  await page.goto('/app/shop');
  const began = Date.now();
  await page.getByRole('button', { name: /Use your fingerprint or face/ }).click();
  await expect(page.getByRole('button', { name: /^Charge/ })).toBeVisible();
  console.log(`account open with dollars after ${((Date.now() - began) / 1000).toFixed(1)} s`);
  await expect(balance(page)).toHaveText(/^\$[1-9]/);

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

  await page.getByRole('button', { name: 'Your account' }).filter({ visible: true }).click();
  const address = await page.getByRole('link', { name: /On Stellar/ }).getAttribute('href');
  expect(address).toMatch(/\/contract\/C[A-Z2-7]{55}$/);
  await page.getByRole('button', { name: 'Sign out' }).click();
  // As on another device that shares the passkey: nothing of this browser's memory is left.
  await page.evaluate(async () => {
    localStorage.clear();
    for (const { name } of await indexedDB.databases()) if (name) indexedDB.deleteDatabase(name);
  });
  await page.reload();
  await page.getByRole('button', { name: 'I already have a Leyden passkey' }).click();
  await expect(balance(page)).toHaveText(/^\$[1-9]/);
  await page.getByRole('button', { name: 'Your account' }).filter({ visible: true }).click();
  await expect(page.getByRole('link', { name: /On Stellar/ })).toHaveAttribute('href', address!);
});

test('a guest keeps the money by moving it to a fingerprint account', async ({ page }) => {
  test.setTimeout(150_000);
  await giveSensor(page);
  await page.goto('/app?start=guest');
  await expect(page.getByRole('heading', { name: 'Buy a coffee, for real' })).toBeVisible();
  const before = await balance(page).innerText();
  expect(before).toMatch(/^\$[1-9]/);
  await page.getByRole('button', { name: 'Your account' }).filter({ visible: true }).click();
  await page.getByRole('button', { name: /Keep this money/ }).click();
  await expect(page.getByRole('heading', { name: 'Fingerprint account' })).toBeVisible();
  await expect(balance(page)).toHaveText(before);
});

test('closing the prompt says so and breaks nothing', async ({ page }) => {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: false, automaticPresenceSimulation: true },
  });
  await page.goto('/app');
  await page.getByRole('button', { name: /Use your fingerprint or face/ }).click();
  await expect(page.getByRole('alert')).toContainText('nothing happened');
  await expect(page.getByRole('button', { name: /Just try it/ })).toBeVisible();
});
