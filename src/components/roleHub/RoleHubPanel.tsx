import { useMemo, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import type { RoleHubLink } from "../../ipc/roleHub";
import { useCopy } from "../../hooks/useCopy";
import { useRoleHubStore } from "../../stores/roleHubStore";
import { usePromptStore } from "../../stores/promptStore";
import { useSkillStore } from "../../stores/skillStore";
import { useSettingsStore } from "../../stores/settingsStore";
import { buildPanorama, itemsInReadingOrder } from "../../utils/panorama";
import { Button } from "../primitives";
import { HubWorkspace } from "./HubWorkspace";
import { matches, copyValue } from "./catalogActions";
import { ResourceCard } from "./ResourceCard";
import s from "./roleHub.module.css";

const headings = {
  capability: "核心能力",
  prompt: "提示词",
  skill: "技能",
  resource: "资源",
} as const;

function useLocalPrompts() {
  const inputs = usePromptStore(
    useShallow((state) => ({
      scenes: state.scenes,
      macros: state.macros,
      modifiers: state.modifiers,
      alignments: state.alignmentPhrasesByPhase,
      compositions: state.compositionsByPhase,
      alignmentAxisValuesById: state.alignmentAxisValuesById,
    })),
  );
  return useMemo(() => {
    const model = buildPanorama({
      ...inputs,
      phrases: inputs.scenes.flatMap((sc) => sc.phrases),
      alignmentPhrases: Object.values(inputs.alignments).flat(),
      compositions: Object.values(inputs.compositions).flat(),
      placements: [],
      now: new Date(),
    });
    return new Map(
      itemsInReadingOrder(model).map((item) => [
        `${item.kind}:${item.id}`,
        item,
      ]),
    );
  }, [inputs]);
}

export function RoleHubPanel() {
  const { data, selectedRoleId, selectRole } = useRoleHubStore();
  const local = useLocalPrompts();
  const copy = useCopy();
  const [query, setQuery] = useState("");
  const [groupId, setGroupId] = useState<string | null>(null);
  const skills = new Map(data?.skills.map((x) => [x.id, x]));
  const resources = new Map(data?.resources.map((x) => [x.id, x]));
  const capabilities = new Map(data?.capabilities.map((x) => [x.id, x]));
  function matchLink(l: RoleHubLink) {
    if (matches(query, l.name)) return true;
    switch (l.kind) {
      case "prompt": {
        const p = local.get(`${l.localKind}:${l.localId}`);
        return matches(query, p?.name, p?.content);
      }
      case "skill": {
        const skill = skills.get(l.targetId);
        return matches(query, skill?.name, skill?.purpose, skill?.invocation);
      }
      case "resource": {
        const r = resources.get(l.targetId);
        return matches(query, r?.name, r?.description, r?.value);
      }
      case "capability": {
        const c = capabilities.get(l.targetId);
        return matches(query, c?.name, c?.description);
      }
    }
  }
  const roles =
    data?.roles.filter(
      (r) => matches(query, r.name, r.description) || r.links.some(matchLink),
    ) ?? [];
  function matchCommon(
    item: NonNullable<typeof data>["orgCommons"][number]["items"][number],
  ) {
    const prompt = item.localKind
      ? local.get(`${item.localKind}:${item.localId}`)
      : null;
    return matches(
      query,
      item.name,
      prompt?.name,
      item.localKind ? prompt?.content : item.content,
    );
  }
  const groups =
    data?.orgCommons.filter(
      (g) => matches(query, g.name) || g.items.some(matchCommon),
    ) ?? [];
  const preferredGroup = groups.find((g) => g.id === groupId);
  const role = preferredGroup
    ? undefined
    : (roles.find((r) => r.id === selectedRoleId) ?? roles[0]);
  const group = preferredGroup ?? (!role ? groups[0] : undefined);
  function renderLink(link: RoleHubLink) {
    if (link.kind === "resource") {
      const resource = resources.get(link.targetId);
      return resource ? <ResourceCard resource={resource} /> : null;
    }
    if (link.kind === "capability") {
      const c = capabilities.get(link.targetId);
      return c ? (
        <article className={s.card}>
          <h3>{c.name}</h3>
          {c.description && <p>{c.description}</p>}
        </article>
      ) : null;
    }
    if (link.kind === "skill") {
      const skill = skills.get(link.targetId);
      if (!skill) return null;
      return (
        <article className={s.card}>
          <h3>{skill.name}</h3>
          {skill.purpose && <p>{skill.purpose}</p>}
          {skill.status === "installed" ? (
            <Button
              aria-label={`复制调用句 ${skill.name}`}
              onClick={() =>
                void copyValue(skill.invocation.trim() || skill.name, () =>
                  useSkillStore
                    .getState()
                    .recordUse(
                      skill.id,
                      useSettingsStore.getState().interactionMode ===
                        "organize",
                    ),
                )
              }
            >
              复制调用句
            </Button>
          ) : (
            <small>{skill.status === "candidate" ? "待过滤" : "已退役"}</small>
          )}
        </article>
      );
    }
    return renderPrompt(link);
  }

  function renderPrompt(
    reference: Pick<RoleHubLink, "name" | "localKind" | "localId"> & {
      key?: string;
    },
  ) {
    const prompt = local.get(`${reference.localKind}:${reference.localId}`);
    return (
      <article className={s.card} key={reference.key}>
        <h3>{prompt?.name ?? reference.name}</h3>
        {prompt ? (
          <>
            <p>{prompt.content}</p>
            <Button
              aria-label={`复制提示词 ${prompt.name}`}
              onClick={() =>
                void copy(
                  prompt.content,
                  {
                    ...prompt.usage,
                    source:
                      prompt.usage.source === "live_cue"
                        ? "live_cue"
                        : "role_hub",
                  },
                  prompt.id,
                )
              }
            >
              复制提示词
            </Button>
          </>
        ) : (
          <small title="请在来源目录核对本地 ID，并确认本机资产仍然存在。">
            本机没有这条
          </small>
        )}
      </article>
    );
  }
  const links =
    role?.links.filter(
      (l) => matches(query, role.name, role.description) || matchLink(l),
    ) ?? [];
  return (
    <HubWorkspace title="角色工作台" query={query} setQuery={setQuery}>
      <div className={s.layout}>
        <aside className={s.rail}>
          {groups.length > 0 && (
            <nav aria-label="组织公共" className={s.commons}>
              <h2>组织公共</h2>
              {groups.map((g) => (
                <button
                  key={g.id}
                  aria-current={g.id === group?.id ? "true" : undefined}
                  onClick={() => setGroupId(g.id)}
                >
                  {g.name}
                </button>
              ))}
            </nav>
          )}
          <nav aria-label="角色" className={s.roles}>
            <h2>角色</h2>
            {roles.map((r) => (
              <button
                key={r.id}
                aria-current={r.id === role?.id ? "true" : undefined}
                onClick={() => {
                  setGroupId(null);
                  selectRole(r.id);
                }}
              >
                {r.name}
              </button>
            ))}
          </nav>
        </aside>
        <main className={s.detail}>
          {group && (
            <>
              <h2>{group.name}</h2>
              {group.items
                .filter((i) => matches(query, group.name) || matchCommon(i))
                .map((i) =>
                  i.localKind ? (
                    renderPrompt({ ...i, key: i.id })
                  ) : (
                    <article className={s.card} key={i.id}>
                      <h3>{i.name}</h3>
                      <p>{i.content}</p>
                      <Button
                        aria-label={`复制 ${i.name}`}
                        onClick={() => void copyValue(i.content)}
                      >
                        复制
                      </Button>
                    </article>
                  ),
                )}
              {!group.items.length && <p>此分组还没有公共条目</p>}
            </>
          )}
          {role && (
            <>
              <h2>{role.name}</h2>
              {role.description && <p>{role.description}</p>}
              {(Object.keys(headings) as (keyof typeof headings)[]).map(
                (kind) => {
                  const rows = links.filter((l) => l.kind === kind);
                  return (
                    rows.length > 0 && (
                      <section aria-label={headings[kind]} key={kind}>
                        <h2>
                          {headings[kind]} <small>{rows.length}</small>
                        </h2>
                        {rows.map((l, index) => (
                          <div key={`${kind}:${l.targetId}:${index}`}>
                            {renderLink(l)}
                          </div>
                        ))}
                      </section>
                    )
                  );
                },
              )}
              {!links.length && <p>此角色还没有关联条目</p>}
            </>
          )}
          {!group && !role && (
            <p>
              {query
                ? "没有匹配的角色或公共条目"
                : "索引中还没有角色或组织公共条目"}
            </p>
          )}
        </main>
      </div>
    </HubWorkspace>
  );
}
