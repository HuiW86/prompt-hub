import { describe, expect, it } from "vitest";
import { parseCatalog, searchCatalog } from "./catalog";
describe("local catalog boundary", () => {
  const item = {
    id: "p1",
    kind: "prompts",
    title: "设计评审",
    phase: "检查",
    body: "交互验收",
  };
  it("preserves copy text and searches labels, summaries and phases", () => {
    const [row] = parseCatalog([item]);
    expect(row.body).toBe(item.body);
    for (const query of ["提示词", "交互", "检查", "设计"])
      expect(searchCatalog([row], query)).toEqual([row]);
    expect(searchCatalog([row], "无结果")).toEqual([]);
  });
  it("rejects duplicate identifiers across files and unknown object kinds", () => {
    expect(() => parseCatalog([item, { ...item, kind: "roles" }])).toThrow();
    expect(() => parseCatalog([{ ...item, kind: "constructor" }])).toThrow();
    expect(() => parseCatalog([null])).toThrow();
  });
});
