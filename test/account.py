"""התוסף המלא מול "יוטיוב" מדומה מקומי: החשבון נכנס לפעולה רק אחרי שכל הדרכים בלי עוגיות נכשלו.

python test/account.py   (צריך playwright עם chromium, ו-openssl ב-PATH)
"""
import asyncio
import hashlib
import json
import os
import ssl
import subprocess
import sys
import tempfile
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from playwright.async_api import async_playwright

# במחשב שמזריק truststore ל-ssl (מאחורי סינון) אי אפשר להריץ שרת TLS – מחזירים את המקורי
for _m in [m for n, m in list(sys.modules.items()) if n.endswith("truststore") and hasattr(m, "extract_from_ssl")]:
    _m.extract_from_ssl()

EXT = Path(__file__).resolve().parents[1] / "extension"
# CHROMIUM_PATH: כרומיום אחר (Chrome ו-Edge הרשמיים מתעלמים מ---load-extension)
CHROMIUM = {"executable_path": os.environ["CHROMIUM_PATH"]} if os.environ.get("CHROMIUM_PATH") else {"channel": "chromium"}
ID = "abcdefghijk"
COOKIES = {"LOGIN_INFO": "li-secret", "SAPISID": "sap-secret", "__Secure-3PAPISID": "p3-secret", "HSID": "httponly-secret"}
log, state = [], {"anon_ok": False}
FORMATS = [{"itag": 140, "url": "https://r1.googlevideo.com/videoplayback?itag=140", "mimeType": 'audio/mp4; codecs="mp4a.40.2"', "contentLength": "1000", "bitrate": 1},
           {"itag": 136, "url": "https://r1.googlevideo.com/videoplayback?itag=136", "mimeType": 'video/mp4; codecs="avc1"', "contentLength": "9000", "bitrate": 1, "height": 720, "qualityLabel": "720p"}]


def signed(headers):
    """האימות שיוטיוב עושה: SHA1("זמן ערך-העוגייה מקור")"""
    parts = (headers.get("Authorization") or "").split()
    if len(parts) < 2 or parts[0] != "SAPISIDHASH":
        return False
    ts, digest = parts[1].split("_")[:2]
    return digest == hashlib.sha1(f"{ts} {COOKIES['SAPISID']} https://www.youtube.com".encode()).hexdigest()


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def send(self, body, kind="text/html", code=200):
        body = body.encode()
        self.send_response(code)
        self.send_header("content-type", kind + "; charset=utf-8")
        self.send_header("content-length", str(len(body)))
        self.send_header("access-control-allow-origin", "*")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path.startswith("/watch"):
            return self.send("<!doctype html><title>t - YouTube</title><body><video></video></body>")
        if self.path == "/iframe_api":
            return self.send("'https:\\/\\/www.youtube.com\\/s\\/player\\/0123abcd\\/www-widgetapi.js'", "text/javascript")
        if self.path.startswith("/s/player/"):
            return self.send("var x={signatureTimestamp:20634};", "text/javascript")
        self.send("{}", "application/json", 404)

    def do_POST(self):
        raw = self.rfile.read(int(self.headers["content-length"] or 0))
        if not self.path.startswith("/youtubei/v1/player"):
            return self.send("{}", "application/json")
        body = json.loads(raw)
        cookie = self.headers.get("Cookie") or ""
        good = (signed(self.headers) and all(f"{k}={v}" in cookie for k, v in COOKIES.items())
                and "Cobalt" in self.headers["User-Agent"] and self.headers["Origin"] == "https://www.youtube.com")
        log.append({"client": body["context"]["client"]["clientName"], "cookie": bool(cookie), "auth": bool(self.headers.get("Authorization")),
                    "good": good, "ua": self.headers["User-Agent"][:60], "origin": self.headers["Origin"], "sts": body.get("playbackContext")})
        ok = good or state["anon_ok"]
        self.send(json.dumps({"playabilityStatus": {"status": "OK"}, "videoDetails": {"videoId": ID, "title": "t", "lengthSeconds": "10"}, "streamingData": {"adaptiveFormats": FORMATS}}
                             if ok else {"playabilityStatus": {"status": "LOGIN_REQUIRED", "reason": "bot"}}), "application/json")


async def main():
    tmp = Path(tempfile.mkdtemp())
    subprocess.run(["openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", str(tmp / "k.pem"), "-out", str(tmp / "c.pem"),
                    "-days", "2", "-subj", "/CN=www.youtube.com"], check=True, capture_output=True)
    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    tls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    tls.load_cert_chain(tmp / "c.pem", tmp / "k.pem")
    server.socket = tls.wrap_socket(server.socket, server_side=True)
    threading.Thread(target=server.serve_forever, daemon=True).start()

    async with async_playwright() as p:
        ctx = await p.chromium.launch_persistent_context(str(tmp / "profile"), **CHROMIUM, headless=False, args=["--headless=new",
            f"--disable-extensions-except={EXT}", f"--load-extension={EXT}", "--ignore-certificate-errors", "--no-proxy-server",
            f"--host-resolver-rules=MAP * 127.0.0.1:{server.server_port}"])
        page = await ctx.new_page()

        async def run(name, *, anon_ok, cookies, use_account=True):
            log.clear()
            state["anon_ok"] = anon_ok
            await ctx.clear_cookies()
            if cookies:
                await ctx.add_cookies([{"name": k, "value": v, "domain": ".youtube.com", "path": "/", "secure": True, "httpOnly": k == "HSID"} for k, v in COOKIES.items()])
            worker = ctx.service_workers[0] if ctx.service_workers else await ctx.wait_for_event("serviceworker")
            await worker.evaluate("v => chrome.storage.local.set({ settings: { useAccount: v } })", use_account)
            await page.goto(f"https://www.youtube.com/watch?v={ID}")
            await page.evaluate("() => { window.__seen = []; window.addEventListener('ytu:account-result', e => window.__seen.push(e.detail)); }")
            await asyncio.sleep(1)
            await page.evaluate("() => window.dispatchEvent(new CustomEvent('ytu:command', { detail: 'download' }))")
            quiet = 0  # עד שאין בקשות חדשות שנייה וחצי
            while quiet < 5:
                before = len(log)
                await asyncio.sleep(0.3)
                quiet = quiet + 1 if log and len(log) == before else 0
            seen = "".join(await page.evaluate("() => window.__seen"))
            assert not any(v in seen for v in COOKIES.values()), "עוגייה הגיעה לדף"
            print(name, [(x["client"], x["cookie"], x["good"]) for x in log])
            return list(log)

        got = await run("הכול פתוח בלי חשבון:", anon_ok=True, cookies=True)
        assert got and not any(x["cookie"] or x["auth"] for x in got), "עוגיות נשלחו אף שלא היה צורך"

        got = await run("חסום, מחובר:", anon_ok=False, cookies=True)
        assert got[-1]["good"], got[-1]
        assert sum(x["cookie"] for x in got) == 1 and len(got) > 5, "החשבון הוא הניסיון האחרון, ופעם אחת"

        got = await run("חסום, לא מחובר:", anon_ok=False, cookies=False)
        assert got and not any(x["auth"] for x in got)

        got = await run("חסום, מחובר, ההגדרה כבויה:", anon_ok=False, cookies=True, use_account=False)
        assert got and not any(x["cookie"] or x["auth"] for x in got)
        await ctx.close()
    print("account.py: ok")


asyncio.run(main())
