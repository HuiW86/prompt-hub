import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { writeCatalog } from "./generate";
import { buildOrgPlugins, loadOrgCatalog } from "../org-plugins/generate";
import { parseCatalog, searchCatalog } from "../../src/org/catalog";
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

  describe("ADR-044 skill registration", () => {
    const SKILL = "8e4b3f6d44444d5e9f6a000000000001";
    const RESOURCE = "9f5c4a7e55554e6f8a7b000000000001";
    const PROMPT = "c18dde0846e149479d8ae42ac3512774";
    const LEGACY = "0123456789abcdef0123456789abcdef";
    type Snapshot = {
      libraries: Record<
        string,
        {
          id: string;
          properties: Record<string, unknown>;
          pages: { id: string; properties: Record<string, unknown> }[];
        }
      >;
    };
    const textValue = (value: string) => ({
      type: "rich_text",
      rich_text: value ? [{ plain_text: value }] : [],
    });
    const selectValue = (value: string | null) => ({
      type: "select",
      select: value ? { name: value } : null,
    });
    const relationValue = (ids: string[]) => ({
      type: "relation",
      has_more: false,
      relation: ids.map((id) => ({ id })),
    });
    /** The fixture with SkillMeta columns on skills and 启用状态 on prompts and resources. */
    const registered = (
      values: Record<string, string> = {},
      sources: string[] = [],
      deps: string[] = [],
    ) => {
      const snapshot = structuredClone(fixture) as unknown as Snapshot;
      const skills = snapshot.libraries.skills;
      for (const name of [
        "正本",
        "别名",
        "调用句",
        "依赖",
        "验证版本",
        "证据链接",
        "旧 ID",
      ])
        skills.properties[name] = { type: "rich_text", rich_text: {} };
      for (const name of ["层级", "来源", "启用状态"])
        skills.properties[name] = { type: "select", select: {} };
      skills.properties.来源提示词 = {
        type: "relation",
        relation: { data_source_id: snapshot.libraries.prompts.id },
      };
      skills.properties.依赖资源 = {
        type: "relation",
        relation: { data_source_id: snapshot.libraries.resources.id },
      };
      const page = skills.pages[0].properties;
      const meta: Record<string, string> = {
        层级: "高阶核心",
        来源: "自建",
        正本: "github.com/HuiW86/skills/adr",
        别名: "ADR\n 写 ADR \n\nADR",
        调用句: "/adr 记录这个决定",
        依赖: "无",
        验证版本: "V0.1",
        证据链接: "https://example.invalid/evidence",
        "旧 ID": "",
        启用状态: "已启用",
        ...values,
      };
      for (const [name, value] of Object.entries(meta))
        page[name] = ["层级", "来源", "启用状态"].includes(name)
          ? selectValue(value || null)
          : textValue(value);
      page.来源提示词 = relationValue(sources);
      page.依赖资源 = relationValue(deps);
      for (const library of ["prompts", "resources"]) {
        snapshot.libraries[library].properties.启用状态 = {
          type: "select",
          select: {},
        };
        for (const row of snapshot.libraries[library].pages)
          row.properties.启用状态 = selectValue(null);
      }
      return snapshot;
    };
    const generated = async (snapshot: unknown) => {
      const dir = await mkdtemp(join(root, "run-"));
      const message = join(dir, "message.txt");
      await writeCatalog(snapshot, dir, message);
      const files = await Promise.all(
        [
          "roles",
          "prompts",
          "stages",
          "gates",
          "deliverables",
          "flows",
          "skills",
          "resources",
        ].map((library) => read(library, dir)),
      );
      const rows = files.flatMap((file) =>
        file.rows.map((row: object) => ({ ...row, kind: file.library })),
      );
      return {
        dir,
        rows,
        skills: files[6].rows as {
          id: string;
          properties: Record<string, unknown>;
        }[],
        message: await readFile(message, "utf8"),
      };
    };

    it("carries SkillMeta v1 into skills.json and Entry.skill, and regenerates identical bytes", async () => {
      const snapshot = registered({}, [PROMPT], [RESOURCE]);
      const first = await generated(snapshot);
      const second = await generated(snapshot);
      expect(await bytes(second.dir)).toEqual(await bytes(first.dir));
      const entry = parseCatalog(first.rows).find((row) => row.id === SKILL);
      expect(entry?.skill).toEqual({
        id: SKILL,
        version: "V0.1",
        status: "可用",
        enablement: "已启用",
        tier: "高阶核心",
        origin: "自建",
        canonical: "github.com/HuiW86/skills/adr",
        aliases: ["ADR", "写 ADR"],
        invocation: "/adr 记录这个决定",
        dependencyIds: [RESOURCE],
        dependencies: ["无"],
        verifiedVersion: "V0.1",
        evidence: ["https://example.invalid/evidence"],
      });
      expect(entry?.body).toBe("给待定的技术选择，产出 ADR。");
      // An alias finds the registration first.
      expect(searchCatalog(parseCatalog(first.rows), "写 ADR")[0].id).toBe(
        SKILL,
      );
      const plugins = buildOrgPlugins(
        await loadOrgCatalog(join(first.dir, "catalog")),
      );
      expect(plugins.withheld).toEqual([]);
    });

    it("shows only the approved summary of a 待过滤 or legacy skill", async () => {
      const { rows } = await generated(registered({ 启用状态: "待过滤" }));
      const entry = parseCatalog(rows).find((row) => row.id === SKILL);
      expect(entry?.skill).toEqual({
        id: SKILL,
        version: "V0.1",
        status: "可用",
        enablement: "待过滤",
        tier: "高阶核心",
        origin: "自建",
        aliases: ["ADR", "写 ADR"],
      });
      expect(entry?.body).toBe("");
      expect(entry?.summary).toBe("V0.1 · 可用");
      const [legacy] = parseCatalog([
        {
          id: "old",
          kind: "skills",
          title: "旧技能",
          body: "/old 调用",
          summary: "V1 · 可用",
        },
      ]);
      expect(legacy).toMatchObject({
        body: "",
        summary: "V1 · 可用",
        skill: { id: "old" },
      });
    });

    it.each([
      ["the skill is withdrawn", () => registered({ 启用状态: "暂不启用" })],
      [
        "its 来源提示词 is withdrawn",
        () => {
          const snapshot = registered({}, [PROMPT]);
          const prompt = snapshot.libraries.prompts.pages.find(
            (page) => page.id.replace(/-/g, "") === PROMPT,
          )!;
          prompt.properties.启用状态 = selectValue("暂不启用");
          return snapshot;
        },
      ],
      [
        "its 依赖资源 is withdrawn",
        () => {
          const snapshot = registered({}, [], [RESOURCE]);
          snapshot.libraries.resources.pages[0].properties.启用状态 =
            selectValue("已撤回");
          return snapshot;
        },
      ],
    ])(
      "does not output a skill when %s, and says so in the change log",
      async (_, make) => {
        const snapshot = make();
        // The first sync of the full catalog, then the one that withdraws:
        // a withdrawal is not a missing row, so even 1 of 1 goes through.
        const root2 = await mkdtemp(join(root, "seq-"));
        await writeCatalog(registered({}, [PROMPT], [RESOURCE]), root2);
        const message = join(root2, "message.txt");
        await expect(
          writeCatalog(snapshot, root2, message),
        ).resolves.toBeUndefined();
        expect(
          (await read("skills", root2)).rows.map(
            (row: { id: string }) => row.id,
          ),
        ).not.toContain(SKILL);
        expect(await readFile(message, "utf8")).toMatch(
          new RegExp(
            `- skills: .* \\(${SKILL}\\), (withdrawn|cites a withdrawn page)`,
          ),
        );
        const { skills, rows, message: log } = await generated(snapshot);
        expect(skills.map((row) => row.id)).not.toContain(SKILL);
        expect(parseCatalog(rows).some((row) => row.id === SKILL)).toBe(false);
        expect(log).toMatch(/not output/);
      },
    );

    describe("deletion limit counts withdrawals apart from missing rows", () => {
      const skillId = (n: number) =>
        `8e4b3f6d44444d5e9f6a${String(n).padStart(12, "0")}`;
      /** `registered(...)` with `count` skills: the fixture skill and copies. */
      const many = (count: number, sources: string[] = []) => {
        const snapshot = registered({}, sources);
        const pages = snapshot.libraries.skills.pages;
        for (let n = 2; n <= count; n++) {
          const copy = structuredClone(pages[0]);
          copy.id = skillId(n);
          copy.properties.名称 = {
            type: "title",
            title: [{ plain_text: `技能 ${n}` }],
          };
          pages.push(copy);
        }
        return snapshot;
      };
      const page = (snapshot: Snapshot, library: string, id: string) =>
        snapshot.libraries[library].pages.find(
          (row) => row.id.replace(/-/g, "") === id,
        )!;
      const withdraw = (snapshot: Snapshot, library: string, id: string) => {
        page(snapshot, library, id).properties.启用状态 =
          selectValue("暂不启用");
        return snapshot;
      };
      const drop = (snapshot: Snapshot, library: string, id: string) => {
        const pages = snapshot.libraries[library].pages;
        pages.splice(pages.indexOf(page(snapshot, library, id)), 1);
        return snapshot;
      };
      const seeded = async (snapshot: unknown) => {
        const dir = await mkdtemp(join(root, "seq-"));
        await writeCatalog(snapshot, dir);
        return dir;
      };
      const skillIds = async (dir: string) =>
        (await read("skills", dir)).rows.map((row: { id: string }) => row.id);
      /** Fails, and leaves the previous catalog byte for byte with no log or staging. */
      const refused = async (dir: string, snapshot: unknown, error: RegExp) => {
        const before = await bytes(dir);
        const message = join(dir, "message.txt");
        await expect(writeCatalog(snapshot, dir, message)).rejects.toThrow(
          error,
        );
        expect(await bytes(dir)).toEqual(before);
        expect(await readdir(dir)).toEqual(["catalog"]);
      };

      it("lets 1 of 3 withdrawn skills leave and keeps the other two", async () => {
        const dir = await seeded(many(3));
        const message = join(dir, "message.txt");
        await writeCatalog(
          withdraw(many(3), "skills", skillId(2)),
          dir,
          message,
        );
        expect(await skillIds(dir)).toEqual([SKILL, skillId(3)]);
        expect(await readFile(message, "utf8")).toContain(
          `- skills: 技能 2 (${skillId(2)}), withdrawn`,
        );
      });

      it("lets a withdrawn prompt and the skills citing it leave, direct and indirect", async () => {
        const dir = await seeded(many(3, [PROMPT]));
        const message = join(dir, "message.txt");
        await writeCatalog(
          withdraw(many(3, [PROMPT]), "prompts", PROMPT),
          dir,
          message,
        );
        expect(await skillIds(dir)).toEqual([]);
        const log = await readFile(message, "utf8");
        expect(log).toContain(`(${PROMPT}), withdrawn`);
        for (const id of [SKILL, skillId(2), skillId(3)])
          expect(log).toContain(`(${id}), cites a withdrawn page`);
      });

      it("still limits missing rows beside a withdrawal, over the old rows that remain", async () => {
        // 1 withdrawn + 1 missing of 3: the missing one is 1 of the 2 left.
        let dir = await seeded(many(3));
        await refused(
          dir,
          drop(withdraw(many(3), "skills", skillId(2)), "skills", skillId(3)),
          /skills: deletion limit exceeded \(1\/2 rows missing .*; 1 withdrawn not counted\)/,
        );
        // 5 withdrawn + 2 missing of 10: 20% of all rows, but 40% of the 5 left.
        const mixed = (missing: number) => {
          const snapshot = many(10);
          for (let n = 2; n <= 6; n++) withdraw(snapshot, "skills", skillId(n));
          for (let n = 7; n < 7 + missing; n++)
            drop(snapshot, "skills", skillId(n));
          return snapshot;
        };
        dir = await seeded(many(10));
        await refused(dir, mixed(2), /\(2\/5 rows missing/);
        await writeCatalog(mixed(1), dir);
        expect(await skillIds(dir)).toHaveLength(4);
      });

      it("counts a missing dependency as missing, not withdrawn", async () => {
        const dir = await seeded(registered({}, [], [RESOURCE]));
        // The page is gone while the skill still cites it: refused outright.
        await refused(
          dir,
          drop(registered({}, [], [RESOURCE]), "resources", RESOURCE),
          /unresolved 依赖资源 relation/,
        );
        // The page and the relation are gone: the resource is a missing row.
        await refused(
          dir,
          drop(registered(), "resources", RESOURCE),
          /resources: deletion limit exceeded \(1\/1 rows missing/,
        );
      });

      it("does not count a skill whose relation to a withdrawn page is new", async () => {
        const dir = await seeded(registered());
        await refused(
          dir,
          withdraw(registered({}, [PROMPT]), "prompts", PROMPT),
          /skills: deletion limit exceeded \(1\/1 rows missing/,
        );
        // The old relation's page is withdrawn too, but the skill now cites
        // another one instead: the relation changed, so nothing is proven.
        const OTHER = "31856ffea15941ac8acc9b885bd7af1a";
        const moved = await seeded(registered({}, [PROMPT]));
        const swapped = withdraw(
          withdraw(registered({}, [OTHER]), "prompts", PROMPT),
          "prompts",
          OTHER,
        );
        await refused(
          moved,
          swapped,
          /skills: deletion limit exceeded \(1\/1 rows missing/,
        );
      });

      it("does not take a withdrawn page of another ID or another library as evidence", async () => {
        const dir = await seeded(registered());
        // Same name, new ID: the old row is simply missing.
        const renamed = registered({ 启用状态: "暂不启用" });
        renamed.libraries.skills.pages[0].id = skillId(9);
        await refused(
          dir,
          renamed,
          /skills: deletion limit exceeded \(1\/1 rows missing/,
        );
        // The prompt's ID reappears as a withdrawn resource page.
        const moved = drop(registered(), "prompts", PROMPT);
        const forged = structuredClone(moved.libraries.resources.pages[0]);
        forged.id = PROMPT;
        forged.properties.启用状态 = selectValue("已撤回");
        moved.libraries.resources.pages.push(forged);
        await refused(
          dir,
          moved,
          /prompts: deletion limit exceeded \(1\/2 rows missing/,
        );
      });

      describe("--withdrawal-plan (#106)", () => {
        const OTHER = "31856ffea15941ac8acc9b885bd7af1a";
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
        const files = async (dir: string) =>
          Object.fromEntries(
            await Promise.all(
              libraries.map(async (library) => [
                library,
                await read(library, dir),
              ]),
            ),
          );
        const planPath = () =>
          join(root, `plan-${Math.random().toString(36).slice(2)}.json`);
        /** Every file under catalog/, by name: also works when one is gone. */
        const contents = async (dir: string) => {
          const names = (await readdir(join(dir, "catalog"))).sort();
          return Promise.all(
            names.map(async (name) => [
              name,
              await readFile(join(dir, "catalog", name), "utf8"),
            ]),
          );
        };
        /** Like `refused`, and no plan is left at the plan path. */
        const refusedWithPlan = async (
          dir: string,
          snapshot: unknown,
          error: RegExp,
        ) => {
          const plan = planPath();
          const before = await contents(dir);
          await expect(
            writeCatalog(snapshot, dir, join(dir, "message.txt"), plan),
          ).rejects.toThrow(error);
          expect(await contents(dir)).toEqual(before);
          expect(await readdir(dir)).toEqual(["catalog"]);
          await expect(readFile(plan)).rejects.toThrow(/ENOENT/);
          expect(await partials()).toEqual([]);
        };
        /** Temporary plan files left beside the plans. */
        const partials = async () =>
          (await readdir(root)).filter((name) => name.endsWith(".partial"));

        it("writes a normal plan when the sync goes through", async () => {
          const dir = await seeded(many(3));
          const plan = planPath();
          await writeCatalog(
            withdraw(many(3), "skills", skillId(2)),
            dir,
            undefined,
            plan,
          );
          expect(JSON.parse(await readFile(plan, "utf8"))).toEqual({
            schemaVersion: 1,
            mode: "normal",
            generation: (await read("skills", dir)).generation,
          });
        });

        it("publishes only the withdrawals from the previous catalog when rows also go missing", async () => {
          const dir = await seeded(many(3, [PROMPT]));
          const old = await files(dir);
          const snapshot = drop(
            withdraw(many(4, [PROMPT]), "skills", skillId(2)),
            "skills",
            skillId(3),
          );
          // Skills that cite a prompt still in use stay.
          // An edit and a new row in the same snapshot are not taken either.
          snapshot.libraries.skills.pages[0].properties.用途 =
            textValue("改过");
          snapshot.libraries.prompts.pages[0].properties.什么时候用 =
            textValue("改过");
          const plan = planPath();
          const message = join(root, "withdraw-message.txt");
          await writeCatalog(snapshot, dir, message, plan);
          const now = await files(dir);
          const generation = now.skills.generation;
          expect(JSON.parse(await readFile(plan, "utf8"))).toEqual({
            schemaVersion: 1,
            mode: "withdrawal-only",
            previousGeneration: old.skills.generation,
            generation,
          });
          expect(generation).not.toBe(old.skills.generation);
          for (const library of libraries) {
            expect(now[library].generation).toBe(generation);
            expect(now[library].rows).toEqual(
              library === "skills"
                ? old.skills.rows.filter(
                    (row: { id: string }) => row.id !== skillId(2),
                  )
                : old[library].rows,
            );
          }
          const log = await readFile(message, "utf8");
          expect(log).toMatch(/^chore\(catalog\): withdraw only\n/);
          expect(log).toContain(`- skills: 技能 2 (${skillId(2)}), withdrawn`);
          expect(log).toContain(
            "! normal sync refused: skills: deletion limit",
          );
          expect(await readdir(dir)).toEqual(["catalog"]);
        });

        it("takes a withdrawn prompt and the skills its previous relations tie to it", async () => {
          const dir = await seeded(many(3, [PROMPT]));
          const old = await files(dir);
          const snapshot = drop(
            withdraw(many(3, [PROMPT]), "prompts", PROMPT),
            "prompts",
            OTHER,
          );
          const plan = planPath();
          await writeCatalog(snapshot, dir, undefined, plan);
          expect(JSON.parse(await readFile(plan, "utf8")).mode).toBe(
            "withdrawal-only",
          );
          const now = await files(dir);
          // The missing prompt stays as signed; the withdrawn one and its skills leave.
          expect(now.prompts.rows).toEqual(
            old.prompts.rows.filter((row: { id: string }) => row.id !== PROMPT),
          );
          expect(now.skills.rows).toEqual([]);
        });

        it("still refuses missing rows with no withdrawal, and leaves no plan", async () => {
          const dir = await seeded(many(3));
          await refusedWithPlan(
            dir,
            drop(many(3), "skills", skillId(3)),
            /skills: deletion limit exceeded \(1\/3 rows missing/,
          );
          // A withdrawn page with no row in the previous catalog removes nothing.
          const fresh = drop(many(3), "skills", skillId(3));
          const added = structuredClone(fresh.libraries.skills.pages[0]);
          added.id = skillId(8);
          added.properties.启用状态 = selectValue("暂不启用");
          fresh.libraries.skills.pages.push(added);
          await refusedWithPlan(dir, fresh, /deletion limit exceeded/);
        });

        it("refuses a previous catalog that is not one intact generation", async () => {
          const mixed = drop(
            withdraw(many(3), "skills", skillId(2)),
            "skills",
            skillId(3),
          );
          const tampered = await seeded(many(3));
          const path = join(tampered, "catalog", "roles.json");
          await writeFile(
            path,
            (await readFile(path, "utf8")).replace("架构师", "架构师X"),
          );
          await refusedWithPlan(tampered, mixed, /not one intact generation/);
          const partial = await seeded(many(3));
          await rm(join(partial, "catalog", "flows.json"));
          await refusedWithPlan(partial, mixed, /flows is not a complete/);
        });

        it("refuses a plan path inside the org repo before writing anything", async () => {
          const dir = await seeded(many(3));
          const before = await bytes(dir);
          await expect(
            writeCatalog(many(3), dir, undefined, join(dir, "plan.json")),
          ).rejects.toThrow(/outside the org repo/);
          await expect(
            writeCatalog(many(3), dir, undefined, dir),
          ).rejects.toThrow(/outside the org repo/);
          expect(await bytes(dir)).toEqual(before);
          expect(await readdir(dir)).toEqual(["catalog"]);
        });

        it("refuses paths that only look outside the repo, or reach it through a symlink", async () => {
          const dir = await seeded(many(3));
          const before = await bytes(dir);
          const alias = join(root, "alias");
          await symlink(dir, alias);
          const catalogAlias = join(root, "catalog-alias");
          await symlink(join(dir, "catalog"), catalogAlias);
          for (const plan of [
            join(dir, "..notes"),
            join(alias, "plan.json"),
            join(catalogAlias, "plan.json"),
          ])
            await expect(
              writeCatalog(many(3), dir, undefined, plan),
            ).rejects.toThrow(/outside the org repo/);
          // The repo itself reached through the alias.
          await expect(
            writeCatalog(many(3), alias, undefined, join(dir, "p.json")),
          ).rejects.toThrow(/outside the org repo/);
          expect(await bytes(dir)).toEqual(before);
          expect(await readdir(dir)).toEqual(["catalog"]);
        });

        it("never removes or replaces a file at or beside the plan path", async () => {
          const dir = await seeded(many(3));
          const before = await bytes(dir);
          // An existing plan, file or dangling symlink, is refused and kept.
          const kept = planPath();
          await writeFile(kept, "keep");
          const dangling = planPath();
          await symlink(join(root, "nowhere"), dangling);
          for (const plan of [kept, dangling])
            await expect(
              writeCatalog(many(3), dir, undefined, plan),
            ).rejects.toThrow(/must name a new file/);
          expect(await readFile(kept, "utf8")).toBe("keep");
          expect(await bytes(dir)).toEqual(before);
          // A file named like a fixed temporary path is left alone.
          const plan = planPath();
          await writeFile(`${plan}.partial`, "mine");
          await writeCatalog(many(3), dir, undefined, plan);
          expect(await readFile(`${plan}.partial`, "utf8")).toBe("mine");
          expect(JSON.parse(await readFile(plan, "utf8")).mode).toBe("normal");
          expect(await partials()).toEqual([`${basename(plan)}.partial`]);
        });
      });
    });

    it("drops a 依赖 line that repeats a 依赖资源 and lists it", async () => {
      const { skills, message } = await generated(
        registered({ 依赖: "Notion MCP\n本机 git" }, [], [RESOURCE]),
      );
      expect(skills[0].properties.依赖).toBe("本机 git");
      expect(message).toContain('依赖 line "Notion MCP" duplicates 依赖资源');
    });

    it("keeps legacy IDs in history but refuses bad, shared or current-page legacy IDs", async () => {
      const { skills } = await generated(
        registered({
          "旧 ID": `${LEGACY.slice(0, 8)}-${LEGACY.slice(8).toUpperCase()}`,
        }),
      );
      expect(skills[0].properties["旧 ID"]).toBeDefined();
      const ok = await generated(registered({ "旧 ID": LEGACY }));
      expect(
        parseCatalog(ok.rows).find((row) => row.id === SKILL)?.skill?.legacyIds,
      ).toEqual([LEGACY]);
      await expect(
        writeCatalog(registered({ "旧 ID": "EDL" }), join(root, "bad")),
      ).rejects.toThrow(/invalid field 旧 ID/);
      await expect(
        writeCatalog(registered({ "旧 ID": PROMPT }), join(root, "cur")),
      ).rejects.toThrow(/current page ID/);
      const shared = registered({ "旧 ID": LEGACY });
      const second = structuredClone(shared.libraries.skills.pages[0]);
      second.id = "8e4b3f6d-4444-4d5e-9f6a-000000000002";
      shared.libraries.skills.pages.push(
        second as (typeof shared.libraries.skills.pages)[number],
      );
      await expect(writeCatalog(shared, join(root, "shared"))).rejects.toThrow(
        /also on skills/,
      );
    });

    it("reads old snapshots without the new columns and lets nothing through", async () => {
      const { rows } = await generated(fixture);
      const entry = parseCatalog(rows).find((row) => row.id === SKILL);
      expect(entry?.skill).toEqual({
        id: SKILL,
        version: "V0.1",
        status: "可用",
      });
      const plugins = buildOrgPlugins(
        await loadOrgCatalog(join(root, (await readdir(root))[0], "catalog")),
      );
      expect(plugins.withheld[0].reasons).toContain("not-enabled");
    });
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
