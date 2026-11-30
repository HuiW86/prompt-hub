// Regression checks for the review blockers on PR #55 (rounds 1–2).
import { chromium } from "playwright-core";
import { homedir } from "node:os";

const url = "file://" + process.argv[2];
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || homedir() + "/.cache/ms-playwright/chromium-1148/chrome-linux/chrome" });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
await ctx.grantPermissions(["clipboard-read", "clipboard-write"]);
const checks = [];
const check = (n, c) => checks.push([n, !!c]);
const errors = [];
const watch = (p) => { p.on("pageerror", (e) => errors.push(String(e))); };
const openDecisionsAndPick = async (p, name, v) => {
  await p.click('[data-action="open-decisions"]');
  await p.check(`input[name="${name}"][value="${v}"]`);
  await p.keyboard.press("Escape");
};

// 1. HTML in a source-prompt title must render as text
{
  const p = await ctx.newPage(); watch(p);
  await p.goto(url);
  await openDecisionsAndPick(p, "d4", "B"); // creates the data key
  await p.evaluate(() => {
    const k = "ph54-demo-v1:data";
    const d = JSON.parse(localStorage.getItem(k));
    d.data.prompts.find((x) => x.id === "40c0ba9504d4813885e3c49bba1bc085").name = '<img src=x onerror="window.__xss=1">';
    localStorage.setItem(k, JSON.stringify(d));
  });
  await p.reload();
  await p.locator(".nav-item", { hasText: "产品经理" }).click();
  await p.click('[data-action="tab"][data-value="skills"]');
  await p.locator(".item", { hasText: "界面菜单与功能微文案重写" }).locator(".name").click();
  await p.waitForTimeout(200);
  check("1 no script ran", (await p.evaluate(() => window.__xss)) === undefined);
  check("1 no <img> injected", (await p.locator(".item .body img").count()) === 0);
  check("1 title shown as text", (await p.locator(".item .body").first().textContent()).includes("<img"));
  await p.evaluate(() => localStorage.clear());
  await p.close();
}

// 2. a second tab that only navigates must not overwrite edits; a stale tab's edit is refused
{
  const a = await ctx.newPage(); watch(a);
  await a.goto(url);
  const b = await ctx.newPage(); watch(b);
  await b.goto(url);
  await openDecisionsAndPick(a, "d4", "B");
  await a.click('.toolbar [data-action="new-prompt"]');
  await a.fill('#prompt-form input[name="name"]', "两标签测试");
  await a.fill('#prompt-form textarea[name="body"]', "正文");
  await a.click('[data-action="save-prompt"]');
  await b.click('[data-action="tab"][data-value="skills"]'); // navigation only
  await b.click('[data-action="tab"][data-value="prompts"]');
  await a.reload();
  check("2 edit survives other tab's navigation", (await a.locator(".item", { hasText: "两标签测试" }).count()) === 1);
  // tab b still holds the old data; its edit must be refused, not written over a's
  await b.locator('.list .item [data-action="copy-prompt"]').first().click();
  check("2 stale tab is told, not silently overwriting", (await b.textContent("#toast")).includes("另一个标签页"));
  await a.reload();
  check("2 edit still there after stale tab tried", (await a.locator(".item", { hasText: "两标签测试" }).count()) === 1);
  await a.evaluate(() => localStorage.clear());
  await a.close(); await b.close();
}

// 3. Enter in the name field must not navigate or leak the body into the URL
{
  const p = await ctx.newPage(); watch(p);
  await p.goto(url);
  await openDecisionsAndPick(p, "d4", "B");
  await p.click('.toolbar [data-action="new-prompt"]');
  await p.fill('#prompt-form textarea[name="body"]', "私密正文");
  await p.fill('#prompt-form input[name="name"]', "回车测试");
  await p.press('#prompt-form input[name="name"]', "Enter");
  await p.waitForTimeout(300);
  check("3 URL has no query", !p.url().includes("?"));
  check("3 Enter created the prompt via the normal path", (await p.locator(".item", { hasText: "回车测试" }).count()) === 1);
  await p.evaluate(() => localStorage.clear());
  await p.close();
}

// 4. a failed write keeps the form open and says so; nothing pretends to be saved
{
  const p = await ctx.newPage(); watch(p);
  await p.goto(url);
  await openDecisionsAndPick(p, "d4", "B");
  await p.evaluate(() => {
    const orig = Storage.prototype.setItem;
    Storage.prototype.setItem = function (k, v) { if (k.endsWith(":data")) throw new Error("QuotaExceededError"); return orig.call(this, k, v); };
  });
  await p.click('[data-action="new-role"]');
  await p.fill('#role-form input[name="name"]', "写入失败测试");
  await p.click('[data-action="save-role"]');
  check("4 form stays open", await p.isVisible("#role-form"));
  check("4 failure is shown", (await p.textContent("#role-err")).includes("没保存"));
  check("4 role not shown as created", (await p.locator(".nav-item", { hasText: "写入失败测试" }).count()) === 0);
  check("4 typed input kept", (await p.inputValue('#role-form input[name="name"]')) === "写入失败测试");
  await p.close();
}

// 5. undo of an earlier step must not replay over a later save
{
  const p = await ctx.newPage(); watch(p);
  await p.goto(url);
  await p.click('[data-action="reset"]');                 // offers 撤销
  await openDecisionsAndPick(p, "d4", "B");               // a later save
  const undoLeft = await p.locator('#toast [data-action="undo"]').count();
  if (undoLeft) await p.click('#toast [data-action="undo"]');
  await p.reload();
  await p.click('[data-action="open-decisions"]');
  check("5 later choice survives", await p.isChecked('input[name="d4"][value="B"]'));
  check("5 stale undo button removed", undoLeft === 0);
  await p.keyboard.press("Escape");
  await p.evaluate(() => localStorage.clear());
  await p.close();
}

// 6. after reset drops the role on screen, 新建 still targets a real role
{
  const p = await ctx.newPage(); watch(p);
  await p.goto(url);
  await openDecisionsAndPick(p, "d4", "B");
  await p.click('[data-action="new-role"]');
  await p.fill('#role-form input[name="name"]', "临时角色");
  await p.click('[data-action="save-role"]');
  await p.click('[data-action="reset"]');
  await openDecisionsAndPick(p, "d4", "B");
  await p.click('.toolbar [data-action="new-prompt"]');
  check("6 new-prompt dialog opens after reset", await p.isVisible("#prompt-form"));
  await p.evaluate(() => localStorage.clear());
  await p.close();
}

// 7. check-and-write is atomic across tabs. Tab a reads, holds the lock 600 ms,
//    then writes from its stale read (what a real concurrent save looks like). Tab b
//    saves during that hold. Data loss = b reports success but its change is gone.
{
  const a = await ctx.newPage(); watch(a);
  const b = await ctx.newPage(); watch(b);
  await b.goto(url);
  await openDecisionsAndPick(b, "d4", "B");
  await a.goto(url);
  const hasLocks = await a.evaluate(() => !!navigator.locks);
  await b.evaluate(() => {                                 // log every toast b shows
    window.__toasts = [];
    new MutationObserver(() => window.__toasts.push(document.querySelector("#toast").textContent))
      .observe(document.querySelector("#toast"), { childList: true, subtree: true });
  });
  const firstId = await b.locator('.list .item [data-action="copy-prompt"]').first().getAttribute("data-id");
  const usesBefore = await b.evaluate((id) => JSON.parse(localStorage.getItem("ph54-demo-v1:data")).data.prompts.find((p) => p.id === id).uses, firstId);
  await a.evaluate(() => {
    navigator.locks.request("ph54-demo-v1:data", () => {
      const k = "ph54-demo-v1:data";
      const stale = JSON.parse(localStorage.getItem(k));   // read first ...
      return new Promise((done) => setTimeout(() => {      // ... write later
        stale.data.roles.unshift({ id: "marker", name: "并发标记", position: "", duty: "", version: "", verify: "待验证", enable: "待过滤", prompts: [], skills: [], resources: [], capabilities: [] });
        localStorage.setItem(k, JSON.stringify(stale));
        done();
      }, 600));
    });
  });
  await b.waitForTimeout(100);
  await b.locator(`.list .item [data-action="copy-prompt"][data-id="${firstId}"]`).click();
  await b.waitForTimeout(1000);
  const toasts = await b.evaluate(() => window.__toasts);
  const final = await b.evaluate(() => JSON.parse(localStorage.getItem("ph54-demo-v1:data")));
  const usesAfter = final.data.prompts.find((p) => p.id === firstId).uses;
  const claimedSaved = toasts.some((t) => t.includes("使用次数 +1"));
  check("7 Web Locks available on file://", hasLocks);
  check("7 no success-but-lost save", !(claimedSaved && usesAfter === usesBefore));
  check("7 b was told its save did not land", toasts.some((t) => t.includes("没记上") || t.includes("没保存")));
  check("7 a's write survives", final.data.roles.some((r) => r.id === "marker"));
  await a.evaluate(() => localStorage.clear());
  await a.close(); await b.close();
}

let failed = 0;
for (const [n, ok] of checks) { console.log(`${ok ? "PASS" : "FAIL"}  ${n}`); if (!ok) failed++; }
console.log(errors.length ? "PAGE ERRORS:\n" + errors.join("\n") : "no page errors");
await browser.close();
process.exit(failed || errors.length ? 1 : 0);
