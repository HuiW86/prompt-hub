import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { writeCatalog } from "./generate";
import fixture from "./fixtures/snapshot.json";

describe("Notion catalog generator", () => {
  let root: string;
  const bytes = (path: string) =>
    Promise.all(
      ["roles", "prompts"].map((library) =>
        readFile(join(path, "catalog", `${library}.json`)),
      ),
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
});
