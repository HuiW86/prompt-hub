import json
import unittest
from pathlib import Path

from convert import convert


class CommonItemTests(unittest.TestCase):
    def setUp(self):
        root = Path(__file__).resolve().parents[2]
        self.source = json.loads((root / "docs/role-hub/example-source.json").read_text())

    def item(self):
        return convert(self.source)["orgCommons"][0]["items"][0]

    def test_uses_source_id_for_a_cue(self):
        row = self.source["prompts"][0]
        row.update({"类型": "协议话术", "本地 ID": "cue-stop"})
        item = self.item()
        self.assertEqual(item["localKind"], "alignment_phrase")
        self.assertEqual(item["localId"], "cue-stop")
        self.assertEqual(item["id"], row["url"].split("/")[-1])

    def test_does_not_match_another_prompt_with_the_same_name(self):
        self.source["prompts"].append(dict(self.source["prompts"][0], **{
            "url": "https://www.notion.so/00000000000040008000000000000007",
            "本地 ID": "different-asset",
        }))
        self.assertIsNone(self.item()["localId"])


if __name__ == "__main__":
    unittest.main()
