import { describe, expect, it } from "vitest";
import {
  cleanPrompts,
  filterPrompt,
  groupPrompts,
  hasSecret,
  jaccard,
  maskPersonalInfo,
  mergeCorpus,
  parseClaudeAiExport,
  parseClaudeCodeHistory,
  renderCandidates,
  trigrams,
  type PromptRecord,
  type RawPrompt,
} from "./harvest.ts";

const noon = (day: string) => Date.parse(`${day}T12:00:00`);

describe("parseClaudeCodeHistory", () => {
  const content = [
    JSON.stringify({
      display: "帮我把这个对话整理成纪要和需求文档",
      timestamp: noon("2026-12-01"),
      project: "/Users/me/work/prompt-hub",
    }),
    "not json",
    JSON.stringify({ display: "missing timestamp" }),
    JSON.stringify({
      display: "第二条",
      timestamp: noon("2026-12-02"),
      project: "/Users/me/work/other",
    }),
  ].join("\n");

  it("reads display, timestamp and the project folder name", () => {
    const { prompts, malformed } = parseClaudeCodeHistory(content);
    expect(malformed).toBe(2);
    expect(prompts).toHaveLength(2);
    expect(prompts[0]).toMatchObject({
      source: "claude-code",
      text: "帮我把这个对话整理成纪要和需求文档",
      project: "prompt-hub",
    });
  });

  it("skips entries at or before the last run", () => {
    const first = parseClaudeCodeHistory(content).prompts[0];
    const { prompts } = parseClaudeCodeHistory(content, first.at);
    expect(prompts.map((p) => p.text)).toEqual(["第二条"]);
  });
});

describe("parseClaudeAiExport", () => {
  it("keeps only text blocks of human messages", () => {
    const content = JSON.stringify([
      {
        uuid: "conv-1",
        created_at: "2026-12-01T08:00:00Z",
        chat_messages: [
          {
            sender: "human",
            created_at: "2026-12-01T08:00:00Z",
            content: [
              { type: "text", text: "请按出处审计检查这个方案" },
              { type: "tool_result", content: [] },
            ],
          },
          {
            sender: "assistant",
            created_at: "2026-12-01T08:00:05Z",
            content: [{ type: "text", text: "好的" }],
          },
          {
            sender: "human",
            created_at: "2026-12-01T08:01:00Z",
            content: [{ type: "tool_result", content: [] }],
          },
          {
            sender: "human",
            created_at: "2026-12-01T08:02:00Z",
            text: "legacy body ignored when content is an array",
            content: [],
          },
        ],
      },
      {
        uuid: "conv-2",
        created_at: "2026-12-02T08:00:00Z",
        chat_messages: [
          { sender: "human", text: "旧格式只有 text 字段的消息" },
        ],
      },
    ]);
    const { prompts, malformed } = parseClaudeAiExport(content);
    expect(malformed).toBe(0);
    expect(prompts.map((p) => p.text)).toEqual([
      "请按出处审计检查这个方案",
      "旧格式只有 text 字段的消息",
    ]);
    expect(prompts[0]).toMatchObject({
      source: "claude-ai",
      conversation: "conv-1",
    });
    expect(prompts[1].at).toBe("2026-12-02T08:00:00.000Z");
  });

  it("rejects a file that is not an array", () => {
    expect(() => parseClaudeAiExport("{}")).toThrow(/array/);
  });
});

describe("filterPrompt", () => {
  it("drops commands, confirmations, pastes and very long text", () => {
    expect(filterPrompt("/commit")).toEqual({ drop: "command" });
    expect(filterPrompt("!git status")).toEqual({ drop: "command" });
    expect(filterPrompt("开工")).toEqual({ drop: "too-short" });
    expect(
      filterPrompt("看下这个 [Pasted text #1 +40 lines] 哪里错了"),
    ).toEqual({
      drop: "pasted",
    });
    expect(filterPrompt("字".repeat(2001))).toEqual({ drop: "too-long" });
  });

  it("strips image placeholders and keeps the rest", () => {
    expect(filterPrompt("  [Image #1] 这个界面哪里不符合设计规范？ ")).toEqual({
      text: "这个界面哪里不符合设计规范？",
    });
  });
});

describe("redaction", () => {
  it("detects common secret formats", () => {
    expect(hasSecret("key is sk-ant-api03-abcdefghijklmnopqrstuvwx")).toBe(
      true,
    );
    expect(hasSecret("token: ghp_abcdefghijklmnopqrstuvwxyz0123456789")).toBe(
      true,
    );
    expect(hasSecret("密码：hunter2hunter2")).toBe(true);
    expect(hasSecret("帮我写一个读取 token 的函数")).toBe(false);
  });

  it("masks ID numbers, phone numbers and emails", () => {
    expect(
      maskPersonalInfo(
        "联系 13812345678 或 a.b@example.com，身份证 11010519491231002X",
      ),
    ).toBe("联系 【手机号】 或 【邮箱】，身份证 【身份证号】");
  });
});

function raw(text: string, day: string, project = "prompt-hub"): RawPrompt {
  return {
    source: "claude-code",
    text,
    at: new Date(noon(day)).toISOString(),
    project,
  };
}

describe("cleanPrompts and mergeCorpus", () => {
  it("counts each drop reason and honours scanner flags", () => {
    const { records, stats } = cleanPrompts(
      [
        raw("/clear", "2026-12-01"),
        raw("好的", "2026-12-01"),
        raw("export KEY=AKIAABCDEFGHIJKLMNOP 请检查", "2026-12-01"),
        raw("这句话被外部扫描器判定含有密钥", "2026-12-01"),
        raw("请把这段对话整理成纪要，手机 13812345678", "2026-12-01"),
      ],
      undefined,
      new Set([3]),
    );
    expect(stats).toMatchObject({
      kept: 1,
      command: 1,
      "too-short": 1,
      secret: 2,
    });
    expect(records[0].text).toBe("请把这段对话整理成纪要，手机 【手机号】");
    expect(records[0].day).toBe("2026-12-01");
  });

  it("merges by id so re-imports add nothing", () => {
    const { records } = cleanPrompts([
      raw("请检查这个方案的出处", "2026-12-01"),
    ]);
    const first = mergeCorpus([], records);
    const second = mergeCorpus(first.corpus, records);
    expect(first.added).toBe(1);
    expect(second.added).toBe(0);
    expect(second.corpus).toHaveLength(1);
  });
});

describe("grouping", () => {
  it("builds trigrams without word segmentation", () => {
    expect(trigrams("出处审计")).toEqual(new Set(["出处审", "处审计"]));
    expect(jaccard(trigrams("出处审计"), trigrams("出处审计"))).toBe(1);
  });

  function records(items: [string, string][]): PromptRecord[] {
    return cleanPrompts(items.map(([t, d]) => raw(t, d))).records;
  }

  it("groups near-duplicates and keeps only those seen on ≥2 days", () => {
    const corpus = records([
      ["把这个方案里每一项逐条标成有出处、经裁剪、自创三档", "2026-12-01"],
      ["把这个方案里每一项逐条标成有出处、经裁剪、自创三档。", "2026-12-03"],
      ["把这个文档里每一项逐条标成有出处、经裁剪、自创三档", "2026-12-05"],
      ["今天只问一次的无关问题，关于周末天气怎么样", "2026-12-02"],
      ["同一天重复两次的提示词不算反复在用的模式", "2026-12-04"],
      ["同一天重复两次的提示词不算反复在用的模式", "2026-12-04"],
    ]);
    const groups = groupPrompts(corpus);
    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({
      count: 3,
      days: 3,
      firstDay: "2026-12-01",
      lastDay: "2026-12-05",
      sources: ["claude-code"],
      projects: ["prompt-hub"],
    });
    expect(groups[0].samples).toHaveLength(3);
    expect(groups[0].samples[0]).toContain("文档");
  });

  it("renders a readable candidate list", () => {
    const corpus = records([
      ["请按四个问题复盘这次任务并标出处", "2026-12-01"],
      ["请按四个问题复盘这次任务并标出处", "2026-12-02"],
    ]);
    const md = renderCandidates(groupPrompts(corpus), {
      generatedAt: "2026-12-12T00:00:00Z",
      corpusSize: corpus.length,
    });
    expect(md).toContain("## 候选 1");
    expect(md).toContain("出现 2 次，跨 2 天（2026-12-01 至 2026-12-02）");
    expect(md).toContain("> 请按四个问题复盘这次任务并标出处");
  });
});
