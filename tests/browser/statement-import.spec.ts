import { expect, test } from "@playwright/test";

test.use({ viewport: { width: 375, height: 667 }, locale: "en-US" });

test("a first-time user can resolve, review, and cancel a local CSV preview", async ({ page }) => {
  let failSettings = false;
  const unexpectedRequests: string[] = [];

  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.route("**/*", async (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    if (request.method() === "GET" && pathname === "/api/user-settings") {
      return failSettings
        ? route.fulfill({ status: 503, json: { error: "Test outage" } })
        : route.fulfill({ json: { currency: "USD" } });
    }
    if (request.method() === "GET" && pathname === "/api/transactions-history") {
      return route.fulfill({ json: [] });
    }
    // Server actions can post to the page URL instead of an API route.
    if (request.method() !== "GET" || pathname.startsWith("/api/")) {
      unexpectedRequests.push(`${request.method()} ${pathname}`);
      return route.abort();
    }
    await route.continue();
  });

  await page.goto("/transactions");
  await expect(page.getByText("No transactions found")).toBeVisible();
  await expect(page.getByRole("button", { name: "Export CSV" })).toBeDisabled();
  const trigger = page.getByRole("button", { name: "Import CSV" });
  await trigger.focus();
  await page.keyboard.press("Enter");

  const dialog = page.getByRole("dialog", { name: "Import CSV Preview" });
  const preview = dialog.getByRole("region", { name: "Statement preview" });
  async function upload(csv: string) {
    await dialog.getByLabel("Statement CSV").setInputFiles({
      name: "statement.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(csv),
    });
  }

  await upload("Date,Narration,Amount,Category\n04/05/2024,Café,-0.20,Dining\n04/06/2024,Salary,0.30,Pay");
  await expect(dialog.getByText("2 rows loaded")).toBeVisible();
  await expect(preview).toHaveCount(0);
  await dialog.getByLabel("Date order").selectOption("dmy");
  await expect(preview).toHaveCount(0);
  await dialog.getByLabel("Positive amounts mean").selectOption("positive-income");
  await expect(preview).toHaveCount(0);
  await dialog.getByLabel("Currency for rows without a code").selectOption("USD");
  await expect(preview.getByText("2024-05-04")).toBeVisible();
  await expect(preview.getByText("$0.10", { exact: true })).toBeVisible();

  failSettings = true;
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
    window.dispatchEvent(new Event("visibilitychange"));
    Reflect.deleteProperty(document, "visibilityState");
    window.dispatchEvent(new Event("visibilitychange"));
  });
  await expect(dialog.getByRole("alert")).toContainText("Could not refresh account currency.", { timeout: 20_000 });
  await expect(dialog.getByLabel("Date order")).toHaveValue("dmy");
  await expect(preview.getByText("$0.10", { exact: true })).toBeVisible();
  failSettings = false;
  await dialog.getByRole("button", { name: "Retry" }).click();
  await expect(dialog.getByRole("alert")).toHaveCount(0);

  await upload([
    "Date,Description,Debit,Credit,Currency",
    '2024-05-01,"Pay\nwith bonus",,20,USD',
    "",
    "2024-05-02,Foreign refund,,100,EUR",
    "2024-05-03,Payroll reversal,,-20,USD",
  ].join("\n"));
  await expect(preview.getByText("1 valid · 2 with issues.", { exact: false })).toBeVisible();
  await expect(preview.getByRole("cell", { name: "100 EUR", exact: true })).toBeVisible();
  await expect(preview.getByText("CSV line 5. Currency EUR conflicts", { exact: false })).toBeVisible();
  await expect(preview.getByText("CSV line 6. A negative credit", { exact: false })).toBeVisible();
  await expect(preview.locator("dl").getByText("$20.00", { exact: true })).toHaveCount(2);

  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();
  await expect(page.getByText("No transactions found")).toBeVisible();
  await trigger.click();
  await expect(dialog.getByLabel("Statement CSV")).toBeVisible();
  await expect(dialog.getByText("statement.csv")).toHaveCount(0);
  await expect(preview).toHaveCount(0);
  expect(unexpectedRequests).toEqual([]);
});
