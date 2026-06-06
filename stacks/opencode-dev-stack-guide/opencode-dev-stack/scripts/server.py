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




def _to_int(v):
    try:
        return int(v)
    except Exception:
        return None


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
    # Some Windows editors write UTF-8 with BOM; json.loads can't parse BOM.
    j = json.loads(p.read_text(encoding="utf-8-sig"))

    strategy = (
        j.get("strategy")
        or j.get("strategyName")
        or j.get("activeStrategy")
        or j.get("selectionStrategy")
        or ""
    )
    if isinstance(strategy, dict):
        strategy = (
            strategy.get("name")
            or strategy.get("type")
            or json.dumps(strategy, ensure_ascii=True, sort_keys=True)
        )
    if strategy is None:
        strategy = ""
    strategy = str(strategy)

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
        five_limit = _to_int(five.get("limit"))
        five_remaining = _to_int(five.get("remaining"))
        five_reset_at = _to_int(five.get("resetAt"))
        week_limit = _to_int(week.get("limit"))
        week_remaining = _to_int(week.get("remaining"))
        out.append(
            {
                "alias_raw": a.get("alias") or alias,
                "alias": alias_map.get(a.get("alias") or alias, a.get("alias") or alias),
                "email": a.get("email") or "",
                "uses": str(a.get("usageCount") or ""),
                "token_expires_ts": _to_int(a.get("expiresAt")),
                "rate_limited_until_ts": _to_int(a.get("rateLimitedUntil")),
                "five_hour_remaining": five_remaining,
                "five_hour_limit": five_limit,
                "five_hour_reset_at_ts": _to_int(five_reset_at),
                "weekly_remaining": week_remaining,
                "weekly_limit": week_limit,
                "active": (alias == active),
            }
        )

    return active, strategy, out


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





def _etag_for(data):
    raw = json.dumps(data, ensure_ascii=True, sort_keys=True).encode("utf-8")
    return hashlib.sha256(raw).hexdigest()


def get_data():
    now = time.time()
    if _cache["data"] is None or (now - _cache["ts"]) > CACHE_SECONDS:
        active, strategy, accounts = _read_accounts_store()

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
            "strategy": strategy,
            "accounts_count": len(rows),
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
                rem = html.escape(a.get("remaining") or "")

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
                    """<tr class="{cls_attr}" data-alias="{alias_q}" data-email="{email_q}" data-active="{is_active}" data-limit="{is_limit}" data-expiring="{is_expiring}">
  <td>{alias_cell}</td>
  <td class="mono">{email}</td>
  <td class="num mono">{uses}</td>
  <td class="mono">{exp}</td>
  <td class="mono">{rl}</td>
  <td class="num mono">{rem}</td>
  <td>{flag_text}</td>
</tr>""".format(
                        cls_attr=cls_attr,
                        alias_q=html.escape(str(a.get("alias") or ""), quote=True),
                        email_q=html.escape(str(a.get("email") or ""), quote=True),
                        is_active="1" if a.get("active") else "0",
                        is_limit="1" if a.get("rate_limited") else "0",
                        is_expiring="1" if a.get("expiring_soon") else "0",
                        alias_cell=alias_cell,
                        email=email,
                        uses=uses,
                        exp=exp,
                        rl=rl,
                        rem=rem,
                        flag_text=flag_text,
                    )
                )

            active = html.escape(d.get("active") or "-")
            strategy = html.escape(d.get("strategy") or "-")
            accounts_count = html.escape(
                str(
                    d.get("accounts_count")
                    if d.get("accounts_count") is not None
                    else len(d.get("accounts") or [])
                )
            )
            updated = html.escape(time.strftime("%Y-%m-%d %H:%M:%S", time.localtime(ts)))
            tbody = "\n".join(rows) if rows else "<tr><td colspan=7>No accounts</td></tr>"

            body = f"""<!doctype html>
 <html lang=\"en\"><head>
 <meta charset=utf-8>
 <meta name=viewport content=\"width=device-width, initial-scale=1\">
 <title>Multi Auth Accounts</title>
 <style>
 :root{{
   --bg0:#070a10;
   --bg1:#0b1020;
   --border:rgba(255,255,255,.14);
   --text:#e8edf6;
   --muted:rgba(232,237,246,.72);
   --muted2:rgba(232,237,246,.55);
   --ok:#22c55e;
   --warn:#f59e0b;
   --bad:#ef4444;
   --info:#38bdf8;
   --shadow:0 18px 50px rgba(0,0,0,.55);
 }}
 *{{box-sizing:border-box}}
 html,body{{height:100%}}
 body{{
   margin:0;
   color:var(--text);
   background:
     radial-gradient(1200px 600px at 18% 15%, rgba(56,189,248,.16), transparent 60%),
     radial-gradient(900px 520px at 82% 10%, rgba(245,158,11,.14), transparent 60%),
     radial-gradient(700px 520px at 70% 70%, rgba(34,197,94,.12), transparent 60%),
     radial-gradient(600px 460px at 12% 82%, rgba(239,68,68,.10), transparent 60%),
     linear-gradient(180deg, var(--bg0), var(--bg1));
   font: 14px/1.45 ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, Ubuntu, Cantarell, Noto Sans, Helvetica, Arial;
 }}
 a{{color:inherit}}
 .wrap{{max-width:1200px; margin:0 auto; padding:18px;}}
 .panel{{
   border:1px solid var(--border);
   background:linear-gradient(180deg, rgba(255,255,255,.08), rgba(255,255,255,.04));
   border-radius:18px;
   box-shadow: var(--shadow);
   overflow:hidden;
 }}
 .head{{display:flex; gap:14px; align-items:flex-start; justify-content:space-between; padding:14px 14px 10px; flex-wrap:wrap;}}
 .title{{display:flex; gap:10px; align-items:baseline; flex-wrap:wrap;}}
 .title h1{{
   margin:0;
   font: 700 18px/1.2 ui-serif, Georgia, Cambria, \"Times New Roman\", Times, serif;
   letter-spacing:.2px;
 }}
 .meta{{display:flex; gap:10px; flex-wrap:wrap; align-items:center; color:var(--muted);}}
 .chip{{
   display:inline-flex;
   align-items:center;
   gap:8px;
   padding:6px 10px;
   border-radius:999px;
   border:1px solid var(--border);
   background:rgba(0,0,0,.18);
 }}
 .dot{{width:8px; height:8px; border-radius:999px; background:var(--info); box-shadow:0 0 0 4px rgba(56,189,248,.12);}}
 .dot.ok{{background:var(--ok); box-shadow:0 0 0 4px rgba(34,197,94,.12);}}
 .dot.warn{{background:var(--warn); box-shadow:0 0 0 4px rgba(245,158,11,.12);}}
 .dot.bad{{background:var(--bad); box-shadow:0 0 0 4px rgba(239,68,68,.12);}}
 .actions{{display:flex; gap:10px; flex-wrap:wrap; align-items:center;}}
 .btn{{
   appearance:none;
   border:1px solid var(--border);
   background:rgba(0,0,0,.18);
   color:var(--text);
   padding:8px 10px;
   border-radius:12px;
   text-decoration:none;
   font-weight:600;
 }}
 .btn:hover{{border-color:rgba(245,158,11,.7)}}
 .tools{{display:flex; gap:10px; flex-wrap:wrap; padding:0 14px 14px; align-items:center;}}
 .search{{flex:1; min-width:200px;}}
 input[type=\"text\"]{{
   width:100%;
   border:1px solid var(--border);
   background:rgba(0,0,0,.22);
   color:var(--text);
   padding:10px 12px;
   border-radius:14px;
   outline:none;
 }}
 input[type=\"text\"]::placeholder{{color:var(--muted2)}}
 .toggles{{display:flex; gap:10px; flex-wrap:wrap; align-items:center; color:var(--muted);}}
 .toggle{{display:inline-flex; gap:8px; align-items:center; padding:8px 10px; border-radius:14px; border:1px solid var(--border); background:rgba(0,0,0,.18); user-select:none; cursor:pointer;}}
 .toggle input{{accent-color:var(--info)}}
 .tablewrap{{overflow:auto; border-top:1px solid var(--border);}}
 table{{width:100%; border-collapse:separate; border-spacing:0; min-width:980px;}}
 th,td{{padding:10px 12px; border-bottom:1px solid rgba(255,255,255,.08); vertical-align:top;}}
 th{{
   position:sticky;
   top:0;
   z-index:5;
   text-align:left;
   font-size:12px;
   letter-spacing:.06em;
   text-transform:uppercase;
   color:var(--muted);
   background:rgba(8,10,16,.85);
   backdrop-filter: blur(10px);
 }}
 tbody tr:hover{{background:rgba(255,255,255,.04)}}
 .alias-main{{font-weight:700;}}
 .alias-sub{{font-size:12px; color:var(--muted2); margin-top:2px;}}
 .mono{{font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, \"Liberation Mono\", \"Courier New\", monospace;}}
 .num{{text-align:right;}}
 .pill{{display:inline-flex; gap:8px; align-items:center; padding:4px 10px; border-radius:999px; border:1px solid rgba(255,255,255,.16); background:rgba(0,0,0,.12); color:var(--muted); font-size:12px;}}
 .pill.ok{{border-color:rgba(34,197,94,.35); color:rgba(204,251,229,.92); background:rgba(34,197,94,.08);}}
 .pill.warn{{border-color:rgba(245,158,11,.38); color:rgba(255,237,213,.92); background:rgba(245,158,11,.10);}}
 .pill.bad{{border-color:rgba(239,68,68,.35); color:rgba(254,226,226,.92); background:rgba(239,68,68,.10);}}
 .legend{{display:flex; gap:10px; flex-wrap:wrap; padding:12px 14px 14px; color:var(--muted);}}
 .foot{{padding:10px 14px 14px; color:var(--muted2); font-size:12px;}}
 @media (max-width: 720px){{
   .wrap{{padding:14px;}}
   table{{min-width:920px;}}
 }}
 </style>
 </head><body>
 <div class=\"wrap\">
   <div class=\"panel\">
     <div class=\"head\">
       <div class=\"title\">
         <h1>Multi Auth Accounts</h1>
         <span class=\"chip\"><span class=\"dot\"></span>Updated <span class=\"mono\">{updated}</span></span>
       </div>
       <div class=\"actions\">
         <a class=\"btn\" href=\"/accounts.json\">JSON</a>
         <a class=\"btn\" href=\"/accounts\">Refresh</a>
       </div>
     </div>
     <div class=\"tools\">
       <div class=\"meta\">
         <span class=\"chip\"><span class=\"dot\"></span>Strategy <span class=\"mono\">{strategy}</span></span>
         <span class=\"chip\"><span class=\"dot ok\"></span>Active <span class=\"mono\">{active}</span></span>
         <span class=\"chip\"><span class=\"dot\"></span>Accounts <span class=\"mono\">{accounts_count}</span></span>
       </div>
       <div class=\"search\">
         <input id=\"q\" type=\"text\" placeholder=\"Search alias/email...\" autocomplete=\"off\">
       </div>
       <div class=\"toggles\">
         <label class=\"toggle\"><input id=\"t_active\" type=\"checkbox\" checked>Active</label>
         <label class=\"toggle\"><input id=\"t_limit\" type=\"checkbox\" checked>Limit</label>
         <label class=\"toggle\"><input id=\"t_exp\" type=\"checkbox\" checked>ใกล้หมด</label>
       </div>
     </div>
     <div class=\"tablewrap\">
       <table>
         <thead>
           <tr>
             <th>Alias</th>
             <th>Email</th>
             <th class=\"num\">Uses</th>
             <th>Token Expires</th>
             <th>Rate Limit Until</th>
             <th class=\"num\">Remaining</th>
             <th>Flags</th>
           </tr>
         </thead>
         <tbody id=\"rows\">
 {tbody}
         </tbody>
       </table>
     </div>
     <div class=\"legend\">
       <span class=\"pill bad\"><span class=\"dot bad\"></span>LIMIT = rate limited</span>
       <span class=\"pill warn\"><span class=\"dot warn\"></span>ใกล้หมด = token จะหมดใน {d.get("expiring_soon_hours")} ชม.</span>
       <span class=\"pill ok\"><span class=\"dot ok\"></span>ACTIVE = กำลังใช้งาน</span>
     </div>
     <div class=\"foot\">Auto-refresh: reload when ETag changes.</div>
   </div>
 </div>
 <script>
 (function(){{
   var etag = "{etag}";
   var q = document.getElementById("q");
   var tA = document.getElementById("t_active");
   var tL = document.getElementById("t_limit");
   var tE = document.getElementById("t_exp");
   var tbody = document.getElementById("rows");
   function norm(s){{ return (s || "").toLowerCase(); }}
   function apply(){{
     var term = norm(q.value).trim();
     var showA = !!tA.checked;
     var showL = !!tL.checked;
     var showE = !!tE.checked;
     var rows = tbody.querySelectorAll("tr");
     for (var i=0;i<rows.length;i++){{
       var r = rows[i];
       var a = r.getAttribute("data-alias") || "";
       var e = r.getAttribute("data-email") || "";
       var isA = r.getAttribute("data-active") === "1";
       var isL = r.getAttribute("data-limit") === "1";
       var isE = r.getAttribute("data-expiring") === "1";
       var ok = true;
       if (term){{
         var hay = norm(a) + "\\n" + norm(e);
         ok = hay.indexOf(term) !== -1;
       }}
       if (!showA && isA) ok = false;
       if (!showL && isL) ok = false;
       if (!showE && isE) ok = false;
       r.style.display = ok ? "" : "none";
     }}
   }}
   q.addEventListener("input", apply);
   tA.addEventListener("change", apply);
   tL.addEventListener("change", apply);
   tE.addEventListener("change", apply);
   apply();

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

    def log_message(self, format, *args):
        return


if __name__ == "__main__":
    host = os.environ.get("HOST", "127.0.0.1")
    port = int(os.environ.get("PORT", "3436"))
    httpd = ThreadingHTTPServer((host, port), Handler)
    httpd.serve_forever()
