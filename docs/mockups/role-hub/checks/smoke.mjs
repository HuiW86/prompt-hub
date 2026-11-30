// Smoke test for docs/mockups/role-hub: drives the main flows, fails on any console error.
import { chromium } from "playwright-core";
import { homedir } from "node:os";

const page_url = "file://" + process.argv[2];
const out = process.argv[3];
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || homedir() + "/.cache/ms-playwright/chromium-1148/chrome-linux/chrome" });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
await ctx.grantPermissions(["clipboard-read", "clipboard-write"]);
const page = await ctx.newPage();
const errors = [];
page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
page.on("pageerror", (e) => errors.push(String(e)));
const checks = [];
const check = (name, cond) => { checks.push([name, !!cond]); };

await page.goto(page_url);
await page.screenshot({ path: `${out}/01-role-default.png` });
check("default role is 产品经理", (await page.textContent(".page-title")) === "产品经理");
check("prompt tab lists 7", (await page.locator(".list .item").count()) === 7);

// copy increments uses
const firstUses = await page.locator(".list .item .uses").first().textContent();
await page.locator('.list .item [data-action="copy-prompt"]').first().click();
check("copy shows toast", (await page.textContent("#toast")).includes("已复制"));
check("uses +1", (await page.locator(".list .item .uses").first().textContent()) !== firstUses);

// default decision 4 = A → read-only (no unlink buttons)
check("read-only under 4A", (await page.locator('[data-action="unlink"]').count()) === 0);

// commons
await page.click('[data-action="open-commons"]');
await page.screenshot({ path: `${out}/02-commons.png`, fullPage: false });
check("commons has 45 tiles", (await page.locator(".tile").count()) === 45);

// growth tab on Paperclip
await page.locator('.nav-item', { hasText: "Paperclip 平台专家" }).click();
await page.click('[data-action="tab"][data-value="growth"]');
check("paperclip has 9 caps", (await page.locator(".list .item").count()) === 9);
await page.screenshot({ path: `${out}/03-growth.png` });

// decisions drawer, switch 4 → B
await page.click('[data-action="open-decisions"]');
await page.waitForTimeout(350);
await page.screenshot({ path: `${out}/04-decisions.png` });
await page.check('input[name="d4"][value="B"]');
await page.keyboard.press("Escape");
await page.locator('.nav-item', { hasText: "UI/UX" }).click();
await page.click(`[data-action="tab"][data-value="prompts"]`);
check("unlink visible under 4B", (await page.locator('[data-action="unlink"]').count()) > 0);
const before = await page.locator(".list .item").count();
await page.locator('[data-action="unlink"]').first().click();
check("unlink removes one", (await page.locator(".list .item").count()) === before - 1);
await page.click('#toast [data-action="undo"]');
check("undo restores", (await page.locator(".list .item").count()) === before);

// link picker for skills shows legacy (1A)
await page.click('[data-action="tab"][data-value="skills"]');
await page.click('.toolbar [data-action="link"]');
check("legacy skills in picker", (await page.locator(".pick-row", { hasText: "来自旧索引" }).count()) > 20);
await page.waitForTimeout(350);
await page.screenshot({ path: `${out}/05-link-skills.png` });
await page.locator(".pick-row", { hasText: "platform-capability-research" }).locator("input").check();
await page.click('[data-action="save-links"]');
check("linked legacy skill shows", (await page.locator(".item", { hasText: "platform-capability-research" }).count()) === 1);

// enabled-only filter
await page.click('[data-action="enable-filter"][data-value="enabled"]');
check("enabled-only hides roles", (await page.locator(".nav-item[data-action=open-role]").count()) === 1);
await page.screenshot({ path: `${out}/06-enabled-only.png` });
await page.click('[data-action="enable-filter"][data-value="all"]');

// resources + secret guard
await page.click('[data-action="workspace"][data-value="resources"]');
await page.screenshot({ path: `${out}/07-resources.png` });
await page.click('[data-action="res-type"][data-value="Credentials"]');
await page.locator('.toolbar [data-action="new-resource"]').click();
await page.fill('#res-form input[name="name"]', "OpenAI key");
await page.fill('#res-form input[name="ref"]', "sk-proj-AbCdEf1234567890abcdef1234567890");
await page.click('[data-action="save-resource"]');
check("secret blocked", (await page.textContent("#res-err")).includes("未能保存"));
await page.screenshot({ path: `${out}/08-secret-blocked.png` });
await page.fill('#res-form input[name="ref"]', "环境变量 OPENAI_API_KEY");
await page.click('[data-action="save-resource"]');
check("reference saved", (await page.locator(".item", { hasText: "OpenAI key" }).count()) === 1);
await page.screenshot({ path: `${out}/09-credential.png` });

// palette
await page.keyboard.press("Control+k");
check("palette opens", await page.isVisible("#pal-input"));
await page.waitForTimeout(350);
await page.screenshot({ path: `${out}/10-palette.png` });
await page.fill("#pal-input", "挑错");
await page.keyboard.press("Enter");
check("palette copy", (await page.textContent("#toast")).includes("挑错"));

// 3B removes the pinned entry
await page.click('[data-action="workspace"][data-value="roles"]');
await page.click('[data-action="open-decisions"]');
await page.check('input[name="d3"][value="B"]');
await page.keyboard.press("Escape");
check("3B hides pinned", (await page.locator('[data-action="open-commons"]').count()) === 0);

// narrow viewport
await page.setViewportSize({ width: 1280, height: 720 });
await page.screenshot({ path: `${out}/11-1280.png` });

let failed = 0;
for (const [n, ok] of checks) { console.log(`${ok ? "PASS" : "FAIL"}  ${n}`); if (!ok) failed++; }
console.log(errors.length ? "CONSOLE ERRORS:\n" + errors.join("\n") : "no console errors");
await browser.close();
process.exit(failed || errors.length ? 1 : 0);
