import { expect, type Page as PlaywrightPage } from '@playwright/test';

import { ELEMENT_WAIT_LONGER_TIME } from '../core/constants';
import { elements as e } from '../core/elements';
import { test } from '../core/setup/fixtures';
import { MultiUsers } from '../user/multiusers';
import { getTldrawCamera, getTldrawEditor } from './util';

// The overview of an infinite whiteboard. Skipped with a tldraw that does not export its minimap.

const MAP = `${e.whiteboardMinimap} canvas`;

type Point = { x: number; y: number };

type BoundsEditor = {
  getViewportPageBounds: () => { center: Point };
  getCurrentPageBounds: () => { w: number };
};

/** The middle of what is on the screen, and how wide the slide with its drawings is. */
async function viewOn(page: PlaywrightPage): Promise<Point & { width: number }> {
  const editor = await getTldrawEditor(page);
  try {
    return await editor.evaluate((value) => {
      const bounds = value as unknown as BoundsEditor;
      const { x, y } = bounds.getViewportPageBounds().center;
      return { x, y, width: bounds.getCurrentPageBounds().w };
    });
  } finally {
    await editor.dispose();
  }
}

test.describe.parallel('Whiteboard minimap', { tag: '@ci' }, () => {
  let users: MultiUsers;
  let page: PlaywrightPage;
  let viewer: PlaywrightPage;

  test.beforeEach(async ({ browser, context, page: firstPage }, testInfo) => {
    const clientSettingsOverrides = { public: { whiteboard: { allowInfiniteWhiteboard: true } } };
    users = new MultiUsers(browser, context);
    page = firstPage;
    await users.initModPage(page, { testInfo, clientSettingsOverrides });
    await users.initUserPage(context, { testInfo, clientSettingsOverrides });
    viewer = users.userPage.page;
    await users.modPage.waitForSelector(e.whiteboard, ELEMENT_WAIT_LONGER_TIME);
    await users.userPage.waitForSelector(e.whiteboard, ELEMENT_WAIT_LONGER_TIME);
    await expect(page.locator(e.whiteboardMinimap), 'only on an infinite whiteboard').toHaveCount(0);
    await users.modPage.waitAndClick(e.turnInfiniteWhiteboardOn);
    const isThere = await page
      .locator(MAP)
      .waitFor({ timeout: 5000 })
      .then(
        () => true,
        () => false,
      );
    test.skip(!isThere, 'needs a tldraw that exports its minimap');
    // At 200% there is something beside the view to go to: a click inside it only starts a drag.
    const whiteboard = (await page.locator(e.whiteboard).boundingBox())!;
    await page.mouse.move(whiteboard.x + whiteboard.width / 2, whiteboard.y + whiteboard.height / 2);
    await page.keyboard.down('Control');
    for (let i = 0; i < 4; i += 1) {
      await page.mouse.wheel(0, -100);
      await page.waitForTimeout(400);
    }
    await page.keyboard.up('Control');
  });

  /** Where on the minimap a point is, from 0 to 1. */
  async function at(x: number, y: number): Promise<[number, number]> {
    const box = (await page.locator(MAP).boundingBox())!;
    return [box.x + x * box.width, box.y + y * box.height];
  }

  /** Clicks near the right edge, and waits until the view got there: tldraw glides. */
  async function goToTheRight() {
    const { width } = await viewOn(page);
    await page.mouse.click(...(await at(0.9, 0.5)));
    await expect
      .poll(async () => Math.abs((await viewOn(page)).x / width - 0.9), 'the view should be where the click was')
      .toBeLessThan(0.03);
  }

  const viewerFollows = () =>
    expect
      .poll(
        async () => {
          const [shown, seen] = [await getTldrawCamera(page), await getTldrawCamera(viewer)];
          return Math.hypot(shown!.x - seen!.x, shown!.y - seen!.y);
        },
        { message: 'the viewer should see the same part', timeout: ELEMENT_WAIT_LONGER_TIME },
      )
      .toBeLessThan(5);

  test('A click and a drag move the view, for the viewers too', async () => {
    await goToTheRight();
    await viewerFollows();

    const clicked = await viewOn(page);
    // From inside the view, which goes along
    await page.mouse.move(...(await at(0.8, 0.5)));
    await page.mouse.down();
    await page.mouse.move(...(await at(0.5, 0.7)), { steps: 5 });
    await page.mouse.up();
    await expect.poll(async () => (await viewOn(page)).x).toBeLessThan(clicked.x * 0.85);
    expect((await viewOn(page)).y).toBeGreaterThan(clicked.y);
    await viewerFollows();
    await expect(page.locator('[data-shape-type="draw"], [data-shape-type="geo"]'), 'draws nothing').toHaveCount(0);
  });

  test('A click still goes to the right place after the layout changed', async () => {
    const before = (await page.locator(MAP).boundingBox())!;
    await users.modPage.waitAndClick(e.messagesSidebarButton);
    await expect.poll(async () => (await page.locator(MAP).boundingBox())!.x).not.toBeCloseTo(before.x, 0);
    await page.waitForTimeout(1500);
    await goToTheRight();
  });

  test('Only the presenter has it, can collapse it, and loses it with the infinite whiteboard', async () => {
    await expect(viewer.locator(e.whiteboardMinimap)).toHaveCount(0);
    await page.locator(e.toggleWhiteboardMinimap).click();
    await expect(page.locator(MAP)).toHaveCount(0);
    await page.locator(e.toggleWhiteboardMinimap).click();
    await expect(page.locator(MAP)).toBeVisible();
    await page.locator(e.turnInfiniteWhiteboardOff).click();
    await expect(page.locator(e.whiteboardMinimap)).toHaveCount(0);
  });
});
