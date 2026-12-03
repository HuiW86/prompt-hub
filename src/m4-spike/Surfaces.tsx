import { useEffect, useRef, useState } from "react";
import {
  Autocomplete,
  Button,
  Cell,
  Column,
  GridList,
  GridListItem,
  ListBox,
  ListBoxItem,
  Input,
  Row,
  SearchField,
  Table,
  TableBody,
  TableHeader,
} from "react-aria-components";
import { isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import "../styles/tokens.css";
import "./layout.css";
import { observe } from "./observe";

import { catalog, hide, showLibrary, type Entry } from "./ipc";
const demo = [
  {
    id: "prepare",
    title: "需求访谈提纲",
    body: "列出访谈对象、待验证的问题和追问。",
  },
  { id: "review", title: "设计评审", body: "检查键盘流程、焦点以及视觉层级。" },
  {
    id: "accept",
    title: "验收记录",
    body: "记录验收条件、观察结果和未决事项。",
  },
];

export function Hud() {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [query, setQuery] = useState("");
  const [actions, setActions] = useState(false);
  const [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const composing = useRef(false);
  useEffect(() => {
    if (!isTauri()) {
      setEntries(demo);
      setLoaded(true);
      return;
    }
    catalog()
      .then((rows) => {
        setEntries(rows ?? demo);
        setLoaded(true);
        observe("catalog", (rows ?? demo).length);
      })
      .catch(() => setError("目录读取失败"));
    const subscription = listen("wake", () => {
      setQuery("");
      setActions(false);
      setError("");
      input.current?.focus();
    });
    return () => {
      void subscription.then((unlisten) => unlisten());
    };
  }, []);
  useEffect(() => {
    if (!actions && loaded) input.current?.focus();
  }, [actions, loaded]);
  async function copy(id: string) {
    const entry = entries.find((row) => row.id === id);
    if (!entry) return;
    observe("copy-attempt", entries.indexOf(entry));
    try {
      await navigator.clipboard.writeText(entry.body);
      observe("copied", entries.indexOf(entry));
      if (isTauri()) await hide();
    } catch (exception) {
      observe(
        exception instanceof DOMException
          ? "copy-" + exception.name
          : "copy-failed",
      );
      setError("复制失败，请重试");
    }
  }
  if (!loaded && !error) return <main aria-busy="true" />;
  const rows = entries.filter((row) =>
    row.title.toLocaleLowerCase().includes(query.toLocaleLowerCase()),
  );
  return (
    <main
      onCompositionStart={() => {
        composing.current = true;
        observe("composition-start");
      }}
      onCompositionEnd={() => {
        composing.current = false;
        observe("composition-end");
      }}
      onKeyDownCapture={(event) => {
        const native = event.nativeEvent;
        if (composing.current || native.isComposing || native.keyCode === 229) {
          event.stopPropagation();
          observe("composition-key", native.keyCode);
          return;
        }
        // ListBox owns virtual focus. Copy synchronously from the originating input
        // event so WebKit grants clipboard access to this user gesture.
        if (
          !actions &&
          event.target === input.current &&
          event.key === "Enter"
        ) {
          event.preventDefault();
          event.stopPropagation();
          const active = input.current?.getAttribute("aria-activedescendant");
          const id = active
            ? document
                .getElementById(active)
                ?.closest<HTMLElement>('[role="option"]')?.dataset.key
            : rows[0]?.id;
          if (id && !event.repeat) void copy(id);
          return;
        }
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          if (actions) {
            setActions(false);
            observe("actions-close");
          } else if (query) {
            setQuery("");
            observe("clear");
          } else if (isTauri()) void hide();
        }
        if (event.metaKey && event.key.toLowerCase() === "k") {
          event.preventDefault();
          setActions(true);
          observe("actions-open");
        }
      }}
    >
      {actions ? (
        <>
          <header>
            <h1>动作</h1>
          </header>
          <GridList
            className="results"
            aria-label="可用动作"
            autoFocus="first"
            onAction={() => {
              if (isTauri()) void showLibrary();
            }}
          >
            <GridListItem id="library" textValue="打开资料库">
              打开资料库
            </GridListItem>
          </GridList>
        </>
      ) : (
        <Autocomplete>
          <header>
            <SearchField
              aria-label="搜索提示词"
              value={query}
              onChange={(value) => {
                setQuery(value);
                observe("query-length", value.length);
              }}
            >
              <Input ref={input} autoFocus placeholder="搜索提示词" />
            </SearchField>
          </header>
          <ListBox
            className="results"
            aria-label="提示词"
            items={rows}
            onAction={(id) => void copy(String(id))}
            renderEmptyState={() => "没有匹配的提示词"}
          >
            {(row) => (
              <ListBoxItem id={row.id} textValue={row.title}>
                {row.title}
              </ListBoxItem>
            )}
          </ListBox>
        </Autocomplete>
      )}
      <footer>
        {error ||
          (actions
            ? "↵ 打开　 Esc 返回"
            : "↑↓ 选择　 ↵ 复制　 ⌘K 动作　 Esc 返回")}
      </footer>
    </main>
  );
}

const stages = ["需求定义", "方案设计", "开发"];
const roles = [
  { name: "产品经理", raci: ["A", "C", "I"] },
  { name: "架构师", raci: ["C", "A", "C"] },
  { name: "工程师", raci: ["I", "R", "R"] },
];

export function Library() {
  const [role, setRole] = useState("");
  const matrix = useRef<HTMLElement>(null);
  const origin = useRef<{ row: number; col: number } | null>(null);
  function back() {
    setRole("");
  }
  useEffect(() => {
    const pos = origin.current;
    if (role || !pos) return;
    const table = matrix.current?.querySelector("table");
    const cell = table?.rows[pos.row]?.cells[pos.col];
    if (cell) {
      cell.tabIndex = -1;
      cell.focus();
    }
  }, [role]);
  return (
    <main
      className="library"
      onKeyDown={(event) => {
        if (event.key === "Escape" && role) back();
      }}
    >
      <aside>
        <h1>资料库</h1>
        <strong>组织图</strong>
      </aside>
      <article>
        <section
          ref={matrix}
          onFocusCapture={(event) => {
            const cell = (
              event.target as HTMLElement
            ).closest<HTMLTableCellElement>("td, th");
            const row = cell?.closest("tr");
            if (cell && row)
              observe("matrix-focus", [row.rowIndex, cell.cellIndex]);
          }}
          hidden={!!role}
          onKeyDownCapture={(event) => {
            if (event.key !== "Enter") return;
            const target = event.target as HTMLElement;
            const name = target.closest("tr")?.dataset.role;
            if (name) {
              event.preventDefault();
              const cell = target.closest<HTMLTableCellElement>("td, th");
              const row = target.closest("tr");
              origin.current =
                cell && row ? { row: row.rowIndex, col: cell.cellIndex } : null;
              setRole(name);
              observe(
                "open-role",
                roles.findIndex((row) => row.name === name),
              );
            }
          }}
        >
          <h1>阶段与角色</h1>
          <Table aria-label="阶段与角色">
            <TableHeader>
              <Column isRowHeader>角色</Column>
              {stages.map((stage) => (
                <Column key={stage}>{stage}</Column>
              ))}
            </TableHeader>
            <TableBody>
              {roles.map((row) => (
                <Row key={row.name} id={row.name} data-role={row.name}>
                  <Cell>{row.name}</Cell>
                  {row.raci.map((mark, i) => (
                    <Cell key={stages[i]}>{mark}</Cell>
                  ))}
                </Row>
              ))}
            </TableBody>
          </Table>
        </section>
        {role && (
          <section>
            <h1>{role}</h1>
            <Button autoFocus onPress={back}>
              返回组织图
            </Button>
          </section>
        )}
      </article>
    </main>
  );
}
