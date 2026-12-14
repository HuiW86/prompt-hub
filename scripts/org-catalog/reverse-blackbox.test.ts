/**
 * #114 black-box acceptance for the reverse prompt → role relation (#113).
 *
 * Only writeCatalog is exercised, on synthetic snapshots built here from
 * scratch (no shared fixture). Contract under test:
 * - prompts.角色 as a relation (native input) behaves exactly as before; the
 *   reverse fields are not read at all in that mode.
 * - Only when prompts.角色 is rich_text, roles.提示词 (relation to prompts,
 *   complete pagination) and prompts.组织过程资产 (select) are read, and the
 *   reverse relation is normalised by ID into the existing v1 prompts.角色.
 *   The old text is never edited, parsed for names or written out.
 * - Duplicate, missing, wrong-target, dangling or incomplete relations, a
 *   shared prompt that is also attached to a role, and an enabled non-shared
 *   prompt without any enabled role all refuse the run before anything is
 *   published. Several roles per prompt, and an unassigned prompt that is not
 *   enabled, are allowed.
 */
import { createHash } from "node:crypto";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { writeCatalog } from "./generate";

type Json = Record<string, unknown>;
type Mode = "native" | "reverse";

const ENABLED = "已启用";
const OFF = "未启用";
const OLD = "旧文本标记";

// Data source IDs (dashed, as Notion returns them).
const DS = {
  roles: "a0000000-0000-4000-8000-000000000001",
  prompts: "a0000000-0000-4000-8000-000000000002",
  stages: "a0000000-0000-4000-8000-000000000003",
  deliverables: "a0000000-0000-4000-8000-000000000004",
  flows: "a0000000-0000-4000-8000-000000000005",
  skills: "a0000000-0000-4000-8000-000000000006",
  resources: "a0000000-0000-4000-8000-000000000007",
  raci: "a0000000-0000-4000-8000-000000000008",
} as const;

const page = (n: number, prefix: string) =>
  `${prefix}000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const roleId = (n: number) => page(n, "b0");
const promptId = (n: number) => page(n, "c0");
const canon = (id: string) => id.replace(/-/g, "").toLowerCase();

const R1 = roleId(1); // 架构师, enabled
const R2 = roleId(2); // 产品经理, enabled
const R3 = roleId(3); // 草稿角色, not enabled

type RoleSpec = { id: string; name: string; enabled: string | null };
type PromptSpec = {
  id: string;
  name: string;
  enabled: string | null;
  /** 组织过程资产 select value; null means not shared. */
  shared: string | null;
  /** Old free text kept in prompts.角色 on the reverse source. */
  oldText: string;
};

const baseRoles: RoleSpec[] = [
  { id: R1, name: "架构师", enabled: ENABLED },
  { id: R2, name: "产品经理", enabled: ENABLED },
  { id: R3, name: "草稿角色", enabled: OFF },
];
const P = [1, 2, 3, 4, 5].map(promptId);
const basePrompts: PromptSpec[] = [
  // Two enabled roles: multi-role. Old text names only one of them.
  {
    id: P[0],
    name: "多角色",
    enabled: ENABLED,
    shared: null,
    oldText: `${OLD}：产品经理`,
  },
  // One enabled and one not-enabled role is enough.
  {
    id: P[1],
    name: "混合角色",
    enabled: ENABLED,
    shared: null,
    oldText: `${OLD}：草稿角色`,
  },
  // Shared organisational process asset: no role. Old text names a role.
  {
    id: P[2],
    name: "组织共享",
    enabled: ENABLED,
    shared: "标准",
    oldText: `${OLD}：架构师`,
  },
  // Not enabled and unassigned: allowed. Old text names a role.
  {
    id: P[3],
    name: "未分配草稿",
    enabled: OFF,
    shared: null,
    oldText: `${OLD}：架构师`,
  },
  // Not enabled, attached only to a not-enabled role: allowed.
  { id: P[4], name: "草稿挂草稿", enabled: null, shared: null, oldText: "" },
];
/** Reverse relation: role → prompts it links (roles.提示词). */
const baseLinks: Record<string, string[]> = {
  [R1]: [P[0], P[1]],
  [R2]: [P[0]],
  [R3]: [P[1], P[4]],
};

const title = (text: string) => ({
  type: "title",
  title: [{ plain_text: text }],
});
const text = (value: string) => ({
  type: "rich_text",
  rich_text: value ? [{ plain_text: value }] : [],
});
const select = (value: string | null) => ({
  type: "select",
  select: value === null ? null : { name: value },
});
const relation = (ids: string[]) => ({
  type: "relation",
  has_more: false,
  relation: ids.map((id) => ({ id })),
});
const schemaText = { type: "rich_text", rich_text: {} };
const schemaTitle = { type: "title", title: {} };
const schemaSelect = { type: "select", select: { options: [] } };
const schemaNumber = { type: "number", number: {} };
const schemaRelation = (target: string) => ({
  type: "relation",
  relation: { data_source_id: target, type: "single_property" },
});
const notionPage = (id: string, properties: Json) => ({
  object: "page",
  id,
  url: `https://www.notion.so/${canon(id)}`,
  archived: false,
  in_trash: false,
  properties,
});

/** Roles linking a prompt, derived from the reverse links (the v1 truth). */
const rolesOf = (links: Record<string, string[]>, prompt: string) =>
  Object.entries(links)
    .filter(([, prompts]) => prompts.includes(prompt))
    .map(([role]) => role);

function build(
  mode: Mode,
  {
    roles = baseRoles,
    prompts = basePrompts,
    links = baseLinks,
  }: {
    roles?: RoleSpec[];
    prompts?: PromptSpec[];
    links?: Record<string, string[]>;
  } = {},
) {
  const reverse = mode === "reverse";
  const roleSchema: Json = {
    名称: schemaTitle,
    系统提示词: schemaText,
    启用状态: schemaSelect,
  };
  if (reverse) roleSchema.提示词 = schemaRelation(DS.prompts);
  const promptSchema: Json = {
    名称: schemaTitle,
    正文: schemaText,
    什么时候用: schemaText,
    环节: schemaSelect,
    角色: reverse ? schemaText : schemaRelation(DS.roles),
    启用状态: schemaSelect,
  };
  if (reverse) promptSchema.组织过程资产 = schemaSelect;
  const empty = (properties: Json) => ({ properties, pages: [] });
  const libraries: Record<string, Json> = {
    roles: {
      properties: roleSchema,
      pages: roles.map((role) =>
        notionPage(role.id, {
          名称: title(role.name),
          系统提示词: text(`${role.name}的系统提示词`),
          启用状态: select(role.enabled),
          ...(reverse ? { 提示词: relation(links[role.id] ?? []) } : {}),
        }),
      ),
    },
    prompts: {
      properties: promptSchema,
      pages: prompts.map((prompt) =>
        notionPage(prompt.id, {
          名称: title(prompt.name),
          正文: text(`${prompt.name}的正文`),
          什么时候用: text(`${prompt.name}的场景`),
          环节: select("规划"),
          角色: reverse
            ? text(prompt.oldText)
            : relation(rolesOf(links, prompt.id)),
          启用状态: select(prompt.enabled),
          ...(reverse ? { 组织过程资产: select(prompt.shared) } : {}),
        }),
      ),
    },
    stages: empty({
      名称: schemaTitle,
      顺序: schemaNumber,
      说明: schemaText,
      标准依据: schemaText,
      自主度等级: schemaSelect,
      放行条件: schemaText,
      必须满足: schemaText,
      应该满足: schemaText,
      把关人: schemaRelation(DS.roles),
    }),
    deliverables: empty({
      名称: schemaTitle,
      信息项类型: schemaSelect,
      阶段: schemaRelation(DS.stages),
      产出角色: schemaRelation(DS.roles),
      使用角色: schemaRelation(DS.roles),
      验收依据: schemaText,
      验收标准: schemaText,
      模板: schemaText,
    }),
    flows: empty({
      名称: schemaTitle,
      出处: schemaText,
      适用任务: schemaText,
      说明: schemaText,
      门的自主度: schemaText,
      入口阶段: schemaRelation(DS.stages),
      经过阶段: schemaRelation(DS.stages),
    }),
    skills: empty({
      名称: schemaTitle,
      用途: schemaText,
      版本: schemaText,
      状态: schemaSelect,
      角色: schemaRelation(DS.roles),
    }),
    resources: empty({
      名称: schemaTitle,
      类型: schemaSelect,
      用途: schemaText,
      内容与引用: schemaText,
      关联角色: schemaRelation(DS.roles),
    }),
    raci: empty({
      名称: schemaTitle,
      角色: schemaRelation(DS.roles),
      阶段: schemaRelation(DS.stages),
      关系: schemaSelect,
    }),
  };
  for (const [library, id] of Object.entries(DS)) libraries[library].id = id;
  return { schemaVersion: 1, libraries } as {
    schemaVersion: number;
    libraries: Record<
      string,
      {
        id: string;
        properties: Json;
        pages: { id: string; properties: Json }[];
      }
    >;
  };
}

const files = [
  "roles",
  "prompts",
  "stages",
  "gates",
  "deliverables",
  "flows",
  "skills",
  "resources",
];
const exists = async (path: string) =>
  readFile(path).then(
    () => true,
    () => false,
  );

describe("reverse prompt roles: writeCatalog black box (#114)", () => {
  let root: string;
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "org-reverse-blackbox-"));
  });
  afterEach(() => rm(root, { recursive: true, force: true }));

  const bytes = (dir: string) =>
    Promise.all(
      files.map((library) =>
        readFile(join(dir, "catalog", `${library}.json`), "utf8"),
      ),
    );
  const rows = async (dir: string, library: string) =>
    JSON.parse(await readFile(join(dir, "catalog", `${library}.json`), "utf8"))
      .rows as { id: string; properties: Json }[];
  const promptRoles = async (dir: string) =>
    Object.fromEntries(
      (await rows(dir, "prompts")).map((row) => [row.id, row.properties.角色]),
    );

  /**
   * The run must refuse, leave a previously published catalog and commit
   * message untouched, and create nothing in an empty target.
   */
  async function expectBlocked(bad: unknown, goodMode: Mode = "reverse") {
    const good = join(root, "good");
    const goodMessage = join(root, "good-message.txt");
    await writeCatalog(build(goodMode), good, goodMessage);
    const before = await bytes(good);
    const message = await readFile(goodMessage, "utf8");
    const badMessage = join(root, "bad-message.txt");
    await expect(writeCatalog(bad, good, badMessage)).rejects.toThrow();
    expect(await bytes(good)).toEqual(before);
    expect(await readFile(goodMessage, "utf8")).toBe(message);
    expect(await exists(badMessage)).toBe(false);
    expect((await readdir(good)).filter((name) => name !== "catalog")).toEqual(
      [],
    );

    const fresh = join(root, "fresh");
    await expect(writeCatalog(bad, fresh)).rejects.toThrow();
    expect(await exists(join(fresh, "catalog", "prompts.json"))).toBe(false);
    expect(
      await readdir(fresh).then(
        (entries) => entries,
        () => [],
      ),
    ).toEqual([]);
  }

  describe("native prompts.角色 relation stays unchanged", () => {
    it("publishes the same bytes as at baseline 74f9efd0", async () => {
      await writeCatalog(build("native"), root);
      const prompts = JSON.parse(
        await readFile(join(root, "catalog", "prompts.json"), "utf8"),
      );
      expect(await promptRoles(root)).toEqual({
        [canon(P[0])]: [canon(R1), canon(R2)].sort(),
        [canon(P[1])]: [canon(R1), canon(R3)].sort(),
        [canon(P[2])]: [],
        [canon(P[3])]: [],
        [canon(P[4])]: [canon(R3)],
      });
      // Pinned on the baseline generator: native output must not move.
      const digest = createHash("sha256")
        .update((await bytes(root)).join("\0"))
        .digest("hex");
      expect({ generation: prompts.generation, digest }).toEqual(
        NATIVE_BASELINE,
      );
    });

    it("does not read roles.提示词 or prompts.组织过程资产 when 角色 is a relation", async () => {
      await writeCatalog(build("native"), join(root, "plain"));
      const noisy = build("native");
      // Stray reverse fields, deliberately inconsistent and invalid: dangling,
      // duplicated, incomplete, wrong target; shared prompt with a role.
      noisy.libraries.roles.properties.提示词 = schemaRelation(DS.skills);
      noisy.libraries.roles.pages.forEach((role) => {
        role.properties.提示词 = {
          type: "relation",
          has_more: true,
          relation: [{ id: promptId(99) }, { id: promptId(99) }],
        };
      });
      noisy.libraries.prompts.properties.组织过程资产 = schemaSelect;
      noisy.libraries.prompts.pages.forEach((prompt) => {
        prompt.properties.组织过程资产 = select("标准");
      });
      await writeCatalog(noisy, join(root, "noisy"));
      expect(await bytes(join(root, "noisy"))).toEqual(
        await bytes(join(root, "plain")),
      );
    });

    it("keeps native rules: an enabled prompt without a role is still accepted", async () => {
      const lonely = build("native", {
        links: { [R1]: [], [R2]: [], [R3]: [] },
      });
      await writeCatalog(lonely, root);
      expect(Object.values(await promptRoles(root))).toEqual([
        [],
        [],
        [],
        [],
        [],
      ]);
    });

    it("still refuses an incomplete native relation without publishing", async () => {
      const broken = build("native");
      broken.libraries.prompts.pages[0].properties.角色 = {
        ...relation([R1]),
        has_more: true,
      };
      await expectBlocked(broken, "native");
    });
  });

  describe("reverse roles.提示词 when prompts.角色 is rich_text", () => {
    it("normalises by ID to the same v1 catalog as the native relation", async () => {
      await writeCatalog(build("native"), join(root, "native"));
      await writeCatalog(build("reverse"), join(root, "reverse"));
      expect(await bytes(join(root, "reverse"))).toEqual(
        await bytes(join(root, "native")),
      );
      expect(await promptRoles(join(root, "reverse"))).toEqual({
        [canon(P[0])]: [canon(R1), canon(R2)].sort(),
        [canon(P[1])]: [canon(R1), canon(R3)].sort(),
        [canon(P[2])]: [],
        [canon(P[3])]: [],
        [canon(P[4])]: [canon(R3)],
      });
    });

    it("never outputs the old text or the reverse source fields", async () => {
      const message = join(root, "message.txt");
      await writeCatalog(build("reverse"), root, message);
      const output = [...(await bytes(root)), await readFile(message, "utf8")];
      for (const file of output) {
        expect(file).not.toContain(OLD);
        expect(file).not.toMatch(/"提示词"/);
        expect(file).not.toContain("组织过程资产");
      }
      for (const row of await rows(root, "prompts"))
        expect(Array.isArray(row.properties.角色)).toBe(true);
    });

    it("leaves the source snapshot, including the old text, unmodified", async () => {
      const snapshot = build("reverse");
      const before = structuredClone(snapshot);
      await writeCatalog(snapshot, root);
      expect(snapshot).toEqual(before);
    });

    it("is stable when Notion reorders roles, prompts and relation items", async () => {
      await writeCatalog(build("reverse"), join(root, "a"));
      const shuffled = build("reverse", {
        roles: [...baseRoles].reverse(),
        prompts: [...basePrompts].reverse(),
        links: Object.fromEntries(
          Object.entries(baseLinks).map(([role, ids]) => [
            role,
            [...ids].reverse(),
          ]),
        ),
      });
      await writeCatalog(shuffled, join(root, "b"));
      expect(await bytes(join(root, "b"))).toEqual(
        await bytes(join(root, "a")),
      );
    });

    it("accepts a fully paginated relation longer than one Notion page", async () => {
      const many = Array.from({ length: 60 }, (_, index) => ({
        id: promptId(100 + index),
        name: `批量 ${index}`,
        enabled: ENABLED,
        shared: null,
        oldText: "",
      }));
      await writeCatalog(
        build("reverse", {
          prompts: [...basePrompts, ...many],
          links: {
            ...baseLinks,
            [R2]: [...baseLinks[R2], ...many.map((prompt) => prompt.id)],
          },
        }),
        root,
      );
      const roles = await promptRoles(root);
      for (const prompt of many)
        expect(roles[canon(prompt.id)]).toEqual([canon(R2)]);
    });

    it("does not guess roles from names in the old text", async () => {
      // Old text names 架构师, but no role links the enabled prompt.
      const guessed = build("reverse", {
        prompts: [
          ...basePrompts,
          {
            id: promptId(6),
            name: "只有旧文本",
            enabled: ENABLED,
            shared: null,
            oldText: "架构师",
          },
        ],
      });
      await expectBlocked(guessed);
    });

    const cases: [string, () => unknown][] = [
      [
        "duplicate prompt in one role's 提示词",
        () => build("reverse", { links: { ...baseLinks, [R2]: [P[0], P[0]] } }),
      ],
      [
        "duplicate prompt after ID canonicalisation",
        () =>
          build("reverse", {
            links: { ...baseLinks, [R2]: [P[0], canon(P[0]).toUpperCase()] },
          }),
      ],
      [
        "roles.提示词 missing from the schema",
        () => {
          const snapshot = build("reverse");
          delete snapshot.libraries.roles.properties.提示词;
          return snapshot;
        },
      ],
      [
        "roles.提示词 missing on a role page",
        () => {
          const snapshot = build("reverse");
          delete snapshot.libraries.roles.pages[1].properties.提示词;
          return snapshot;
        },
      ],
      [
        "roles.提示词 is not a relation",
        () => {
          const snapshot = build("reverse");
          snapshot.libraries.roles.properties.提示词 = schemaText;
          snapshot.libraries.roles.pages.forEach((role) => {
            role.properties.提示词 = text(P[0]);
          });
          return snapshot;
        },
      ],
      [
        "prompts.组织过程资产 missing from the schema",
        () => {
          const snapshot = build("reverse");
          delete snapshot.libraries.prompts.properties.组织过程资产;
          return snapshot;
        },
      ],
      [
        "prompts.组织过程资产 missing on a prompt page",
        () => {
          const snapshot = build("reverse");
          delete snapshot.libraries.prompts.pages[2].properties.组织过程资产;
          return snapshot;
        },
      ],
      [
        "prompts.组织过程资产 is not a select",
        () => {
          const snapshot = build("reverse");
          snapshot.libraries.prompts.properties.组织过程资产 = schemaText;
          snapshot.libraries.prompts.pages.forEach((prompt) => {
            prompt.properties.组织过程资产 = text("标准");
          });
          return snapshot;
        },
      ],
      [
        "roles.提示词 targets another data source",
        () => {
          const snapshot = build("reverse");
          snapshot.libraries.roles.properties.提示词 = schemaRelation(
            DS.skills,
          );
          return snapshot;
        },
      ],
      [
        "roles.提示词 targets the roles data source",
        () => {
          const snapshot = build("reverse");
          snapshot.libraries.roles.properties.提示词 = schemaRelation(DS.roles);
          return snapshot;
        },
      ],
      [
        "roles.提示词 without a target",
        () => {
          const snapshot = build("reverse");
          snapshot.libraries.roles.properties.提示词 = {
            type: "relation",
            relation: {},
          };
          return snapshot;
        },
      ],
      [
        "roles.提示词 dangles to a missing prompt",
        () =>
          build("reverse", {
            links: { ...baseLinks, [R1]: [...baseLinks[R1], promptId(99)] },
          }),
      ],
      [
        "roles.提示词 points at a role page instead of a prompt",
        () =>
          build("reverse", {
            links: { ...baseLinks, [R1]: [...baseLinks[R1], R2] },
          }),
      ],
      [
        "roles.提示词 has more pages (has_more: true)",
        () => {
          const snapshot = build("reverse");
          snapshot.libraries.roles.pages[0].properties.提示词 = {
            ...relation(baseLinks[R1]),
            has_more: true,
          };
          return snapshot;
        },
      ],
      [
        "roles.提示词 without pagination proof (has_more absent)",
        () => {
          const snapshot = build("reverse");
          const partial: Json = relation(baseLinks[R1]);
          Reflect.deleteProperty(partial, "has_more");
          snapshot.libraries.roles.pages[0].properties.提示词 = partial;
          return snapshot;
        },
      ],
      [
        "roles.提示词 item without an ID",
        () => {
          const snapshot = build("reverse");
          snapshot.libraries.roles.pages[0].properties.提示词 = {
            type: "relation",
            has_more: false,
            relation: [{ id: P[0] }, {}],
          };
          return snapshot;
        },
      ],
      [
        "shared enabled prompt also attached to a role",
        () =>
          build("reverse", {
            links: { ...baseLinks, [R2]: [P[0], P[2]] },
          }),
      ],
      [
        "shared prompt that is not enabled attached to a role",
        () =>
          build("reverse", {
            prompts: basePrompts.map((prompt) =>
              prompt.id === P[3] ? { ...prompt, shared: "工作约定" } : prompt,
            ),
            links: { ...baseLinks, [R1]: [...baseLinks[R1], P[3]] },
          }),
      ],
      [
        "enabled non-shared prompt with no role",
        () =>
          build("reverse", {
            links: { ...baseLinks, [R1]: [P[1]], [R2]: [] },
          }),
      ],
      [
        "enabled non-shared prompt attached only to a not-enabled role",
        () =>
          build("reverse", {
            links: { [R1]: [P[0]], [R2]: [P[0]], [R3]: [P[1], P[4]] },
          }),
      ],
    ];
    it.each(cases)("refuses without publishing: %s", async (_, make) => {
      await expectBlocked(make());
    });
  });
});

/** Native output of build("native") on the baseline generator (74f9efd0). */
const NATIVE_BASELINE = {
  generation:
    "163438f6abf11d2b4ded74ab00e8b24f3d178c656e82b2da164d263d30daa083",
  digest: "6fd268d6ac3c45ff6ebd2440de210350bcccff57ba768457ae7bfdb9eafcd8b1",
};
