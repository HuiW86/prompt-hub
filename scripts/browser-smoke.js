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
const commonItem = {
  id: "00000000-0000-4000-b000-000000000001",
  name: "变更前协议",
  content: "先确认变更影响，再更新测试。",
};
const resource = {
  id: "00000000-0000-4000-b000-000000000002",
  name: "验收清单",
  kind: "text",
  value: "构建、验收、交付",
  description: "",
  groupName: "",
  permissionBoundary: "",
  usageCount: 0,
};
const owner = {
  id: "00000000-0000-4000-b000-000000000003",
  name: "交付负责人",
  description: "",
  links: [
    { kind: "resource", targetId: resource.id, name: resource.name },
    {
      kind: "prompt",
      targetId: "00000000-0000-4000-b000-000000000004",
      name: "缺少本地关联",
      localKind: "macro",
      localId: null,
    },
    {
      kind: "prompt",
      targetId: "00000000-0000-4000-b000-000000000005",
      name: "已删除的本地关联",
      localKind: "macro",
      localId: "deleted-macro",
    },
    {
      kind: "prompt",
      targetId: "00000000-0000-4000-b000-000000000006",
      name: "本地关联",
      localKind: "macro",
      localId: macro.id,
    },
  ],
};
const catalog = {
  imported: true,
  importedAt: createdAt,
  roles: [
    {
      id: "00000000-0000-4000-b000-000000000007",
      name: "旁观角色",
      description: "",
      links: [],
    },
    owner,
  ],
  resources: [resource],
  skills: [],
  capabilities: [],
  orgCommons: [
    {
      id: "00000000-0000-4000-b000-000000000008",
      name: "公共约定",
      items: [commonItem],
    },
  ],
};
let indexImported = false;
const fixturePath = "/fixture/role-hub-index.json";
const copied = [];
Object.defineProperty(navigator, "clipboard", {
  configurable: true,
  value: {
    async writeText(text) {
      copied.push(text);
    },
  },
});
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
      case "list_role_hub":
        return indexImported
          ? structuredClone(catalog)
          : {
              imported: false,
              importedAt: null,
              roles: [],
              skills: [],
              resources: [],
              capabilities: [],
              orgCommons: [],
            };
      case "plugin:dialog|open":
        return fixturePath;
      case "import_role_hub_index":
        if (args.path !== fixturePath)
          throw new Error("Incorrect role hub index path");
        indexImported = true;
        return structuredClone(catalog);
      case "record_resource_use":
        if (args.id !== resource.id) throw new Error("Unexpected resource use");
        resource.usageCount++;
        return;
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

function key(value, options = {}) {
  return document.activeElement.dispatchEvent(
    new KeyboardEvent("keydown", {
      key: value,
      bubbles: true,
      cancelable: true,
      ...options,
    }),
  );
}
const isMac = /Mac/.test(navigator.platform);

function article(root, title) {
  return Array.from(root.querySelectorAll("article")).find(
    (item) => item.querySelector("h3")?.textContent === title,
  );
}

async function exerciseRoleHub() {
  button("角色工作台").click();
  let hub = await find('section[aria-label="角色工作台"]');
  const importAction = await waitFor("import index action", () =>
    button("导入角色目录…", hub),
  );
  importAction.click();
  const roles = await find('nav[aria-label="角色"]');
  button(owner.name, roles).click();
  await waitFor("role's existing local prompt", () =>
    article(hub, macro.name)?.textContent.includes(macro.content),
  );
  for (const missing of ["缺少本地关联", "已删除的本地关联"]) {
    const card = article(hub, missing);
    if (
      !card?.textContent.includes("本机没有这条") ||
      card.querySelector("button:not(:disabled)")
    ) {
      throw new Error("Missing local prompt exposed an action: " + missing);
    }
  }
  if (!article(hub, resource.name))
    throw new Error("Role did not expose its linked resource");
  button("资源中心").click();
  const resources = await find('section[aria-label="资源中心"]');
  const resourceCard = await waitFor("resource card", () =>
    article(resources, resource.name),
  );
  button("复制内容", resourceCard).click();
  await waitFor(
    "resource usage",
    () =>
      resourceCard.textContent.includes("1 次使用") &&
      resource.usageCount === 1,
  );
  if (copied.at(-1) !== resource.value)
    throw new Error("Copied the wrong resource");
  if (button("旁观角色", resourceCard))
    throw new Error("Reverse lookup included an unlinked role");
  button(owner.name, resourceCard).click();
  hub = await find('section[aria-label="角色工作台"]');
  await waitFor(
    "reverse lookup role selected",
    () =>
      hub.querySelector('nav[aria-label="角色"] [aria-current="true"]')
        ?.textContent === owner.name,
  );
  key("k", isMac ? { metaKey: true } : { ctrlKey: true });
  const search = hub.querySelector('input[type="search"]');
  if (!search || document.activeElement !== search)
    throw new Error("Role search did not take focus");
  setText(search, commonItem.name);
  const shared = await waitFor("matching public protocol", () =>
    article(hub, commonItem.name),
  );
  if (!shared.textContent.includes(commonItem.content))
    throw new Error("Incorrect protocol content");
  button("复制", shared).click();
  await waitFor(
    "public protocol copy",
    () => copied.at(-1) === commonItem.content,
  );
  key("Escape");
  await waitFor("clear role search", () => !search.value);
}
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
    await exerciseRoleHub();
    if (unexpected.length) throw new Error(unexpected.join(", "));
    result.textContent =
      "PASS settings focus, draft inbox, first phrase, role import, missing local IDs, resource copy and reverse lookup, public protocol keyboard search";
  } catch (error) {
    result.textContent = "FAIL " + error;
  }
  document.body.append(result);
});
