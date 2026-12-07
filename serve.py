from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit
import argparse
import re

ROOT = Path(__file__).resolve().parent / "dist"
APP_ROUTE = re.compile(r"/(?:Portfolio|Earn|Borrow|Analytics|Options|Treasury)(?:/[\w-]+)*/?")

class PreviewHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def send_head(self):
        if APP_ROUTE.fullmatch(urlsplit(self.path).path):
            self.path = "/index.html"
        return super().send_head()

if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, default=49677)
    ThreadingHTTPServer(("127.0.0.1", parser.parse_args().port), PreviewHandler).serve_forever()
