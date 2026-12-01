"""Build an ADR-035 desktop index from offline Notion query results."""

import argparse
import json
import os
import tempfile
from pathlib import Path
from urllib.parse import urlsplit
from uuid import UUID


PROMPT_KINDS = {"Macro": "macro", "Modifier": "modifier", "Composition": "composition",
                "场景话术": "phrase", "协议话术": "alignment_phrase"}
RESOURCE_KINDS = {"Links": "link", "Commands": "command", "Credentials": "credential",
                  "MCP": "text", "APIs": "text", "Models": "text", "Environments": "text", "Registry": "text"}
SKILL_STATUS = {"待过滤": "candidate", "已启用": "installed", "暂不启用": "retired"}


def page_id(url):
    return UUID(urlsplit(url).path.rstrip("/").rsplit("/", 1)[-1]).hex


def indexed(rows):
    result = {}
    for row in rows:
        uid = page_id(row["url"])
        if uid in result:
            raise ValueError(f"重复的页面 ID {uid}")
        result[uid] = row
    return result


def relations(value):
    if isinstance(value, str):
        value = json.loads(value)
    if value is not None and not isinstance(value, list):
        raise ValueError("关联字段应为页面 URL 数组")
    return [page_id(item) for item in value or []]


def description(*parts):
    return "\n".join(part.strip() for part in parts if part and part.strip())


def required(value, label):
    if not isinstance(value, str) or not value.strip():
        raise ValueError(f"缺少 {label}")
    return value.strip()


def role_links(row, tables):
    links = []
    columns = [("提示词", "prompts", "prompt"), ("技能", "skills", "skill"),
               ("关联资源", "resources", "resource"), ("核心能力", "capabilities", "capability")]
    for column, table, kind in columns:
        for target in relations(row[column]):
            item = tables[table][target]
            link = {"kind": kind, "targetId": target, "name": item["名称"]}
            if kind == "prompt":
                if item.get("已弃用") in (True, "__YES__"):
                    continue
                link.update(localKind=PROMPT_KINDS[item["类型"]], localId=item.get("本地 ID") or None)
            links.append(link)
    return links


def skills_index(rows, legacy):
    entries = []
    old_ids = set()
    for uid, row in rows.items():
        skill = {"id": uid, "name": row["名称"], "purpose": row.get("用途") or "",
                 "sourceUrl": row["url"], "status": SKILL_STATUS[row["启用状态"]]}
        if row.get("调用句"):
            skill["invocation"] = row["调用句"]
        if old_id := row.get("旧索引 ID"):
            if old_id in old_ids:
                raise ValueError("两个新技能引用了同一个旧索引 ID")
            old_ids.add(old_id)
            if old_id != uid:
                skill["legacyId"] = old_id
        entries.append(skill)
    if legacy is not None:
        if legacy.get("kind") != "prompt-hub-skill-index" or legacy.get("version") != 1:
            raise ValueError("旧技能索引类型或版本不匹配")
        entries.extend(s for s in legacy["skills"] if s["id"] not in rows and s["id"] not in old_ids)
    return entries


def convert(source, legacy=None):
    tables = {name: indexed(source[name]) for name in ("roles", "skills", "resources", "capabilities", "prompts")}
    roles = [{"id": uid, "name": row["名称"], "description": description(row.get("定位"), row.get("职责")),
              "links": role_links(row, tables)} for uid, row in tables["roles"].items()]
    skills = skills_index(tables["skills"], legacy)
    resources = [{"id": uid, "name": r["名称"], "kind": RESOURCE_KINDS[r["类型"]],
                  "value": required(r["内容与引用"], "资源内容"), "description": r.get("用途") or "",
                  "groupName": r["类型"], "permissionBoundary": r.get("权限与安全说明") or ""}
                 for uid, r in tables["resources"].items()]
    capabilities = [{"id": uid, "name": r["名称"], "description": description(r.get("定义"), r.get("验收标准"))}
                    for uid, r in tables["capabilities"].items()]
    commons = []
    for doc in source["commonsPages"]:
        items = []
        for section in doc["sections"]:
            for uid in relations(section["items"]):
                prompt = tables["prompts"][uid]
                items.append({"id": uid, "name": section["name"] + " · " + prompt["名称"],
                              "localKind": PROMPT_KINDS[prompt["类型"]], "localId": prompt.get("本地 ID") or None,
                              "content": required(prompt["正文"], "公共条目正文")})
        commons.append({"id": page_id(doc["url"]), "name": doc["name"], "items": items})
    ids = [page_id(entry["id"]) for table in (roles, skills, resources, capabilities, commons) for entry in table]
    ids.extend(item["id"] for group in commons for item in group["items"])
    if not ids or len(ids) != len(set(ids)):
        raise ValueError("目录为空或包含重复页面 ID")
    return {"kind": "prompt-hub-role-hub-index", "version": 1, "roles": roles, "skills": skills,
            "resources": resources, "capabilities": capabilities, "orgCommons": commons}


def load(path):
    return json.loads(path.read_text(encoding="utf-8"))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--legacy", type=Path)
    args = parser.parse_args()
    if args.output.resolve() in {p.resolve() for p in (args.source, args.legacy) if p}:
        parser.error("输出路径必须与源文件不同")
    try:
        result = convert(load(args.source), load(args.legacy) if args.legacy else None)
        with tempfile.NamedTemporaryFile("w", dir=args.output.parent, encoding="utf-8", delete=False) as handle:
            try:
                json.dump(result, handle, ensure_ascii=False, indent=2)
                handle.write("\n")
                handle.flush()
                os.replace(handle.name, args.output)
            finally:
                Path(handle.name).unlink(missing_ok=True)
    except (ValueError, TypeError, KeyError, OSError) as error:
        parser.exit(1, f"目录转换失败：{error}\n")
    print("已生成", ", ".join(f"{key}={len(value)}" for key, value in result.items() if isinstance(value, list)))


if __name__ == "__main__":
    main()
