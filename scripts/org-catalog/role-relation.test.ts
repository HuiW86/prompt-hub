import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import type { Client } from "@notionhq/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { generateCatalog, writeCatalog } from "./generate";
import { readNotionSnapshot, sourceIdVariable } from "./notion";
import { normalizePromptRoles } from "./role-relation";
import fixture from "./fixtures/snapshot.json";

/* All data here is synthetic; no Notion workspace or token is used. */

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- loose synthetic Notion JSON
type Json = Record<string, any>;
const ARCHITECT = "db3bfcd1-9a03-44c6-b1da-2651d39ad5c2";
const PM = "733a421f-32ae-43a8-a34c-52a4faf9e9b2";
const HANDOFF = "c18dde08-46e1-4947-9d8a-e42ac3512774";
const MINUTES = "31856ffe-a159-41ac-8acc-9b885bd7af1a";
const LEGACY = "旧文本：架构师、产品经理（不得输出）";
const enabled = (name: string | null) => ({
  type: "select",
  select: name === null ? null : { name },
});
const text = (value: string) => ({
  type: "rich_text",
  rich_text: [{ plain_text: value }],
});
const relation = (ids: string[], has_more = false) => ({
  type: "relation",
  has_more,
  relation: ids.map((id) => ({ id })),
});
const roles = (s: Json) => s.libraries.roles;
const prompts = (s: Json) => s.libraries.prompts;
const page = (library: Json, id: string) =>
  library.pages.find((p: Json) => p.id === id);

/**
 * The fixture with prompts.角色 as legacy rich_text and the same roles given
 * from roles.提示词. 记录会议决定 is a shared organizational process asset.
 */
function reverseSnapshot(): Json {
  const s = structuredClone(fixture) as Json;
  roles(s).properties.提示词 = {
    id: "Prompts",
    type: "relation",
    relation: { data_source_id: prompts(s).id },
  };
  roles(s).properties.启用状态 = { type: "select", select: {} };
  page(roles(s), ARCHITECT).properties.提示词 = relation([HANDOFF]);
  page(roles(s), PM).properties.提示词 = relation([HANDOFF]);
  for (const p of roles(s).pages) p.properties.启用状态 = enabled("已启用");
  prompts(s).properties.角色 = { id: "Role", type: "rich_text", rich_text: {} };
  prompts(s).properties.组织过程资产 = { type: "select", select: {} };
  prompts(s).properties.启用状态 = { type: "select", select: {} };
  for (const p of prompts(s).pages) {
    p.properties.角色 = text(LEGACY);
    p.properties.组织过程资产 = enabled(p.id === MINUTES ? "标准" : null);
    p.properties.启用状态 = enabled("已启用");
  }
  return s;
}

/** The same content with the native relation, for byte comparison. */
function nativeSnapshot(): Json {
  const s = structuredClone(fixture) as Json;
  roles(s).properties.启用状态 = { type: "select", select: {} };
  for (const p of roles(s).pages) p.properties.启用状态 = enabled("已启用");
  prompts(s).properties.启用状态 = { type: "select", select: {} };
  for (const p of prompts(s).pages) p.properties.启用状态 = enabled("已启用");
  return s;
}

/** Adds `count` enabled prompts, all listed on 架构师. */
function withManyPrompts(count: number): Json {
  const s = reverseSnapshot();
  const ids: string[] = [];
  for (let index = 0; index < count; index++) {
    const id = `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`;
    ids.push(id);
    const p = structuredClone(page(prompts(s), HANDOFF));
    p.id = id;
    p.url = `https://www.notion.so/${id.replace(/-/g, "")}`;
    p.properties.名称 = { type: "title", title: [{ plain_text: `P${index}` }] };
    p.properties["本地 ID"] = text(`local-${index}`);
    prompts(s).pages.push(p);
  }
  page(roles(s), ARCHITECT).properties.提示词 = relation([HANDOFF, ...ids]);
  return s;
}

const catalogText = (s: unknown) => JSON.stringify(generateCatalog(s));
const promptRoles = (s: unknown) =>
  Object.fromEntries(
    generateCatalog(s).prompts.map((row) => [row.id, row.properties.角色]),
  );
const compact = (id: string) => id.replace(/-/g, "");

describe("prompts.角色 rebuilt from roles.提示词", () => {
  let root: string;
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "org-role-relation-"));
  });
  afterEach(() => rm(root, { recursive: true, force: true }));

  it("writes the same bytes as the native relation and never the legacy text", async () => {
    const input = reverseSnapshot();
    const before = structuredClone(input);
    await writeCatalog(input, join(root, "reverse"));
    await writeCatalog(nativeSnapshot(), join(root, "native"));
    for (const library of ["roles", "prompts", "skills"]) {
      const reverse = await readFile(
        join(root, "reverse", "catalog", `${library}.json`),
        "utf8",
      );
      expect(reverse).toBe(
        await readFile(
          join(root, "native", "catalog", `${library}.json`),
          "utf8",
        ),
      );
      expect(reverse).not.toContain(LEGACY);
      expect(reverse).not.toContain("组织过程资产");
      expect(reverse).not.toContain('"提示词"');
    }
    expect(input).toEqual(before);
  });

  it("leaves native relation input untouched", () => {
    const native = nativeSnapshot();
    // A reverse field that would fail the reverse checks is ignored here.
    roles(native).properties.提示词 = {
      type: "relation",
      relation: { data_source_id: "elsewhere" },
    };
    expect(normalizePromptRoles(native)).toBe(native);
    expect(catalogText(native)).toBe(catalogText(nativeSnapshot()));
  });

  it("allows several roles, and unassigned prompts that are not enabled", () => {
    const s = reverseSnapshot();
    page(prompts(s), MINUTES).properties.组织过程资产 = enabled(null);
    page(prompts(s), MINUTES).properties.启用状态 = enabled("待过滤");
    expect(promptRoles(s)).toEqual({
      [compact(HANDOFF)]: [compact(PM), compact(ARCHITECT)].sort(),
      [compact(MINUTES)]: [],
    });
    page(prompts(s), MINUTES).properties.启用状态 = enabled(null);
    expect(promptRoles(s)[compact(MINUTES)]).toEqual([]);
  });

  it("accepts an enabled prompt when at least one of its roles is enabled", () => {
    const s = reverseSnapshot();
    page(roles(s), PM).properties.启用状态 = enabled("待过滤");
    expect(promptRoles(s)[compact(HANDOFF)]).toHaveLength(2);
  });

  it("keeps every relation item beyond 25 from a complete snapshot", () => {
    const s = withManyPrompts(30);
    const result = promptRoles(s);
    expect(Object.keys(result)).toHaveLength(32);
    for (const [id, owners] of Object.entries(result))
      expect(owners).toEqual(
        id === compact(HANDOFF)
          ? [compact(PM), compact(ARCHITECT)].sort()
          : id === compact(MINUTES)
            ? []
            : [compact(ARCHITECT)],
      );
  });

  const blocked: [string, (s: Json) => void, RegExp][] = [
    [
      "roles.提示词 missing from the schema",
      (s) => delete roles(s).properties.提示词,
      /roles\.提示词 must be a relation/,
    ],
    [
      "roles.提示词 of the wrong type",
      (s) => (roles(s).properties.提示词 = { type: "rich_text" }),
      /roles\.提示词 must be a relation/,
    ],
    [
      "roles.提示词 targeting another data source",
      (s) => (roles(s).properties.提示词.relation.data_source_id = roles(s).id),
      /must reference the prompts data source/,
    ],
    [
      "prompts.组织过程资产 missing",
      (s) => delete prompts(s).properties.组织过程资产,
      /组织过程资产 must be a select/,
    ],
    [
      "prompts.组织过程资产 of the wrong type",
      (s) => (prompts(s).properties.组织过程资产 = { type: "rich_text" }),
      /组织过程资产 must be a select/,
    ],
    [
      "a role page without 提示词",
      (s) => delete page(roles(s), PM).properties.提示词,
      /missing 提示词 relation/,
    ],
    [
      "an incomplete 提示词 relation",
      (s) => (page(roles(s), PM).properties.提示词 = relation([HANDOFF], true)),
      /incomplete 提示词 relation/,
    ],
    [
      "a 提示词 relation without has_more",
      (s) => delete page(roles(s), PM).properties.提示词.has_more,
      /incomplete 提示词 relation/,
    ],
    [
      "a duplicate prompt on one role",
      (s) =>
        (page(roles(s), PM).properties.提示词 = relation([
          HANDOFF,
          HANDOFF.replace(/-/g, "").toUpperCase(),
        ])),
      /duplicate 提示词/,
    ],
    [
      "a dangling prompt ID",
      (s) =>
        (page(roles(s), PM).properties.提示词 = relation([
          "99999999-0000-4000-8000-000000000000",
        ])),
      /unresolved 提示词/,
    ],
    [
      "a role ID given as a prompt",
      (s) => (page(roles(s), PM).properties.提示词 = relation([ARCHITECT])),
      /unresolved 提示词/,
    ],
    [
      "a relation item without ID",
      (s) => (page(roles(s), PM).properties.提示词.relation = [{}]),
      /invalid 提示词 item/,
    ],
    [
      "a shared prompt also on a role",
      (s) =>
        (page(roles(s), PM).properties.提示词 = relation([HANDOFF, MINUTES])),
      /shared 组织过程资产 prompt is also on a role/,
    ],
    [
      "an enabled unshared prompt on no role",
      (s) =>
        (page(prompts(s), MINUTES).properties.组织过程资产 = enabled(null)),
      /enabled prompt is neither shared nor on an enabled role/,
    ],
    [
      "an enabled unshared prompt only on roles not enabled",
      (s) => {
        for (const p of roles(s).pages) p.properties.启用状态 = enabled(null);
      },
      /enabled prompt is neither shared nor on an enabled role/,
    ],
    [
      "a prompt page missing 组织过程资产",
      (s) => delete page(prompts(s), HANDOFF).properties.组织过程资产,
      /invalid 组织过程资产 select/,
    ],
    [
      "a blank 组织过程资产 option",
      (s) =>
        (page(prompts(s), MINUTES).properties.组织过程资产.select = {
          name: "  ",
        }),
      /invalid 组织过程资产 select/,
    ],
    [
      "a 组织过程资产 option whose name is not a string",
      (s) =>
        (page(prompts(s), MINUTES).properties.组织过程资产.select = {
          name: 1,
        }),
      /invalid 组织过程资产 select/,
    ],
    [
      "a 组织过程资产 option without name",
      (s) => (page(prompts(s), MINUTES).properties.组织过程资产.select = {}),
      /invalid 组织过程资产 select/,
    ],
    [
      "a prompt page whose 角色 is not rich_text",
      (s) => (page(prompts(s), HANDOFF).properties.角色 = relation([PM])),
      /角色 must be rich_text/,
    ],
  ];
  it.each(blocked)("blocks %s", (_name, change, message) => {
    const s = reverseSnapshot();
    change(s);
    expect(() => generateCatalog(s)).toThrow(message);
    // Errors name IDs and fields only, never page content.
    const text = String(
      (() => {
        try {
          generateCatalog(s);
        } catch (error) {
          return (error as Error).message;
        }
      })(),
    );
    for (const content of [
      LEGACY,
      "交接方案",
      "记录会议决定",
      "架构师",
      "标准",
    ])
      expect(text).not.toContain(content);
  });

  it("does not infer roles from the legacy text", () => {
    const s = reverseSnapshot();
    for (const p of roles(s).pages) p.properties.提示词 = relation([]);
    // 交接方案 names both roles in its text but no role lists it.
    expect(() => generateCatalog(s)).toThrow(
      `prompts/${compact(HANDOFF)}: enabled prompt is neither shared`,
    );
  });
});

describe("CLI snapshot input", () => {
  let root: string;
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "org-role-cli-"));
  });
  afterEach(() => rm(root, { recursive: true, force: true }));
  const cli = (snapshot: string, repo: string) =>
    promisify(execFile)(process.execPath, [
      join(__dirname, "cli.ts"),
      "--snapshot",
      snapshot,
      "--org-repo",
      repo,
    ]);

  it("generates from a reverse-relation snapshot file with more than 25 items", async () => {
    const s = withManyPrompts(30);
    await writeFile(join(root, "snapshot.json"), JSON.stringify(s));
    await cli(join(root, "snapshot.json"), join(root, "cli"));
    await writeCatalog(s, join(root, "direct"));
    const out = await readFile(
      join(root, "cli", "catalog", "prompts.json"),
      "utf8",
    );
    expect(out).toBe(
      await readFile(join(root, "direct", "catalog", "prompts.json"), "utf8"),
    );
    expect(out).not.toContain(LEGACY);
  });

  it("exits 1 and writes nothing when the reverse relation is incomplete", async () => {
    const s = reverseSnapshot();
    page(roles(s), PM).properties.提示词.has_more = true;
    await writeFile(join(root, "snapshot.json"), JSON.stringify(s));
    const error = await cli(
      join(root, "snapshot.json"),
      join(root, "cli"),
    ).then(
      () => undefined,
      (failure: { code: number; stderr: string }) => failure,
    );
    expect(error?.code).toBe(1);
    expect(error?.stderr).toContain("incomplete 提示词 relation");
    await expect(
      readFile(join(root, "cli", "catalog", "prompts.json")),
    ).rejects.toThrow();
  });
});

describe("Notion read of the reverse relation", () => {
  const PAGE = 25;
  /** A fake Notion client that truncates relations at 25 like the API does. */
  function fakeNotion(full: Json, failing?: string) {
    const calls: string[] = [];
    const pagesById = new Map<string, Json>();
    for (const library of Object.values(full.libraries) as Json[])
      for (const p of library.pages) {
        for (const [name, field] of Object.entries(p.properties as Json))
          field.id = name;
        pagesById.set(p.id, p);
      }
    const window = <T>(items: T[], cursor?: string) => {
      const start = Number(cursor ?? 0);
      const next = start + PAGE < items.length ? String(start + PAGE) : null;
      return {
        object: "list",
        results: items.slice(start, start + PAGE),
        has_more: next !== null,
        next_cursor: next,
      };
    };
    const truncated = (p: Json) => {
      const copy = structuredClone(p);
      copy.object = "page";
      for (const field of Object.values(copy.properties as Json))
        if (field.type === "relation") {
          field.has_more = field.relation.length > PAGE;
          field.relation = field.relation.slice(0, PAGE);
        }
      return copy;
    };
    const client = {
      dataSources: {
        retrieve: async ({ data_source_id }: Json) => {
          calls.push(`retrieve/${data_source_id}`);
          const library = Object.values(full.libraries as Json).find(
            (l: Json) => l.id === data_source_id,
          );
          return {
            object: "data_source",
            id: library.id,
            properties: library.properties,
          };
        },
        query: async ({ data_source_id, start_cursor }: Json) => {
          const library = Object.values(full.libraries as Json).find(
            (l: Json) => l.id === data_source_id,
          );
          return window(library.pages.map(truncated), start_cursor);
        },
      },
      pages: {
        properties: {
          retrieve: async ({ page_id, property_id, start_cursor }: Json) => {
            calls.push(`${page_id}/${property_id}/${start_cursor ?? 0}`);
            if (property_id === failing)
              throw Object.assign(Error("unavailable"), { code: "fake" });
            const field = pagesById.get(page_id)!.properties[property_id];
            const items =
              field.type === "relation"
                ? field.relation.map((relation: Json) => ({
                    object: "property_item",
                    type: "relation",
                    relation,
                  }))
                : field[field.type].map((part: Json) => ({
                    object: "property_item",
                    type: field.type,
                    [field.type]: part,
                  }));
            return window(items, start_cursor);
          },
        },
      },
    };
    return { client: client as unknown as Client, calls };
  }
  const env = (s: Json) => ({
    NOTION_TOKEN: "synthetic",
    ...Object.fromEntries(
      Object.entries(s.libraries as Json).map(([library, data]) => [
        sourceIdVariable(library),
        data.id,
      ]),
    ),
  });

  it("pages roles.提示词 past 25 items and rebuilds every prompt's roles", async () => {
    const full = withManyPrompts(30);
    const { client, calls } = fakeNotion(structuredClone(full));
    const snapshot = (await readNotionSnapshot(env(full), client)) as Json;
    const architect = page(roles(snapshot), ARCHITECT).properties.提示词;
    expect(architect.has_more).toBe(false);
    expect(architect.relation).toHaveLength(31);
    expect(calls).toContain(`${ARCHITECT}/提示词/25`);
    expect(promptRoles(snapshot)).toEqual(promptRoles(full));
    expect(prompts(snapshot).pages).toHaveLength(32);
    // One schema read per data source; prompts is not read twice.
    const retrieves = calls.filter((call) => call.startsWith("retrieve/"));
    expect(retrieves).toHaveLength(8);
    expect(new Set(retrieves).size).toBe(8);
  });

  it("does not read roles.提示词 for native relation input", async () => {
    const full = nativeSnapshot();
    roles(full).properties.提示词 = {
      type: "relation",
      relation: { data_source_id: prompts(full).id },
    };
    for (const p of roles(full).pages)
      p.properties.提示词 = relation(Array(30).fill(HANDOFF));
    const { client, calls } = fakeNotion(structuredClone(full), "提示词");
    const snapshot = (await readNotionSnapshot(env(full), client)) as Json;
    expect(calls.some((call) => call.includes("/提示词/"))).toBe(false);
    expect(catalogText(snapshot)).toBe(catalogText(nativeSnapshot()));
  });

  it("blocks when the read relation is still truncated", async () => {
    const full = withManyPrompts(30);
    const { client } = fakeNotion(structuredClone(full));
    const snapshot = (await readNotionSnapshot(env(full), client)) as Json;
    const architect = page(roles(snapshot), ARCHITECT).properties.提示词;
    architect.relation = architect.relation.slice(0, PAGE);
    architect.has_more = true;
    expect(() => generateCatalog(snapshot)).toThrow(
      /incomplete 提示词 relation/,
    );
  });
});
