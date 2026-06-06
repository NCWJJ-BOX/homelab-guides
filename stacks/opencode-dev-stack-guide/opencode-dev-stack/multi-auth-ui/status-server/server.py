import hashlib
import re
import html
import json
import os
import time
from datetime import datetime, timedelta
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse



def fmt_dt_full(dt):
    if not dt:
        return "-"
    # Example: Mar 20, 2026 7:53 AM (no leading zero hour)
    month = dt.strftime("%b")
    day = dt.strftime("%d").lstrip("0")
    year = dt.strftime("%Y")
    hour = dt.strftime("%I").lstrip("0") or "0"
    minute = dt.strftime("%M")
    ampm = dt.strftime("%p")
    return f"{month} {day}, {year} {hour}:{minute} {ampm}"
# Data sources
ACCOUNTS_JSON = os.environ.get(
    "ACCOUNTS_JSON",
    "/home/ncwjj/.config/opencode-multi-auth/accounts.json",
)
CACHE_SECONDS = float(os.environ.get("CACHE_SECONDS", "3"))

# Highlight thresholds
EXPIRING_SOON_HOURS = int(os.environ.get("EXPIRING_SOON_HOURS", "48"))

_cache = {"ts": 0.0, "data": None, "etag": None}




def _parse_work_num(alias: str):
    if alias == 'work':
        return 0
    m = re.match(r'^work(\d+)$', alias)
    if not m:
        return None
    try:
        return int(m.group(1))
    except Exception:
        return None


def _build_alias_map(raw_aliases):
    # Return mapping raw_alias -> display_alias
    # Rule:
    # - Anything that is already work / workN keeps its number (work -> work00)
    # - Everything else is assigned workNN continuing after the max workN

    work_aliases = []
    other_aliases = []

    for a in raw_aliases:
        n = _parse_work_num(a)
        if n is None:
            other_aliases.append(a)
        else:
            work_aliases.append(a)

    width = 2

    # work aliases: normalize to workNN
    m = {}
    work_nums = []
    for a in work_aliases:
        n = _parse_work_num(a)
        if n is None:
            continue
        work_nums.append(n)
        m[a] = f"work{n:0{width}d}"

    next_n = (max(work_nums) + 1) if work_nums else 0

    # other aliases: stable ordering then map to workNN continuing sequence
    def other_key(a: str):
        mm = re.match(r"^account-(\d+)$", a)
        if mm:
            try:
                return (0, int(mm.group(1)))
            except Exception:
                return (0, a)
        return (1, a)

    others_sorted = sorted(other_aliases, key=other_key)
    for a in others_sorted:
        # find next unused number
        while f"work{next_n:0{width}d}" in set(m.values()):
            next_n += 1
        m[a] = f"work{next_n:0{width}d}"
        next_n += 1

    return m


    for a in raw_aliases:
        n = _parse_work_num(a)
        if n is None:
            other_aliases.append(a)
        else:
            work_nums.append(n)
            work_aliases.append(a)

    width = 2

    # work aliases: normalize to workNN
    m = {}
    for a in work_aliases:
        n = _parse_work_num(a)
        if n is None:
            m[a] = a
        else:
            m[a] = f'work{n:0{width}d}'

    # other aliases: accNN with stable ordering
    def other_key(a: str):
        mm = re.match(r'^account-(\d+)$', a)
        if mm:
            try:
                return (0, int(mm.group(1)))
            except Exception:
                return (0, a)
        return (1, a)

    others_sorted = sorted(other_aliases, key=other_key)
    for i, a in enumerate(others_sorted, 1):
        m[a] = f'acc{i:0{width}d}'

    return m

def _read_accounts_store():
    p = Path(ACCOUNTS_JSON)
    j = json.loads(p.read_text())

    active = j.get("activeAlias") or None
    accounts = j.get("accounts") or {}

    # expected: dict(alias -> account)
    raw_aliases = list(accounts.keys())
    alias_map = _build_alias_map(raw_aliases)

    out = []
    for alias, a in accounts.items():
        rate_limits = a.get("rateLimits") or {}
        five = rate_limits.get("fiveHour") or {}
        week = rate_limits.get("weekly") or {}
        try:
            five_limit = int(five.get("limit")) if five.get("limit") is not None else None
        except Exception:
            five_limit = None
        try:
            five_remaining = int(five.get("remaining")) if five.get("remaining") is not None else None
        except Exception:
            five_remaining = None
        try:
            five_reset_at = int(five.get("resetAt")) if five.get("resetAt") is not None else None
        except Exception:
            five_reset_at = None
        try:
            week_limit = int(week.get("limit")) if week.get("limit") is not None else None
        except Exception:
            week_limit = None
        try:
            week_remaining = int(week.get("remaining")) if week.get("remaining") is not None else None
        except Exception:
            week_remaining = None
        out.append(
            {
                "alias_raw": a.get("alias") or alias,
                "alias": alias_map.get(a.get("alias") or alias, a.get("alias") or alias),
                "email": a.get("email") or "",
                "uses": str(a.get("usageCount") or ""),
                "token_expires_ts": int(a.get("expiresAt")) if a.get("expiresAt") else None,
                "rate_limited_until_ts": int(a.get("rateLimitedUntil")) if a.get("rateLimitedUntil") else None,
                "five_hour_remaining": five_remaining,
                "five_hour_limit": five_limit,
                "five_hour_reset_at_ts": five_reset_at,
                "weekly_remaining": week_remaining,
                "weekly_limit": week_limit,
                "active": (alias == active),
            }
        )

    return active, out


def _fmt_dt_ms(ts_ms):
    if not ts_ms:
        return ""
    # store uses ms epoch
    return time.strftime("%b %d, %Y %I:%M %p", time.localtime(ts_ms / 1000.0))

def _pct(rem, lim):
    try:
        rem_i = int(rem)
        lim_i = int(lim)
    except Exception:
        return None
    if lim_i <= 0:
        return None
    return int(round((rem_i / float(lim_i)) * 100.0))


def _fmt_remaining(five_rem, five_lim, week_rem, week_lim):
    # Display only the short 5-hour remaining, like: 62% (62/100)
    fp = _pct(five_rem, five_lim)
    if fp is None:
        return ""
    try:
        fr = int(five_rem)
        fl = int(five_lim)
    except Exception:
        return ""
    return f"{fp}% ({fr}/{fl})"


def _rem_class(rem_text: str):
    # rem_text format: "NN% (x/y)" from _fmt_remaining
    m = re.match(r"^(\d+)%", rem_text or "")
    if not m:
        return ""
    try:
        pct = int(m.group(1))
    except Exception:
        return ""

    # Include boundary: 30% should be yellow (warning)
    if pct <= 10:
        return "rem-bad"
    if pct <= 30:
        return "rem-warn"
    return ""





def _etag_for(data):
    raw = json.dumps(data, ensure_ascii=True, sort_keys=True).encode("utf-8")
    return hashlib.sha256(raw).hexdigest()


def get_data():
    now = time.time()
    if _cache["data"] is None or (now - _cache["ts"]) > CACHE_SECONDS:
        active, accounts = _read_accounts_store()

        now_dt = datetime.now()
        soon_delta = timedelta(hours=EXPIRING_SOON_HOURS)
        now_ms = int(time.time() * 1000)

        rows = []
        for a in accounts:
            exp_ms = a.get("token_expires_ts")
            exp_dt = datetime.fromtimestamp(exp_ms / 1000.0) if exp_ms else None
            expiring_soon = bool(exp_dt and (exp_dt - now_dt) <= soon_delta)

            rl_ms = a.get("rate_limited_until_ts")
            rate_limited = bool(rl_ms and rl_ms > now_ms)

            rows.append(
                {
                    "alias": a.get("alias") or "",
                    "email": a.get("email") or "",
                    "uses": a.get("uses") or "",
                    "token_expires": _fmt_dt_ms(exp_ms) if exp_ms else "",
                    "token_expires_ts": exp_ms,
                    "rate_limited": rate_limited,
                    "rate_limited_until": _fmt_dt_ms(rl_ms) if rl_ms else "",
                    "rate_limited_until_ts": rl_ms,
                    "active": bool(a.get("active")),
                    "expiring_soon": expiring_soon,
                    "remaining": _fmt_remaining(a.get("five_hour_remaining"), a.get("five_hour_limit"), a.get("weekly_remaining"), a.get("weekly_limit")),
                }
            )

        # stable sort: active first, then limited, then expiring soon, then alias
        rows.sort(
            key=lambda x: (
                0 if x.get("active") else 1,
                0 if x.get("rate_limited") else 1,
                0 if x.get("expiring_soon") else 1,
                (x.get("alias") or "").lower(),
            )
        )

        data = {
            "active": active,
            "accounts": rows,
            "expiring_soon_hours": EXPIRING_SOON_HOURS,
        }

        _cache["data"] = data
        _cache["ts"] = now
        _cache["etag"] = _etag_for(data)

    return _cache["data"], _cache["ts"], _cache["etag"]


class Handler(BaseHTTPRequestHandler):
    def do_HEAD(self):
        path = urlparse(self.path).path

        if path in ("/accounts.json", "/api/accounts"):
            d, ts, etag = get_data()
            _ = d
            self.send_response(200)
            self.send_header("ETag", etag)
            self.send_header(
                "Last-Modified", time.strftime("%a, %d %b %Y %H:%M:%S GMT", time.gmtime(ts))
            )
            self.send_header("Content-Length", "0")
            self.end_headers()
            return

        if path in ("/", "/accounts", "/accounts/"):
            self.send_response(200)
            self.send_header("Content-Length", "0")
            self.end_headers()
            return

        self.send_response(404)
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_GET(self):
        path = urlparse(self.path).path

        if path in ("/", "/accounts", "/accounts/"):
            d, ts, etag = get_data()

            rows = []
            for a in d["accounts"]:
                alias_disp = html.escape(a["alias"])
                alias_raw = html.escape(a.get("alias_raw") or "")
                alias_cell = alias_disp
                if alias_raw and alias_raw != alias_disp:
                    alias_cell = f"<div class=\"alias-main\">{alias_disp}</div><div class=\"alias-sub\">{alias_raw}</div>"
                email = html.escape(a["email"])
                uses = html.escape(str(a["uses"]))
                exp = html.escape(a["token_expires"])
                rl = html.escape(a["rate_limited_until"])
                rem_raw = a.get("remaining") or ""
                rem = html.escape(rem_raw)
                rem_cls = _rem_class(rem_raw)
                if rem and rem_cls:
                    rem = f"<span class=\"{rem_cls}\">{rem}</span>"

                flags = []
                if a.get("active"):
                    flags.append("ACTIVE")
                if a.get("rate_limited"):
                    flags.append("LIMIT")
                if a.get("expiring_soon"):
                    flags.append("ใกล้หมด")

                flag_text = " ".join(flags)

                cls = []
                if a.get("active"):
                    cls.append("row-active")
                if a.get("rate_limited"):
                    cls.append("row-limit")
                if a.get("expiring_soon"):
                    cls.append("row-expiring")
                cls_attr = " ".join(cls)

                rows.append(
                    f"<tr class=\"{cls_attr}\"><td>{alias_cell}</td><td>{email}</td><td style=\"text-align:right\">{uses}</td><td>{exp}</td><td>{rl}</td><td>{rem}</td><td>{flag_text}</td></tr>"
                )

            active = html.escape(d.get("active") or "-")
            updated = html.escape(time.strftime("%Y-%m-%d %H:%M:%S", time.localtime(ts)))
            tbody = "\n".join(rows) if rows else "<tr><td colspan=7>No accounts</td></tr>"

            body = f"""<!doctype html>
<html><head>
<meta charset=utf-8>
<meta name=viewport content=\"width=device-width, initial-scale=1\">
<title>Multi Auth Accounts</title>
<style>
body{{font-family:ui-sans-serif,system-ui,-apple-system,Segoe UI,Roboto,Ubuntu,Cantarell,Noto Sans,Helvetica,Arial; padding:18px;}}
.header{{display:flex; gap:12px; align-items:baseline; flex-wrap:wrap;}}
small{{color:#555}}
.table{{width:100%; border-collapse:collapse; margin-top:12px;}}
.table th,.table td{{border:1px solid #ddd; padding:8px; font-size:14px;}}
.alias-main{{font-weight:600;}}
.alias-sub{{font-size:12px; color:#666; margin-top:2px;}}
.table th{{background:#f6f6f6; text-align:left;}}
.legend{{margin-top:10px; display:flex; gap:10px; flex-wrap:wrap;}}
.badge{{display:inline-block; padding:2px 8px; border-radius:999px; font-size:12px; border:1px solid #ddd; background:#fff;}}
.badge-active{{border-color:#0ea5e9; background:#e0f2fe; color:#075985;}}
.badge-limit{{border-color:#ef4444; background:#fee2e2; color:#991b1b;}}
.badge-expiring{{border-color:#f59e0b; background:#fef3c7; color:#92400e;}}
.row-active{{background:#ecfeff;}}
.row-limit{{background:#fee2e2;}}
.row-expiring{{background:#fef3c7;}}
 .rem-warn{{display:inline-block; padding:4px 10px; border-radius:9999px; font-weight:700; font-size:13px; line-height:1; letter-spacing:0.2px; border:1px solid #fde68a; background:#fef3c7; color:#92400e;}}
 .rem-bad{{display:inline-block; padding:4px 10px; border-radius:9999px; font-weight:700; font-size:13px; line-height:1; letter-spacing:0.2px; border:1px solid #fecaca; background:#fee2e2; color:#991b1b;}}
</style>
</head><body>
<div class=header>
<h2 style=\"margin:0\">Multi Auth Accounts</h2>
<small>Active: <span class=\"badge badge-active\">{active}</span></small>
<small>Updated: {updated}</small>
<small><a href=\"/accounts.json\">JSON</a></small>
</div>
<div class=legend>
<span class=\"badge badge-limit\">LIMIT = rate limited</span>
<span class=\"badge badge-expiring\">ใกล้หมด = token จะหมดใน {d.get("expiring_soon_hours")} ชม.</span>
<span class=\"badge badge-active\">ACTIVE = กำลังใช้งาน</span>
</div>
<table class=table>
<thead><tr><th>Alias</th><th>Email</th><th>Uses</th><th>Token Expires</th><th>Rate Limit Until</th><th>Remaining</th><th>Flags</th></tr></thead>
<tbody>
{tbody}
</tbody></table>
<script>
(function(){{
  var etag = "{etag}";
  async function tick(){{
    try{{
      var r = await fetch("/accounts.json", {{ method: "HEAD", cache: "no-store" }});
      var n = r.headers.get("etag");
      if (n && n !== etag) {{
        location.reload();
      }}
    }} catch (e) {{
      // ignore
    }}
  }}
  setInterval(tick, 5000);
}})();
</script>
</body></html>"""

            b = body.encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(b)))
            self.end_headers()
            self.wfile.write(b)
            return

        if path in ("/accounts.json", "/api/accounts"):
            d, ts, etag = get_data()
            inm = self.headers.get("If-None-Match")
            if inm == etag:
                self.send_response(304)
                self.send_header("ETag", etag)
                self.end_headers()
                return

            body = json.dumps(d, ensure_ascii=True, indent=2).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("ETag", etag)
            self.send_header(
                "Last-Modified", time.strftime("%a, %d %b %Y %H:%M:%S GMT", time.gmtime(ts))
            )
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return

        self.send_response(404)
        self.send_header("Content-Type", "text/plain; charset=utf-8")
        self.send_header("Content-Length", "9")
        self.end_headers()
        self.wfile.write(b"not found")

    def log_message(self, fmt, *args):
        return


if __name__ == "__main__":
    host = os.environ.get("HOST", "127.0.0.1")
    port = int(os.environ.get("PORT", "3436"))
    httpd = ThreadingHTTPServer((host, port), Handler)
    httpd.serve_forever()
