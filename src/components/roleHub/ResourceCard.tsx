import { useState } from "react";
import type { RoleHubResource, RoleHubRole } from "../../ipc/roleHub";
import { useRoleHubStore } from "../../stores/roleHubStore";
import { useToastStore } from "../../stores/toastStore";
import { useAppStore } from "../../stores/appStore";
import { toUserMessage } from "../../utils/errorMessage";
import { Button } from "../primitives";
import { copyValue } from "./HubWorkspace";
import s from "./roleHub.module.css";
export const resourceKinds = {
  link: "链接",
  command: "快捷指令",
  credential: "凭证引用",
  text: "文本",
};
export function ResourceCard({
  resource: r,
  roles,
}: {
  resource: RoleHubResource;
  roles?: RoleHubRole[];
}) {
  const [opening, setOpening] = useState(false);
  const open = async () => {
    if (opening) return;
    setOpening(true);
    try {
      await useRoleHubStore.getState().openResource(r.id);
      useToastStore.getState().show("已交给默认浏览器打开");
    } catch (err) {
      useToastStore.getState().showError(toUserMessage(err, "打开链接失败"));
    } finally {
      setOpening(false);
    }
  };
  const copyLabel = {
    link: "复制网址",
    command: "复制指令",
    credential: "复制引用名",
    text: "复制内容",
  }[r.kind];
  return (
    <article className={s.card}>
      <div className={s.row}>
        <h3>{r.name}</h3>
        <small>
          {[r.groupName, resourceKinds[r.kind]].filter(Boolean).join(" · ")}
        </small>
      </div>
      {r.description && <p>{r.description}</p>}
      <pre>{r.value}</pre>
      {r.permissionBoundary && <p>使用范围 · {r.permissionBoundary}</p>}
      <div className={s.actions}>
        {r.kind === "link" && (
          <Button
            disabled={opening}
            aria-label={`打开 ${r.name}`}
            onClick={() => void open()}
          >
            打开链接
          </Button>
        )}
        <Button
          aria-label={`${copyLabel} ${r.name}`}
          onClick={() =>
            void copyValue(r.value, () =>
              useRoleHubStore.getState().recordResourceUse(r.id),
            )
          }
        >
          {copyLabel}
        </Button>
        <small>{r.usageCount} 次使用</small>
      </div>
      {roles && (
        <div className={s.relations}>
          <small>关联角色</small>
          {roles.length ? (
            roles.map((role) => (
              <Button
                key={role.id}
                onClick={() => {
                  useRoleHubStore.getState().selectRole(role.id);
                  useAppStore.getState().setWorkspace("roles");
                }}
              >
                {role.name}
              </Button>
            ))
          ) : (
            <span>暂无</span>
          )}
        </div>
      )}
    </article>
  );
}
