import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildOrgPlugins,
  loadOrgCatalog,
  writeOrgPlugins,
  type OrgCatalog,
} from "./generate.ts";
import type { SkillMeta } from "../../src/org/skill-policy.ts";

/** A registration that passes every ADR-044 distribution rule. */
const approved = (id: string, extra: Partial<SkillMeta> = {}): SkillMeta => ({
  id,
  version: "V1",
  status: "可用",
  enablement: "已启用",
  canonical: "github.com/HuiW86/skills/prd",
  invocation: "/prd 评估这个需求",
  dependencies: ["无"],
  verifiedVersion: "V1",
  evidence: ["https://example.invalid/evidence"],
  ...extra,
});

function makeFixtureCatalog(): OrgCatalog {
  return {
    stages: [
      {
        id: "stage0002",
        title: "2. 需求定义",
        summary: "明确做什么",
        body: "需求定义阶段",
        url: "https://app.notion.com/p/stage0002",
      },
      {
        id: "stage0003",
        title: "3. 方案设计",
        summary: "明确怎么做",
        body: "方案设计阶段",
        url: "https://app.notion.com/p/stage0003",
      },
    ],
    gates: [
      {
        id: "gate-stage0002",
        title: "需求定义 · 出口门（批准者）",
        stageId: "stage0002",
        summary: "需求清晰无歧义",
        body: "必须满足：\n1. PRD 与验收标准齐全\n2. 边界范围经确认",
        url: "https://app.notion.com/p/gate2",
      },
    ],
    deliverables: [
      {
        id: "deliv0001",
        title: "PRD 与范围定义",
        roleId: "rolepm001",
        stageId: "stage0002",
        summary: "需求基线文档",
        body: "含场景与验收标准",
        url: "https://app.notion.com/p/deliv1",
      },
    ],
    roles: [
      {
        id: "rolepm001",
        name: "产品经理",
        systemPrompt:
          "需求定义与产品化主责角色；Product Manager\n\n澄清业务目标。",
        category: "产品与设计",
        url: "https://app.notion.com/p/rolepm001",
        raci: { stage0002: "R", stage0003: "C" },
      },
      {
        id: "rolehuman",
        name: "HuiW86（组织负责人）",
        systemPrompt: "人，不是数字员工；不生成角色插件。",
        category: "治理与道层",
        url: "https://app.notion.com/p/rolehuman",
        raci: { stage0002: "A" },
      },
      {
        id: "roleph001",
        name: "安全专家",
        systemPrompt: "占位（ADR-036）：威胁建模。内容待填。",
        category: "研发与质量",
        url: "https://app.notion.com/p/roleph001",
        raci: { stage0003: "C" },
      },
    ],
    skills: [
      {
        id: "skill0001",
        title: "PRD Eight Dimensions",
        roleIds: ["rolepm001"],
        summary: "八维产品化评估",
        body: "逐维检查用户、场景、边界与验收。",
        url: "https://app.notion.com/p/skill1",
        meta: approved("skill0001"),
      },
    ],
    prompts: [
      {
        id: "prompt001",
        title: "需求澄清清单",
        body: "请列出本需求的 5 个关键待确认问题。",
        whenToUse: "接到模糊需求时",
        phase: "规划",
        roleIds: ["rolepm001"],
        url: "https://app.notion.com/p/prompt1",
      },
      {
        id: "prompt002",
        title: "组织公共检查",
        body: "通用检查清单",
        whenToUse: "",
        phase: "检查",
        roleIds: [],
        url: "https://app.notion.com/p/prompt2",
      },
    ],
  };
}

describe("org role plugin generator", () => {
  it("generates deterministic marketplace + role plugins and skips human & placeholder roles by default", () => {
    const catalog = makeFixtureCatalog();
    const first = buildOrgPlugins(catalog);
    const second = buildOrgPlugins(catalog);

    expect(first.generation).toBe(second.generation);
    expect(first.files).toEqual(second.files);

    expect(first.plugins).toHaveLength(1);
    expect(first.plugins[0]).toMatchObject({
      slug: "product-manager",
      roleName: "产品经理",
      skillCount: 1,
      promptCount: 1,
      stageCount: 2,
      deliverableCount: 1,
    });
    expect(first.skipped).toEqual([
      {
        roleId: "rolehuman",
        roleName: "HuiW86（组织负责人）",
        reason: "human",
      },
      { roleId: "roleph001", roleName: "安全专家", reason: "placeholder" },
    ]);

    const agent = first.files.find(
      (f) => f.path === "plugins/product-manager/agents/product-manager.md",
    );
    expect(agent?.content).toContain("## 我在流程中的位置");
    expect(agent?.content).toContain("2. 需求定义");
    expect(agent?.content).toContain("主责 (R)");
    expect(agent?.content).toContain("PRD 与范围定义");
    expect(agent?.content).toContain("需求定义 · 出口门（批准者）");
    expect(agent?.content).toContain("PRD 与验收标准齐全");

    const skill = first.files.find(
      (f) =>
        f.path ===
        "plugins/product-manager/skills/prd-eight-dimensions/SKILL.md",
    );
    expect(skill?.content).toContain("name: prd-eight-dimensions");
    expect(skill?.content).not.toContain("disable-model-invocation");

    const promptSkill = first.files.find(
      (f) =>
        f.path === "plugins/product-manager/skills/prompt-rompt001/SKILL.md",
    );
    expect(promptSkill?.content).toContain("disable-model-invocation: true");
    expect(promptSkill?.content).toContain("环节：规划");
    expect(promptSkill?.content).toContain(
      "请列出本需求的 5 个关键待确认问题。",
    );
  });

  it("describes skills by 用途, points to the 正本 and names source prompts without copying them", () => {
    const catalog = makeFixtureCatalog();
    catalog.roles.push({
      id: "rolese001",
      name: "工程师",
      systemPrompt: "工程实现主责角色",
      category: "研发与质量",
      url: "https://app.notion.com/p/rolese001",
      raci: {},
    });
    catalog.prompts.push({
      id: "prompt003",
      title: "AI 产品走查验收",
      body: "按六个维度走查并输出问题清单。",
      whenToUse: "产品已能运行时",
      phase: "检查",
      roleIds: ["rolepm001", "rolese001"],
      url: "https://app.notion.com/p/prompt3",
      englishName: "walkthrough-command",
    });
    catalog.skills = [
      {
        id: "skill0002",
        title: "AI 产品走查验收",
        roleIds: ["rolepm001", "rolese001"],
        summary: "V0.1 · 待验证",
        body: "产品开发完成后，从六个体验维度走查并按严重度分级。",
        url: "https://app.notion.com/p/skill2",
        englishName: "ai-product-walkthrough",
        sourcePromptIds: ["prompt003"],
        meta: approved("skill0002", {
          version: "V0.1",
          verifiedVersion: "V0.1",
        }),
      },
    ];
    const res = buildOrgPlugins(catalog);

    for (const role of ["product-manager", "software-engineer"]) {
      const skill = res.files.find(
        (f) =>
          f.path === `plugins/${role}/skills/ai-product-walkthrough/SKILL.md`,
      );
      expect(skill?.content).toContain("name: ai-product-walkthrough");
      expect(skill?.content).toContain(
        'description: "产品开发完成后，从六个体验维度走查并按严重度分级。"',
      );
      expect(skill?.content).not.toContain("V0.1 · 待验证");
      expect(skill?.content).toContain(
        "执行正本：github.com/HuiW86/skills/prd",
      );
      expect(skill?.content).toContain("来源提示词：AI 产品走查验收");
      // The skill points to its 正本; it never becomes a second copy of the
      // procedure, which ships once, as its own read-only command.
      expect(skill?.content).not.toContain("按六个维度走查并输出问题清单。");
      expect(skill?.content).toContain("只读，不是正本");
      expect(
        res.files.find(
          (f) =>
            f.path === `plugins/${role}/skills/walkthrough-command/SKILL.md`,
        )?.content,
      ).toContain("按六个维度走查并输出问题清单。");
    }

    expect(res.fallbackNames).toEqual([
      {
        kind: "prompt",
        id: "prompt001",
        title: "需求澄清清单",
        slug: "prompt-rompt001",
      },
    ]);
  });

  it("rejects an 英文名 that is not a valid Agent Skills name", () => {
    const catalog = makeFixtureCatalog();
    catalog.skills[0].englishName = "Not Valid!";
    const res = buildOrgPlugins(catalog);
    expect(
      res.files.some(
        (f) =>
          f.path ===
          "plugins/product-manager/skills/prd-eight-dimensions/SKILL.md",
      ),
    ).toBe(true);
    expect(res.fallbackNames.map((f) => f.slug)).toContain(
      "prd-eight-dimensions",
    );
  });

  describe("ADR-044 distribution rules", () => {
    const shipped = (catalog: OrgCatalog) =>
      buildOrgPlugins(catalog).files.some((f) =>
        f.path.endsWith("/skills/prd-eight-dimensions/SKILL.md"),
      );
    const withMeta = (meta: SkillMeta | undefined) => {
      const catalog = makeFixtureCatalog();
      catalog.skills[0].meta = meta;
      return catalog;
    };

    it("ships an approved, verified skill and is idempotent", () => {
      const catalog = makeFixtureCatalog();
      expect(shipped(catalog)).toBe(true);
      expect(buildOrgPlugins(catalog).withheld).toEqual([]);
      expect(buildOrgPlugins(catalog).files).toEqual(
        buildOrgPlugins(makeFixtureCatalog()).files,
      );
    });

    it.each([
      ["legacy row without a registration", undefined, "not-enabled"],
      [
        "待过滤",
        approved("skill0001", { enablement: "待过滤" }),
        "not-enabled",
      ],
      [
        "status not 可用",
        approved("skill0001", { status: "待开发" }),
        "status-unavailable",
      ],
      ["version drift", approved("skill0001", { version: "V2" }), "unverified"],
      [
        "no evidence",
        approved("skill0001", { evidence: undefined }),
        "unverified",
      ],
      [
        "unknown 正本",
        approved("skill0001", { canonical: undefined }),
        "canonical-unknown",
      ],
      [
        "正本 inside the generated plugins",
        approved("skill0001", {
          canonical: "plugins/product-manager/skills/x",
        }),
        "canonical-generated",
      ],
      [
        "unknown dependencies",
        approved("skill0001", { dependencies: undefined }),
        "dependencies-unknown",
      ],
    ] as const)("withholds a skill with %s", (_, meta, reason) => {
      const catalog = withMeta(meta as SkillMeta | undefined);
      expect(shipped(catalog)).toBe(false);
      expect(buildOrgPlugins(catalog).withheld[0].reasons).toContain(reason);
    });

    it("withholds a skill whose source prompt or dependency is withdrawn or missing", () => {
      const missingPrompt = makeFixtureCatalog();
      missingPrompt.skills[0].sourcePromptIds = ["withdrawn01"];
      expect(shipped(missingPrompt)).toBe(false);
      expect(buildOrgPlugins(missingPrompt).withheld[0].reasons).toEqual([
        "source-prompt-missing",
      ]);
      const missingDependency = withMeta(
        approved("skill0001", { dependencyIds: ["resource01"] }),
      );
      expect(shipped(missingDependency)).toBe(false);
      missingDependency.knownIds = ["resource01"];
      expect(shipped(missingDependency)).toBe(true);
    });

    it("never ships a skill without a generated role", () => {
      const catalog = makeFixtureCatalog();
      catalog.skills[0].roleIds = [];
      expect(shipped(catalog)).toBe(false);
      catalog.skills[0].roleIds = ["unknownrole"];
      expect(shipped(catalog)).toBe(false);
      catalog.skills[0].roleIds = ["rolehuman"];
      expect(shipped(catalog)).toBe(false);
    });
  });

  it("avoids slug collisions when Notion UUIDs share the same leading 8-char prefix", () => {
    const catalog = makeFixtureCatalog();
    catalog.prompts = [
      {
        id: "40c0ba9504d4810b8cb0dd33eb680001",
        title: "中文提示词甲",
        body: "正文甲",
        whenToUse: "",
        phase: "规划",
        roleIds: ["rolepm001"],
        url: "",
      },
      {
        id: "40c0ba9504d4810b8cb0dd33eb680002",
        title: "中文提示词乙",
        body: "正文乙",
        whenToUse: "",
        phase: "执行",
        roleIds: ["rolepm001"],
        url: "",
      },
      {
        id: "40c0ba9504d4810b8cb0dd33eb680003",
        title: "中文提示词丙",
        body: "正文丙",
        whenToUse: "",
        phase: "检查",
        roleIds: ["rolepm001"],
        url: "",
      },
    ];
    const res = buildOrgPlugins(catalog);
    const skillPaths = res.files
      .filter((f) => f.path.includes("/skills/prompt-"))
      .map((f) => f.path);
    expect(skillPaths).toEqual([
      "plugins/product-manager/skills/prompt-eb680001/SKILL.md",
      "plugins/product-manager/skills/prompt-eb680002/SKILL.md",
      "plugins/product-manager/skills/prompt-eb680003/SKILL.md",
    ]);
  });

  it("supports --roles filtering and --include-placeholders", () => {
    const catalog = makeFixtureCatalog();
    const withPlaceholders = buildOrgPlugins(catalog, {
      includePlaceholders: true,
    });
    expect(withPlaceholders.plugins.map((p) => p.slug)).toEqual([
      "product-manager",
      "security-engineer",
    ]);

    const filtered = buildOrgPlugins(catalog, {
      roles: ["security-engineer"],
      includePlaceholders: true,
    });
    expect(filtered.plugins.map((p) => p.slug)).toEqual(["security-engineer"]);
  });

  describe("catalog loading", () => {
    const envelope = (library: string, rows: unknown[], generation = "abc") =>
      JSON.stringify({ schemaVersion: 1, library, generation, rows });
    const role = {
      id: "rolepm001",
      url: "https://app.notion.com/p/rolepm001",
      properties: { 名称: "产品经理", 系统提示词: "需求定义主责角色" },
      raci: {},
    };
    const prompt = (id: string, enablement: string | null) => ({
      id,
      url: `https://app.notion.com/p/${id}`,
      properties: {
        名称: `提示词 ${id}`,
        正文: `未授权正文 ${id}`,
        什么时候用: "",
        环节: "规划",
        角色: ["rolepm001"],
        启用状态: enablement,
      },
    });
    const skill = (properties: Record<string, unknown>) => ({
      id: "skill0001",
      url: "https://app.notion.com/p/skill0001",
      properties: {
        名称: "PRD 评估",
        用途: "评估需求",
        版本: "V1",
        状态: "可用",
        角色: ["rolepm001"],
        启用状态: "已启用",
        正本: "github.com/HuiW86/skills/prd",
        调用句: "/prd",
        依赖: "无",
        验证版本: "V1",
        证据链接: "https://example.invalid/e",
        ...properties,
      },
    });
    const withDir = async (
      files: Record<string, string>,
      run: (dir: string) => Promise<void>,
    ) => {
      const dir = await mkdtemp(join(tmpdir(), "ph-org-plugins-load-"));
      try {
        for (const [name, content] of Object.entries(files))
          await writeFile(join(dir, `${name}.json`), content);
        await run(dir);
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    };

    it("refuses mixed generations and a mix of legacy and generated files", async () => {
      await withDir(
        {
          roles: envelope("roles", [role]),
          prompts: envelope("prompts", [], "def"),
        },
        async (dir) => {
          await expect(loadOrgCatalog(dir)).rejects.toThrow(/generations/);
        },
      );
      await withDir(
        {
          roles: envelope("roles", [role]),
          skills: JSON.stringify([{ id: "s", title: "旧技能", body: "旧" }]),
        },
        async (dir) => {
          await expect(loadOrgCatalog(dir)).rejects.toThrow(/generations/);
        },
      );
    });

    it("drops withdrawn prompts and the skills that cite them, and ignores registrations on legacy rows", async () => {
      await withDir(
        {
          roles: envelope("roles", [role]),
          prompts: envelope("prompts", [
            prompt("prompt0001", "暂不启用"),
            prompt("prompt0002", null),
          ]),
          skills: envelope("skills", [skill({ 来源提示词: ["prompt0001"] })]),
        },
        async (dir) => {
          const catalog = await loadOrgCatalog(dir);
          expect(catalog.prompts.map((p) => p.id)).toEqual(["prompt0002"]);
          const res = buildOrgPlugins(catalog);
          const text = res.files.map((f) => f.content).join("\n");
          expect(text).not.toContain("未授权正文 prompt0001");
          expect(text).toContain("未授权正文 prompt0002");
          expect(res.withheld.map((w) => w.reasons)).toEqual([
            ["source-prompt-missing"],
          ]);
        },
      );
      await withDir(
        {
          skills: JSON.stringify([
            {
              id: "skill0001",
              title: "旧技能",
              roleIds: ["rolepm001"],
              skill: { id: "skill0001", enablement: "已启用" },
            },
          ]),
          roles: JSON.stringify([
            { id: "rolepm001", title: "产品经理", body: "需求" },
          ]),
        },
        async (dir) => {
          const res = buildOrgPlugins(await loadOrgCatalog(dir));
          expect(res.withheld[0].reasons).toContain("not-enabled");
        },
      );
    });

    it("ships an approved generated skill and regenerates identical bytes", async () => {
      await withDir(
        {
          roles: envelope("roles", [role]),
          prompts: envelope("prompts", []),
          skills: envelope("skills", [skill({})]),
        },
        async (dir) => {
          const first = buildOrgPlugins(await loadOrgCatalog(dir));
          const second = buildOrgPlugins(await loadOrgCatalog(dir));
          expect(first.withheld).toEqual([]);
          expect(first.plugins[0].skillCount).toBe(1);
          expect(second.files).toEqual(first.files);
        },
      );
    });
  });

  it("writes marketplace.json and plugins tree atomically from catalog files", async () => {
    const dir = await mkdtemp(join(tmpdir(), "ph-org-plugins-test-"));
    try {
      const catalogDir = join(dir, "catalog");
      const outDir = join(dir, "out");
      await rm(catalogDir, { recursive: true, force: true });
      const { mkdir } = await import("node:fs/promises");
      await mkdir(catalogDir, { recursive: true });
      await writeFile(
        join(catalogDir, "roles.json"),
        JSON.stringify({
          schemaVersion: 1,
          library: "roles",
          generation: "abc",
          rows: [
            {
              id: "rolepm001",
              url: "https://app.notion.com/p/rolepm001",
              properties: {
                名称: "产品经理",
                系统提示词: "需求定义主责角色",
                分类: "产品与设计",
              },
              raci: {},
            },
          ],
        }),
      );
      await writeFile(
        join(catalogDir, "prompts.json"),
        JSON.stringify({
          schemaVersion: 1,
          library: "prompts",
          generation: "abc",
          rows: [],
        }),
      );

      const res = await writeOrgPlugins(catalogDir, outDir);
      expect(res.plugins).toHaveLength(1);

      const marketplace = JSON.parse(
        await readFile(
          join(outDir, ".claude-plugin", "marketplace.json"),
          "utf8",
        ),
      );
      expect(marketplace.name).toBe("prompt-hub-org");
      expect(marketplace.plugins).toHaveLength(1);
      expect(marketplace.plugins[0].source).toBe("./plugins/product-manager");

      const pluginJson = JSON.parse(
        await readFile(
          join(
            outDir,
            "plugins",
            "product-manager",
            ".claude-plugin",
            "plugin.json",
          ),
          "utf8",
        ),
      );
      expect(pluginJson.name).toBe("product-manager");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("CLI names every withheld skill and why", async () => {
    const dir = await mkdtemp(join(tmpdir(), "prompt-hub-org-plugins-cli-"));
    try {
      const write = (library: string, rows: unknown[]) =>
        writeFile(join(dir, `${library}.json`), JSON.stringify(rows));
      await write("roles", [
        { id: "role1", title: "产品经理", body: "负责需求", raci: {} },
      ]);
      await write("skills", [
        { id: "skill1", title: "旧技能", body: "用途", roleId: "role1" },
      ]);
      const cli = spawnSync(
        process.execPath,
        [join(__dirname, "cli.ts"), "--catalog", dir, "--dry-run"],
        { encoding: "utf8" },
      );
      expect(cli.status).toBe(0);
      expect(cli.stdout).toMatch(/Withheld 1 skill/);
      expect(cli.stdout).toMatch(/- 旧技能 \[not-enabled, .*unverified/);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
