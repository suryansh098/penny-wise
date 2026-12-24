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
        : route.fulfill({ json: { currency: "USD", statementImportEnabled: false } });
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
  await expect(dialog.getByText("Saving statements is available to pilot accounts.")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Review Transactions" })).toHaveCount(0);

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

test("reviews matches, creates categories on confirmation, and retries the same request", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  const confirmations: unknown[] = [];
  let reviews = 0;
  await page.route("**/api/user-settings", (route) => route.fulfill({ json: { currency: "INR", statementImportEnabled: true } }));
  await page.route("**/api/transactions-history?*", (route) => route.fulfill({ json: [] }));
  await page.route("**/api/statement-import", async (route) => {
    const body = route.request().postDataJSON();
    expect(JSON.stringify(body)).not.toContain("sample.csv");
    if (body.stage === "review") {
      reviews++;
      expect(body.rows).toHaveLength(4);
      return route.fulfill({ json: {
        review: { snapshot: "s".repeat(64), matches: { 3: { transactionId: "saved" }, 4: { line: 3 } },
          categories: [{ name: "Salary", type: "income" }] },
      } });
    }
    confirmations.push(body);
    if (confirmations.length === 1) return route.abort();
    return route.fulfill({ json: { result: { add: 2, match: 1, exclude: 1, income: "50000.00", expense: "350.00", net: "49650.00" } } });
  });

  await page.goto("/transactions");
  await page.getByRole("button", { name: "Import CSV" }).click();
  const dialog = page.getByRole("dialog", { name: "Import CSV Preview" });
  await dialog.getByLabel("Statement CSV").setInputFiles({
    name: "sample.csv", mimeType: "text/csv",
    buffer: Buffer.from([
      "Date,Description,Category,Debit,Credit,Currency",
      "2024-06-01,Pay,Salary,,50000,INR",
      "2024-06-02,Café,Dining,350,,INR",
      "2024-06-02,Café,Dining,350,,INR",
      "2024-06-03,Savings transfer,,5000,,INR",
    ].join("\n")),
  });
  await dialog.getByRole("button", { name: "Review Transactions" }).focus();
  await page.keyboard.press("Enter");
  await expect(dialog.getByRole("heading", { name: "Review Transactions" })).toBeFocused();
  await expect(dialog.getByText("Same date, type, amount and description as a saved transaction.")).toBeVisible();
  await dialog.getByRole("button", { name: "Approve Available Matches (1)" }).click();
  await expect(dialog.getByLabel("Decision for CSV line 3")).toHaveValue("match");
  await dialog.getByLabel("Decision for CSV line 4").selectOption("add");
  await dialog.getByLabel("Decision for CSV line 5").selectOption("exclude");
  await dialog.getByLabel("Category for 1 uncategorized expense row").selectOption("new");
  await dialog.getByLabel("New expense category name").fill("Dining");
  await dialog.getByRole("button", { name: "Assign Expense Category" }).click();
  await expect(dialog.getByText("2 to add · 1 to match · 1 to exclude")).toBeVisible();
  expect(confirmations).toHaveLength(0);

  await page.setViewportSize({ width: 667, height: 375 });
  expect(await dialog.evaluate((element) => element.scrollWidth)).toBeLessThanOrEqual(667);
  await dialog.getByRole("button", { name: "Confirm Import" }).click();
  await expect(dialog.getByRole("alert")).toContainText("Retry this confirmation");
  const reviewsBeforeReopening = reviews;
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await page.getByRole("button", { name: "Import CSV" }).click();
  await expect(dialog.getByLabel("Statement CSV")).toHaveCount(0);
  await dialog.getByRole("button", { name: "Retry Confirmation" }).click();
  expect(reviews).toBe(reviewsBeforeReopening);
  await expect(dialog.getByText("Import Complete")).toBeFocused();
  await expect(dialog.getByText("2 added · 1 matched · 1 excluded")).toBeVisible();
  expect(confirmations).toHaveLength(2);
  expect(confirmations[0]).toEqual(confirmations[1]);
  expect(confirmations[0]).toMatchObject({ choices: [
    { decision: "add", category: { name: "Salary", create: false } },
    { decision: "match" },
    { decision: "add", category: { name: "Dining", create: true } },
    { decision: "exclude" },
  ] });
});

test("a changed duplicate suggestion preserves exclusions and requires decisions for withdrawn matches", async ({ page }) => {
  const confirmations: { choices: { decision: string }[] }[] = [];
  await page.route("**/api/user-settings", (route) => route.fulfill({ json: { currency: "INR", statementImportEnabled: true } }));
  await page.route("**/api/transactions-history?*", (route) => route.fulfill({ json: [] }));
  await page.route("**/api/statement-import", async (route) => {
    const categories = [{ name: "Dining", type: "expense" }];
    const body = route.request().postDataJSON();
    if (body.stage === "review") {
      return route.fulfill({ json: {
        review: { snapshot: "a".repeat(64), matches: { 2: { transactionId: "first" }, 3: { transactionId: "second" } }, categories },
      } });
    }
    confirmations.push(body);
    return confirmations.length === 1
      ? route.fulfill({ status: 409, json: { error: "Duplicate suggestions changed.", review: { snapshot: "b".repeat(64), matches: {}, categories } } })
      : route.fulfill({ json: { result: { add: 1, match: 0, exclude: 1, income: "0.00", expense: "350.00", net: "-350.00" } } });
  });

  await page.goto("/transactions");
  await page.getByRole("button", { name: "Import CSV" }).click();
  const dialog = page.getByRole("dialog", { name: "Import CSV Preview" });
  await dialog.getByLabel("Statement CSV").setInputFiles({
    name: "statement.csv", mimeType: "text/csv",
    buffer: Buffer.from([
      "Date,Description,Category,Debit,Credit,Currency",
      "2024-06-02,First,Dining,350,,INR",
      "2024-06-03,Second,Dining,350,,INR",
    ].join("\n")),
  });
  await dialog.getByRole("button", { name: "Review Transactions" }).click();
  const first = dialog.getByLabel("Decision for CSV line 2");
  const second = dialog.getByLabel("Decision for CSV line 3");
  await first.selectOption("exclude");
  await second.selectOption("match");
  const confirm = dialog.getByRole("button", { name: "Confirm Import" });
  await confirm.click();
  await expect(dialog.getByRole("alert")).toContainText("Duplicate suggestions changed");
  await expect(first).toHaveValue("exclude");
  await expect(second).toHaveValue("");
  await confirm.click();
  await expect(second).toBeFocused();
  expect(confirmations).toHaveLength(1);
  await second.selectOption("add");
  await confirm.click();
  await expect(dialog.getByText("1 added · 0 matched · 1 excluded")).toBeVisible();
  expect(confirmations.map(({ choices }) => choices.map(({ decision }) => decision))).toEqual([
    ["exclude", "match"], ["exclude", "add"],
  ]);
});
