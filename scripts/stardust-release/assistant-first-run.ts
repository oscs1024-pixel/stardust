import assert from "node:assert/strict";
import type { Page } from "playwright-core";

// Run on an isolated empty installation, after dismissing welcome, before adding any project.
export async function verifyAssistantFirstRun(page: Page) {
  const chief = page.locator("[data-workdesk-chief]").first();
  await chief.click();
  const editor = page.locator('[contenteditable="true"]').first();
  await editor.waitFor({ state: "visible", timeout: 6000 });
  assert.equal(await chief.getAttribute("aria-current"), "page");
  const draft = "First run draft";
  await editor.fill(draft);
  assert.ok((await editor.innerText()).includes(draft));
  const bots = page.locator("[data-workdesk-assistant]");
  const count = await bots.count();
  assert.ok(count >= 4);
  for (let index = 0; index < count; index++) {
    const bot = bots.nth(index);
    const label = await bot.locator("[data-workdesk-assistant-name]").innerText();
    await bot.click();
    await page.waitForFunction((name) =>
      [...document.querySelectorAll("[data-workdesk-bot-header]")].some((header) =>
        header.textContent?.includes(name)), label, { timeout: 7000 });
    await editor.waitFor({ state: "visible" });
  }
  await chief.click();
  await page.waitForFunction((text) => [...document.querySelectorAll('[contenteditable="true"]')]
    .some((el) => el.textContent?.includes(text)), draft, { timeout: 7000 });
}
