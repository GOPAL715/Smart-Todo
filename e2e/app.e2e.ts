import { expect, test, type Page } from "@playwright/test";

/*
 * Core-journey smoke tests against a disposable local Supabase stack.
 *
 * These cover the flows unit tests cannot: real signup/session handling,
 * task creation persisted through the API, timezone save -> reopen
 * persistence (the regression class behind the Settings fixes), and the
 * header theme toggle surviving a reload. Each test signs up a fresh
 * throwaway user, so accounts never collide between runs.
 */

const PASSWORD = "E2eSmoke1!";

function uniqueEmail(): string {
  return `e2e-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.com`;
}

async function signUp(page: Page, email: string): Promise<void> {
  await page.goto("/signup");
  await page.getByLabel("Name", { exact: true }).fill("E2E Smoke");
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByLabel("Confirm Password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();
  await page.waitForURL("**/app/dashboard", { timeout: 20_000 });
}

test("signup, create task, timezone persists, theme toggle persists", async ({ page }) => {
  const email = uniqueEmail();
  await signUp(page, email);

  // Create a task through the real form.
  const taskTitle = `E2E task ${Date.now()}`;
  await page.getByRole("link", { name: /New Task/ }).first().click();
  await page.waitForURL("**/app/tasks/new");
  await page.getByLabel("Title", { exact: true }).fill(taskTitle);
  await page.getByRole("button", { name: /Create Task/ }).click();
  await expect(page.getByText(taskTitle).first()).toBeVisible({ timeout: 20_000 });

  // Change the timezone and save; the saved zone must still be selected
  // (with its Current chip) after leaving and reopening Settings.
  await page.goto("/app/settings");
  await page.getByRole("button", { name: /Europe\/London/ }).click();
  await page.getByRole("button", { name: "Save timezone" }).click();
  await expect(page.getByText("Timezone updated.")).toBeVisible();

  await page.goto("/app/dashboard");
  await page.goto("/app/settings");
  await expect(page.getByText("Current", { exact: true })).toBeVisible();
  await expect(page.getByText(/Current:/)).toContainText("Europe/London");
  await expect(page.getByRole("button", { name: /Europe\/London/ })).toHaveAttribute(
    "aria-current",
    "true",
  );

  // The notifications section (push + email opt-in) renders on Settings.
  await expect(
    page.getByRole("heading", { name: "Notifications" }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Email reminders" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Enable email reminders" }),
  ).toBeVisible();

  // Header theme toggle flips the resolved theme and survives a reload.
  const wasDark = await page.evaluate(() =>
    document.documentElement.classList.contains("dark"),
  );
  await page
    .getByRole("button", { name: wasDark ? /light theme/i : /dark theme/i })
    .click();
  await expect
    .poll(() => page.evaluate(() => document.documentElement.classList.contains("dark")))
    .toBe(!wasDark);
  await page.reload();
  const isDarkAfterReload = await page.evaluate(() =>
    document.documentElement.classList.contains("dark"),
  );
  expect(isDarkAfterReload).toBe(!wasDark);
});

test("skip a recurring occurrence from task detail", async ({ page }) => {
  await signUp(page, uniqueEmail());

  const title = `Recurring skip ${Date.now()}`;
  await page.getByRole("link", { name: /New Task/ }).first().click();
  await page.waitForURL("**/app/tasks/new");
  await page.getByLabel("Title", { exact: true }).fill(title);
  await page.getByLabel(/frequency/i).selectOption("DAILY");
  await page.getByRole("button", { name: /Create Task/ }).click();
  await expect(page.getByText(title).first()).toBeVisible({ timeout: 20_000 });

  await page.goto("/app/tasks");
  await page.getByText(title).first().click();

  // Recurring tasks offer Skip (series continues) distinctly from cancelling.
  await expect(page.getByRole("button", { name: /Skip occurrence/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /Cancel series/ })).toBeVisible();

  const detailUrl = page.url();
  page.once("dialog", async (dialog) => {
    expect(dialog.message()).toContain("Skip this occurrence");
    await dialog.accept();
  });
  await page.getByRole("button", { name: /Skip occurrence/ }).click();

  await page.waitForURL("**/app/tasks", { timeout: 20_000 });
  // The skipped occurrence is cancelled (the All tab still lists it, badged).
  await page.goto(detailUrl);
  await expect(page.getByRole("heading", { name: title })).toBeVisible();
  await expect(page.locator(".badge", { hasText: /^cancelled$/i }).first()).toBeVisible();
});

test("reorder subtasks with the move buttons", async ({ page }) => {
  await signUp(page, uniqueEmail());

  const title = `Reorder check ${Date.now()}`;
  await page.getByRole("link", { name: /New Task/ }).first().click();
  await page.waitForURL("**/app/tasks/new");
  await page.getByLabel("Title", { exact: true }).fill(title);
  await page.getByRole("button", { name: /Create Task/ }).click();
  await expect(page.getByText(title).first()).toBeVisible({ timeout: 20_000 });

  await page.goto("/app/tasks");
  await page.getByText(title).first().click();

  const subtaskInput = page.getByPlaceholder("Add subtask...");
  await subtaskInput.fill("Alpha subtask");
  await subtaskInput.press("Enter");
  await expect(page.getByText("Alpha subtask")).toBeVisible();
  await subtaskInput.fill("Beta subtask");
  await subtaskInput.press("Enter");
  await expect(page.getByText("Beta subtask")).toBeVisible();

  await page.getByRole("button", { name: 'Move "Alpha subtask" down' }).click();
  await expect
    .poll(async () =>
      page.evaluate(() =>
        [...document.querySelectorAll("div.space-y-2 > div")].map((el) => el.textContent ?? ""),
      ),
    )
    .toEqual([
      expect.stringContaining("Beta subtask"),
      expect.stringContaining("Alpha subtask"),
    ]);
});

test("drag a task to another calendar day reschedules it", async ({ page }) => {
  await signUp(page, uniqueEmail());

  const title = `Drag target ${Date.now()}`;
  await page.getByRole("link", { name: /New Task/ }).first().click();
  await page.waitForURL("**/app/tasks/new");
  await page.getByLabel("Title", { exact: true }).fill(title);
  await page.getByRole("button", { name: /Create Task/ }).click();
  await expect(page.getByText(title).first()).toBeVisible({ timeout: 20_000 });

  await page.goto("/app/calendar");
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  const tomorrowLabel = `${tomorrow.getDate()} ${tomorrow.toLocaleString("en-US", { month: "long" })} ${tomorrow.getFullYear()}`;

  // Wait for the calendar query to land the task in the selected-day list
  // (the drag source) before dispatching synthetic drag events — on a slow
  // runner the list is still empty immediately after navigation.
  await expect(
    page.locator('a[draggable="true"]').filter({ hasText: title }).first(),
  ).toBeVisible({ timeout: 20_000 });
  await expect(
    page.getByRole("button", { name: new RegExp(`^${tomorrowLabel},`) }),
  ).toBeVisible();

  await page.evaluate(
    ({ taskTitle, label }) => {
      const source = [...document.querySelectorAll('a[draggable="true"]')].find((a) =>
        a.textContent?.includes(taskTitle),
      );
      const target = [...document.querySelectorAll("button")].find((b) =>
        b.getAttribute("aria-label")?.startsWith(label),
      );
      if (!source || !target) throw new Error("drag source or drop target not found");
      const dataTransfer = new DataTransfer();
      source.dispatchEvent(new DragEvent("dragstart", { bubbles: true, cancelable: true, dataTransfer }));
      target.dispatchEvent(new DragEvent("dragover", { bubbles: true, cancelable: true, dataTransfer }));
      target.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer }));
      source.dispatchEvent(new DragEvent("dragend", { bubbles: true, cancelable: true, dataTransfer }));
    },
    { taskTitle: title, label: tomorrowLabel },
  );

  // The drop jumps selection to the target day, where the task now lists.
  await expect(page.getByRole("heading", { name: tomorrowLabel })).toBeVisible({
    timeout: 20_000,
  });
  await expect(page.getByText(title).first()).toBeVisible({ timeout: 20_000 });
});

test("calendar week and day views show the task", async ({ page }) => {
  await signUp(page, uniqueEmail());

  const title = `Views check ${Date.now()}`;
  await page.getByRole("link", { name: /New Task/ }).first().click();
  await page.waitForURL("**/app/tasks/new");
  await page.getByLabel("Title", { exact: true }).fill(title);
  await page.getByRole("button", { name: /Create Task/ }).click();
  await expect(page.getByText(title).first()).toBeVisible({ timeout: 20_000 });

  await page.goto("/app/calendar");

  await page.getByRole("button", { name: /^week$/i }).click();
  await expect(page.getByText(title).first()).toBeVisible({ timeout: 20_000 });

  const now = new Date();
  const todayLabel = `${now.getDate()} ${now.toLocaleString("en-US", { month: "long" })} ${now.getFullYear()}`;
  await page.getByRole("button", { name: /^day$/i }).click();
  await expect(page.getByRole("heading", { name: todayLabel })).toBeVisible();
  await expect(page.getByText(title).first()).toBeVisible();

  await page.getByRole("button", { name: /^month$/i }).click();
  await expect(
    page.getByRole("button", { name: new RegExp(`^${todayLabel},`) }),
  ).toBeVisible();
});

test("production service worker registers (push-capable build)", async ({ page }) => {
  await page.goto("/login");
  const scriptUrl = await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.ready;
    return registration.active?.scriptURL ?? null;
  });
  expect(scriptUrl).toContain("/sw.js");
});

test("login with a wrong password shows an error and stays on /login", async ({ page }) => {
  await page.goto("/login");
  await page.getByLabel("Email", { exact: true }).fill(uniqueEmail());
  await page.getByLabel("Password", { exact: true }).fill("WrongPass1!");
  await page.getByRole("button", { name: "Sign in" }).click();

  await expect(page.locator('[role="alert"]')).toBeVisible({ timeout: 20_000 });
  await expect(page).toHaveURL(/\/login$/);
});
