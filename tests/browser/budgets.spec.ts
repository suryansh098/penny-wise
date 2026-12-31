import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { PrismaClient } from "@prisma/client";

const userId = "browser-test-account";
const databaseUrl = process.env.PENNYWISE_TEST_DATABASE_URL;

test("sets a limit, reconciles purchases and export, and copies to the next month", async ({ page }) => {
  test.skip(!databaseUrl, "Requires the disposable database after category cutover");
  const db = new PrismaClient({ datasourceUrl: databaseUrl });
  const where = { userId };

  try {
    await db.userSettings.create({ data: { userId, currency: "INR" } });
    const groceries = await db.category.create({ data: { userId, name: "Groceries", icon: "G", type: "expense" } });
    const transport = await db.category.create({ data: { userId, name: "Transport", icon: "T", type: "expense" } });
    const add = (amount: string, description: string, category = groceries) => db.transaction.create({ data: {
      userId, date: new Date("2024-12-02"), amount, description, type: "expense",
      category: category.name, categoryIcon: category.icon, categoryId: category.id,
    } });
    await add("420.00", "Grocery shop");
    await add("11.00", "Bus fare", transport);

    await page.setViewportSize({ width: 375, height: 812 });
    await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
    await page.goto("/budgets?month=2024-12");
    await expect(page.getByRole("heading", { name: "December 2024" })).toBeVisible();
    const set = page.getByRole("button", { name: "Set Limit for Groceries" });
    await set.focus();
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog", { name: "Set Limit for Groceries" });
    await expect(dialog.getByText(/locks your account currency/)).toBeVisible();
    await dialog.getByLabel("Monthly Limit (INR)").fill("0");
    await dialog.getByRole("button", { name: "Save Limit" }).click();
    await expect(dialog.getByRole("alert")).toBeVisible();
    await expect(dialog.getByLabel("Monthly Limit (INR)")).toBeFocused();
    await dialog.getByLabel("Monthly Limit (INR)").fill("500");
    await dialog.getByRole("button", { name: "Save Limit" }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByText("₹80.00 left")).toBeVisible();
    await expect(page.getByRole("button", { name: "Edit Limit for Groceries" })).toBeFocused();
    await add("100.00", "Another grocery shop");
    await page.reload();
    await expect(page.getByText("₹20.00 over")).toBeVisible();
    await expect(page.getByRole("progressbar", { name: "Groceries budget progress" })).toHaveAttribute("aria-valuetext", /₹20.00 over/);

    for (const width of [320, 375, 768, 1023, 1024, 1440]) {
      await page.setViewportSize({ width, height: width < 768 ? 812 : 900 });
      expect(await page.locator("main").evaluate((main) => main.scrollWidth)).toBeLessThanOrEqual(width);
    }
    await page.setViewportSize({ width: 812, height: 375 });
    await page.locator("html").evaluate((element) => { element.style.zoom = "2"; });
    expect(await page.locator("main").evaluate((main) => main.scrollWidth <= main.clientWidth)).toBe(true);
    await page.locator("html").evaluate((element) => { element.style.zoom = ""; });
    await page.setViewportSize({ width: 1440, height: 900 });

    for (const theme of ["Light", "Dark"]) {
      await page.getByRole("button", { name: "Toggle theme" }).click();
      await page.getByRole("menuitem", { name: theme, exact: true }).click();
      await expect(page.locator("html")).toHaveClass(new RegExp(`\\b${theme.toLowerCase()}\\b`));
      const contrast = await page.getByText("₹20.00 over").evaluate((element) => {
        const luminance = (color: string) => (color.match(/[0-9.]+/g) ?? []).slice(0, 3).reduce((sum, value, index) => {
          const channel = Number(value) / 255;
          const linear = channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
          return sum + linear * [0.2126, 0.7152, 0.0722][index];
        }, 0);
        const text = luminance(getComputedStyle(element).color);
        const surface = luminance(getComputedStyle(element.closest("li")!).backgroundColor);
        return (Math.max(text, surface) + 0.05) / (Math.min(text, surface) + 0.05);
      });
      expect(contrast).toBeGreaterThanOrEqual(4.5);
    }

    await page.getByRole("link", { name: "View Purchases for Groceries" }).click();
    await expect(page.getByText("Another grocery shop")).toBeVisible();
    await expect(page.getByText("Grocery shop", { exact: true })).toBeVisible();
    await expect(page.getByText("Bus fare")).toHaveCount(0);
    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: "Export CSV" }).click();
    const csv = await readFile((await (await download).path())!, "utf8");
    expect(csv).toContain("Another grocery shop");
    expect(csv).not.toContain("Bus fare");

    await page.getByRole("link", { name: "Back to Budgets" }).click();
    await expect(page).toHaveURL("/budgets?month=2024-12");
    await page.getByRole("button", { name: "Copy to Next Month" }).click();
    const copy = page.getByRole("alertdialog", { name: "Copy Limits to January 2025" });
    await expect(copy.getByText("1 to copy. 0 skipped.")).toBeVisible();
    await db.monthlyBudget.updateMany({ where: { userId, categoryId: groceries.id }, data: { amount: "800", revision: randomUUID() } });
    const refreshed = page.waitForResponse((response) => response.url().includes("/api/budgets?month=2024-12") && response.ok());
    await page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));
    await refreshed;
    await expect(page.getByText("₹520.00 spent of ₹800.00")).toBeAttached();
    await expect(copy.getByText("Groceries · ₹500.00")).toBeVisible();
    await copy.getByRole("button", { name: "Copy Limits" }).click();
    await expect(copy.getByRole("alert")).toContainText("This limit changed.");
    expect(await db.monthlyBudget.count({ where: { userId, monthStart: new Date("2025-01-01") } })).toBe(0);
    await copy.getByRole("button", { name: "Cancel" }).click();
    await page.getByRole("button", { name: "Copy to Next Month" }).click();
    await expect(copy.getByText("Groceries · ₹800.00")).toBeVisible();
    await copy.getByRole("button", { name: "Copy Limits" }).click();
    await expect(copy).toBeHidden();
    await page.getByRole("link", { name: "Next month" }).click();
    await expect(page).toHaveURL("/budgets?month=2025-01");
    await expect(page.getByText("₹0.00 spent of ₹800.00")).toBeVisible();
    await page.getByRole("button", { name: "Remove Limit for Groceries" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Remove Limit" }).click();
    await expect(page.getByRole("button", { name: "Set Limit for Groceries" })).toBeVisible();
  } finally {
    await db.monthlyBudget.deleteMany({ where });
    await db.transaction.deleteMany({ where });
    await db.category.deleteMany({ where });
    await db.userSettings.deleteMany({ where });
    await db.$disconnect();
  }
});
