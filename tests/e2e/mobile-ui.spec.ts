import { test, expect } from '@playwright/test';

const MOBILE_VIEWPORTS = [
  { name: 'Small Mobile (320px)', width: 320, height: 568 },
  { name: 'Standard Mobile (390px)', width: 390, height: 844 },
];

test.describe('Mobile UI & Responsiveness', () => {
  for (const vp of MOBILE_VIEWPORTS) {
    test(`No horizontal overflow on key storefront pages at ${vp.name}`, async ({ page }) => {
      await page.setViewportSize({ width: vp.width, height: vp.height });

      for (const route of ['/', '/products', '/wishlist', '/login']) {
        await page.goto(route, { waitUntil: 'domcontentloaded' });
        await page.waitForTimeout(300);

        const overflow = await page.evaluate(() => ({
          scrollWidth: document.documentElement.scrollWidth,
          innerWidth: window.innerWidth,
        }));

        expect(
          overflow.scrollWidth,
          `Horizontal overflow detected on ${route} at ${vp.width}px`
        ).toBeLessThanOrEqual(overflow.innerWidth);
      }
    });
  }

  test('Mobile BottomNav is visible on mobile and opens Category sheet', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/', { waitUntil: 'domcontentloaded' });

    const bottomNav = page.getByRole('navigation', { name: 'Mobile bottom navigation' });
    await expect(bottomNav).toBeVisible();

    // Check touch target height >= 44px on BottomNav links/buttons
    const navItems = bottomNav.locator('a, button');
    const count = await navItems.count();
    expect(count).toBe(5);
    for (let i = 0; i < count; i++) {
      const box = await navItems.nth(i).boundingBox();
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
    }

    // Open Categories bottom sheet
    await bottomNav.getByRole('button', { name: 'Categories' }).click();
    await expect(page.getByText('Explore Categories')).toBeVisible();
    await page.getByRole('button', { name: 'Close categories' }).click();
    await expect(page.getByText('Explore Categories')).toBeHidden();
  });

  test('Mobile Navbar drawer and search toggle work cleanly', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto('/', { waitUntil: 'domcontentloaded' });

    // Open & close mobile drawer
    await page.getByRole('button', { name: 'Toggle menu' }).click();
    await expect(page.getByRole('button', { name: 'Close navigation menu' })).toBeVisible();
    await page.getByRole('button', { name: 'Close navigation menu' }).click();
    await expect(page.getByRole('button', { name: 'Close navigation menu' })).toBeHidden();

    // Open mobile search and submit
    await page.getByRole('button', { name: 'Search' }).click();
    const searchInput = page.getByPlaceholder('Search products...');
    await expect(searchInput).toBeVisible();
    await searchInput.fill('iPhone');
    await page.getByRole('button', { name: 'Go' }).click();
    await expect(page).toHaveURL(/\/products\?search=iPhone/);
  });

  test('Mobile BottomNav is hidden on desktop viewports', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/', { waitUntil: 'domcontentloaded' });

    const bottomNav = page.getByRole('navigation', { name: 'Mobile bottom navigation' });
    await expect(bottomNav).toBeHidden();
  });
});
