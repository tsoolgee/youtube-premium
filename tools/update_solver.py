"""מביא ל-solver/ את פותר ה-JS (yt-dlp/ejs) שבו yt-dlp משתמש עכשיו, ואת הלקוחות שלו.

python tools/update_solver.py

רץ כל יום ב-.github/workflows/update-solver.yml. הקבצים נבדקים מול הגיבובים ש-yt-dlp עצמו מקבע.
הקוד של yt-dlp רק נקרא (ast), לא מורץ. solver/manifest.json משתנה רק כשהתוכן באמת השתנה.
"""
import ast
import hashlib
import json
import os
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

OUT = Path(__file__).resolve().parents[1] / "solver"
YT = "https://api.github.com/repos/yt-dlp/yt-dlp/contents/yt_dlp/extractor/youtube/"
FILES = {"lib": "yt.solver.lib.min.js", "core": "yt.solver.core.min.js"}


def get(url):
    headers = {"User-Agent": "solver-updater"}
    if url.startswith("https://api.github.com/"):
        headers["Accept"] = "application/vnd.github.raw"
        if os.environ.get("GH_TOKEN"):  # בלי טוקן מגבלת הקצב משותפת לכל השרתים של Actions
            headers["Authorization"] = "Bearer " + os.environ["GH_TOKEN"]
    req = urllib.request.Request(url, headers=headers)
    with urllib.request.urlopen(req, timeout=60) as r:
        return r.read()


def assigned(tree, name):
    """הערך (AST) של name = ... בכל עומק"""
    for node in ast.walk(tree):
        if isinstance(node, ast.Assign) and any(isinstance(t, ast.Name) and t.id == name for t in node.targets):
            return node.value
    raise SystemExit(f"{name} not found in yt-dlp")


def clients(base, video):
    table = assigned(base, "INNERTUBE_CLIENTS")
    specs = {ast.literal_eval(k): v for k, v in zip(table.keys, table.values)}
    names = [*ast.literal_eval(assigned(video, "_DEFAULT_CLIENTS")), *ast.literal_eval(assigned(video, "_DEFAULT_JSLESS_CLIENTS"))]
    out = []
    for name in dict.fromkeys(names):
        spec = specs[name]
        # ** = מדיניות PO token משותפת (web). לקוח שדורש PO token או התחברות לא יעבוד מהדפדפן
        if None in spec.keys:
            continue
        fields = {ast.literal_eval(k): v for k, v in zip(spec.keys, spec.values)}
        if "GVS_PO_TOKEN_POLICY" in fields or "REQUIRE_AUTH" in fields:
            continue
        client = ast.literal_eval(fields["INNERTUBE_CONTEXT"])["client"]
        client.pop("userAgent", None)  # דפדפן לא מרשה לשנות אותו
        out.append({
            "name": name,
            "client": client,
            "headerId": ast.literal_eval(fields["INNERTUBE_CONTEXT_CLIENT_NAME"]),
            "js": ast.literal_eval(fields["REQUIRE_JS_PLAYER"]) if "REQUIRE_JS_PLAYER" in fields else True,
        })
    return out


def account_clients(base, video):
    """הלקוחות של yt-dlp למשתמש מחובר, כולל ה-User-Agent (רק התוסף המלא יכול לשלוח אותו)"""
    table = assigned(base, "INNERTUBE_CLIENTS")
    specs = {ast.literal_eval(k): v for k, v in zip(table.keys, table.values)}
    out = []
    for name in ast.literal_eval(assigned(video, "_DEFAULT_AUTHED_CLIENTS")):
        spec = specs[name]
        if None in spec.keys:  # מדיניות PO token (web)
            continue
        fields = {ast.literal_eval(k): v for k, v in zip(spec.keys, spec.values)}
        if "GVS_PO_TOKEN_POLICY" in fields:
            continue
        client = ast.literal_eval(fields["INNERTUBE_CONTEXT"])["client"]
        if not client.get("userAgent"):
            continue
        out.append({"name": name, "client": client, "headerId": ast.literal_eval(fields["INNERTUBE_CONTEXT_CLIENT_NAME"]),
                    "stsSuffix": ast.literal_eval(fields["FORCE_STS_SUFFIX"]) if "FORCE_STS_SUFFIX" in fields else ""})
    return out


def players(video):
    """איזה קובץ נגן לפענח לפי סיומת ה-STS (כמו _construct_player_url)"""
    variants = ast.literal_eval(assigned(video, "_PLAYER_JS_VARIANT_MAP_BY_STS_SUFFIX"))
    default = ast.literal_eval(assigned(video, "_DEFAULT_PLAYER_JS_VARIANT_BY_STS_SUFFIX"))
    overrides = {}
    for item in ast.literal_eval(assigned(video, "_DEFAULT_PLAYER_JS_VARIANT_OVERRIDES")):
        key, _, variant = item.rpartition(">")
        player, _, suffix = key.partition(".")
        overrides[f"{player}.{suffix}"] = variants[suffix][variant]
    return {"paths": {s: variants[s][v] for s, v in default.items()}, "overrides": overrides}


def main():
    info = ast.parse(get(YT + "jsc/_builtin/vendor/_info.py"))
    version = ast.literal_eval(assigned(info, "VERSION"))
    hashes = ast.literal_eval(assigned(info, "HASHES"))
    base, video = ast.parse(get(YT + "_base.py")), ast.parse(get(YT + "_video.py"))

    files, blobs = {}, {}
    for key, name in FILES.items():
        data = get(f"https://github.com/yt-dlp/ejs/releases/download/{version}/{name}")
        if hashlib.sha3_512(data).hexdigest() != hashes[name]:
            raise SystemExit(f"{name} {version}: hash differs from the one yt-dlp pins")
        blobs[name] = data
        files[key] = {"name": name, "sha256": hashlib.sha256(data).hexdigest()}

    new = {"format": 1, "version": version, "source": "https://github.com/yt-dlp/ejs", "files": files,
           "players": players(video), "clients": clients(base, video),
           "accountClients": account_clients(base, video)}
    if not new["clients"]:
        raise SystemExit("no usable clients found in yt-dlp")

    path = OUT / "manifest.json"
    old = json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}
    if {k: v for k, v in old.items() if k != "updated"} == new:
        print(f"up to date: ejs {version}")
        return
    OUT.mkdir(exist_ok=True)
    for name, data in blobs.items():
        (OUT / name).write_bytes(data)
    new["updated"] = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    path.write_text(json.dumps(new, ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="\n")
    print(f"updated: ejs {old.get('version')} -> {version}, clients {[c['name'] for c in new['clients']]}")


if __name__ == "__main__":
    main()
