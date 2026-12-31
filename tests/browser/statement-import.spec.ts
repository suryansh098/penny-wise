import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { parseStatementCsv } from "../../lib/statement-import";
const salaryId = "bd0ae86c-9175-4318-9ccd-dff012b7f0d4";
const travelId = "be844efd-0f80-46f6-814b-766f3157a006";
const diningId = "fac18664-ec4d-4aee-8cc9-c497faf45144";


test.use({ viewport: { width: 375, height: 667 }, locale: "en-US" });

test("signed-out history and batch bookmarks go straight to sign-in", async ({ page, context, baseURL }) => {
  await context.addCookies([{ name: "pennywise-browser-signed-out", value: "1", url: baseURL! }]);
  const fetches: string[] = [];
  await page.route(/\/api\/(statement-import|transactions-history)/, (route) => {
    fetches.push(route.request().url());
    return route.abort();
  });
  for (const link of ["/transactions/imports?page=2", "/transactions/imports/0723a7a5-3030-472d-8861-5fc5d060a0a5"]) {
    await page.goto(link);
    await expect(page).toHaveURL("/sign-in");
    await expect(page.getByRole("heading", { name: "Sign In" })).toBeVisible();
  }
  expect(fetches).toEqual([]);
});

test("downloads every transaction in the selected import across table pages", async ({ page }) => {
  const batchId = "0723a7a5-3030-472d-8861-5fc5d060a0a5";
  const batch = Array.from({ length: 11 }, (_, index) => ({
    id: `imported-${index}`, category: "Dining", categoryIcon: "D", description: `Batch row ${index + 1}`,
    type: "expense", amount: index + 1, formattedAmount: `$${index + 1}.00`, date: "2024-06-02",
  }));
  await page.route("**/api/transactions-history?*", (route) => {
    const params = new URL(route.request().url()).searchParams;
    expect([...params]).toEqual([["batch", batchId]]);
    return route.fulfill({ json: batch });
  });
  await page.goto(`/transactions/imports/${batchId}`);
  await expect(page.getByRole("navigation", { name: "Transaction pagination" })).toContainText("1 of 2");
  await expect(page.getByText("Batch row 11", { exact: true })).toHaveCount(0);

  const downloaded = page.waitForEvent("download");
  await page.getByRole("button", { name: "More", exact: true }).click();
  await page.getByRole("menuitem", { name: "Export CSV" }).click();
  const download = await downloaded;
  const { headings, rows } = parseStatementCsv(await readFile(await download.path(), "utf8"));
  const description = headings.indexOf("description");
  const amount = headings.indexOf("amount");
  expect(rows.map((row) => row[description])).toEqual(batch.map((row) => row.description));
  expect(rows.reduce((sum, row) => sum + Number(row[amount]), 0)).toBe(66);
});

test("recovers from invalid history pages and unavailable batch links", async ({ page }) => {
  const historyUrl = "/transactions/imports";
  const historyRequests: string[] = [];
  await page.route("**/api/statement-import?page=*", (route) => {
    const requested = new URL(route.request().url()).searchParams.get("page");
    if (requested) historyRequests.push(requested);
    return route.fulfill({ json: { batches: [], hasNext: false } });
  });
  await page.route("**/api/transactions-history?batch=*", (route) => route.fulfill({
    status: new URL(route.request().url()).searchParams.get("batch") === "invalid" ? 400 : 404,
    json: { error: "Import batch unavailable." },
  }));

  await page.goto(`${historyUrl}?page=0`);
  await expect(page).toHaveURL(historyUrl);
  await expect(page.getByRole("heading", { name: "No imports yet" })).toBeVisible();
  await page.goto(`${historyUrl}?page=2`);
  await expect(page.getByText("No imports on this page.")).toBeVisible();
  await page.getByRole("link", { name: "Back to First Page" }).click();
  await expect(page).toHaveURL(historyUrl);
  expect(historyRequests).toContain("2");
  expect(historyRequests.every((requested) => requested === "1" || requested === "2")).toBe(true);

  for (const batch of ["invalid", "0723a7a5-3030-472d-8861-5fc5d060a0a5"]) {
    await page.goto(`${historyUrl}/${batch}`);
    await expect(page.getByRole("status")).toContainText("This import is unavailable");
    await expect(page.getByRole("button", { name: "Retry" })).toHaveCount(0);
    await page.getByRole("link", { name: "Import History", exact: true }).click();
    await expect(page).toHaveURL(historyUrl);
  }
});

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
  await page.getByRole("button", { name: "More", exact: true }).click();
  await expect(page.getByRole("menuitem", { name: "Export CSV" })).toBeDisabled();
  await page.keyboard.press("Escape");
  const trigger = page.getByRole("button", { name: "Import Statement" });
  await trigger.focus();
  await page.keyboard.press("Enter");

  const dialog = page.getByRole("dialog", { name: "Import Statement Preview" });
  const preview = dialog.getByRole("region", { name: "Statement preview" });
  async function upload(csv: string) {
    await dialog.getByLabel("Statement file").setInputFiles({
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
  await expect(dialog.getByLabel("Statement file")).toBeVisible();
  await expect(dialog.getByText("statement.csv")).toHaveCount(0);
  await expect(preview).toHaveCount(0);
  expect(unexpectedRequests).toEqual([]);
});

test("reviews matches, creates categories on confirmation, and retries the same request", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  const confirmations: unknown[] = [];
  const batchId = "0723a7a5-3030-472d-8861-5fc5d060a0a5";
  const result = { sourceFormat: "csv", add: 2, match: 1, exclude: 1, income: "50000.00", expense: "350.00", net: "49650.00",
    statementPeriod: { from: "2024-06-01", to: "2024-06-03" } };
  let reviews = 0;
  await page.route("**/api/user-settings", (route) => route.fulfill({ json: { currency: "INR", statementImportEnabled: true } }));
  await page.route("**/api/transactions-history?*", (route) => {
    const params = new URL(route.request().url()).searchParams;
    if (!params.has("batch")) return route.fulfill({ json: [] });
    expect([...params]).toEqual([["batch", batchId]]);
    return route.fulfill({ json: [{
      id: "cafe", category: "Dining", categoryIcon: "🍽️", description: "Café", type: "expense",
      amount: 350, formattedAmount: "₹350.00", date: "2024-06-02",
    }] });
  });
  await page.route("**/api/statement-import?page=1", (route) => route.fulfill({ json: {
    hasNext: false, batches: [{ id: batchId, createdAt: "2026-12-24T10:00:00Z", currency: "INR", result, remaining: 1 }],
  } }));
  await page.route("**/api/statement-import", async (route) => {
    const body = route.request().postDataJSON();
    expect(JSON.stringify(body)).not.toContain("sample.csv");
    if (body.stage === "review") {
      reviews++;
      expect(body.rows).toHaveLength(4);
      return route.fulfill({ json: {
        review: { snapshot: "s".repeat(64), matches: { 3: { transactionId: "saved" }, 4: { line: 3 } },
          categories: [{ id: salaryId, name: "Salary", type: "income" }] },
      } });
    }
    confirmations.push(body);
    if (confirmations.length === 1) return route.abort();
    return route.fulfill({ json: { result, batchId } });
  });

  await page.goto("/transactions");
  await page.getByRole("button", { name: "Import Statement" }).click();
  const dialog = page.getByRole("dialog", { name: "Import Statement Preview" });
  await dialog.getByLabel("Statement file").setInputFiles({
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
  await page.getByRole("button", { name: "Import Statement" }).click();
  await expect(dialog.getByLabel("Statement file")).toHaveCount(0);
  await dialog.getByRole("button", { name: "Retry Confirmation" }).click();
  expect(reviews).toBe(reviewsBeforeReopening);
  await expect(dialog.getByText("Import Complete")).toBeFocused();
  await expect(dialog.getByText("2 added · 1 matched · 1 excluded")).toBeVisible();
  expect(confirmations).toHaveLength(2);
  expect(confirmations[0]).toEqual(confirmations[1]);
  expect(confirmations[0]).toMatchObject({
    categoryVersion: 3,
    categoryChoices: [salaryId, { name: "Dining" }],
    choices: [["add", 0], ["match", null], ["add", 1], ["exclude", null]],
  });

  await dialog.getByRole("link", { name: "View Imported Transactions" }).focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(`/transactions/imports/${batchId}`);
  await expect(page.getByRole("table", { name: "Transactions" }).getByText("Café")).toBeVisible();
  await page.getByRole("button", { name: "More", exact: true }).click();
  await expect(page.getByRole("menuitem", { name: "Export CSV" })).toBeEnabled();
  await page.getByRole("menuitem", { name: "Import History" }).click();
  await page.setViewportSize({ width: 375, height: 667 });
  await expect(page.getByRole("heading", { name: "Import History" })).toBeVisible();
  const batch = page.getByRole("list", { name: "Saved imports" }).getByRole("listitem");
  await expect(batch.getByText("Statement period")).toContainText("2024");
  await expect(batch.getByText("4 CSV rows · 2 added · 1 matched · 1 excluded")).toBeVisible();
  await expect(batch.getByText("1 remaining")).toBeVisible();
  await expect(batch.getByText("₹49,650.00")).toBeVisible();
  expect(await page.locator("main").evaluate((main) => main.scrollWidth)).toBeLessThanOrEqual(375);
  await batch.getByRole("link", { name: /View imported transactions/ }).click();
  await expect(page).toHaveURL(`/transactions/imports/${batchId}`);
});

test("a changed duplicate suggestion preserves exclusions and requires decisions for withdrawn matches", async ({ page }) => {
  const confirmations: { choices: [string, number | null][] }[] = [];
  await page.route("**/api/user-settings", (route) => route.fulfill({ json: { currency: "INR", statementImportEnabled: true } }));
  await page.route("**/api/transactions-history?*", (route) => route.fulfill({ json: [] }));
  await page.route("**/api/statement-import", async (route) => {
    const categories = [{ id: diningId, name: "Dining", type: "expense" }];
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
  await page.getByRole("button", { name: "Import Statement" }).click();
  const dialog = page.getByRole("dialog", { name: "Import Statement Preview" });
  await dialog.getByLabel("Statement file").setInputFiles({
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
  expect(confirmations.map(({ choices }) => choices.map(([decision]) => decision))).toEqual([
    ["exclude", "match"], ["exclude", "add"],
  ]);
});

test("imports an unlocked or password-protected PDF without sending the file or password", async ({ page }) => {
  await page.route("**/api/user-settings", (route) =>
    route.fulfill({ json: { currency: "INR", statementImportEnabled: true, statementImportPaused: false } }));
  await page.route("**/api/transactions-history?*", (route) => route.fulfill({ json: [] }));
  const requests: string[] = [];
  const batchId = "0723a7a5-3030-472d-8861-5fc5d060a0a5";
  const result = { sourceFormat: "pdf", add: 2, match: 1, exclude: 0, income: "5000.25", expense: "20.25", net: "4980.00" };
  await page.route("**/api/statement-import?page=1", (route) => route.fulfill({ json: {
    hasNext: false,
    batches: [
      { id: batchId, createdAt: "2026-12-24T10:00:00Z", currency: "INR", result, remaining: 2 },
      { id: "5cc4b136-3ea0-4cc7-a889-9d9215b52d6c", createdAt: "2026-12-23T10:00:00Z", currency: "INR", remaining: 1,
        result: { add: 1, match: 0, exclude: 0, income: "300.00", expense: "0.00", net: "300.00" } },
    ],
  } }));
  const rows = [
    { line: 2, date: "2024-06-01", type: "income", amount: "5000.25", description: "Synthetic salary", category: "" },
    { line: 3, date: "2024-06-02", type: "expense", amount: "350.00", description: "Synthetic cafe lunch", category: "" },
    { line: 4, date: "2024-06-03", type: "expense", amount: "20.25", description: "Synthetic bus", category: "" },
  ];
  await page.route("**/api/statement-import", (route) => {
    const { stage, ...body } = route.request().postDataJSON();
    requests.push(stage);
    if (stage === "review") {
      expect(body).toEqual({ format: "pdf", currency: "INR", rows });
      return route.fulfill({ json: { review: {
        snapshot: "a".repeat(64), matches: { 3: { transactionId: "saved-csv-transaction" } },
        categories: [{ id: salaryId, name: "Salary", type: "income" }, { id: travelId, name: "Travel", type: "expense" }],
      } } });
    }
    expect(body).toEqual({
      format: "pdf", categoryVersion: 3, currency: "INR", rows, snapshot: "a".repeat(64), key: expect.any(String),
      categoryChoices: [salaryId, travelId],
      choices: [["add", 0], ["match", null], ["add", 1]],
    });
    return route.fulfill({ json: { result, batchId } });
  });
  await page.goto("/transactions");
  const trigger = page.getByRole("button", { name: "Import Statement" });
  const dialog = page.getByRole("dialog", { name: "Import Statement Preview" });
  const file = dialog.getByLabel("Statement file");
  const preview = dialog.getByRole("region", { name: "Statement preview" });

  await trigger.click();
  await file.setInputFiles({ name: "oversized.pdf", mimeType: "application/pdf", buffer: Buffer.alloc(5 * 1024 * 1024 + 1) });
  await expect(dialog.getByRole("alert")).toContainText("The PDF exceeds 5 MB");
  await file.setInputFiles("tests/fixtures/statement.pdf");
  await expect(preview).toContainText("3 valid · 0 with issues");
  await expect(preview).toContainText("Synthetic cafe lunch");
  await expect(dialog.getByLabel("PDF password")).toHaveCount(0);
  await dialog.getByRole("button", { name: "Cancel" }).click();
  expect(requests).toEqual([]);

  await trigger.click();
  await file.setInputFiles("tests/fixtures/statement-locked.pdf");
  const password = dialog.getByLabel("PDF password");
  await password.fill("wrong-password");
  await dialog.getByRole("button", { name: "Unlock PDF" }).click();
  await expect(dialog.getByText("Incorrect PDF password. Try again.")).toBeVisible();
  await expect(password).toHaveValue("");
  await password.fill("synthetic-test-pass");
  await dialog.getByRole("button", { name: "Unlock PDF" }).click();
  await expect(preview).toContainText("3 valid · 0 with issues");
  await expect(dialog.getByLabel("PDF password")).toHaveCount(0);
  expect(requests).toEqual([]);
  await dialog.getByRole("button", { name: "Review Transactions" }).click();
  await dialog.getByLabel("Category for PDF page 1, transaction 1").selectOption({ label: "Salary" });
  await dialog.getByLabel("Decision for PDF page 1, transaction 2").selectOption("match");
  await dialog.getByLabel("Category for PDF page 2, transaction 3").selectOption({ label: "Travel" });
  await dialog.getByRole("button", { name: "Confirm Import" }).click();
  await expect(dialog.getByText("Import Complete")).toBeVisible();
  expect(requests).toContain("review");
  expect(requests.filter((stage) => stage === "confirm")).toHaveLength(1);
  await expect(dialog.getByRole("link", { name: "View Imported Transactions" })).toHaveAttribute("href", `/transactions/imports/${batchId}`);
  await dialog.getByRole("button", { name: "Close", exact: true }).first().click();
  await page.getByRole("button", { name: "More", exact: true }).click();
  await page.getByRole("menuitem", { name: "Import History" }).click();
  await expect(page.getByText("3 PDF rows · 2 added · 1 matched · 0 excluded")).toBeVisible();
  await expect(page.getByText("1 statement row · 1 added · 0 matched · 0 excluded")).toBeVisible();
});

test("keeps transaction controls reachable and preserves choices across viewport changes", async ({ page }) => {
  await page.route("**/api/transactions-history?*", (route) => route.fulfill({ json: [
    { id: "income", category: "Salary", categoryIcon: "S", description: "Synthetic income", type: "income",
      amount: 5000, formattedAmount: "₹5,000.00", date: "2024-06-01" },
    { id: "expense", category: "Dining", categoryIcon: "D", description: "Synthetic expense", type: "expense",
      amount: 350, formattedAmount: "₹350.00", date: "2024-06-02" },
  ] }));
  await page.goto("/transactions");
  const table = page.getByRole("table", { name: "Transactions" });
  const income = table.getByText("income", { exact: true });
  const expense = table.getByText("expense", { exact: true });
  const badgeColors = (badge: typeof income) => badge.evaluate((el) => {
    const { color, backgroundColor, borderRadius } = getComputedStyle(el);
    return { color, backgroundColor, borderRadius };
  });
  await expect(income).toBeVisible();
  await expect(expense).toBeVisible();
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    await page.getByRole("button", { name: "Toggle theme" }).click();
    await page.getByRole("menuitem", { name: colorScheme, exact: false }).click();
    await expect(page.locator("html")).toHaveClass(new RegExp(colorScheme));
    const earned = await badgeColors(income);
    const spent = await badgeColors(expense);
    expect(earned.borderRadius).toBe(spent.borderRadius);
    expect(earned.backgroundColor).not.toBe("rgba(0, 0, 0, 0)");
    expect(spent.backgroundColor).not.toBe("rgba(0, 0, 0, 0)");
    expect(earned.backgroundColor).not.toBe(spent.backgroundColor);
  }

  const more = page.getByRole("button", { name: "More", exact: true });
  await more.press("Enter");
  await expect(page.getByRole("menuitem", { name: "Import History" })).toBeVisible();
  await page.getByRole("menuitem", { name: "Columns" }).press("ArrowRight");
  await page.getByRole("menuitemcheckbox", { name: "description" }).click();
  await expect(page.getByRole("menuitemcheckbox", { name: "description" })).not.toBeChecked();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(more).toBeFocused();

  const filters = page.getByRole("button", { name: /^Filters/ });
  await filters.click();
  const sheet = page.getByRole("dialog", { name: "Filters and Sort" });
  await sheet.getByRole("button", { name: "Type", exact: true }).click();
  await page.getByRole("option", { name: "Expense", exact: true }).click();
  await page.keyboard.press("Escape");
  await sheet.getByRole("button", { name: "Done" }).click();
  await expect(table.getByText("Dining", { exact: true })).toBeVisible();
  await expect(table.getByText("Salary", { exact: true })).toHaveCount(0);
  const importButton = page.getByRole("button", { name: "Import Statement" });
  expect((await importButton.boundingBox())?.height).toBeGreaterThanOrEqual(44);

  for (const width of [320, 375, 768, 1023, 1024, 1440]) {
    await page.setViewportSize({ width, height: 667 });
    const overflow = await page.locator("main").evaluate((main) => main.scrollWidth > main.clientWidth);
    expect(overflow, `main overflows at ${width}px`).toBe(false);
    await expect(table.getByText("Salary", { exact: true })).toHaveCount(0);
    await expect(table.getByText("Synthetic expense", { exact: true })).toHaveCount(0);
  }
  expect((await importButton.boundingBox())?.height).toBeLessThan(44);
  await expect(page.getByRole("link", { name: "Import History" })).toBeVisible();
  await expect(more).toBeHidden();
});

test("keeps Manage usable at phone width with long category names", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 667 });
  await page.route("**/api/user-settings", (route) => route.fulfill({ json: { currency: "INR", currencyLocked: true } }));
  const name = "HouseholdAndUtilityBillsCategory";
  await page.route("**/api/categories?*", (route) => route.fulfill({ json:
    route.request().url().includes("type=expense") ? [{ id: diningId, name, icon: "H", type: "expense" }] : [],
  }));
  await page.goto("/manage");
  await expect(page.getByRole("heading", { level: 1, name: "Manage" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 2, name: "Expense Categories" })).toBeVisible();
  await expect(page.getByText(name, { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: `Archive ${name} category` })).toBeVisible();
  expect(await page.locator("main").evaluate((main) => main.scrollWidth)).toBeLessThanOrEqual(320);
});

test.describe("touch controls", () => {
  test.use({ hasTouch: true });
  test("opens the compact More menu by touch and keeps wide touch targets usable", async ({ page }) => {
    await page.route("**/api/transactions-history?*", (route) => route.fulfill({ json: [] }));
    await page.route("**/api/statement-import?page=1", (route) => route.fulfill({ json: { batches: [], hasNext: false } }));
    await page.goto("/transactions");
    await page.getByRole("button", { name: "More", exact: true }).tap();
    await page.getByRole("menuitem", { name: "Columns" }).tap();
    await expect(page.getByRole("menuitemcheckbox", { name: "description" })).toBeVisible();
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "More", exact: true }).tap();
    await page.getByRole("menuitem", { name: "Import History" }).tap();
    await expect(page.getByRole("heading", { name: "Import History" })).toBeVisible();

    await page.goBack();
    await page.setViewportSize({ width: 1024, height: 768 });
    const importButton = page.getByRole("button", { name: "Import Statement" });
    await expect(importButton).toBeVisible();
    expect((await importButton.boundingBox())?.height).toBeGreaterThanOrEqual(44);
  });
});
