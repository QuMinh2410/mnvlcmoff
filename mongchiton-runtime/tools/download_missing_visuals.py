#!/usr/bin/env python3
"""
Tự động quét toàn bộ ID icon từ các hệ thống mới (Mỹ Nhân, Võ Học+, Vũ Dực, Pháp Bảo,
39 vật phẩm mới...) và tải những file còn thiếu từ CDN program526 thẳng vào repo H5:
  - mongchiton-runtime/client/cdn-mct.tepaylink.vn/h5/res/data/ico_jpg/icon_<id>.jpg
  - mongchiton-runtime/client/cdn-mct.tepaylink.vn/h5/res/data/ico_big/ico<id>.png

Cách chạy (từ thư mục gốc repo hoặc trong mongchiton-runtime/tools):
  python download_missing_visuals.py
"""
import json
import os
import urllib.request

BASE_CDN = "http://cdn.mongkiemhiep.net/eflashdir0918/"
HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
    "Referer": f"{BASE_CDN}program526/game/TGameLoader.swf",
}

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
RUNTIME_DIR = os.path.dirname(SCRIPT_DIR)
DATA_DIR = os.path.join(RUNTIME_DIR, "server", "data")
SMALL_DIR = os.path.join(RUNTIME_DIR, "client", "cdn-mct.tepaylink.vn", "h5", "res", "data", "ico_jpg")
BIG_DIR = os.path.join(RUNTIME_DIR, "client", "cdn-mct.tepaylink.vn", "h5", "res", "data", "ico_big")

os.makedirs(SMALL_DIR, exist_ok=True)
os.makedirs(BIG_DIR, exist_ok=True)


def decode_bytes(data: bytes) -> bytes:
    """CodeMixer.decodeBytes: XOR 39 byte với 121, nhảy 297 byte."""
    buf = bytearray(data)
    n = len(buf)
    a, b, c = 121, 39, 297
    i = 0
    while i < n:
        end = min(i + b, n)
        for j in range(i, end):
            buf[j] ^= a
        i = end + c
    return bytes(buf)


def is_valid_image(data: bytes) -> bool:
    return data.startswith(b"\xff\xd8\xff") or data.startswith(b"\x89PNG")


def fetch(url: str):
    try:
        req = urllib.request.Request(url, headers=HEADERS)
        with urllib.request.urlopen(req, timeout=15) as resp:
            raw = resp.read()
        if is_valid_image(raw):
            return raw
        dec = decode_bytes(raw)
        if is_valid_image(dec):
            return dec
        return None
    except Exception:
        return None


def collect_ids():
    small_ids, big_ids = set(), set()

    def load_json(name):
        p = os.path.join(DATA_DIR, name)
        if not os.path.exists(p):
            return None
        with open(p, "r", encoding="utf-8") as f:
            return json.load(f)

    # 1. Mỹ Nhân (45 chân dung)
    mr = load_json("meiren.json")
    if mr:
        for m in mr.get("meirens", []):
            if m.get("icon"):
                small_ids.add(int(m["icon"]))
            if m.get("iconBig"):
                big_ids.add(int(m["iconBig"]))

    # 2. 39 vật phẩm mới từ goodmodel.xml
    ex = load_json("extra-items.json")
    if ex:
        for it in ex.get("items", []):
            if it.get("icon"):
                small_ids.add(int(it["icon"]))
            if it.get("iconBig"):
                big_ids.add(int(it["iconBig"]))

    # 3. Pháp Bảo & Vũ Dực & Võ Học+
    fb = load_json("fabao.json")
    if fb:
        for it in fb.get("items", []):
            if it.get("icon"):
                small_ids.add(int(it["icon"]))
            if it.get("iconBig"):
                big_ids.add(int(it["iconBig"]))

    cb = load_json("chibang.json")
    if cb:
        for b in cb.get("branches", {}).values():
            if b.get("icon"):
                small_ids.add(int(b["icon"]))
            if b.get("iconBig"):
                big_ids.add(int(b["iconBig"]))

    ma = load_json("martial-arts.json")
    if ma:
        for t in ma.get("jiuyang", []):
            if t.get("icon"):
                small_ids.add(int(t["icon"]))
                big_ids.add(int(t["icon"]))

    return sorted(small_ids), sorted(big_ids)


def main():
    from concurrent.futures import ThreadPoolExecutor

    small_ids, big_ids = collect_ids()
    # 60001..60009 là ID nội bộ trong SWF Cửu Dương, không nằm trong ico_jpg/ico_big
    small_ids = [i for i in small_ids if not (60001 <= i <= 60009)]
    big_ids = [i for i in big_ids if not (60001 <= i <= 60009)]
    missing_small = [i for i in small_ids if not os.path.exists(os.path.join(SMALL_DIR, f"icon_{i}.jpg"))]
    missing_big = [i for i in big_ids if not os.path.exists(os.path.join(BIG_DIR, f"ico{i}.png"))]

    print(f"Tổng ID cần kiểm tra: {len(small_ids)} icon nhỏ, {len(big_ids)} icon lớn.")
    print(f"Còn thiếu trong repo: {len(missing_small)} icon nhỏ, {len(missing_big)} icon lớn (chạy 12 luồng)...\n")

    def dl_small(i):
        data = fetch(f"{BASE_CDN}res/data/ico_jpg/icon_{i}.jpg") or fetch(f"{BASE_CDN}res/data/ico_jpg/icon_{i}.tse")
        if data:
            with open(os.path.join(SMALL_DIR, f"icon_{i}.jpg"), "wb") as f:
                f.write(data)
            print(f"  [Small OK] icon_{i}.jpg")
            return 1
        return 0

    def dl_big(i):
        data = fetch(f"{BASE_CDN}res/data/ico_big/ico{i}.png") or fetch(f"{BASE_CDN}res/data/ico_big/ico{i}.tse")
        if data:
            with open(os.path.join(BIG_DIR, f"ico{i}.png"), "wb") as f:
                f.write(data)
            print(f"  [Big   OK] ico{i}.png")
            return 1
        return 0

    with ThreadPoolExecutor(max_workers=12) as pool:
        ok_s = sum(pool.map(dl_small, missing_small))
        ok_b = sum(pool.map(dl_big, missing_big))

    print(f"\nHoàn tất! Đã bổ sung {ok_s}/{len(missing_small)} icon nhỏ và {ok_b}/{len(missing_big)} icon lớn vào repo.")
    print("Chỉ cần F5 lại trình duyệt là toàn bộ hình ảnh mới tự hiện ngay!")


if __name__ == "__main__":
    main()
