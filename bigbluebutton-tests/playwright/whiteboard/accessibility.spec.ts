import { readFileSync } from 'node:fs';

import { expect, type Page as PlaywrightPage } from '@playwright/test';

import { ELEMENT_WAIT_LONGER_TIME } from '../core/constants';
import { elements as e } from '../core/elements';
import { test } from '../core/setup/fixtures';
import { MultiUsers } from '../user/multiusers';
import { getTldrawEditor } from './util';

// public.whiteboard.accessibility: shapes with the keyboard alone, and screen reader messages.
// Skipped if the server has it off, or a client built with a tldraw that cannot do it.

const AXE = readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
const CANVAS = '.tl-canvas';
const WHITEBOARD = '#whiteboard-element';

type Shape = { id: string; type: string; x: number; y: number; isLocked: boolean; props: Record<string, unknown> };
type Violation = { id: string; nodes: { html: string }[] };

async function shapesOn(page: PlaywrightPage): Promise<Shape[]> {
  const editor = await getTldrawEditor(page);
  try {
    return await editor.evaluate((value) =>
      (value.getCurrentPageShapes() as unknown as Shape[])
        .filter(({ isLocked, type }) => !isLocked && type !== 'image')
        .map(({ id, type, x, y, isLocked, props }) => ({ id, type, x, y, isLocked, props })),
    );
  } finally {
    await editor.dispose();
  }
}

/** The rules broken inside the whiteboard, with the first element that breaks each. */
async function violationsOn(page: PlaywrightPage) {
  const { passes, violations } = await page.evaluate(
    (include) =>
      (
        window as unknown as {
          axe: { run: (context: object) => Promise<{ passes: unknown[]; violations: Violation[] }> };
        }
      ).axe
        .run({ include: [[include]] })
        .then((result) => ({ passes: result.passes.length, violations: result.violations })),
    WHITEBOARD,
  );
  expect(passes, 'axe should have checked something').toBeGreaterThan(5);
  return violations.map(({ id, nodes }) => `${id}: ${nodes[0].html.slice(0, 200)}`);
}

const messages = (page: PlaywrightPage) => page.locator(`${WHITEBOARD} [role="status"]`);

test.describe.parallel('Whiteboard accessibility', { tag: '@ci' }, () => {
  let users: MultiUsers;
  let page: PlaywrightPage;

  test.beforeEach(async ({ browser, context, page: firstPage }, testInfo) => {
    users = new MultiUsers(browser, context);
    page = firstPage;
    await users.initModPage(page, { testInfo });
    await users.modPage.waitForSelector(e.whiteboard, ELEMENT_WAIT_LONGER_TIME);
    await expect(page.locator(e.wbToolbar)).toBeVisible({ timeout: ELEMENT_WAIT_LONGER_TIME });
    const isOn = await page
      .locator(`${CANVAS}[tabindex="0"]`)
      .waitFor({ timeout: 3000 })
      .then(
        () => true,
        () => false,
      );
    test.skip(!isOn, 'needs public.whiteboard.accessibility.enabled: true and a tldraw that supports it');
  });

  /** Tabs from the first tool back to the canvas. */
  async function tabToCanvas() {
    await page.locator('[data-testid="tools.select"]').focus();
    await page.keyboard.press('Shift+Tab');
    // some tools have a button for keeping them selected, before the others
    if ((await page.locator('.tlui-toolbar__lock-button:focus').count()) > 0) await page.keyboard.press('Shift+Tab');
    await expect(page.locator(CANVAS)).toBeFocused();
  }

  test('axe finds nothing in the whiteboard', async () => {
    await page.evaluate(AXE);
    expect.soft(await violationsOn(page), 'canvas and toolbar').toEqual([]);

    for (const [name, button] of [
      ['styles', 'mobile.styles'],
      ['more shapes', 'tools.more'],
      ['actions', 'main.action-menu'],
    ]) {
      const trigger = page.locator(`[data-testid="${button}"]`);
      await trigger.press('Enter');
      await expect(trigger).toHaveAttribute('data-state', 'open');
      expect.soft(await violationsOn(page), name).toEqual([]);
      await page.keyboard.press('Escape');
      await expect(trigger, 'the focus should return to the button').toBeFocused();
    }

    await tabToCanvas();
    for (const key of ['r', 'n', 'a', 'f']) {
      await page.keyboard.press(key);
      await page.keyboard.press('Enter');
    }
    await expect.poll(async () => (await shapesOn(page)).length).toBe(4);
    expect.soft(await violationsOn(page), 'a shape selected').toEqual([]);
    await page.keyboard.press('Control+a');
    expect.soft(await violationsOn(page), 'all selected').toEqual([]);
    await page.keyboard.press('t');
    await page.keyboard.press('Enter');
    await expect(page.locator('textarea:focus')).toHaveCount(1);
    expect.soft(await violationsOn(page), 'a text being edited').toEqual([]);
  });

  test('draws, selects, moves, resizes and deletes shapes with the keyboard alone', async ({ context }, testInfo) => {
    await users.initUserPage(context, { testInfo });
    const viewer = users.userPage.page;
    const seen = () => shapesOn(viewer);

    // the tool from the toolbar, the shape on the canvas
    await page.locator('[data-testid="tools.select"]').focus();
    for (let i = 0; i < 20; i += 1) {
      const isThere = await page.evaluate(
        () => (document.activeElement as HTMLElement | null)?.dataset.testid === 'tools.rectangle',
      );
      if (isThere) break;
      await page.keyboard.press('Tab');
    }
    const rectangle = page.locator('[data-testid="tools.rectangle"]');
    await expect(rectangle).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(rectangle).toHaveAttribute('aria-pressed', 'true');
    await tabToCanvas();
    await page.keyboard.press('Enter');
    await expect(messages(page).first()).toContainText('Added Rectangle');
    await expect.poll(async () => (await seen()).map(({ type }) => type)).toEqual(['geo']);

    // a note, moved away from it
    await page.keyboard.press('n');
    await page.keyboard.press('Enter');
    await expect.poll(async () => (await seen()).length).toBe(2);
    const [{ x }] = (await shapesOn(page)).filter(({ type }) => type === 'note');
    for (let i = 0; i < 3; i += 1) await page.keyboard.press('ArrowRight');
    await expect(messages(page).first()).toContainText('Moved to');
    const note = async () => (await seen()).find(({ type }) => type === 'note');
    await expect.poll(async () => Math.round(((await note())?.x ?? 0) - x)).toBe(30);

    // back to the rectangle
    const geo = async () => (await seen()).find(({ type }) => type === 'geo');
    const width = Number((await geo())?.props.w);
    await page.keyboard.press('PageDown');
    await expect(messages(page).first()).toContainText(/ of 2\.$/);
    if (!(await messages(page).first().innerText()).startsWith('Rectangle')) await page.keyboard.press('PageDown');
    await expect(messages(page).first()).toContainText('Rectangle');
    await page.keyboard.press('Control+ArrowRight');
    await page.keyboard.press('Control+ArrowRight');
    await expect.poll(async () => Math.round(Number((await geo())?.props.w) - width)).toBe(20);

    await page.keyboard.press('Delete');
    await expect(messages(page).first()).toContainText('Deleted Rectangle');
    await expect.poll(async () => (await seen()).map(({ type }) => type)).toEqual(['note']);
    await expect(page.locator(CANVAS)).toBeFocused();
  });

  test('writes a text with the keyboard alone', async () => {
    await tabToCanvas();
    await page.keyboard.press('t');
    await page.keyboard.press('Enter');
    await expect(page.locator('textarea:focus')).toHaveCount(1);
    await page.keyboard.type('Hello');
    await page.keyboard.press('Escape');
    await expect.poll(async () => (await shapesOn(page)).map(({ props }) => props.text)).toEqual(['Hello']);
  });

  test('shows the focus and lets it leave the canvas', async () => {
    await tabToCanvas();
    const ring = await page.locator(CANVAS).evaluate((node) => getComputedStyle(node, '::after').borderTopWidth);
    expect(ring).toBe('3px');
    await page.keyboard.press('Tab');
    const select = page.locator('[data-testid="tools.select"]');
    await expect(select).toBeFocused();
    await expect(select).toHaveCSS('outline-width', '2px');
    await page.keyboard.press('Shift+Tab');
    await expect(page.locator(CANVAS)).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(page.locator(CANVAS)).not.toBeFocused();
  });

  test('announces what others add once, and only the latest slide', async ({ context }, testInfo) => {
    await users.initUserPage(context, { testInfo });
    const viewer = users.userPage.page;
    // the shapes of a slide that was just opened are not announced
    await viewer.waitForTimeout(2000);
    await tabToCanvas();
    for (const key of ['r', 'o', 'n']) {
      await page.keyboard.press(key);
      await page.keyboard.press('Enter');
    }
    await expect(messages(viewer).first()).toHaveText('Shapes added by others: 3.', { timeout: 10000 });

    for (let slide = 2; slide <= 5; slide += 1) {
      await users.modPage.waitAndClick(e.nextSlide);
      await expect(page.locator(e.skipSlide)).toHaveValue(String(slide));
    }
    await expect(viewer.locator('#aria-polite-alert')).toContainText('5', { timeout: 5000 });
  });

  test('does not animate when the user asks for less motion', async () => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const trigger = page.locator('[data-testid="mobile.styles"]');
    await trigger.press('Enter');
    const longest = await page.locator(WHITEBOARD).evaluate((node) =>
      Math.max(
        ...Array.from(node.querySelectorAll('.tl-container *')).flatMap((element) => {
          const { animationDuration, transitionDuration } = getComputedStyle(element);
          return [animationDuration, transitionDuration].flatMap((value) => value.split(',').map(parseFloat));
        }),
      ),
    );
    expect(longest).toBeLessThan(0.01);
  });
});
