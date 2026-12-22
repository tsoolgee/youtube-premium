"""מסנכרן את הגדרות הלקוחות של יוטיוב ב-src/features/download.js מול yt-dlp.

ההורדה בדפדפן מתחזה לכמה לקוחות של יוטיוב (VISIONOS / IOS וכו'). הערכים שלהם
(גרסת הלקוח, גרסת מערכת ההפעלה, דגם המכשיר) נלקחים מ-INNERTUBE_CLIENTS של yt-dlp
(yt_dlp/extractor/youtube/_base.py). כשיוטיוב מעדכן לקוח, yt-dlp מתעדכן, והערכים
כאן מתיישנים — ואז ההורדה עלולה להיכשל. הסקריפט מושך את הערכים הנוכחיים מ-yt-dlp
ומעדכן רק את השדות שכבר קיימים בכל רשומת CLIENT.

רשומות שננעלו בכוונה (PINNED) לא נגעים בהן — למשל VISIONOS 0.1, שנבחרה במכוון
כי הגרסה החדשה של yt-dlp נכשלת בדפדפן.

    python tools/sync_ytdlp_clients.py [--source _base.py] [--download-js PATH] [--check]

בלי --source מושכים את _base.py מ-yt-dlp דרך api.github.com (raw.githubusercontent
חסום בחלק מהרשתות). קוד יציאה: 0 הצליח (עודכן או שאין מה לעדכן), 1 שגיאה
(עוגן/מפתח חסר, ערך לא תקין), 2 עם --check כשצריך עדכון.
"""
import argparse
import ast
import base64
import json
import os
import re
import sys
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DOWNLOAD_JS = ROOT / "src" / "features" / "download.js"
YTDLP_PATH = "yt_dlp/extractor/youtube/_base.py"
YTDLP_API = "https://api.github.com/repos/yt-dlp/yt-dlp/contents/%s?ref=master" % YTDLP_PATH

# רשומות שלא מסנכרנים: (clientName, clientVersion). VISIONOS 0.1 נעולה בכוונה –
# היא מורידה את כל הקובץ, בעוד 1.02 (הגרסה ב-yt-dlp) נכשלת בדפדפן.
PINNED = [("VISIONOS", "0.1")]

# השדות שמסנכרנים מ-yt-dlp, והבדיקה שכל ערך חדש חייב לעבור לפני שנכתב ל-JS.
FIELDS = ["clientVersion", "osVersion", "deviceModel", "deviceMake", "osName"]
VALID = {
    "clientVersion": re.compile(r"^[0-9][0-9.]*$"),
    "osVersion": re.compile(r"^[0-9][0-9A-Za-z.]*$"),
    "deviceModel": re.compile(r"^[A-Za-z0-9,.\- ]+$"),
    "deviceMake": re.compile(r"^[A-Za-z0-9 .\-]+$"),
    "osName": re.compile(r"^[A-Za-z0-9 ]+$"),
}


def fail(msg):
    print("sync_ytdlp: " + msg, file=sys.stderr)
    raise SystemExit(1)


def _dict_get(node, key):
    """ערך של מפתח במילון AST, או None. פועל רק על מפתחות מחרוזת."""
    if not isinstance(node, ast.Dict):
        return None
    for k, v in zip(node.keys, node.values):
        if isinstance(k, ast.Constant) and k.value == key:
            return v
    return None


def parse_ytdlp(text):
    """מחלץ מ-_base.py את הלקוחות: { clientName: {<שדות הלקוח>, 'headerId': str} }.

    משתמשים ב-ast ולא מריצים את הקובץ. literal_eval על כל המילון היה נכשל על
    קריאות כמו GvsPoTokenPolicy(...), ולכן קוראים רק את INNERTUBE_CONTEXT.client
    (מחרוזות בלבד) ואת INNERTUBE_CONTEXT_CLIENT_NAME (מספר) של כל לקוח.
    """
    tree = ast.parse(text)
    clients_node = None
    for node in ast.walk(tree):
        if isinstance(node, ast.Assign):
            for t in node.targets:
                if isinstance(t, ast.Name) and t.id == "INNERTUBE_CLIENTS":
                    clients_node = node.value
    if not isinstance(clients_node, ast.Dict):
        fail("לא נמצא INNERTUBE_CLIENTS ב-_base.py")

    out = {}
    for value in clients_node.values:
        ctx = _dict_get(value, "INNERTUBE_CONTEXT")
        name_node = _dict_get(value, "INNERTUBE_CONTEXT_CLIENT_NAME")
        if ctx is None or name_node is None:
            continue
        client_node = _dict_get(ctx, "client")
        if client_node is None:
            continue
        try:
            client = ast.literal_eval(client_node)
            header = ast.literal_eval(name_node)
        except (ValueError, SyntaxError):
            continue
        name = client.get("clientName")
        if name:
            out[name] = dict(client, headerId=str(header))
    if not out:
        fail("לא חולצו לקוחות מ-_base.py")
    return out


def _parse_js_line(line):
    return dict(re.findall(r"(\w+):\s*'([^']*)'", line))


def sync_js(js, ytdlp, pinned):
    """מחזיר (js מעודכן, רשימת שינויים). משנה רק שדות קיימים, ורק ברשומות לא נעולות."""
    m = re.search(r"const CLIENTS = \[\n(.*?)\n\];", js, re.S)
    if not m:
        fail("לא נמצא הבלוק const CLIENTS ב-download.js")

    lines = m.group(1).split("\n")
    changes = []
    for i, line in enumerate(lines):
        if "clientName:" not in line:
            continue
        kv = _parse_js_line(line)
        name, version = kv.get("clientName"), kv.get("clientVersion")
        if (name, version) in pinned:
            continue
        if name not in ytdlp:
            fail("הלקוח %s כבר לא קיים ב-yt-dlp" % name)
        src = ytdlp[name]
        for field in FIELDS:
            if field not in kv or field not in src:
                continue
            new = src[field]
            if not VALID[field].match(new):
                fail("ערך לא תקין ל-%s: %r" % (field, new))
            if new != kv[field]:
                line = re.sub(
                    r"(%s:\s*')[^']*(')" % field,
                    lambda mm, v=new: mm.group(1) + v + mm.group(2),
                    line, count=1,
                )
                changes.append((name, field, kv[field], new))
        lines[i] = line

    new_js = js[: m.start(1)] + "\n".join(lines) + js[m.end(1):]
    return new_js, changes


def fetch_remote():
    req = urllib.request.Request(
        YTDLP_API,
        headers={"Accept": "application/vnd.github.raw+json", "User-Agent": "ytdlp-client-sync"},
    )
    token = os.environ.get("GITHUB_TOKEN") or os.environ.get("GH_TOKEN")
    if token:
        req.add_header("Authorization", "Bearer " + token)
    with urllib.request.urlopen(req, timeout=60) as r:
        body = r.read()
    # אם ה-API לא כיבד את Accept וחזר JSON עם base64 – מפענחים
    if body[:1] == b"{":
        try:
            return base64.b64decode(json.loads(body)["content"]).decode("utf-8")
        except (ValueError, KeyError):
            pass
    return body.decode("utf-8")


def main():
    ap = argparse.ArgumentParser(description="סנכרון לקוחות יוטיוב מ-yt-dlp")
    ap.add_argument("--source", help="קובץ _base.py מקומי במקום הורדה מ-yt-dlp")
    ap.add_argument("--download-js", default=str(DOWNLOAD_JS))
    ap.add_argument("--check", action="store_true", help="רק לבדוק אם צריך עדכון (יציאה 2), בלי לכתוב")
    args = ap.parse_args()

    text = Path(args.source).read_text(encoding="utf-8") if args.source else fetch_remote()
    ytdlp = parse_ytdlp(text)

    js_path = Path(args.download_js)
    js = js_path.read_text(encoding="utf-8")
    new_js, changes = sync_js(js, ytdlp, PINNED)

    if args.check:
        for name, field, old, new in changes:
            print("%s %s: %s -> %s" % (name, field, old, new))
        print("צריך עדכון" if changes else "מעודכן מול yt-dlp")
        raise SystemExit(2 if changes else 0)

    if changes:
        with js_path.open("w", encoding="utf-8", newline="\n") as f:
            f.write(new_js)
        for name, field, old, new in changes:
            print("עודכן %s %s: %s -> %s" % (name, field, old, new))
    else:
        print("מעודכן מול yt-dlp – אין שינוי")


if __name__ == "__main__":
    main()
