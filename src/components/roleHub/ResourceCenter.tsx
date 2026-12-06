import { useState } from "react";
import { FolderOpen, SearchX } from "lucide-react";
import { useRoleHubStore } from "../../stores/roleHubStore";
import { Button, EmptyState } from "../primitives";
import { HubWorkspace } from "./HubWorkspace";
import { matches, resourceKinds } from "./catalogActions";
import { ResourceCard } from "./ResourceCard";
import s from "./roleHub.module.css";
type Kind = keyof typeof resourceKinds;
export function ResourceCenter() {
  const data = useRoleHubStore((state) => state.data);
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState("");
  const resources = data?.resources ?? [];
  const kinds = Object.entries(resourceKinds).filter(([k]) =>
    resources.some((r) => r.kind === k),
  );
  const active = kinds.some(([k]) => k === kind) ? kind : "";
  const activeLabel = active ? resourceKinds[active as Kind] : "全部资源";
  const trimmed = query.trim();
  // Resources matching the keyword across every kind; drives the rail counts
  // and the "matches in other kinds" recovery path.
  const queryMatches = trimmed
    ? resources.filter((r) =>
        matches(
          trimmed,
          r.name,
          r.value,
          r.description,
          r.groupName,
          resourceKinds[r.kind],
          r.permissionBoundary,
        ),
      )
    : resources;
  const found = active
    ? queryMatches.filter((r) => r.kind === active)
    : queryMatches;
  const filtered = Boolean(trimmed || active);
  const clearFilters = () => {
    setQuery("");
    setKind("");
  };
  const clearButton = <Button onClick={clearFilters}>清空筛选</Button>;
  return (
    <HubWorkspace title="资源中心" query={query} setQuery={setQuery}>
      <div className={s.layout}>
        <nav aria-label="资源类型" className={s.rail}>
          <h2>{trimmed ? "资源类型 · 搜索结果" : "资源类型"}</h2>
          {[["", "全部资源"], ...kinds].map(([k, label]) => (
            <button
              key={k}
              type="button"
              className={s.railCount}
              aria-current={k === active ? "true" : undefined}
              onClick={() => setKind(k)}
            >
              <span>{label}</span>{" "}
              <small>
                {k
                  ? queryMatches.filter((r) => r.kind === k).length
                  : queryMatches.length}
              </small>
            </button>
          ))}
        </nav>
        <main className={s.detail}>
          <div className={s.detailHeader}>
            <h2>
              {activeLabel}{" "}
              <small>
                {filtered && resources.length
                  ? `${found.length} / 目录共 ${resources.length} 条`
                  : `共 ${found.length} 条`}
              </small>
            </h2>
            {filtered && found.length > 0 && clearButton}
          </div>
          {found.map((resource) => (
            <ResourceCard
              key={resource.id}
              resource={resource}
              roles={data?.roles.filter((role) =>
                role.links.some(
                  (l) => l.kind === "resource" && l.targetId === resource.id,
                ),
              )}
            />
          ))}
          {!resources.length ? (
            <EmptyState
              framed
              icon={<FolderOpen size={20} />}
              title="这份目录里没有资源"
            >
              点右上角「更新目录…」，导入包含资源的目录 JSON。
            </EmptyState>
          ) : !found.length && active && queryMatches.length ? (
            <EmptyState
              framed
              icon={<SearchX size={20} />}
              title={`「${activeLabel}」里没有，其他类型有 ${queryMatches.length} 条`}
              action={
                <div className={s.actions}>
                  <Button intent="primary" onClick={() => setKind("")}>
                    在全部资源中查看（{queryMatches.length}）
                  </Button>
                  {clearButton}
                </div>
              }
            >
              点下方按钮保留搜索词查看，或直接切换左侧类型。
            </EmptyState>
          ) : !found.length ? (
            <EmptyState
              framed
              icon={<SearchX size={20} />}
              title="没有找到相关资源"
              action={clearButton}
            >
              全部类型里都没有结果，可换个关键词，或清空筛选查看全部。
            </EmptyState>
          ) : null}
        </main>
      </div>
    </HubWorkspace>
  );
}
