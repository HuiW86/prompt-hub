const label = new URLSearchParams(location.search).get("window") ?? "main";
const copied = [];
const writes = [];
const callbacks = new Map();
const listeners = new Map();
let nextId = 0;
let hidden = false;

Object.defineProperty(navigator, "clipboard", {
  value: {
    async writeText(text) {
      copied.push(text);
    },
  },
});
window.__TAURI_EVENT_PLUGIN_INTERNALS__ = {
  unregisterListener(event, id) {
    listeners.get(event)?.delete(id);
  },
};
window.__TAURI_INTERNALS__ = {
  metadata: { currentWindow: { label } },
  transformCallback(callback) {
    const id = ++nextId;
    callbacks.set(id, callback);
    return id;
  },
  unregisterCallback(id) {
    callbacks.delete(id);
  },
  async invoke(command, args) {
    switch (command) {
      case "system_accent":
        return null;
      case "org_catalog":
        return { revision: null, rows: window.fixtureRows };
      case "org_usage_report":
        return {
          migrated: 1,
          malformed: 0,
          withoutTarget: 0,
          searchMisses: 0,
          groups: [
            {
              legacy: true,
              targetKind: "macro",
              targetId: "59f57f8b-9ec2-4c2b-8522-fe022835827f",
              count: 1,
              lastUsedAt: "2026-10-08T14:00:05Z",
            },
          ],
        };
      case "org_record_usage":
        writes.push(args.input);
        return;
      case "get_global_hotkey":
        return { accelerator: "Alt+Space", registered: true };
      case "set_global_hotkey":
        writes.push(args.accelerator);
        return;
      case "hide_window":
        hidden = true;
        return;
      case "plugin:event|listen": {
        const handlers = listeners.get(args.event) ?? new Map();
        listeners.set(args.event, handlers);
        handlers.set(args.handler, callbacks.get(args.handler));
        return args.handler;
      }
      case "plugin:event|unlisten":
        return;
      default:
        throw Error(`Unexpected IPC command ${command}`);
    }
  },
};

async function waitFor(message, predicate) {
  for (let attempt = 0; attempt < 150; attempt++) {
    const found = predicate();
    if (found) return found;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw Error(message);
}

const query = (selector) => document.querySelector(selector);
const button = (text) =>
  [...document.querySelectorAll("button")].find(
    (element) => element.textContent.trim() === text,
  );
const body = "  根据【需求规格】输出：\n1. 约束\n2. 验收依据\n";

function setText(input, text) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(
    input,
    text,
  );
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

window.addEventListener("load", async () => {
  const output = document.createElement("output");
  output.id = "smoke-result";
  document.body.append(output);
  try {
    if (label === "main") {
      const search = await waitFor("HUD search missing", () =>
        query('[aria-label="搜索组织目录"]'),
      );
      await waitFor("catalog was not loaded", () =>
        query("[role=option]")?.textContent.includes("交接方案"),
      );
      setText(search, "架构师 交接");
      await waitFor("role search failed", () =>
        query(".reader")?.textContent.includes("交接方案"),
      );
      search.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
      );
      await waitFor(
        "HUD did not copy, record and hide",
        () => copied[0] === body && writes[0]?.type === "copy" && hidden,
      );
      output.textContent = "PASS HUD role search, copy, usage and hide";
    } else {
      const search = await waitFor("library search missing", () =>
        query('[aria-label="搜索资料库"]'),
      );
      setText(search, "架构师 交接");
      const entry = await waitFor("library search failed", () =>
        query(".row-main"),
      );
      entry.click();
      await waitFor("migrated usage missing", () =>
        query("article")?.textContent.includes("已使用 1 次"),
      );
      button("复制").click();
      await waitFor(
        "library did not copy or record",
        () => copied[0] === body && writes[0]?.type === "copy",
      );
      button("设置").click();
      const hotkey = await waitFor("hotkey not hydrated", () => {
        const field = query(".preferences .hotkey-field");
        return field?.textContent === "⌥Space" && field;
      });
      // Recorded by pressing the chord, saved at once.
      hotkey.click();
      await waitFor("hotkey not recording", () => hotkey.dataset.recording);
      hotkey.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "j",
          code: "KeyJ",
          ctrlKey: true,
          altKey: true,
          bubbles: true,
        }),
      );
      await waitFor("hotkey not saved", () => writes.includes("Control+Alt+J"));
      output.textContent = "PASS library role search, usage, copy and settings";
    }
  } catch (error) {
    output.textContent = `FAIL ${error.message}`;
  }
});
