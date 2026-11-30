/* Prompt Hub — role workbench demo for Issue #54.
 * Plain script, no build step: open index.html directly in a browser.
 * Data comes from data/*.js (Notion snapshot + legacy skill index). Every change
 * made on the page lives in localStorage only; 「重置」 drops it.
 */
(() => {
  "use strict";

  const SNAP = window.NOTION_SNAPSHOT;
  const LEGACY = window.LEGACY_SKILL_INDEX;

  // The Notion snapshot is personal data and stays out of git (see README), so a
  // fresh clone has no data file: say so instead of failing on the first lookup.
  if (!SNAP) {
    document.getElementById("main").innerHTML = `<div class="page"><div class="empty">
      <strong>缺少数据文件 data/notion-snapshot.js</strong>
      这份 Demo 用 Notion 里的真实数据，数据文件只留在作者本机、不进 git。刷新方法见同目录 README。
    </div></div>`;
    return;
  }
  const STORE_KEY = "ph54-demo-v1";
  const NOTION = (id) => `https://app.notion.com/p/${id}`;

  const RES_TYPES = [
    { key: "Commands", label: "命令", glyph: "$_", hint: "终端命令、部署指令、脚本" },
    { key: "Links", label: "链接", glyph: "↗", hint: "网站、后台、文档、仓库地址" },
    { key: "MCP", label: "MCP", glyph: "M", hint: "MCP 服务与连接方式" },
    { key: "APIs", label: "API", glyph: "{}", hint: "外部接口地址与用法" },
    { key: "Models", label: "模型", glyph: "◎", hint: "常用模型与切换命令" },
    { key: "Environments", label: "运行环境", glyph: "▣", hint: "本机、服务器、容器与目录" },
    { key: "Registry", label: "台账", glyph: "≡", hint: "域名、设备、账号、订阅与到期日" },
    { key: "Credentials", label: "凭证引用", glyph: "**", hint: "只记存放位置和权限，不存真实密钥" },
  ];

  // Type-specific fields shown in the resource detail and the new-resource form.
  // `ref` is the shared 内容与引用 column; the label changes per type.
  const TYPE_FIELDS = {
    Commands: [{ k: "ref", label: "命令", mono: true, copy: true, ph: "curl ipinfo.io" }, { k: "env", label: "运行位置", ph: "例如：本机终端、远程服务器" }],
    Links: [{ k: "ref", label: "地址", mono: true, open: true, ph: "https://…" }, { k: "env", label: "分类或平台", ph: "例如：网站、文档、后台" }],
    MCP: [{ k: "ref", label: "启动方式", mono: true, copy: true, ph: "npx -y @modelcontextprotocol/server-…" }, { k: "tools", label: "包含工具", ph: "search, fetch, …" }, { k: "env", label: "连接配置", ph: "配置文件位置（密钥另存凭证引用）" }],
    APIs: [{ k: "ref", label: "接口地址", mono: true, ph: "https://api.example.com/v1" }, { k: "spec", label: "使用说明", ph: "文档地址、费用或次数限制" }, { k: "cred", label: "关联凭证", ph: "填「凭证引用」里的名称" }],
    Models: [{ k: "ref", label: "切换命令", mono: true, copy: true, ph: "/model claude-…" }, { k: "vendor", label: "服务商", ph: "Anthropic / OpenAI / DeepSeek" }, { k: "env", label: "使用场景", ph: "例如：命令行、对话窗口" }],
    Environments: [{ k: "ref", label: "地址或路径", mono: true, ph: "ssh dev@host / ~/work/repo" }, { k: "env", label: "环境类型", ph: "例如：本机、服务器、容器" }],
    Registry: [{ k: "ref", label: "登记内容", ph: "例如：域名、设备、会员订阅" }, { k: "due", label: "到期日", ph: "2027-02-01" }, { k: "env", label: "购买渠道或账号", ph: "注册商 / 购买渠道" }],
    Credentials: [{ k: "ref", label: "存放位置", mono: true, ph: "例如：环境变量名、钥匙串条目名" }, { k: "scope", label: "可用范围", ph: "例如：只读、仅限某仓库或项目" }, { k: "rotate", label: "更换周期", ph: "例如：每 90 天" }],
  };

  const ICON = {
    copy: '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true"><rect x="5.5" y="5.5" width="8" height="8" rx="1.5"/><path d="M10.5 5.5V3.5a1 1 0 0 0-1-1h-6a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2"/></svg>',
    x: '<svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg>',
    out: '<svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M6 3h7v7M13 3L5 11"/></svg>',
  };

  // ---------- the five open questions from the issue ----------
  const DECISIONS = [
    {
      id: "d1", title: "两套技能库怎么合并", q: "旧「技能索引」（31 条）和新「技能库」（16 条），以后以哪个为准？",
      options: [
        { v: "A", label: "只留新技能库，旧的并进来", desc: "旧的 31 条迁进来先标「待过滤」，你挑着用；原来的使用次数和常用标记一起保留。", rec: true },
        { v: "B", label: "两套各用各的", desc: "旧索引只看不改，不能挂到角色下，同一个技能可能会出现两份。" },
      ],
      finding: "<b>去哪看效果：</b>把第 4 项切到 B 后，进任意角色 → 技能 → 「关联已有」。选 A 能直接选旧技能；选 B 它们会变灰排在最后。",
    },
    {
      id: "d2", title: "快捷指令和网站归到哪", q: "原提示词里的「快捷指令」和「常用网站」，要不要统一收进资源中心？",
      options: [
        { v: "A", label: "全部收进资源中心", desc: "全放进资源中心（按命令、模型、链接归类）并记下原出处，提示词里不再重复显示。", rec: true },
        { v: "B", label: "两边都留", desc: "提示词里照旧留着，资源中心里也登记一份。" },
      ],
      finding: "<b>目前现状：</b>5 条快捷指令已放进资源中心。<b>去哪看效果：</b>第 4 项切到 B 后，进角色 → 提示词 → 「关联已有」，选 B 会多出这 5 条。",
    },
    {
      id: "d3", title: "公共协议放哪", q: "45 条所有角色共用的协议和方法，要固定在左侧顶部，还是只放进 ⌘K 快取？",
      options: [
        { v: "A", label: "左侧置顶，⌘K 也能搜", desc: "左侧顶部固定「组织公共」方便随时翻看，按 ⌘K 打开也会优先列出来，两边共用同一份内容。", rec: true },
        { v: "B", label: "只放进 ⌘K 快取", desc: "左侧不留入口，只用 ⌘K 搜。界面更干净，但没法一页总览。" },
      ],
      finding: "<b>去哪看效果：</b>看左侧顶部的「组织公共」入口，以及右上角「快取 ⌘K」。",
    },
    {
      id: "d4", title: "在哪改数据", q: "第一版只在 Notion 改、这里只看，还是两边都能改并自动写回 Notion？",
      options: [
        { v: "A", label: "只在 Notion 改", desc: "这里只看和复制，本地记录使用次数；要修改时点按钮直接跳去 Notion。", rec: true },
        { v: "B", label: "这里也能改，自动同步 Notion", desc: "新建、关联、改状态都能直接在这操作，改完自动同步回 Notion。" },
      ],
      finding: "<b>需要对齐：</b>Issue 前面说「不两边同时编辑」，后面验收又要求在这里新增和关联。选 A 需调整验收标准；选 B 需先放宽项目原则 A2（本地优先、不联网）。",
    },
    {
      id: "d5", title: "核心能力等资料先显示多少", q: "核心能力、知识、案例、经验、项目编组，第一版要不要放进来？",
      options: [
        { v: "A", label: "先显示「核心能力」（只看）", desc: "核心能力 21 条、9 个角色都有，放一个只读标签页；知识、案例、经验、项目只显示条数，点链接去 Notion 看。", rec: true },
        { v: "B", label: "全留到 V2", desc: "第一版角色页只留提示词、技能、资源三栏。" },
      ],
      finding: "<b>目前现状：</b>知识、案例、经验目前只有「Paperclip 平台专家」有数据（13 / 4 / 1），项目编组为空。",
    },
  ];

  // ---------- state ----------
  const legacyTier = { anthropic: 1, own: 1, community: 3 };
  const legacySkills = LEGACY.skills.map((s) => ({
    id: "legacy-" + s.id,
    name: s.name,
    purpose: s.purpose,
    when: s.whenToUse,
    notFor: s.notFor,
    invocation: s.invocation,
    version: "—",
    verify: s.status === "installed" ? "可用" : "待验证",
    enable: s.status === "retired" ? "暂不启用" : "待过滤",
    resources: [],
    sourcePrompts: [],
    tier: legacyTier[s.source] || 2,
    legacy: true,
    retired: s.status === "retired",
  }));

  function freshData() {
    const d = JSON.parse(JSON.stringify(SNAP));
    d.prompts.forEach((p) => { p.enable = p.enable || "已启用"; });
    return d;
  }

  const defaults = () => ({
    data: freshData(),
    ui: { workspace: "roles", roleId: SNAP.roles.find((r) => r.name === "产品经理").id, view: "role", tab: "prompts", resType: "all", resId: null, enableFilter: "all", roleQuery: "", roleStateFilter: "", assetQuery: "", expanded: {} },
    decisions: Object.fromEntries(DECISIONS.map((d) => [d.id, d.options.find((o) => o.rec).v])),
  });

  // Persistence. Data (edits + decisions) and UI state (where you are) live under
  // separate keys: navigating only ever writes UI state, so a second tab that merely
  // looks around can never overwrite edits. Every data change goes through commit(),
  // which refuses to write if another tab wrote since we last read, reports a failed
  // write, and in both cases rolls the in-memory change back so screen == storage.
  const DATA_KEY = STORE_KEY + ":data";
  const UI_KEY = STORE_KEY + ":ui";
  const readKey = (k) => { try { return localStorage.getItem(k); } catch (_) { return null; } };
  let lastDataRaw = readKey(DATA_KEY);
  let S = load();
  function load() {
    const s = defaults();
    try {
      const data = JSON.parse(lastDataRaw || "null");
      if (data && data.data && data.decisions) { s.data = data.data; s.decisions = data.decisions; }
      const ui = JSON.parse(readKey(UI_KEY) || "null");
      if (ui && typeof ui === "object") Object.assign(s.ui, ui);
    } catch (_) { /* broken storage: start from the snapshot */ }
    return s;
  }
  function saveUi() { try { localStorage.setItem(UI_KEY, JSON.stringify(S.ui)); } catch (_) { /* UI state is disposable */ } }
  const dataRaw = () => JSON.stringify({ data: S.data, decisions: S.decisions });
  function persist() {
    const next = dataRaw();
    if (next === lastDataRaw) return "ok";
    if (readKey(DATA_KEY) !== lastDataRaw) return "conflict";
    try { localStorage.setItem(DATA_KEY, next); } catch (_) { return "failed"; }
    lastDataRaw = next;
    return "ok";
  }
  const PERSIST_ERR = {
    conflict: "另一个标签页改过数据，这次没保存。刷新页面后再试。",
    failed: "浏览器不让保存（存储已满或被禁用），这次没保存。",
  };
  // Two tabs must not both pass the "nobody else wrote" check before either writes,
  // so check-and-write runs under a cross-tab Web Lock. Browsers without Web Locks
  // fall back to the unlocked check (a same-instant save in two tabs could then race).
  function withDataLock(fn) {
    if (!navigator.locks || !navigator.locks.request) return Promise.resolve(fn());
    return navigator.locks.request(DATA_KEY, () => fn());
  }
  /** Apply a data change and save it. Resolves to null on success, or an error message after rolling back. */
  async function commit(mutate) {
    const before = JSON.parse(dataRaw());
    mutate();
    let res;
    try { res = await withDataLock(persist); } catch (_) { res = "failed"; }
    if (res === "ok") { dataVersion++; dropStaleUndo(); render(); return null; }
    S.data = before.data; S.decisions = before.decisions;
    render();
    return PERSIST_ERR[res];
  }
  window.addEventListener("storage", (ev) => {
    if (ev.key === DATA_KEY) toast("另一个标签页改了数据，刷新后再编辑");
  });

  const D = () => S.data;
  const dec = (id) => S.decisions[id];
  const canEdit = () => dec("d4") === "B";

  const byId = (list, id) => list.find((x) => x.id === id);
  const role = (id) => byId(D().roles, id);
  const prompt = (id) => byId(D().prompts, id);
  const allSkills = () => (dec("d1") === "A" ? D().skills.concat(mergedLegacy()) : D().skills);
  function mergedLegacy() {
    // Under 1A the legacy index has been folded in; its rows keep their own state in S.data.legacy.
    if (!D().legacy) D().legacy = legacySkills.filter((s) => !s.retired).map((s) => ({ ...s }));
    return D().legacy;
  }
  const skill = (id) => byId(allSkills(), id) || byId(legacySkills, id);
  const resource = (id) => byId(D().resources, id);
  const cap = (id) => byId(D().capabilities, id);

  const enabledOnly = () => S.ui.enableFilter === "enabled";
  const visible = (x) => !enabledOnly() || x.enable === "已启用";
  const isShortcut = (p) => p.kind === "快捷指令";

  function rolesUsing(kind, id) {
    return D().roles.filter((r) => (r[kind] || []).includes(id));
  }
  function skillsUsingResource(id) { return allSkills().filter((s) => (s.resources || []).includes(id)); }

  // ---------- helpers ----------
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const $ = (sel, root = document) => root.querySelector(sel);
  const shortPos = (s) => (s || "").split(/[；;]/)[0];
  const uid = () => "local-" + Math.random().toString(36).slice(2, 10);

  function enableChip(x, editable, kind) {
    const cls = { 已启用: "ok", 待过滤: "warn", 暂不启用: "muted" }[x.enable] || "muted";
    if (editable && canEdit()) {
      return `<select class="chip ${cls}" data-action="set-enable" data-kind="${kind}" data-id="${esc(x.id)}" aria-label="启用状态">
        ${["待过滤", "已启用", "暂不启用"].map((v) => `<option ${v === x.enable ? "selected" : ""}>${v}</option>`).join("")}
      </select>`;
    }
    return `<span class="chip ${cls}" title="是否启用（由你决定）">${esc(x.enable)}</span>`;
  }
  function verifyChip(v) {
    const cls = { 使用中: "ok", 可用: "ok", 待验证: "muted", 待开发: "muted", 已停用: "muted" }[v] || "muted";
    return `<span class="chip ${cls}" title="验证状态（是否实测可用）">${esc(v)}</span>`;
  }
  const tierChip = (t) => (t ? `<span class="chip mono" title="来源等级：T1 官方或亲测 · T2 AI 起草 · T3 外部未核验">T${t}</span>` : "");
  const dotFor = (x) => `<span class="dot ${x.enable === "已启用" ? "on" : x.enable === "待过滤" ? "pending" : "off"}" title="${esc(x.enable)}"></span>`;

  // ---------- toast with optional undo ----------
  // An undo is only offered while nothing else has been saved since: it restores a
  // "before" picture, and replaying that after a later save would silently drop it.
  let toastTimer = null;
  let dataVersion = 0;
  function toast(msg, undo) {
    const el = $("#toast");
    el.innerHTML = `<span>${esc(msg)}</span>${undo ? '<button class="btn" data-action="undo">撤销</button>' : ""}`;
    el._undo = undo ? { fn: undo, version: dataVersion } : null;
    el.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove("show"), undo ? 5000 : 1800);
  }

  function dropStaleUndo() {
    const el = $("#toast");
    if (el._undo && el._undo.version !== dataVersion) {
      el._undo = null;
      el.querySelector('[data-action="undo"]')?.remove();
    }
  }

  async function copyText(text) {
    try { await navigator.clipboard.writeText(text); return true; } catch (_) {
      const ta = document.createElement("textarea");
      ta.value = text; document.body.appendChild(ta); ta.select();
      let ok = false; try { ok = document.execCommand("copy"); } catch (_) { ok = false; }
      ta.remove(); return ok;
    }
  }

  function writeBackNote() { return canEdit() ? "，会写回 Notion（演示不真写）" : ""; }

  // ---------- render: top ----------
  function renderTop() {
    document.querySelectorAll('[data-action="enable-filter"]').forEach((b) => b.setAttribute("aria-checked", String(b.dataset.value === S.ui.enableFilter)));
    document.querySelectorAll('[data-action="workspace"]').forEach((b) => b.setAttribute("aria-selected", String(b.dataset.value === S.ui.workspace)));
    const note = $("#hidden-note");
    if (enabledOnly()) {
      const all = D().roles.length + D().prompts.length + allSkills().length + D().resources.length;
      const shown = D().roles.filter(visible).length + D().prompts.filter(visible).length + allSkills().filter(visible).length + D().resources.filter(visible).length;
      note.textContent = `已隐藏 ${all - shown} 条未启用项`;
    } else note.textContent = "";
  }

  // ---------- render: sidebar ----------
  function renderSidebar() {
    const body = $("#sidebar-body");
    if (S.ui.workspace === "roles") {
      const q = S.ui.roleQuery.trim().toLowerCase();
      const list = D().roles
        .filter(visible)
        .filter((r) => !S.ui.roleStateFilter || r.enable === S.ui.roleStateFilter)
        .filter((r) => !q || (r.name + r.position + r.duty).toLowerCase().includes(q));
      const commons = dec("d3") === "A"
        ? `<button class="nav-item pinned" data-action="open-commons" aria-current="${S.ui.view === "commons"}">
             <span class="glyph">公</span>
             <span class="grow"><span class="title">组织公共</span><span class="sub">27 条协议 · 18 个方法 · 全角色共用</span></span>
           </button>`
        : "";
      body.innerHTML = `
        ${commons}
        <div class="row-tools">
          <input class="search" id="role-search" placeholder="找角色" value="${esc(S.ui.roleQuery)}" aria-label="找角色" />
          <select class="mini" data-action="role-state" aria-label="按启用状态筛选">
            <option value="">全部状态</option>
            ${["已启用", "待过滤", "暂不启用"].map((v) => `<option ${S.ui.roleStateFilter === v ? "selected" : ""}>${v}</option>`).join("")}
          </select>
        </div>
        <div class="nav-label">角色 · ${list.length}</div>
        <div class="nav-scroll">
          ${list.map((r) => `
            <button class="nav-item" data-action="open-role" data-id="${r.id}" aria-current="${S.ui.view === "role" && S.ui.roleId === r.id}">
              ${dotFor(r)}
              <span class="grow"><span class="title">${esc(r.name)}</span><span class="sub">${esc(shortPos(r.position))}</span></span>
              <span class="num" title="已关联的提示词 · 技能 · 资源数量">${r.prompts.length}·${r.skills.length}·${r.resources.length}</span>
            </button>`).join("") || '<div class="empty"><strong>没找到符合的角色</strong>换个词或状态试试</div>'}
        </div>
        <div class="sidebar-foot">
          ${canEdit() ? '<button class="btn" data-action="new-role">＋ 新建角色</button>' : `<a class="btn ghost" href="${NOTION("4270ba9504d481db8fc4ccc7f639b8dc")}" target="_blank" rel="noopener">去 Notion 新建 ↗</a>`}
        </div>`;
    } else {
      const counts = Object.fromEntries(RES_TYPES.map((t) => [t.key, D().resources.filter((r) => r.type === t.key && visible(r)).length]));
      const total = D().resources.filter(visible).length;
      body.innerHTML = `
        <div class="nav-scroll">
          <button class="nav-item" data-action="res-type" data-value="all" aria-current="${S.ui.resType === "all"}">
            <span class="glyph">∗</span><span class="grow"><span class="title">全部资源</span></span><span class="num">${total}</span>
          </button>
          <div class="nav-label">按类型</div>
          ${RES_TYPES.map((t) => `
            <button class="nav-item" data-action="res-type" data-value="${t.key}" aria-current="${S.ui.resType === t.key}">
              <span class="glyph">${esc(t.glyph)}</span>
              <span class="grow"><span class="title">${t.label}</span><span class="sub">${esc(t.hint)}</span></span>
              <span class="num">${counts[t.key] || ""}</span>
            </button>`).join("")}
        </div>
        <div class="sidebar-foot">
          ${canEdit() ? '<button class="btn" data-action="new-resource">＋ 登记资源</button>' : `<a class="btn ghost" href="${NOTION("4270ba9504d481bf88d6eb914a7d9a1c")}" target="_blank" rel="noopener">去 Notion 登记 ↗</a>`}
        </div>`;
    }
  }

  // ---------- render: role page ----------
  function renderRole() {
    const r = role(S.ui.roleId) || D().roles[0];
    if (r && r.id !== S.ui.roleId) S.ui.roleId = r.id; // keep later actions (新建、关联) pointed at the role on screen
    if (!r) return '<div class="page"><div class="empty"><strong>还没有角色</strong></div></div>';
    if (!visible(r)) {
      return `<div class="page"><div class="empty"><strong>「${esc(r.name)}」尚未启用</strong>当前只显示已启用项，点下方按钮可查看全部。
        <div><button class="btn" data-action="enable-filter" data-value="all">查看全部</button></div></div></div>`;
    }
    const showGrowth = dec("d5") === "A";
    const tabs = [
      ["prompts", "提示词", promptsFor(r).length],
      ["skills", "技能", skillsFor(r).length],
      ["resources", "资源", resourcesFor(r).length],
    ];
    if (showGrowth) tabs.push(["growth", "核心能力", r.capabilities.length]);
    if (S.ui.tab === "growth" && !showGrowth) S.ui.tab = "prompts";

    return `<div class="page">
      <div class="page-head">
        <div class="grow">
          <h1 class="page-title">${esc(r.name)}</h1>
          <p class="page-sub">${esc(r.position)}</p>
          <div class="chips">
            ${enableChip(r, true, "role")}
            ${verifyChip(r.verify)}
            <span class="chip mono">${esc(r.version)}</span>
            ${(r.local ? "" : `<a class="chip link-chip" href="${NOTION(r.id)}" target="_blank" rel="noopener">在 Notion 打开 ↗</a>`)}
          </div>
          <p class="duty">${esc(r.duty)}</p>
        </div>
      </div>
      <div class="tabs" role="tablist">
        ${tabs.map(([k, l, n]) => `<button class="tab" role="tab" data-action="tab" data-value="${k}" aria-selected="${S.ui.tab === k}">${l}<span class="n">${n}</span></button>`).join("")}
        <button class="tab" disabled title="「任务」将在 V2 版本支持">任务<span class="n">V2</span></button>
      </div>
      ${S.ui.tab === "prompts" ? rolePrompts(r) : ""}
      ${S.ui.tab === "skills" ? roleSkills(r) : ""}
      ${S.ui.tab === "resources" ? roleResources(r) : ""}
      ${S.ui.tab === "growth" ? roleGrowth(r) : ""}
    </div>`;
  }

  const promptsFor = (r) => r.prompts.map(prompt).filter(Boolean).filter(visible);
  const skillsFor = (r) => r.skills.map(skill).filter(Boolean).filter(visible);
  const resourcesFor = (r) => r.resources.map(resource).filter(Boolean).filter(visible);

  function toolbar(kind, label) {
    const q = S.ui.assetQuery;
    const write = canEdit()
      ? `<button class="btn" data-action="link" data-kind="${kind}">＋ 关联已有</button>
         <button class="btn ghost" data-action="new-${kind}">新建</button>`
      : `<span class="chip muted" title="因「待拍板」第 4 项选了 A（只在 Notion 改），此处为只读">只读 · 请在 Notion 修改</span>`;
    return `<div class="toolbar">
      <input class="search" id="asset-search" placeholder="搜当前角色的${label}" value="${esc(q)}" aria-label="筛选${label}" />
      <span class="spacer"></span>${write}</div>`;
  }
  const matchQ = (x) => {
    const q = S.ui.assetQuery.trim().toLowerCase();
    return !q || JSON.stringify([x.name, x.body, x.purpose, x.ref]).toLowerCase().includes(q);
  };

  function rolePrompts(r) {
    const list = promptsFor(r).filter(matchQ).sort((a, b) => (b.uses || 0) - (a.uses || 0));
    return `${toolbar("prompt", "提示词")}
      <div class="list">
        ${list.map((p) => promptItem(p, r)).join("") || emptyLinked("提示词", r)}
      </div>`;
  }
  function promptItem(p, r) {
    const shared = rolesUsing("prompts", p.id).length;
    const open = S.ui.expanded[p.id];
    return `<div class="item clickable" data-action="toggle" data-id="${p.id}">
      <div>
        <div class="name">${esc(p.name)}</div>
        <div class="meta">
          <span class="chip">${esc(p.kind)}</span>
          ${p.stage ? `<span>${esc(p.stage)}</span>` : ""}
          <span class="uses" title="使用次数">用过 ${p.uses || 0} 次</span>
          ${shared > 1 ? `<span title="多角色复用">${shared} 个角色在用</span>` : ""}
          ${p.coupled ? '<span class="chip warn" title="正文里写死了具体模型或工具名，换工具前需先改成通用写法">绑了模型名</span>' : ""}
          ${p.enable !== "已启用" || canEdit() ? enableChip(p, true, "prompt") : ""}
        </div>
        ${open ? `<div class="body">${esc(p.body)}</div>` : ""}
      </div>
      <div class="actions">
        <button class="icon-btn" data-action="copy-prompt" data-id="${p.id}" title="复制正文" aria-label="复制正文">${ICON.copy}</button>
        ${canEdit() ? `<button class="icon-btn" data-action="unlink" data-kind="prompts" data-id="${p.id}" data-role="${r.id}" title="移出此角色（不会删掉原条目）" aria-label="移出此角色（不会删掉原条目）">${ICON.x}</button>` : ""}
      </div>
    </div>`;
  }

  function roleSkills(r) {
    const list = skillsFor(r).filter(matchQ);
    return `${toolbar("skill", "技能")}
      <div class="list">
        ${list.map((s) => skillItem(s, r)).join("") || emptyLinked("技能", r)}
      </div>`;
  }
  function skillItem(s, r) {
    const open = S.ui.expanded[s.id];
    const deps = (s.resources || []).map(resource).filter(Boolean);
    const src = (s.sourcePrompts || []).map(prompt).filter(Boolean);
    const shared = rolesUsing("skills", s.id).length;
    return `<div class="item clickable" data-action="toggle" data-id="${esc(s.id)}">
      <div>
        <div class="name">${esc(s.name)}</div>
        <div class="desc">${esc(s.purpose)}</div>
        <div class="meta">
          ${verifyChip(s.verify)} ${enableChip(s, true, "skill")} ${tierChip(s.tier)}
          <span class="chip mono">${esc(s.version)}</span>
          ${s.legacy ? '<span class="chip brand">来自旧索引</span>' : ""}
          ${shared > 1 ? `<span>${shared} 个角色在用</span>` : ""}
        </div>
        ${open ? `<div class="body">${[
          ["适用场景", s.when], ["不用于", s.notFor], ["调用句", s.invocation],
          ["输入 / 输出", s.io], ["验收标准", s.acceptance],
          ["依赖资源", deps.map((d) => d.name).join("、")], ["来源提示词", src.map((p) => p.name).join("、")],
        ].map(([k, v]) => `${k}：${v ? esc(v) : "（Notion 技能库还没有这一栏）"}`).join("\n")}</div>` : ""}
      </div>
      <div class="actions">
        ${canEdit() ? `<button class="icon-btn" data-action="unlink" data-kind="skills" data-id="${esc(s.id)}" data-role="${r.id}" title="移出此角色（不会删掉原技能）" aria-label="移出此角色（不会删掉原技能）">${ICON.x}</button>` : ""}
      </div>
    </div>`;
  }

  function roleResources(r) {
    const list = resourcesFor(r).filter(matchQ);
    const viaSkills = [...new Set(skillsFor(r).flatMap((s) => s.resources || []))].map(resource).filter(Boolean).filter((x) => !r.resources.includes(x.id));
    return `${toolbar("resource", "资源")}
      <div class="list">
        ${list.map((x) => resourceRow(x, r)).join("") || emptyLinked("资源", r, "目前所有角色和技能都还没关联资源。")}
      </div>
      ${viaSkills.length ? `<div class="nav-label" style="margin-top:16px">由技能带入的资源</div><div class="list">${viaSkills.map((x) => resourceRow(x, null)).join("")}</div>` : ""}`;
  }
  function resourceRow(x, r) {
    const t = RES_TYPES.find((t) => t.key === x.type) || {};
    return `<div class="item clickable" data-action="goto-resource" data-id="${x.id}">
      <div>
        <div class="name"><span class="glyph" style="display:inline-grid;width:20px;height:20px;margin-right:6px;vertical-align:-4px">${esc(t.glyph)}</span>${esc(x.name)}</div>
        <div class="meta"><span class="chip">${esc(t.label)}</span>${verifyChip(x.verify)} ${enableChip(x, false)} <span>${esc(x.security || "")}</span></div>
      </div>
      <div class="actions">
        ${r && canEdit() ? `<button class="icon-btn" data-action="unlink" data-kind="resources" data-id="${x.id}" data-role="${r.id}" title="移出此角色（不会删掉原资源）" aria-label="移出此角色（不会删掉原资源）">${ICON.x}</button>` : ""}
      </div>
    </div>`;
  }

  function emptyLinked(label, r, extra) {
    return `<div class="empty"><strong>「${esc(r.name)}」还没有${enabledOnly() ? "已启用的" : ""}${label}</strong>${esc(extra || "")}
      ${canEdit() ? `<div><button class="btn" data-action="link" data-kind="${{ 提示词: "prompt", 技能: "skill", 资源: "resource" }[label]}">＋ 关联已有</button></div>` : ""}</div>`;
  }

  function roleGrowth(r) {
    const caps = r.capabilities.map(cap).filter(Boolean).filter(visible);
    const later = [["知识", r.knowledge], ["案例", r.cases], ["经验", r.learnings], ["项目编组", 0]];
    return `<div class="callout"><span class="k">只读</span>此处仅展示核心能力，修改请去 Notion；知识、案例、经验与项目编组将在 V2 支持。</div>
      <div class="list">
        ${caps.map((c) => `<div class="item"><div><div class="name">${esc(c.name)}</div><div class="desc">${esc(c.def)}</div><div class="meta">${enableChip(c, false)}</div></div><div class="actions"><a class="icon-btn" href="${NOTION(c.id)}" target="_blank" rel="noopener" title="在 Notion 打开" aria-label="在 Notion 打开">${ICON.out}</a></div></div>`).join("") || `<div class="empty"><strong>还没有${enabledOnly() ? "已启用的" : ""}核心能力</strong></div>`}
      </div>
      <div class="later-row">${later.map(([k, n]) => `<span class="chip muted">${k} ${n}</span>`).join("")}<a class="chip link-chip" href="${NOTION(r.id)}" target="_blank" rel="noopener">在 Notion 打开 ↗</a></div>`;
  }

  // ---------- render: org commons ----------
  function renderCommons() {
    const tile = (id) => {
      const p = prompt(id);
      if (!p || !visible(p)) return "";
      return `<button class="tile" data-action="copy-prompt" data-id="${p.id}" title="点一下复制">
        <span class="t">${esc(p.name)}${p.coupled ? '<span class="chip warn" title="正文里写死了具体模型或工具名，换工具前需先改成通用写法">绑了模型名</span>' : ""}<span class="uses">${p.uses || 0}</span></span>
        <span class="s">${esc(p.body)}</span></button>`;
    };
    const block = (g) => `<div class="group"><div class="group-head"><h3>${esc(g.group)}</h3><span class="n">${g.items.length}</span>${g.note ? `<span class="note">${esc(g.note)}</span>` : ""}</div><div class="tiles">${g.items.map(tile).join("")}</div></div>`;
    const P = SNAP.orgCommons.protocols, M = SNAP.orgCommons.methods;
    return `<div class="page">
      <div class="page-head"><div class="grow">
        <h1 class="page-title">组织公共</h1>
        <p class="page-sub">所有角色共用的话术和方法，点任意卡片即可复制。</p>
        <div class="chips"><span class="chip">正文统一在提示词库维护</span><a class="chip link-chip" href="${NOTION("4270ba9504d4815683cde5dadafa7c26")}" target="_blank" rel="noopener">规范原文 ↗</a></div>
      </div></div>
      <h2 class="section-title">公共协同协议 <span class="n">${P.reduce((n, g) => n + g.items.length, 0)}</span></h2>
      ${P.map(block).join("")}
      <h2 class="section-title">跨角色通用方法 <span class="n">${M.reduce((n, g) => n + g.items.length, 0)}</span></h2>
      ${M.map(block).join("")}
    </div>`;
  }

  // ---------- render: resources ----------
  function renderResources() {
    const type = S.ui.resType;
    const tdef = RES_TYPES.find((t) => t.key === type);
    const list = D().resources.filter(visible).filter((x) => type === "all" || x.type === type).filter(matchQ);
    if (S.ui.resId && !list.some((x) => x.id === S.ui.resId)) S.ui.resId = null;
    if (!S.ui.resId && list[0]) S.ui.resId = list[0].id;
    const sel = S.ui.resId && resource(S.ui.resId);
    const left = `<div class="page">
      <h1 class="page-title">${tdef ? tdef.label : "全部资源"}</h1>
      <p class="page-sub">${tdef ? esc(tdef.hint) : "统一管理 8 类常用资源，点左侧条目查看详情。"}</p>
      <div class="toolbar">
        <input class="search" id="asset-search" placeholder="找资源" value="${esc(S.ui.assetQuery)}" aria-label="找资源" />
        <span class="spacer"></span>
        ${canEdit() ? `<button class="btn" data-action="new-resource">＋ 登记资源</button>` : ""}
      </div>
      <div class="list">
        ${list.map((x) => {
          const t = RES_TYPES.find((t) => t.key === x.type) || {};
          return `<div class="item clickable ${x.id === S.ui.resId ? "selected" : ""}" data-action="select-resource" data-id="${x.id}">
            <div><div class="name">${esc(x.name)}</div>
              <div class="meta"><span class="chip">${esc(t.label)}</span>${verifyChip(x.verify)} ${enableChip(x, false)} ${x.type === "Credentials" ? "" : `<span class="chip mono">${esc(trunc(x.ref, 36))}</span>`}</div>
            </div><div></div></div>`;
        }).join("") || `<div class="empty"><strong>${tdef ? `还没有${tdef.label}` : "没找到符合的资源"}</strong>${tdef ? esc(tdef.hint) : ""}
          ${canEdit() && tdef ? `<div><button class="btn" data-action="new-resource">登记一条</button></div>` : ""}</div>`}
      </div></div>`;
    return `<div class="split"><div class="col">${left}</div><div class="col">${sel ? resourceDetail(sel) : '<div class="page"><div class="empty"><strong>点左侧资源查看详情</strong></div></div>'}</div></div>`;
  }
  const trunc = (s, n) => (s && s.length > n ? s.slice(0, n - 1) + "…" : s || "");

  function resourceDetail(x) {
    const t = RES_TYPES.find((t) => t.key === x.type) || {};
    const fields = TYPE_FIELDS[x.type] || [];
    const roles = rolesUsing("resources", x.id);
    const skills = skillsUsingResource(x.id);
    const src = x.sourcePrompt && prompt(x.sourcePrompt);
    const val = (f) => {
      const v = x[f.k];
      if (!v) return `<div class="v missing">未填</div>`;
      if (x.type === "Credentials" && f.k === "ref") return `<div class="refbox"><code>${esc(v)}</code><span class="chip muted">仅存引用</span></div>`;
      if (f.copy || f.open) return `<div class="refbox"><code>${esc(v)}</code>${f.copy ? `<button class="icon-btn" data-action="copy-text" data-text="${esc(v)}" title="复制" aria-label="复制">${ICON.copy}</button>` : ""}${f.open ? `<a class="icon-btn" href="${esc(v)}" target="_blank" rel="noopener" title="打开" aria-label="打开">${ICON.out}</a>` : ""}</div>`;
      return `<div class="v ${f.mono ? "mono" : ""}">${esc(v)}</div>`;
    };
    return `<div class="page">
      <div class="chips" style="margin-top:0"><span class="chip">${esc(t.label)}</span>${verifyChip(x.verify)} ${enableChip(x, true, "resource")} ${tierChip(x.tier)}</div>
      <h2 class="page-title" style="margin-top:12px">${esc(x.name)}</h2>
      <p class="page-sub">${esc(x.purpose)}</p>
      <div style="margin-top:16px">
        ${fields.map((f) => `<div class="field"><div class="k">${esc(f.label)}</div>${val(f)}</div>`).join("")}
        <div class="field"><div class="k">权限与安全</div><div class="v ${x.security ? "" : "missing"}">${esc(x.security || "未填")}</div></div>
        <div class="field"><div class="k">备注</div><div class="v ${x.note ? "" : "missing"}">${esc(x.note || "未填")}</div></div>
        <div class="field"><div class="k">来源</div><div class="v">${src ? `提示词库「${esc(src.name)}」（${esc(src.kind)}）` : x.local ? "本页新登记" : "—"}</div></div>
      </div>
      <h3 class="section-title" style="font-size:13px;margin-top:24px">谁在用 <span class="n">${roles.length + skills.length}</span></h3>
      <div class="backrefs" style="margin-top:8px">
        ${roles.map((r) => `<button class="chip link-chip" data-action="open-role" data-id="${r.id}">角色 · ${esc(r.name)}</button>`).join("")}
        ${skills.map((s) => `<span class="chip">技能 · ${esc(s.name)}</span>`).join("")}
        ${roles.length + skills.length === 0 ? '<span class="chip muted">还没有角色或技能用它</span>' : ""}
        ${canEdit() ? `<button class="btn ghost" data-action="link-resource-to-role" data-id="${x.id}">＋ 关联角色</button>` : ""}
      </div>
      ${x.local ? "" : `<p style="margin-top:24px"><a class="chip link-chip" href="${NOTION(x.id)}" target="_blank" rel="noopener">在 Notion 打开 ↗</a></p>`}
    </div>`;
  }

  // ---------- main render ----------
  function render() {
    renderTop();
    renderSidebar();
    const main = $("#main");
    if (S.ui.workspace === "resources") main.innerHTML = renderResources();
    else if (S.ui.view === "commons" && dec("d3") === "A") main.innerHTML = renderCommons();
    else { if (S.ui.view === "commons") S.ui.view = "role"; main.innerHTML = renderRole(); }
    saveUi();
  }

  // ---------- overlays ----------
  const overlay = $("#overlay-root");
  let lastFocus = null;
  function openOverlay(html, opts = {}) {
    lastFocus = document.activeElement;
    overlay.innerHTML = `<div class="scrim ${opts.side ? "right" : ""}" data-action="scrim">${html}</div>`;
    const first = overlay.querySelector("[autofocus], input, select, textarea, button");
    if (first) first.focus();
  }
  function closeOverlay() {
    overlay.innerHTML = "";
    if (lastFocus && document.contains(lastFocus)) lastFocus.focus();
  }

  // link existing assets to the current role
  function openLinkPicker(kind) {
    const r = role(S.ui.roleId);
    const key = { prompt: "prompts", skill: "skills", resource: "resources" }[kind];
    let pool;
    if (kind === "prompt") pool = D().prompts.filter((p) => dec("d2") === "B" || !isShortcut(p));
    else if (kind === "skill") pool = dec("d1") === "A" ? allSkills() : D().skills.concat(legacySkills.filter((s) => !s.retired).map((s) => ({ ...s, locked: true })));
    else pool = D().resources;
    pool = pool.filter(visible);
    const label = { prompt: "提示词", skill: "技能", resource: "资源" }[kind];
    openOverlay(`<div class="dialog" role="dialog" aria-modal="true" aria-label="关联${label}">
      <div class="dialog-head"><div style="flex:1"><h2>给「${esc(r.name)}」关联${label}</h2><p>勾选后点保存；同一条可关联给多个角色。</p></div><button class="icon-btn" data-action="close" title="关闭" aria-label="关闭">${ICON.x}</button></div>
      <div class="dialog-body">
        <input class="search" id="pick-search" placeholder="搜${label}" style="margin-bottom:8px" />
        <div id="pick-list">${pool.map((x) => {
          const linked = r[key].includes(x.id);
          const sub = x.body || x.purpose || x.ref || "";
          const tag = x.locked ? '<span class="chip muted">旧索引（不可选）</span>' : x.legacy ? '<span class="chip brand">来自旧索引</span>' : isShortcut(x) ? '<span class="chip warn">也在资源中心</span>' : x.kind ? `<span class="chip">${esc(x.kind)}</span>` : x.type ? `<span class="chip">${esc(x.type)}</span>` : "";
          return `<label class="pick-row ${x.locked ? "locked" : ""}" data-text="${esc((x.name + sub).toLowerCase())}">
            <input type="checkbox" value="${esc(x.id)}" ${linked ? "checked" : ""} ${x.locked ? "disabled" : ""} />
            <span class="grow"><span>${esc(x.name)}</span><div class="sub">${esc(trunc(sub, 80))}</div></span>${tag}
            <span class="uses" style="color:var(--fg-3);font-size:11px">${rolesUsing(key, x.id).length} 个角色</span>
          </label>`;
        }).join("")}</div>
      </div>
      <div class="dialog-foot"><span class="left" id="pick-count"></span><button class="btn ghost" data-action="close">取消</button><button class="btn primary" data-action="save-links" data-kind="${key}">保存</button></div>
    </div>`);
    updatePickCount();
  }
  function updatePickCount() {
    const n = overlay.querySelectorAll('#pick-list input:checked').length;
    const el = $("#pick-count");
    if (el) el.textContent = `已选 ${n} 条`;
  }

  function openPalette() {
    openOverlay(`<div class="dialog palette" role="dialog" aria-modal="true" aria-label="快取">
      <input class="search" id="pal-input" placeholder="搜提示词、技能或资源…  ↑↓ 切换，回车复制" autofocus />
      <div class="dialog-body" id="pal-list"></div>
    </div>`);
    renderPalette("");
  }
  let palItems = [];
  let palIndex = 0;
  function renderPalette(q) {
    q = q.trim().toLowerCase();
    const groups = [];
    const m = (x) => !q || (x.name + (x.body || x.purpose || x.ref || "")).toLowerCase().includes(q);
    const common = SNAP.orgCommons.protocols.concat(SNAP.orgCommons.methods).flatMap((g) => g.items).map(prompt).filter(Boolean);
    const commonIds = new Set(common.map((p) => p.id));
    if (!q) {
      groups.push(["最常用", D().prompts.filter(visible).filter((p) => !isShortcut(p)).sort((a, b) => (b.uses || 0) - (a.uses || 0)).slice(0, 5).map((p) => ({ k: "prompt", x: p }))]);
      groups.push(["组织公共 · 阶段开场", SNAP.orgCommons.protocols[0].items.map(prompt).filter(visible).map((p) => ({ k: "prompt", x: p }))]);
      groups.push(["组织公共 · 中途口令", SNAP.orgCommons.protocols[3].items.map(prompt).filter(visible).map((p) => ({ k: "prompt", x: p }))]);
    } else {
      groups.push(["组织公共", common.filter(visible).filter(m).map((p) => ({ k: "prompt", x: p }))]);
      groups.push(["提示词", D().prompts.filter(visible).filter((p) => !commonIds.has(p.id) && (dec("d2") === "B" || !isShortcut(p))).filter(m).map((p) => ({ k: "prompt", x: p }))]);
      groups.push(["资源", D().resources.filter(visible).filter((x) => x.type !== "Credentials").filter(m).map((x) => ({ k: "resource", x }))]);
      groups.push(["技能", allSkills().filter(visible).filter((s) => s.invocation).filter(m).map((x) => ({ k: "skill", x }))]);
    }
    palItems = [];
    const html = groups.filter(([, items]) => items.length).map(([g, items]) => `<div class="pal-group">${g}</div>` + items.slice(0, 12).map((it) => {
      const i = palItems.push(it) - 1;
      const sub = it.x.body || it.x.ref || it.x.invocation || "";
      return `<div class="pal-row" data-action="pal-pick" data-i="${i}" aria-selected="${i === 0}"><span class="grow"><div>${esc(it.x.name)}</div><div class="sub">${esc(trunc(sub, 90))}</div></span><span class="uses">${it.k === "prompt" ? (it.x.uses || 0) + " 次" : it.k === "resource" ? esc(it.x.type) : "技能"}</span></div>`;
    }).join("")).join("");
    $("#pal-list").innerHTML = html || '<div class="empty"><strong>没找到</strong>换个词试试</div>';
    palIndex = 0;
  }
  function palMove(d) {
    const rows = overlay.querySelectorAll(".pal-row");
    if (!rows.length) return;
    palIndex = (palIndex + d + rows.length) % rows.length;
    rows.forEach((r, i) => r.setAttribute("aria-selected", String(i === palIndex)));
    rows[palIndex].scrollIntoView({ block: "nearest" });
  }
  async function palPick(i) {
    const it = palItems[i];
    if (!it) return;
    const text = it.k === "prompt" ? it.x.body : it.k === "resource" ? it.x.ref : it.x.invocation;
    if (!(await copyText(text || it.x.name))) { toast("复制失败，请检查浏览器剪贴板权限"); return; }
    closeOverlay();
    const err = it.k === "prompt" ? await commit(() => { it.x.uses = (it.x.uses || 0) + 1; }) : (render(), null);
    toast(err ? `已复制「${it.x.name}」，但使用次数没记上：${err}` : `已复制「${it.x.name}」`);
  }

  function openDecisions() {
    openOverlay(`<aside class="drawer" role="dialog" aria-modal="true" aria-label="待拍板">
      <div class="drawer-head"><div style="flex:1"><h2>待拍板的 5 件事</h2><p>切换选项后，左侧 Demo 会立刻跟着变化；当前默认已选推荐项。</p></div><button class="icon-btn" data-action="close" title="关闭" aria-label="关闭">${ICON.x}</button></div>
      <div class="drawer-body">
        ${DECISIONS.map((d, i) => `<div class="decision">
          <h3><span class="idx">${i + 1}</span>${esc(d.title)}</h3>
          <p class="q">${esc(d.q)}</p>
          ${d.options.map((o) => `<label class="opt ${dec(d.id) === o.v ? "on" : ""}">
            <input type="radio" name="${d.id}" value="${o.v}" data-action="decide" ${dec(d.id) === o.v ? "checked" : ""} />
            <span><span class="l">${o.v}. ${esc(o.label)}</span>${o.rec ? '<span class="rec">推荐</span>' : ""}<div class="d">${esc(o.desc)}</div></span>
          </label>`).join("")}
          <div class="finding">${d.finding}</div>
        </div>`).join("")}
      </div>
      <div class="dialog-foot"><span class="left">选完点右侧按钮，贴回 Issue #54</span><button class="btn primary" data-action="copy-decisions">复制我的选择</button></div>
    </aside>`, { side: true });
  }

  // ---------- forms ----------
  const SECRET_PATTERNS = [
    /\bsk-[A-Za-z0-9_-]{16,}/, /\bghp_[A-Za-z0-9]{20,}/, /\bgithub_pat_[A-Za-z0-9_]{20,}/, /\bxox[abpr]-[A-Za-z0-9-]{10,}/,
    /\bAKIA[0-9A-Z]{16}\b/, /-----BEGIN [A-Z ]*PRIVATE KEY-----/, /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\./,
    /\b(?=[A-Za-z0-9+/_-]*\d)(?=[A-Za-z0-9+/_-]*[a-z])(?=[A-Za-z0-9+/_-]*[A-Z])[A-Za-z0-9+/_-]{32,}\b/,
  ];
  const looksSecret = (s) => SECRET_PATTERNS.some((re) => re.test(s || ""));

  function openResourceForm(presetType) {
    const type = presetType && presetType !== "all" ? presetType : "Commands";
    openOverlay(`<div class="dialog narrow" role="dialog" aria-modal="true" aria-label="登记资源">
      <div class="dialog-head"><div style="flex:1"><h2>登记资源</h2><p>登记后默认为「待过滤」，确认启用后再开放给角色使用。</p></div><button class="icon-btn" data-action="close" title="关闭" aria-label="关闭">${ICON.x}</button></div>
      <form class="dialog-body form" id="res-form" autocomplete="off">
        <div class="two">
          <label>类型<select name="type" data-action="res-form-type">${RES_TYPES.map((t) => `<option value="${t.key}" ${t.key === type ? "selected" : ""}>${t.label}</option>`).join("")}</select></label>
          <label>名称<input name="name" required placeholder="例如：查询公网 IP" /></label>
        </div>
        <label>用途<input name="purpose" placeholder="一句话说明用途" /></label>
        <div id="type-fields">${typeFields(type)}</div>
        <label>权限与安全<input name="security" placeholder="例如：只读查询、仅限某项目使用" /></label>
        <div class="err" id="res-err" role="alert"></div>
      </form>
      <div class="dialog-foot"><button class="btn ghost" data-action="close">取消</button><button class="btn primary" data-action="save-resource">登记</button></div>
    </div>`);
  }
  function typeFields(type) {
    return (TYPE_FIELDS[type] || []).map((f) => `<label>${esc(f.label)}<input name="${f.k}" placeholder="${esc(f.ph || "")}" ${f.mono ? 'style="font-family:var(--mono)"' : ""} /></label>`).join("") +
      (type === "Credentials" ? '<span class="hint">只填存放位置（如环境变量名、钥匙串条目名），切勿粘贴真实密钥。</span>' : "");
  }

  function openPromptForm() {
    openOverlay(`<div class="dialog narrow" role="dialog" aria-modal="true" aria-label="新建提示词">
      <div class="dialog-head"><div style="flex:1"><h2>新建提示词</h2><p>建好后会自动关联给「${esc(role(S.ui.roleId).name)}」，之后也可给其他角色复用。</p></div><button class="icon-btn" data-action="close" title="关闭" aria-label="关闭">${ICON.x}</button></div>
      <form class="dialog-body form" id="prompt-form">
        <label>名称<input name="name" required /></label>
        <div class="two">
          <label>类型<select name="kind">${["场景话术", "协议话术", "Macro", "Modifier", "Composition"].map((k) => `<option>${k}</option>`).join("")}</select></label>
          <label>工作阶段<select name="stage">${["1 理解", "2 发散", "3 收敛", "4 规划", "5 生成", "6 执行", "7 迭代", "8 沉淀", "中途口令"].map((k) => `<option>${k}</option>`).join("")}</select></label>
        </div>
        <label>正文<textarea name="body" required></textarea></label>
        <div class="err" id="prompt-err" role="alert"></div>
      </form>
      <div class="dialog-foot"><button class="btn ghost" data-action="close">取消</button><button class="btn primary" data-action="save-prompt">创建</button></div>
    </div>`);
  }

  function openSkillForm() {
    openOverlay(`<div class="dialog narrow" role="dialog" aria-modal="true" aria-label="新建技能">
      <div class="dialog-head"><div style="flex:1"><h2>新建技能</h2><p>用于记录可复用的操作流程，新建后默认「待开发」「待过滤」。</p></div><button class="icon-btn" data-action="close" title="关闭" aria-label="关闭">${ICON.x}</button></div>
      <form class="dialog-body form" id="skill-form">
        <label>名称<input name="name" required /></label>
        <label>用途<input name="purpose" required /></label>
        <label>适用场景<input name="when" /></label>
        <div class="two"><label>输入 / 输出<input name="io" /></label><label>验收标准<input name="acceptance" /></label></div>
        <label>依赖资源<select name="resources" multiple size="4">${D().resources.map((x) => `<option value="${x.id}">${esc(x.name)} · ${esc(x.type)}</option>`).join("")}</select><span class="hint">按住 ⌘（Windows 按 Ctrl）可多选</span></label>
        <div class="err" id="skill-err" role="alert"></div>
      </form>
      <div class="dialog-foot"><button class="btn ghost" data-action="close">取消</button><button class="btn primary" data-action="save-skill">创建</button></div>
    </div>`);
  }

  function openRoleForm() {
    openOverlay(`<div class="dialog narrow" role="dialog" aria-modal="true" aria-label="新建角色">
      <div class="dialog-head"><div style="flex:1"><h2>新建角色</h2><p>先定好职责和边界，建好后再关联提示词、技能和资源。</p></div><button class="icon-btn" data-action="close" title="关闭" aria-label="关闭">${ICON.x}</button></div>
      <form class="dialog-body form" id="role-form">
        <label>名称<input name="name" required placeholder="例如：内容运营" /></label>
        <label>定位<input name="position" placeholder="一句话说明主责方向" /></label>
        <label>职责与边界<textarea name="duty" placeholder="负责什么，明确不做什么"></textarea></label>
        <div class="err" id="role-err" role="alert"></div>
      </form>
      <div class="dialog-foot"><button class="btn ghost" data-action="close">取消</button><button class="btn primary" data-action="save-role">创建</button></div>
    </div>`);
  }

  function openRolePickerForResource(resId) {
    const x = resource(resId);
    openOverlay(`<div class="dialog narrow" role="dialog" aria-modal="true" aria-label="关联到角色">
      <div class="dialog-head"><div style="flex:1"><h2>「${esc(x.name)}」给哪些角色用</h2></div><button class="icon-btn" data-action="close" title="关闭" aria-label="关闭">${ICON.x}</button></div>
      <div class="dialog-body" id="pick-list">${D().roles.map((r) => `<label class="pick-row"><input type="checkbox" value="${r.id}" ${r.resources.includes(resId) ? "checked" : ""} /><span class="grow">${esc(r.name)}<div class="sub">${esc(shortPos(r.position))}</div></span></label>`).join("")}</div>
      <div class="dialog-foot"><button class="btn ghost" data-action="close">取消</button><button class="btn primary" data-action="save-res-roles" data-id="${resId}">保存</button></div>
    </div>`);
  }

  function formData(id) { return Object.fromEntries(new FormData($(id)).entries()); }

  // ---------- actions ----------
  const actions = {
    "enable-filter": (el) => { S.ui.enableFilter = el.dataset.value; render(); },
    workspace: (el) => { S.ui.workspace = el.dataset.value; S.ui.assetQuery = ""; render(); },
    "open-role": (el) => { S.ui.workspace = "roles"; S.ui.view = "role"; S.ui.roleId = el.dataset.id; S.ui.assetQuery = ""; closeOverlay(); render(); $("#main").scrollTop = 0; },
    "open-commons": () => { S.ui.view = "commons"; render(); $("#main").scrollTop = 0; },
    tab: (el) => { S.ui.tab = el.dataset.value; S.ui.assetQuery = ""; render(); },
    "res-type": (el) => { S.ui.resType = el.dataset.value; S.ui.resId = null; S.ui.assetQuery = ""; render(); },
    "select-resource": (el) => { S.ui.resId = el.dataset.id; render(); },
    "goto-resource": (el) => { const x = resource(el.dataset.id); S.ui.workspace = "resources"; S.ui.resType = x.type; S.ui.resId = x.id; S.ui.assetQuery = ""; render(); },
    toggle: (el, ev) => {
      if (ev.target.closest("button, a, select, input")) return;
      S.ui.expanded[el.dataset.id] = !S.ui.expanded[el.dataset.id]; render();
    },
    "copy-prompt": async (el) => {
      const p = prompt(el.dataset.id);
      if (!(await copyText(p.body))) { toast("复制失败，请检查浏览器剪贴板权限"); return; }
      const err = await commit(() => { prompt(p.id).uses = (prompt(p.id).uses || 0) + 1; });
      toast(err ? `已复制「${p.name}」，但使用次数没记上：${err}` : `已复制「${p.name}」，使用次数 +1`);
    },
    "copy-text": async (el) => { toast((await copyText(el.dataset.text)) ? "已复制" : "复制失败"); },
    unlink: async (el) => {
      const roleId = el.dataset.role, kind = el.dataset.kind, id = el.dataset.id;
      const idx = role(roleId)[kind].indexOf(id);
      if (idx < 0) return;
      const item = kind === "prompts" ? prompt(id) : kind === "skills" ? skill(id) : resource(id);
      const err = await commit(() => { role(roleId)[kind].splice(idx, 1); });
      if (err) { toast(err); return; }
      toast(`已移出「${item ? item.name : ""}」，原条目仍在库里${writeBackNote()}`, async () => {
        const e = await commit(() => { role(roleId)[kind].splice(idx, 0, id); });
        if (e) toast(e);
      });
    },
    link: (el) => openLinkPicker(el.dataset.kind),
    "save-links": async (el) => {
      const key = el.dataset.kind, roleId = S.ui.roleId;
      const before = role(roleId)[key].slice();
      const checked = [...overlay.querySelectorAll("#pick-list input:checked")].map((i) => i.value);
      const keepHidden = before.filter((id) => !overlay.querySelector(`#pick-list input[value="${CSS.escape(id)}"]`));
      const after = [...new Set(keepHidden.concat(checked))];
      const added = after.filter((id) => !before.includes(id)).length, removed = before.filter((id) => !after.includes(id)).length;
      const err = await commit(() => { role(roleId)[key] = after; });
      if (err) { $("#pick-count").textContent = err; return; }
      closeOverlay();
      if (added || removed) toast(`已更新关联：新增 ${added} 条，移除 ${removed} 条${writeBackNote()}`, async () => {
        const e = await commit(() => { role(roleId)[key] = before; });
        if (e) toast(e);
      });
    },
    "set-enable": () => {},
    "new-prompt": openPromptForm,
    "new-skill": openSkillForm,
    "new-resource": () => openResourceForm(S.ui.resType),
    "new-role": openRoleForm,
    "save-prompt": async () => {
      const f = formData("#prompt-form");
      if (!f.name.trim() || !f.body.trim()) { $("#prompt-err").textContent = "请填写名称和正文"; return; }
      if (looksSecret(f.body)) { $("#prompt-err").textContent = "检测到疑似真实密钥，未能保存；请改到资源中心的「凭证引用」里登记存放位置。"; return; }
      const p = { id: uid(), name: f.name.trim(), kind: f.kind, stage: f.stage, uses: 0, body: f.body, enable: "待过滤", local: true };
      const err = await commit(() => { D().prompts.push(p); role(S.ui.roleId).prompts.push(p.id); });
      if (err) { $("#prompt-err").textContent = err; return; }
      closeOverlay(); toast(`已创建「${p.name}」（待过滤）${writeBackNote()}`);
    },
    "save-skill": async () => {
      const form = $("#skill-form"), f = formData("#skill-form");
      if (!f.name.trim() || !f.purpose.trim()) { $("#skill-err").textContent = "请填写名称和用途"; return; }
      const s = { id: uid(), name: f.name.trim(), purpose: f.purpose, when: f.when, io: f.io, acceptance: f.acceptance, version: "V0.1", verify: "待开发", enable: "待过滤", tier: 1,
        resources: [...form.elements.resources.selectedOptions].map((o) => o.value), sourcePrompts: [], local: true };
      const err = await commit(() => { D().skills.push(s); role(S.ui.roleId).skills.push(s.id); });
      if (err) { $("#skill-err").textContent = err; return; }
      closeOverlay(); toast(`已创建技能「${s.name}」（待过滤）${writeBackNote()}`);
    },
    "save-role": async () => {
      const f = formData("#role-form");
      if (!f.name.trim()) { $("#role-err").textContent = "请填写角色名称"; return; }
      const r = { id: uid(), name: f.name.trim(), position: f.position, duty: f.duty, version: "V0.1", verify: "待验证", enable: "待过滤", prompts: [], skills: [], resources: [], capabilities: [], knowledge: 0, cases: 0, learnings: 0, local: true };
      const err = await commit(() => { D().roles.unshift(r); });
      if (err) { $("#role-err").textContent = err; return; }
      S.ui.roleId = r.id; S.ui.view = "role"; S.ui.tab = "prompts";
      closeOverlay(); render(); toast(`已创建角色「${r.name}」（待过滤）${writeBackNote()}`);
    },
    "save-resource": async () => {
      const f = formData("#res-form");
      const err = $("#res-err");
      if (!f.name.trim()) { err.textContent = "请填写资源名称"; return; }
      const leaky = Object.entries(f).filter(([k, v]) => k !== "type" && looksSecret(v)).map(([k]) => k);
      overlay.querySelectorAll("#res-form input").forEach((i) => i.classList.toggle("bad", leaky.includes(i.name)));
      if (leaky.length) { err.textContent = "检测到疑似真实密钥，未能保存；请只填存放位置（如环境变量名、钥匙串条目名）。"; return; }
      const x = { id: uid(), type: f.type, name: f.name.trim(), purpose: f.purpose, security: f.security, verify: "待验证", enable: "待过滤", local: true };
      (TYPE_FIELDS[f.type] || []).forEach((fd) => { x[fd.k] = f[fd.k] || ""; });
      const saveErr = await commit(() => { D().resources.push(x); });
      if (saveErr) { err.textContent = saveErr; return; }
      S.ui.workspace = "resources"; S.ui.resType = x.type; S.ui.resId = x.id;
      closeOverlay(); render(); toast(`已登记「${x.name}」（待过滤）${writeBackNote()}`);
    },
    "link-resource-to-role": (el) => openRolePickerForResource(el.dataset.id),
    "save-res-roles": async (el) => {
      const id = el.dataset.id;
      const want = new Set([...overlay.querySelectorAll("#pick-list input:checked")].map((i) => i.value));
      const err = await commit(() => D().roles.forEach((r) => {
        const has = r.resources.includes(id);
        if (want.has(r.id) && !has) r.resources.push(id);
        if (!want.has(r.id) && has) r.resources.splice(r.resources.indexOf(id), 1);
      }));
      if (err) { toast(err); return; }
      closeOverlay(); toast(`已更新关联角色${writeBackNote()}`);
    },
    "open-palette": openPalette,
    "pal-pick": (el) => palPick(Number(el.dataset.i)),
    "open-decisions": openDecisions,
    decide: async (el) => {
      const err = await commit(() => { S.decisions[el.name] = el.value; });
      openDecisions();
      if (err) toast(err);
    },
    "copy-decisions": async () => {
      const lines = DECISIONS.map((d, i) => {
        const o = d.options.find((o) => o.v === dec(d.id));
        return `${i + 1}. ${d.title}：**${o.v}. ${o.label}**${o.rec ? "" : "（与推荐不同）"}`;
      });
      const ok = await copyText(`### Demo 拍板结果\n\n${lines.join("\n")}\n`);
      toast(ok ? "已复制，直接贴回 Issue #54 即可" : "复制失败，请检查剪贴板权限");
    },
    reset: async () => {
      const prev = JSON.parse(dataRaw());
      const fresh = defaults();
      const err = await commit(() => { S.data = fresh.data; S.decisions = fresh.decisions; });
      if (err) { toast(err); return; }
      toast("已恢复初始数据", async () => {
        const e = await commit(() => { S.data = prev.data; S.decisions = prev.decisions; });
        if (e) toast(e);
      });
    },
    close: closeOverlay,
    scrim: (el, ev) => { if (ev.target === el) closeOverlay(); },
    undo: () => {
      const el = $("#toast"); const u = el._undo; el._undo = null; el.classList.remove("show");
      if (!u) return;
      if (u.version !== dataVersion) { toast("之后又改过数据，这一步撤销不了"); return; }
      u.fn();
    },
  };

  document.addEventListener("click", (ev) => {
    const el = ev.target.closest("[data-action]");
    if (!el) return;
    const a = el.dataset.action;
    if (a === "set-enable" || a === "decide" || a === "role-state" || a === "res-form-type") return; // handled on change
    if (el.tagName === "LABEL" || el.tagName === "INPUT") return;
    // The scrim wraps every dialog: only a click on the scrim itself closes, and it must
    // never preventDefault, or checkboxes and selects inside the dialog stop working.
    if (a === "scrim") { if (ev.target === el) closeOverlay(); return; }
    const fn = actions[a];
    if (fn) { if (el.tagName === "A") return; ev.preventDefault(); fn(el, ev); }
  });

  // Never let a dialog form submit natively: an implicit submit (Enter in a text
  // field) would be a GET that puts every field — prompt bodies included — into the
  // URL and skip validation. Enter goes through the dialog's primary action instead.
  document.addEventListener("submit", (ev) => {
    ev.preventDefault();
    const primary = ev.target.closest(".dialog")?.querySelector(".dialog-foot .btn.primary");
    if (primary) primary.click();
  });

  document.addEventListener("change", async (ev) => {
    const el = ev.target;
    const a = el.dataset.action;
    if (a === "set-enable") {
      const kind = el.dataset.kind, id = el.dataset.id, value = el.value;
      const find = () => byId({ role: D().roles, prompt: D().prompts, skill: allSkills(), resource: D().resources }[kind], id);
      const x = find(), before = x.enable;
      const err = await commit(() => { find().enable = value; });
      if (err) { toast(err); return; }
      toast(`「${x.name}」${before} → ${value}${writeBackNote()}`, async () => {
        const e = await commit(() => { find().enable = before; });
        if (e) toast(e);
      });
    } else if (a === "decide") await actions.decide(el);
    else if (a === "role-state") { S.ui.roleStateFilter = el.value; render(); }
    else if (a === "res-form-type") $("#type-fields").innerHTML = typeFields(el.value);
    else if (el.closest("#pick-list")) updatePickCount();
  });

  document.addEventListener("input", (ev) => {
    const el = ev.target;
    if (el.id === "role-search") { S.ui.roleQuery = el.value; renderSidebar(); keepFocus("#role-search", el); saveUi(); }
    else if (el.id === "asset-search") { S.ui.assetQuery = el.value; render(); keepFocus("#asset-search", el); }
    else if (el.id === "pick-search") {
      const q = el.value.trim().toLowerCase();
      overlay.querySelectorAll("#pick-list .pick-row").forEach((row) => { row.style.display = !q || row.dataset.text.includes(q) ? "" : "none"; });
    } else if (el.id === "pal-input") renderPalette(el.value);
  });
  function keepFocus(sel, old) {
    const n = $(sel);
    if (n && n !== old) { n.focus(); n.setSelectionRange(n.value.length, n.value.length); }
  }

  document.addEventListener("keydown", (ev) => {
    const mod = ev.metaKey || ev.ctrlKey;
    if (mod && ev.key.toLowerCase() === "k") { ev.preventDefault(); overlay.innerHTML ? closeOverlay() : openPalette(); return; }
    if (ev.key === "Escape" && overlay.innerHTML) { ev.preventDefault(); closeOverlay(); return; }
    if ($("#pal-input")) {
      if (ev.key === "ArrowDown") { ev.preventDefault(); palMove(1); }
      else if (ev.key === "ArrowUp") { ev.preventDefault(); palMove(-1); }
      else if (ev.key === "Enter") { ev.preventDefault(); palPick(palIndex); }
      return;
    }
    if (mod && ev.key === "Enter") {
      const primary = overlay.querySelector(".dialog-foot .btn.primary");
      if (primary) { ev.preventDefault(); primary.click(); }
      return;
    }
    if (overlay.innerHTML) {
      if (ev.key === "Tab") trapFocus(ev);
      return;
    }
    const typing = /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName);
    if (!typing && ev.key === "/") { ev.preventDefault(); ($("#asset-search") || $("#role-search"))?.focus(); }
  });
  function trapFocus(ev) {
    const f = [...overlay.querySelectorAll("button, input, select, textarea, a[href]")].filter((n) => !n.disabled && n.offsetParent !== null);
    if (!f.length) return;
    const first = f[0], last = f[f.length - 1];
    if (ev.shiftKey && document.activeElement === first) { ev.preventDefault(); last.focus(); }
    else if (!ev.shiftKey && document.activeElement === last) { ev.preventDefault(); first.focus(); }
  }

  render();
})();
