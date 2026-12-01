// Synthetic Tauri bridge and user journeys for the production Chrome smoke test.
const createdAt = "2026-01-01T00:00:00Z";
const scene = {
  scene: {
    id: "scene",
    name: "验收场景",
    icon: "",
    orderIndex: 0,
    rolePresets: [],
    visible: true,
    color: null,
  },
  subStages: [],
  phrases: [],
};
const draft = {
  id: "draft",
  targetType: "macro",
  name: "验收草稿",
  toolName: "fixture",
  preview: "草稿正文",
  createdAt,
  status: "pending",
};
const macro = {
  id: "macro",
  name: "验收搜索",
  content: "搜索正文",
  usageCount: 1,
  orderIndex: 0,
  createdAt,
  lastUsedAt: null,
};
const unexpected = [];
localStorage.setItem(
  "prompt-hub-updater",
  JSON.stringify({ state: { optInDecided: true, enabled: false }, version: 0 }),
);
window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
window.__TAURI_INTERNALS__ = {
  transformCallback: () => 1,
  unregisterCallback() {},
  async invoke(command, args) {
    switch (command) {
      case "list_scenes_with_children":
        return structuredClone([scene]);
      case "list_macros":
        return [macro];
      case "list_drafts":
        return [draft];
      case "count_pending_drafts":
        return 1;
      case "count_today_usage":
        return 0;
      case "hotkey_registered":
        return true;
      case "get_global_hotkey":
        return "Alt+Space";
      case "create_phrase": {
        const phrase = {
          ...args,
          id: "phrase",
          usageCount: 0,
          lastUsedAt: null,
          createdAt,
          orderIndex: 0,
        };
        scene.phrases.push(phrase);
        return phrase;
      }
      case "hide_window":
      case "record_usage":
        unexpected.push(command);
        throw new Error(command);
      default:
        return command.startsWith("list_") ? [] : null;
    }
  },
};

async function waitFor(description, read) {
  for (let attempt = 0; attempt < 160; attempt++) {
    const value = read();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error("Timed out waiting for " + description);
}

function setText(field, text) {
  const descriptor = Object.getOwnPropertyDescriptor(
    Object.getPrototypeOf(field),
    "value",
  );
  descriptor.set.call(field, text);
  field.dispatchEvent(new Event("input", { bubbles: true }));
}

function button(label, root = document) {
  return Array.from(root.querySelectorAll("button")).find(
    (item) => item.textContent.trim() === label,
  );
}

const query = (selector) => document.querySelector(selector);
const find = (selector) => waitFor(selector, () => query(selector));

async function exercise() {
  const manage = await waitFor("management workspace", () => button("管理"));
  manage.click();
  const input = await find('[role="combobox"]');
  setText(input, macro.name);
  await find('[role="option"][aria-label="验收搜索"]');
  query('button[aria-label="设置"]').click();
  const dialog = await waitFor("settings focus", () =>
    document.activeElement.closest('[role="dialog"]'),
  );
  const key = (value, options = {}) =>
    document.activeElement.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: value,
        bubbles: true,
        cancelable: true,
        ...options,
      }),
    );
  const isMac = /Mac/.test(navigator.platform);
  key("k", isMac ? { metaKey: true } : { ctrlKey: true });
  if (!dialog.contains(document.activeElement)) {
    throw new Error("Search stole focus from settings");
  }
  key("Escape");
  await waitFor("settings dismissal", () => !query('[role="dialog"]'));
  if (input.value !== macro.name) throw new Error("Settings discarded query");
  query('button[aria-label*="跳转收件箱"]').click();
  await waitFor("visible draft", () => {
    const inbox = query('[aria-label="草稿收件箱"]');
    if (query('[data-region="search-overlay"]')) return false;
    return inbox?.innerText.includes(draft.name);
  });
  if (input.value) throw new Error("Inbox left search active");
  const tabs = query('[aria-label="Scene tabs"]');
  const sceneTab = Array.from(tabs.querySelectorAll("button")).find((item) =>
    item.textContent.includes(scene.scene.name),
  );
  sceneTab.click();
  button("整理").click();
  const add = await find('button[aria-label="在未分组添加话术"]');
  add.click();
  const editor = await find('[popover][aria-label="新增话术"]');
  setText(editor.querySelector("input"), "第一条验收话术");
  setText(editor.querySelector("textarea"), "实际正文");
  const save = await waitFor("enabled save", () => {
    const action = button("新增", editor);
    return action && !action.disabled && action;
  });
  save.click();
  await find('[data-nav-id="phrase-phrase"]');
  const [saved] = scene.phrases;
  if (
    scene.phrases.length !== 1 ||
    saved.sceneId !== scene.scene.id ||
    saved.content !== "实际正文" ||
    saved.subStageId !== null
  ) {
    throw new Error("Incorrect saved phrase");
  }
  if (unexpected.length) throw new Error(unexpected.join(", "));
}

window.addEventListener("load", async () => {
  const result = document.createElement("output");
  result.id = "smoke-result";
  try {
    await exercise();
    result.textContent =
      "PASS settings focus, search to draft inbox, first phrase in an empty scene";
  } catch (error) {
    result.textContent = "FAIL " + error;
  }
  document.body.append(result);
});
