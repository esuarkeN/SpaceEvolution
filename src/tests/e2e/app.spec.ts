import { expect, test, type Page } from "@playwright/test";

async function expectCanvasHasPixels(page: Page) {
  const canvas = page.locator("canvas.world-canvas").filter({ visible: true }).first();
  await expect(canvas).toBeVisible();
  await expect
    .poll(async () =>
      canvas.evaluate((element) => {
        const target = element as HTMLCanvasElement;
        const sample = document.createElement("canvas");
        sample.width = 32;
        sample.height = 18;
        const context = sample.getContext("2d");
        if (!context || target.width === 0 || target.height === 0) {
          return false;
        }

        context.drawImage(
          target,
          0,
          0,
          target.width,
          target.height,
          0,
          0,
          sample.width,
          sample.height,
        );
        const pixels = context.getImageData(0, 0, sample.width, sample.height).data;
        for (let index = 0; index < pixels.length; index += 4) {
          if (pixels[index]! + pixels[index + 1]! + pixels[index + 2]! > 24) {
            return true;
          }
        }
        return false;
      }),
    )
    .toBeTruthy();
}

function clockMetric(page: Page) {
  return page
    .locator('[data-role="status-metrics"] .metric-card')
    .filter({ hasText: "Clock" })
    .locator(".metric-value");
}

test("boots into the sector map and can navigate the cleaner HUD", async ({ page }) => {
  await page.goto("/");

  await expect(page.getByRole("heading", { name: "Helios Verge Sector" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Map" })).toBeVisible();
  await expect(page.locator('[data-role="system-toggle"]')).toHaveText(/Enter Aurelion Reach/i);
  await expect(page.locator(".system-card-main").filter({ hasText: "Aurelion Reach" })).toBeVisible();
  await expectCanvasHasPixels(page);
  await expect(clockMetric(page)).toHaveText("Day 0.0");
  await page.waitForTimeout(700);
  await expect(clockMetric(page)).toHaveText("Day 0.0");

  await page.getByRole("button", { name: "64x" }).click();
  await expect
    .poll(async () => clockMetric(page).textContent())
    .toMatch(/Day (0\.[1-9]|[1-9])/);
  await page.getByRole("button", { name: "Paused" }).click();
  await page.waitForTimeout(150);
  const pausedClock = await clockMetric(page).textContent();
  await page.waitForTimeout(700);
  await expect(clockMetric(page)).toHaveText(pausedClock ?? "");

  await page.getByRole("button", { name: "Faction pulse" }).click();
  await expect(page.locator('[data-role="drawer-title"]')).toHaveText("Faction Pulse");
  await expect(page.getByRole("heading", { name: "Meridian League" })).toBeVisible();

  await page.getByRole("button", { name: "History feed" }).click();
  await expect(page.locator('[data-role="drawer-title"]')).toHaveText("History Feed");
  await page.getByRole("button", { name: "Archive" }).click();
  await expect(page.locator(".events-list")).toContainText(
    /Sector Chronicle|No matching archive entries/i,
  );
  await page.getByRole("button", { name: "Feed", exact: true }).click();

  await page.getByRole("button", { name: "Actions" }).click();
  await expect(page.locator('[data-role="drawer-title"]')).toHaveText("Actions");
  await page.getByRole("button", { name: "Relief Convoy" }).click();
  await expect(page.getByText(/Cost Logistics 2/i)).toBeVisible();
  await expect(page.getByText(/Prosperity pressure \+10%/i)).toBeVisible();
  await page.getByRole("button", { name: /Issue Relief Convoy/i }).click();
  await expect(page.getByText(/Relief Convoy active at Aurelion Reach/i)).toBeVisible();

  await page.getByRole("button", { name: "Close panel" }).click();
  await page.locator('[data-role="system-toggle"]').click();

  await expect(page.getByRole("heading", { name: "Aurelion Reach" })).toBeVisible();
  await expect(page.locator('[data-role="status-summary"]')).toContainText(/colonies/i);
  await expectCanvasHasPixels(page);

  await page.getByRole("button", { name: "Selected object" }).click();
  await expect(page.locator('[data-role="drawer-title"]')).toHaveText("Selected Object");
  await expect(page.getByRole("heading", { name: "Historical Weight" })).toBeVisible();

  await page.getByRole("button", { name: "Actions" }).click();
  await page.getByRole("button", { name: "Inspire Research" }).click();
  await expect(page.getByText(/Research \+82%/i)).toBeVisible();
  await page.getByRole("button", { name: /Apply Inspire Research/i }).click();
  await expect(page.getByText(/research surge/i)).toBeVisible();

  await page.getByRole("button", { name: "Close panel" }).click();
  await page.getByRole("button", { name: "Map" }).click();
  await expect(page.getByRole("heading", { name: "Helios Verge Sector" })).toBeVisible();
});
