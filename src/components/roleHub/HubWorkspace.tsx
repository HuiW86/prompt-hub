import { useEffect, useRef, useState, type ReactNode } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { FileUp, Search, X } from "lucide-react";
import { useRoleHubStore } from "../../stores/roleHubStore";
import { useToastStore } from "../../stores/toastStore";
import { useAppStore } from "../../stores/appStore";
import {
  hasOpenDialog,
  isComposingKey,
  isPrimaryModifier,
  primaryModifierLabel,
} from "../../utils/platform";
import { toUserMessage } from "../../utils/errorMessage";
import { Button, IconButton } from "../primitives";
import s from "./roleHub.module.css";

export function HubWorkspace({
  title,
  query,
  setQuery,
  children,
}: {
  title: "角色工作台" | "资源中心";
  query: string;
  setQuery: (query: string) => void;
  children: ReactNode;
}) {
  const { data, load, importIndex, loading, importing, error } =
    useRoleHubStore();
  const search = useRef<HTMLInputElement>(null);
  const lock = useRef(false);
  const [picking, setPicking] = useState(false);
  useEffect(() => {
    void load().catch(() => {});
  }, [load]);
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (e.defaultPrevented || isComposingKey(e) || hasOpenDialog()) return;
      if (
        isPrimaryModifier(e) &&
        !e.shiftKey &&
        !e.altKey &&
        e.key.toLowerCase() === "k" &&
        search.current
      ) {
        e.preventDefault();
        search.current.focus();
        search.current.select();
      } else if (e.key === "Escape" && query && !e.repeat) {
        e.preventDefault();
        e.stopPropagation();
        setQuery("");
        search.current?.focus();
      }
    }
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [query, setQuery]);
  async function pick() {
    if (lock.current || importing) return;
    lock.current = true;
    setPicking(true);
    try {
      const path = await open({
        multiple: false,
        directory: false,
        filters: [{ name: "角色与资源目录", extensions: ["json"] }],
      });
      if (typeof path !== "string") return;
      await importIndex(path);
      useToastStore.getState().show("角色与资源目录已更新");
    } catch (err) {
      useToastStore
        .getState()
        .showError(toUserMessage(err, "导入角色目录失败"));
    } finally {
      lock.current = false;
      setPicking(false);
    }
  }
  return (
    <section aria-label={title} className={s.workspace}>
      <header className={s.toolbar}>
        <div>
          <h1>{title}</h1>
          {data?.importedAt && (
            <small>
              上次导入{" "}
              <time dateTime={data.importedAt}>
                {new Date(data.importedAt).toLocaleString()}
              </time>
            </small>
          )}
        </div>
        <div className={s.actions}>
          {data?.imported && (
            <label className={s.search}>
              <Search size={16} aria-hidden />
              <input
                ref={search}
                type="search"
                aria-label={
                  title === "角色工作台" ? "搜索角色和组织公共" : "搜索资源"
                }
                placeholder={
                  title === "角色工作台"
                    ? "搜索角色、能力或公共协议"
                    : "搜索资源、分组或用途"
                }
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              {query && (
                <IconButton
                  plain
                  aria-label="清空搜索"
                  title="清空搜索（Esc）"
                  onClick={() => {
                    setQuery("");
                    search.current?.focus();
                  }}
                >
                  <X size={14} aria-hidden />
                </IconButton>
              )}
              <kbd>{primaryModifierLabel()}K</kbd>
            </label>
          )}
          {title === "资源中心" && (
            <Button
              onClick={() => useAppStore.getState().setWorkspace("websites")}
            >
              本机网站
            </Button>
          )}
          <Button
            title={
              data?.imported
                ? "选择新的目录文件。更新后保留使用历史，文件有误时保留当前目录。"
                : "选择本机的角色目录 JSON 文件"
            }
            disabled={importing || picking}
            onClick={() => void pick()}
          >
            <FileUp size={15} aria-hidden />
            {importing
              ? "正在导入…"
              : data?.imported
                ? "更新目录…"
                : "导入角色目录…"}
          </Button>
        </div>
      </header>
      {error && (
        <p role="alert" className={s.message}>
          {error}{" "}
          <Button onClick={() => void load().catch(() => {})}>重新读取</Button>
        </p>
      )}
      {data?.imported ? (
        children
      ) : (
        <div className={s.empty} role="status">
          {loading
            ? "正在读取角色目录…"
            : !error
              ? "选择从 Notion 数据生成的角色目录 JSON，即可查看角色、技能和资源。"
              : null}
        </div>
      )}
    </section>
  );
}
