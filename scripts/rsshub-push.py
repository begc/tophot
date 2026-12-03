#!/usr/bin/env python3
"""把自建 RSSHub 的路由读出来，推给潮汐的 external 采集接口。

为什么不用采集器直接抓：框架不允许采集内网地址（生产环境拒绝 ALLOW_PRIVATE_NETWORK_FETCH），
RSSHub 在 Docker 内网里。所以走框架自带的 POST /api/ingest/items（kind=external）。

用法：
    python3 scripts/rsshub-push.py            # 推一轮
    python3 scripts/rsshub-push.py --loop 180 # 每轮完成后等 180 秒
"""
import json, os, re, sys, time, gzip, zlib
import urllib.request, urllib.error
import xml.etree.ElementTree as ET
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
from pathlib import Path
from typing import Optional

REPO = Path(__file__).resolve().parents[1]
RSSHUB = os.environ.get("RSSHUB_BASE", "http://127.0.0.1:1200").rstrip("/")
SITE = os.environ.get("TIDE_SITE", "http://127.0.0.1:3000").rstrip("/")
UA = "TideBot/1.0"

# 信源 id → RSSHub 路由（要和 industry/sources.json 里的 ext-rsshub-* 对上）
ROUTES = {
    "ext-rsshub-juejin-ai": "/juejin/category/ai",
    "ext-rsshub-juejin-backend": "/juejin/category/backend",
    "ext-rsshub-juejin-career": "/juejin/category/career",
    "ext-rsshub-hn-best": "/hackernews/best",
    "ext-rsshub-eleduck": "/eleduck/posts",
    "ext-rsshub-nowcoder": "/nowcoder/recommend",
    "ext-rsshub-infoq": "/infoq/recommend",
    "ext-rsshub-anthropic": "/anthropic/news",
    # GitHub 上把 issue 当招聘版用的仓库：open issues 就是岗位列表
    "ext-rsshub-rebase-hiring": "/github/issue/rebase-network/who-is-hiring/open",
}

# ── 动态路由：阮一峰周刊「谁在招人？」每月换一个 issue 号，写死会过期，所以现查当期 ──
# 用 GitHub 搜索接口找 open 的「谁在招人」issue（匿名限 60 次/小时，缓存 6 小时足够）。
DYNAMIC_RUANYF_ID = "ext-rsshub-ruanyf-hiring"
HIRING_CACHE = REPO / ".data" / "github-hiring-issue.json"
HIRING_TTL = 6 * 3600


def ruanyf_hiring_route() -> Optional[str]:
    """返回当期「谁在招人？」的 RSSHub 路由，查不到就跳过本轮。"""
    try:
        cached = json.loads(HIRING_CACHE.read_text())
        if time.time() - cached.get("at", 0) < HIRING_TTL:
            return cached.get("route")
    except Exception:
        pass
    query = "repo%3Aruanyf%2Fweekly+%E6%8B%9B%E4%BA%BA+in%3Atitle+is%3Aissue+is%3Aopen"
    url = f"https://api.github.com/search/issues?q={query}&sort=created&order=desc&per_page=5"
    try:
        req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "application/vnd.github+json"})
        with urllib.request.urlopen(req, timeout=30) as r:
            data = json.loads(r.read())
        for it in data.get("items", []):
            if "招人" in it.get("title", ""):
                route = f"/github/comments/ruanyf/weekly/{it['number']}"
                HIRING_CACHE.parent.mkdir(parents=True, exist_ok=True)
                HIRING_CACHE.write_text(json.dumps({"at": time.time(), "route": route, "number": it["number"]}), encoding="utf-8")
                log(f"阮一峰「谁在招人」当期：#{it['number']} {it['title'][:26]}")
                return route
        log("GitHub 搜索没找到 open 的「谁在招人」issue")
    except Exception as e:
        log(f"查阮一峰招聘期号失败 {type(e).__name__}: {str(e)[:60]}")
    return None


def env_value(name: str) -> str:
    """优先读进程环境，再读本地 .env。"""
    if name in os.environ:
        return os.environ[name]
    env_file = REPO / ".env"
    if not env_file.is_file():
        return ""
    for line in env_file.read_text(encoding="utf-8").splitlines():
        m = re.match(rf"^{name}=(.*)$", line.strip())
        if m:
            return m.group(1).strip().strip('"').strip("'")
    return ""


def log(msg: str) -> None:
    stamp = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    print(f"{stamp}  {msg}", flush=True)


def parse_date(s):
    if not s:
        return None
    try:
        d = parsedate_to_datetime(s.strip())
        return d if d.tzinfo else d.replace(tzinfo=timezone.utc)
    except Exception:
        pass
    try:
        return datetime.fromisoformat(s.strip().replace("Z", "+00:00"))
    except Exception:
        return None


def fetch(url: str, timeout: int = 45) -> bytes:
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept-Encoding": "gzip, deflate"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        body = r.read()
        enc = (r.headers.get("Content-Encoding") or "").lower()
        if "gzip" in enc:
            try: body = gzip.decompress(body)
            except Exception: pass
        elif "deflate" in enc:
            try: body = zlib.decompress(body, -zlib.MAX_WBITS)
            except Exception: pass
        return body


def items_of(xml_bytes: bytes, limit: int = 50):
    root = ET.fromstring(xml_bytes)
    out = []
    for it in root.iter():
        tag = it.tag.split("}")[-1].lower()
        if tag not in ("item", "entry"):
            continue
        def text(*names):
            for n in names:
                for el in it:
                    if el.tag.split("}")[-1].lower() == n and (el.text or "").strip():
                        return el.text.strip()
            return None
        title = text("title")
        link = text("link")
        if not link:  # Atom 的 link 在属性里
            for el in it:
                if el.tag.split("}")[-1].lower() == "link" and el.get("href"):
                    link = el.get("href"); break
        date = text("pubdate", "published", "updated", "date")
        if title and link:
            d = parse_date(date)
            out.append({"title": title[:300], "url": link,
                        "publishedAt": d.astimezone(timezone.utc).isoformat() if d else None})
        if len(out) >= limit:
            break
    return out


def push(source_id: str, source_name: str, items, token: str) -> tuple:
    body = json.dumps({"sourceId": source_id, "sourceName": source_name, "items": items[:50]}).encode()
    req = urllib.request.Request(f"{SITE}/api/ingest/items", data=body, method="POST",
                                 headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=60) as r:
        data = json.loads(r.read() or b"{}")
    return data.get("created", 0), len(items)


def once() -> None:
    token = env_value("INGEST_TOKEN")
    if not token:
        log("没有 INGEST_TOKEN，跳过")
        return
    total_new = 0
    routes = dict(ROUTES)
    hiring = ruanyf_hiring_route()
    if hiring:
        routes[DYNAMIC_RUANYF_ID] = hiring
    for source_id, route in routes.items():
        try:
            xml = fetch(RSSHUB + route)
            items = items_of(xml)
            if not items:
                log(f"{source_id:26} 0 条（{route}）")
                continue
            created, sent = push(source_id, source_id, items, token)
            total_new += created
            log(f"{source_id:26} 推 {sent} 条，新增 {created}（{route}）")
        except urllib.error.HTTPError as e:
            log(f"{source_id:26} HTTP {e.code}（{route}）")
        except Exception as e:
            log(f"{source_id:26} 失败 {type(e).__name__}: {str(e)[:60]}（{route}）")
        time.sleep(1)
    log(f"本轮完成，共新增 {total_new} 条")


def main():
    if "--loop" in sys.argv:
        every = int(sys.argv[sys.argv.index("--loop") + 1]) if len(sys.argv) > sys.argv.index("--loop") + 1 else 180
        log(f"RSSHub 推送循环启动，每 {every} 秒一轮")
        while True:
            try:
                once()
            except Exception as e:
                log(f"本轮出错 {type(e).__name__}: {e}")
            time.sleep(every)
    else:
        once()


if __name__ == "__main__":
    main()
