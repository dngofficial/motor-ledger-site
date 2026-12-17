"""Build the static Motor Ledger site for GitHub Pages."""
import json
from shutil import copytree

from model import CAT, CATEGORY_MAP, EXAMPLE, FIELDS, NUM, REQUIRED, ROOT, PriceModel


def browser_model(data):
    # JSON numbers can lose precision on wide categorical bitmasks in JavaScript.
    trees = [
        [[node[0], str(node[1]), *node[2:]] if isinstance(node, list) and node[2] else node
         for node in tree]
        for tree in data["trees"]
    ]
    schema = dict(features=CAT + NUM, choices=CATEGORY_MAP, example=EXAMPLE,
                  fields=FIELDS, required=REQUIRED)
    return json.dumps(dict(data, trees=trees, schema=schema), separators=(",", ":"),
                      allow_nan=False).encode("utf-8")


if __name__ == "__main__":
    payload = browser_model(PriceModel().data)
    output = ROOT / "_site"
    copytree(ROOT / "static", output, dirs_exist_ok=True)
    (output / "model.json").write_bytes(payload)
    print(f"Built {output}")
