"""Install a public example catalog in an explicitly supplied, disposable HOME."""

import json
from pathlib import Path


def install(home):
    root = Path(home) / "Library/Application Support/dev.prompt-hub/org/catalog"
    root.mkdir(parents=True, exist_ok=False)
    documents = {
        "prompts": [
            {
                "id": f"p{i}",
                "title": title,
                "roleId": "product",
                "phase": "规划",
                "body": f"测试正文 {i}",
            }
            for i, title in enumerate(
                [
                    "你好访谈提纲",
                    "问题定义",
                    "验收场景",
                    "设计评审",
                    "接口审查",
                    "交付检查",
                ]
            )
        ],
        "roles": [
            {
                "id": "product",
                "title": "产品经理",
                "body": "梳理用户需求。",
                "raci": {"discover": "A", "design": "C"},
            },
            {
                "id": "engineer",
                "title": "工程师",
                "raci": {"discover": "C", "design": "R"},
            },
        ],
        "stages": [
            {"id": "discover", "title": "需求定义"},
            {"id": "design", "title": "方案设计"},
        ],
        "gates": [
            {
                "id": "review",
                "title": "需求定义门",
                "stageId": "discover",
                "body": "确认问题和验收条件。",
            }
        ],
        "flows": [
            {
                "id": "flow",
                "title": "Stage-Gate 中等版",
                "stageIds": ["discover", "design"],
            }
        ],
        "deliverables": [{"id": "spec", "title": "需求说明", "stageId": "discover"}],
        "standards": [
            {
                "id": "standard",
                "title": "验收标准",
                "roleId": "product",
                "body": "列出可观察的结果。",
            }
        ],
    }
    # Each run gets distinct identifiers, so WKWebView recents from earlier
    # runs cannot reorder the coordinate fixture.
    prefix = Path(home).name + "-"
    for rows in documents.values():
        for row in rows:
            for field in ("id", "roleId", "stageId"):
                if field in row:
                    row[field] = prefix + row[field]
            if "stageIds" in row:
                row["stageIds"] = [prefix + i for i in row["stageIds"]]
            if "raci" in row:
                row["raci"] = {prefix + i: m for i, m in row["raci"].items()}
    for name, rows in documents.items():
        (root / (name + ".json")).write_text(json.dumps(rows, ensure_ascii=False))
