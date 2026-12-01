import { useState } from "react";
import { useRoleHubStore } from "../../stores/roleHubStore";
import { HubWorkspace } from "./HubWorkspace";
import { matches, resourceKinds } from "./catalogActions";
import { ResourceCard } from "./ResourceCard";
import s from "./roleHub.module.css";
export function ResourceCenter() {
  const data = useRoleHubStore((state) => state.data);
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState("");
  const resources = data?.resources ?? [];
  const kinds = Object.entries(resourceKinds).filter(([k]) =>
    resources.some((r) => r.kind === k),
  );
  const active = kinds.some(([k]) => k === kind) ? kind : "";
  const found = resources.filter(
    (r) =>
      (!active || r.kind === active) &&
      matches(
        query,
        r.name,
        r.value,
        r.description,
        r.groupName,
        resourceKinds[r.kind],
        r.permissionBoundary,
      ),
  );
  return (
    <HubWorkspace title="资源中心" query={query} setQuery={setQuery}>
      <div className={s.layout}>
        <nav aria-label="资源类型" className={s.rail}>
          <h2>资源类型</h2>
          {[["", "全部资源"], ...kinds].map(([k, label]) => (
            <button
              key={k}
              aria-current={k === active ? "true" : undefined}
              onClick={() => setKind(k)}
            >
              {label}
            </button>
          ))}
        </nav>
        <main className={s.detail}>
          <h2>
            {active
              ? resourceKinds[active as keyof typeof resourceKinds]
              : "全部资源"}{" "}
            <small>{found.length}</small>
          </h2>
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
          {!found.length && (
            <p>{query ? "没有匹配的资源" : "索引中还没有资源"}</p>
          )}
        </main>
      </div>
    </HubWorkspace>
  );
}
