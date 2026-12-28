"""בדיקות ל-sync_ytdlp_clients: עדכון IOS בלבד, אין שינוי בריצה שנייה,
VISIONOS 0.1 לא נוגעים, וכישלון על מפתח חסר או ערך לא תקין.

    python tools/test_sync_ytdlp.py
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import sync_ytdlp_clients as S

# _base.py מדומה. בלקוח ios יש גם GvsPoTokenPolicy(...) – כדי לוודא שה-ast לא נופל עליו.
BASE = """
INNERTUBE_CLIENTS = {
    'web': {'INNERTUBE_CONTEXT': {'client': {'clientName': 'WEB', 'clientVersion': '2.x'}}, 'INNERTUBE_CONTEXT_CLIENT_NAME': 1},
    'ios': {'INNERTUBE_CONTEXT': {'client': {'clientName': 'IOS', 'clientVersion': '21.26.4', 'deviceMake': 'Apple', 'deviceModel': 'iPhone16,2', 'osName': 'iPhone', 'osVersion': '18.3.2.22D82'}}, 'INNERTUBE_CONTEXT_CLIENT_NAME': 5, 'GVS': GvsPoTokenPolicy(required=True)},
    'ios_producer': {'INNERTUBE_CONTEXT': {'client': {'clientName': 'IOS_PRODUCER', 'clientVersion': '0.147.945', 'deviceMake': 'Apple', 'deviceModel': 'iPhone16,2', 'osName': 'iPhone', 'osVersion': '18.3.2.22D82'}}, 'INNERTUBE_CONTEXT_CLIENT_NAME': 92},
    'visionos': {'INNERTUBE_CONTEXT': {'client': {'clientName': 'VISIONOS', 'clientVersion': '1.02', 'deviceMake': 'Apple', 'deviceModel': 'RealityDevice17,1', 'osName': 'visionOS', 'osVersion': '26.5.23O471'}}, 'INNERTUBE_CONTEXT_CLIENT_NAME': 101},
}
"""

JS = """const CLIENTS = [
  { clientName: 'VISIONOS', clientVersion: '0.1', deviceMake: 'Apple', deviceModel: 'RealityDevice14,1', osName: 'visionOS', osVersion: '1.3.21O771', headerId: '101' },
  { clientName: 'IOS_PRODUCER', clientVersion: '0.147.945', deviceMake: 'Apple', deviceModel: 'iPhone16,2', osName: 'iPhone', osVersion: '18.3.2.22D82', headerId: '92' },
  { clientName: 'VISIONOS', clientVersion: '1.02', deviceMake: 'Apple', deviceModel: 'RealityDevice17,1', osName: 'visionOS', osVersion: '26.5.23O471', headerId: '101' },
  { clientName: 'IOS', clientVersion: '20.10.4', deviceMake: 'Apple', deviceModel: 'iPhone16,2', osName: 'iPhone', osVersion: '18.3.2.22D82', headerId: '5' },
];
"""


def expect(cond, msg):
    if not cond:
        raise SystemExit("FAIL: " + msg)


def expect_exit(fn, msg):
    try:
        fn()
    except SystemExit as e:
        if e.code == 1:
            return
    raise SystemExit("FAIL: " + msg)


def run():
    ytdlp = S.parse_ytdlp(BASE)
    expect(ytdlp["IOS"]["clientVersion"] == "21.26.4", "parse IOS version")
    expect(ytdlp["IOS"]["headerId"] == "5", "parse IOS headerId")
    expect(ytdlp["VISIONOS"]["deviceModel"] == "RealityDevice17,1", "parse VISIONOS")

    new_js, changes = S.sync_js(JS, ytdlp, S.PINNED)
    # רק IOS השתנה: 20.10.4 -> 21.26.4
    expect(changes == [("IOS", "clientVersion", "20.10.4", "21.26.4")], "only IOS changed: %r" % changes)
    expect("clientVersion: '21.26.4'" in new_js, "IOS updated in text")
    # VISIONOS 0.1 הנעולה לא נגעו בה
    expect("clientVersion: '0.1'" in new_js, "VISIONOS 0.1 kept")
    expect("RealityDevice14,1" in new_js, "VISIONOS 0.1 device kept")

    # ריצה שנייה – אין שינוי
    _, changes2 = S.sync_js(new_js, ytdlp, S.PINNED)
    expect(changes2 == [], "second run is a no-op: %r" % changes2)

    # לקוח שנעלם מ-yt-dlp => כישלון
    partial = {k: v for k, v in ytdlp.items() if k != "IOS"}
    expect_exit(lambda: S.sync_js(JS, partial, S.PINNED), "missing client must fail")

    # ערך לא תקין => כישלון
    bad = {k: dict(v) for k, v in ytdlp.items()}
    bad["IOS"]["clientVersion"] = "20; rm -rf"
    expect_exit(lambda: S.sync_js(JS, bad, S.PINNED), "malformed value must fail")

    print("sync_ytdlp: ok")


if __name__ == "__main__":
    run()
