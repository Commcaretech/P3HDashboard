// Regression test for the Programmes search dropping characters while
// typing. The search input used to write every keystroke straight into
// the URL filter state, and the navigation lagged behind fast typing, so
// "Kickboxing" arrived at the filter as "Kicking". Typing the full term
// must leave the input and the URL holding the whole term.
//
// Runs against a fresh local database (like workflows.spec.ts); run this
// file on its own: npx playwright test programme-search
import { test, expect } from "@playwright/test";
import { randomBytes } from "node:crypto";

const password = randomBytes(24).toString("base64url");

test("typing a full programme search term keeps every character", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByLabel("Your name").fill("Fake Administrator");
  await page.getByLabel("Username", { exact: true }).fill("fake.admin");
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Create administrator" }).click();
  await expect(
    page.getByRole("heading", { name: "P3H Dashboard", exact: true }),
  ).toBeVisible();

  await page.getByRole("link", { name: "Programmes", exact: true }).click();
  await page.getByRole("button", { name: "+ Add programme" }).click();
  await page
    .getByLabel("Programme name", { exact: true })
    .fill("Kickboxing Basics");
  await page.getByRole("button", { name: "Save record" }).click();
  await expect(
    page.getByText("Kickboxing Basics", { exact: true }),
  ).toBeVisible();

  const search = page.getByLabel("Search records");
  await search.click();
  await page.keyboard.type("Kickboxing", { delay: 60 });
  // The input itself must still hold the whole term after fast typing.
  await expect(search).toHaveValue("Kickboxing");
  // And the full term must reach the shareable URL filter.
  await expect(page).toHaveURL(/q=Kickboxing/);
  await expect(page.getByText("1 matching programmes")).toBeVisible();
  await expect(
    page.getByText("Kickboxing Basics", { exact: true }),
  ).toBeVisible();
});
