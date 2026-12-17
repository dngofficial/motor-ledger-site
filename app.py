"""Serve the local browser app and its single-listing and CSV scoring endpoints."""
import argparse
import csv
import io
import json
import threading
import webbrowser
from functools import partial
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit

from build_site import browser_model
from model import CATEGORY_MAP, EXAMPLE, FIELDS, REQUIRED, ROOT, PriceModel

STATIC = {"/": ("index.html", "text/html"), "/index.html": ("index.html", "text/html"),
          "/app.js": ("app.js", "text/javascript"), "/inference.js": ("inference.js", "text/javascript"),
          "/style.css": ("style.css", "text/css"), "/example.csv": ("example.csv", "text/csv")}
MAX_BYTES = 1024 * 1024
MAX_ROWS = 500


def score_csv(model, source):
    if not isinstance(source, str):
        raise ValueError("Choose a CSV text file.")
    reader = csv.reader(io.StringIO(source.lstrip("\ufeff"), newline=""), strict=True)
    headers = [v.strip().lower() for v in next(reader, [])]
    if not headers or len(headers) != len(set(headers)):
        raise ValueError("The file needs a header with unique column names.")
    missing = [name for name in REQUIRED if name not in headers]
    if missing:
        raise ValueError("Missing required columns: " + ", ".join(missing) + ".")
    unknown = sorted(set(headers) - set(FIELDS))
    if unknown:
        raise ValueError("Unrecognized columns: " + ", ".join(unknown) + ". See the CSV field guide.")
    results = []
    for record, values in enumerate(reader, start=1):
        if not values or not any(v.strip() for v in values):
            continue
        if len(results) >= MAX_ROWS:
            raise ValueError(f"Use up to {MAX_ROWS} non-empty listings per file.")
        row = dict(zip(headers, values))
        # Only export canonical, validated makes. Row numbers link invalid rows to the input file.
        item = {"record":record, "make":"", "estimate":None, "ask":None, "gap":None, "gap_percent":None, "error":""}
        try:
            if len(values) != len(headers):
                raise ValueError("The number of values differs from the header.")
            prediction = model.estimate(row)
            item.update(make=model.features(row)[0], **prediction)
        except ValueError as exc:
            item["error"] = str(exc)
        results.append(item)
    if not results:
        raise ValueError("Add at least one listing below the header.")
    return results


class Handler(BaseHTTPRequestHandler):
    def __init__(self, *args, model, browser_payload, **kwargs):
        self.model = model
        self.browser_payload = browser_payload
        super().__init__(*args, **kwargs)

    def reply(self, data, mime="application/json", status=200):
        body = data if isinstance(data, bytes) else json.dumps(data, allow_nan=False).encode()
        self.send_response(status)
        self.send_header("Content-Type", mime + "; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        path = urlsplit(self.path).path
        if path in STATIC:
            name, mime = STATIC[path]
            self.reply((ROOT / "static" / name).read_bytes(), mime)
        elif path == "/model.json":
            self.reply(self.browser_payload)
        elif path == "/api/config":
            d = self.model.data
            self.reply({"example":EXAMPLE, "makes":list(d["makes"]), "metrics":d["metrics"],
                        "choices":{key:d["categories"][col] for key,col in CATEGORY_MAP.items()}})
        else:
            self.reply({"error":"Page not found."}, status=404)

    def do_POST(self):
        try:
            size = int(self.headers.get("Content-Length", "0"))
            if not 0 < size <= MAX_BYTES:
                raise ValueError("Use a request under 1 MiB.")
            data = json.loads(self.rfile.read(size))
            if not isinstance(data, dict):
                raise ValueError("The request must be an object.")
            if self.path == "/api/batch":
                self.reply({"rows":score_csv(self.model, data.get("csv"))})
            elif self.path == "/api/estimate":
                row = data.get("listing")
                if not isinstance(row, dict):
                    raise ValueError("Enter a listing.")
                a, m = data.get("age_window", 1), data.get("mileage_window", 15000)
                if a not in (0,1,2,3) or m not in (5000,15000,30000,50000):
                    raise ValueError("Select a supported comparison window.")
                self.reply(self.model.estimate(row, True, a, m))
            else:
                self.reply({"error":"Page not found."}, status=404)
        except (ValueError, csv.Error, UnicodeError) as exc:
            self.reply({"error":str(exc)}, status=400)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8000)
    parser.add_argument("--no-browser", action="store_true")
    args = parser.parse_args()
    model = PriceModel()
    handler = partial(Handler, model=model, browser_payload=browser_model(model.data))
    with ThreadingHTTPServer(("127.0.0.1", args.port), handler) as server:
        url = f"http://127.0.0.1:{server.server_port}/"
        print(f"Motor Ledger is running at {url}  (Ctrl+C to stop)", flush=True)
        if not args.no_browser:
            threading.Timer(.3, webbrowser.open, args=(url,)).start()
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
