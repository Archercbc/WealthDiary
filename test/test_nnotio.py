import os
import sys

from dotenv import load_dotenv

if hasattr(sys.stdout, "reconfigure"):
    try:
        sys.stdout.reconfigure(encoding="utf-8")
    except Exception:
        pass
from notion_client import Client

load_dotenv()

NOTION_TOKEN = os.environ.get("NOTION_TOKEN")
DB_ID = (
    os.environ.get("NOTION_ANALYSIS_DB_ID")
    or os.environ.get("NOTION_DATABASE_ID")
    or os.environ.get("NOTION_PORTFOLIO_DB_ID")
    or os.environ.get("NOTION_WATCHLIST_DB_ID")
)

if not NOTION_TOKEN or not DB_ID:
    raise SystemExit(
        "請在 .env 設定 NOTION_TOKEN，並至少設定一個資料庫 ID（例如 NOTION_ANALYSIS_DB_ID）"
    )

client = Client(auth=NOTION_TOKEN)

db = client.databases.retrieve(DB_ID)
refs = db.get("data_sources") or []
if not refs:
    raise SystemExit("此資料庫沒有 data_sources，無法列出列資料")
data_source_id = refs[0]["id"]

resp = client.data_sources.query(data_source_id)

print("共抓到筆數:", len(resp["results"]))

for row in resp["results"]:
    print(row["properties"])
