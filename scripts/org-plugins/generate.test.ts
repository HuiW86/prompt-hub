import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildOrgPlugins,
  writeOrgPlugins,
  type OrgCatalog,
} from "./generate.ts";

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
        roleId: "rolepm001",
        summary: "八维产品化评估",
        body: "逐维检查用户、场景、边界与验收。",
        url: "https://app.notion.com/p/skill1",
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
});
