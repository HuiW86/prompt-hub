import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { writeCatalog } from "./generate";
import { loadOrgCatalog } from "../org-plugins/generate";
import { parseCatalog } from "../../src/org/catalog";
import fixture from "./fixtures/snapshot.json";

describe("Notion catalog generator", () => {
  let root: string;
  const bytes = (path: string) =>
    Promise.all(
      [
        "roles",
        "prompts",
        "stages",
        "gates",
        "deliverables",
        "flows",
        "skills",
        "resources",
      ].map((library) => readFile(join(path, "catalog", `${library}.json`))),
    );
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "org-generator-"));
  });
  afterEach(() => rm(root, { recursive: true, force: true }));

  it("reproduces identical bytes including when Notion reorders rows and relations", async () => {
    const repeated = join(root, "repeated");
    await writeCatalog(fixture, root);
    await writeCatalog(fixture, repeated);
    const expected = await bytes(root);
    expect(await bytes(repeated)).toEqual(expected);
    const shuffled = structuredClone(fixture);
    shuffled.libraries.roles.pages.reverse();
    shuffled.libraries.prompts.pages[0].properties.角色.relation.reverse();
    shuffled.libraries.prompts.pages.reverse();
    await writeCatalog(shuffled, repeated);
    expect(await bytes(repeated)).toEqual(expected);
  });

  it("carries the optional 分类 select into roles.json", async () => {
    const grouped = structuredClone(fixture) as typeof fixture & {
      libraries: { roles: { properties: Record<string, unknown> } };
    };
    grouped.libraries.roles.properties.分类 = { type: "select", select: {} };
    const pages = grouped.libraries.roles.pages as {
      properties: Record<string, unknown>;
    }[];
    pages.forEach((page, index) => {
      page.properties.分类 = {
        type: "select",
        select: index ? null : { name: "研发与质量" },
      };
    });
    await writeCatalog(grouped, root);
    const roles = JSON.parse(
      await readFile(join(root, "catalog", "roles.json"), "utf8"),
    );
    const values = (roles.rows ?? roles).map(
      (row: { properties: Record<string, unknown> }) => row.properties.分类,
    );
    expect(values).toContain("研发与质量");
    expect(values).toContain(null);

    await writeCatalog(fixture, join(root, "plain"));
    const plain = await readFile(
      join(root, "plain", "catalog", "roles.json"),
      "utf8",
    );
    expect(plain).not.toContain("分类");
  });

  it("rejects missing fields, an empty body and broken relations before creating a catalog", async () => {
    const missing = structuredClone(fixture);
    Reflect.deleteProperty(missing.libraries.prompts.properties, "正文");
    await expect(writeCatalog(missing, root)).rejects.toThrow(
      /正文.*rich_text/,
    );

    const blank = structuredClone(fixture);
    blank.libraries.prompts.pages[0].properties.正文.rich_text = [];
    await expect(writeCatalog(blank, root)).rejects.toThrow(
      /invalid field 正文/,
    );

    const broken = structuredClone(fixture);
    broken.libraries.roles.pages.pop();
    await expect(writeCatalog(broken, root)).rejects.toThrow(
      /unresolved 角色 relation/,
    );
    expect(await readdir(root)).toEqual([]);
  });

  it("preserves the previous files when validation or the deletion limit fails", async () => {
    await writeCatalog(fixture, root);
    const expected = await bytes(root);
    const broken = structuredClone(fixture);
    broken.libraries.prompts.pages[0].properties.角色.has_more = true;
    await expect(writeCatalog(broken, root)).rejects.toThrow(
      /incomplete relation/,
    );
    expect(await bytes(root)).toEqual(expected);

    const removed = structuredClone(fixture);
    removed.libraries.prompts.pages.pop();
    await expect(writeCatalog(removed, root)).rejects.toThrow(
      /deletion limit exceeded/,
    );
    expect(await bytes(root)).toEqual(expected);
  });
  const read = async (library: string, path = root) =>
    JSON.parse(
      await readFile(join(path, "catalog", `${library}.json`), "utf8"),
    );
  const S1 = "5b1e0c3a11114a2b8c3d000000000001";
  const S2 = "5b1e0c3a11114a2b8c3d000000000002";
  const PM = "733a421f32ae43a8a34c52a4faf9e9b2";
  const ARCH = "db3bfcd19a0344c6b1da2651d39ad5c2";

  it("writes all libraries from one generation, with RACI, gates and stage order", async () => {
    await writeCatalog(fixture, root);
    const files = await Promise.all(
      ["roles", "prompts", "stages", "gates", "flows"].map((library) =>
        read(library),
      ),
    );
    expect(new Set(files.map((file) => file.generation)).size).toBe(1);
    const [roles, , stages, gates, flows] = files;
    const raci = Object.fromEntries(
      roles.rows.map((row: { id: string; raci: unknown }) => [
        row.id,
        row.raci,
      ]),
    );
    expect(raci[PM]).toEqual({ [S1]: "R" });
    expect(Object.entries(raci[ARCH])).toEqual([
      [S1, "C"],
      [S2, "R"],
    ]);
    // Gate fields leave stages.json and the out-of-contract checkbox is dropped.
    expect(Object.keys(stages.rows[0].properties)).toEqual([
      "名称",
      "顺序",
      "说明",
      "标准依据",
    ]);
    expect(gates.rows[0]).toMatchObject({
      id: `gate-${S1}`,
      properties: {
        名称: "需求定义 · 出口门（批准者）",
        阶段: [S1],
        自主度等级: "批准者",
        把关人: [PM],
      },
    });
    expect(flows.rows[0].properties.经过阶段).toEqual([S1, S2]);
  });

  it("feeds the app and the plugin generator from the generated files", async () => {
    await writeCatalog(fixture, root);
    const libraries = [
      "roles",
      "prompts",
      "stages",
      "gates",
      "deliverables",
      "flows",
      "skills",
      "resources",
    ];
    const rows = (
      await Promise.all(libraries.map((library) => read(library)))
    ).flatMap((file) =>
      file.rows.map((row: object) => ({ ...row, kind: file.library })),
    );
    const entries = parseCatalog(rows);
    const byId = new Map(entries.map((entry) => [entry.id, entry]));
    expect(byId.get(S1)?.title).toBe("1. 需求定义");
    expect(byId.get(`gate-${S1}`)).toMatchObject({
      kind: "gates",
      stageId: S1,
      summary: "需求规格通过验收",
      roleIds: [PM],
    });
    expect(byId.get("6c2f1d4b22224b3c9d4e000000000001")).toMatchObject({
      roleIds: [PM],
      stageId: S1,
      summary: "规格 · ISO/IEC/IEEE 29148",
    });
    expect(byId.get("7d3a2e5c33334c4d8e5f000000000001")?.stageIds).toEqual([
      S1,
      S2,
    ]);
    expect(byId.get(ARCH)?.raci).toEqual({ [S1]: "C", [S2]: "R" });

    const catalog = await loadOrgCatalog(join(root, "catalog"));
    expect(catalog.roles.find((role) => role.id === ARCH)?.raci).toEqual({
      [S1]: "C",
      [S2]: "R",
    });
    expect(catalog.skills[0]).toMatchObject({
      roleIds: [ARCH],
      summary: "V0.1 · 可用",
    });
    expect(catalog.gates).toHaveLength(2);
    expect(catalog.deliverables[0]).toMatchObject({ roleId: PM, stageId: S1 });
  });

  it("replaces the pre-contract snapshot arrays and lists every change", async () => {
    await mkdir(join(root, "catalog"), { recursive: true });
    await writeFile(
      join(root, "catalog", "gates.json"),
      JSON.stringify([
        { id: `gate-${S1}`, title: "旧门" },
        { id: `gate-${S2}`, title: "旧门二" },
      ]),
    );
    const message = join(root, "message.txt");
    await writeCatalog(fixture, root, message);
    expect((await read("gates")).rows).toHaveLength(2);
    expect(await readFile(message, "utf8")).toContain(
      `~ gates: 需求定义 · 出口门（批准者） (gate-${S1})`,
    );
  });

  it("rejects broken RACI rows and unresolved relations in any library", async () => {
    const conflict = structuredClone(fixture);
    conflict.libraries.raci.pages[1].properties.角色.relation = [
      { id: "733a421f-32ae-43a8-a34c-52a4faf9e9b2" },
    ];
    await expect(writeCatalog(conflict, root)).rejects.toThrow(
      /conflicting 关系/,
    );
    const empty = structuredClone(fixture);
    empty.libraries.raci.pages[0].properties.阶段.relation = [];
    await expect(writeCatalog(empty, root)).rejects.toThrow(
      /exactly one 角色, one 阶段/,
    );
    const dangling = structuredClone(fixture);
    dangling.libraries.skills.pages[0].properties.角色.relation = [
      { id: "00000000-0000-4000-8000-000000000000" },
    ];
    await expect(writeCatalog(dangling, root)).rejects.toThrow(
      /skills\/.*unresolved 角色 relation/,
    );
    const level = structuredClone(fixture);
    level.libraries.stages.pages[0].properties.自主度等级.select = {
      name: "需人工审批",
    };
    await expect(writeCatalog(level, root)).rejects.toThrow(
      /invalid field 自主度等级/,
    );
    expect(await readdir(root)).toEqual([]);
  });
});
