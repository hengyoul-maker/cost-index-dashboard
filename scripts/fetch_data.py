#!/usr/bin/env python3
"""공공 API에서 지표를 받아 data/data.json 을 만듭니다.

- 한국은행 ECOS: 소비자물가지수, 원/달러 환율(월평균·일별), 구리·알루미늄·철광석 가격, 두바이유, D램 수출물가지수
- 한국건설기술연구원(cost.kict.re.kr) 자료실: 건설공사비지수 통계표 엑셀 (인증키 불필요)
- 위가 실패하면 KOSIS (KOSIS_API_KEY 가 있을 때만)
- data/manual/construction.csv 가 있으면 그 파일을 가장 먼저 씁니다.
- 일별 시세: LME 구리·알루미늄 현금결제가(Westmetall), 두바이유(한국석유공사 오피넷), 원/달러(ECOS), D램 현물(DRAMeXchange),
  철광석 CME 선물 62% Fe(Yahoo Finance 차트 API)

환경변수
  ECOS_API_KEY   한국은행 ECOS 인증키 (없으면 'sample' 키로 10건씩 나눠 받음)
  KOSIS_API_KEY  KOSIS 공유서비스 인증키 (없으면 건설공사비지수 생략)
표준 라이브러리만 사용합니다.
"""
import csv
import datetime as dt
import http.cookiejar
import io
from html import unescape
import json
import re
import os
import sys
import time
import urllib.parse
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CONFIG = json.load(open(os.path.join(ROOT, "scripts", "config.json"), encoding="utf-8"))
OUT = os.path.join(ROOT, "data", "data.json")
MANUAL_CCCI = os.path.join(ROOT, "data", "manual", "construction.csv")

ECOS_KEY = os.environ.get("ECOS_API_KEY", "").strip() or "sample"
KOSIS_KEY = os.environ.get("KOSIS_API_KEY", "").strip()
START = CONFIG.get("start_month", "202001")


def http_json(url, tries=4):
    last = None
    for i in range(tries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "cost-index-site/1.0"})
            with urllib.request.urlopen(req, timeout=60) as r:
                return json.loads(r.read().decode("utf-8"))
        except Exception as e:  # noqa: BLE001
            last = e
            time.sleep(2 * (i + 1))
    raise RuntimeError(f"요청 실패: {url.split('?')[0]} ({last})")


def ecos(stat, cycle, start, end, *items):
    """ECOS StatisticSearch. sample 키는 한 번에 10건까지만 주므로 나눠 받습니다."""
    page = 10 if ECOS_KEY == "sample" else 1000
    rows, i = [], 1
    while True:
        path = "/".join([ECOS_KEY, "json", "kr", str(i), str(i + page - 1), stat, cycle, start, end, *items])
        d = http_json("https://ecos.bok.or.kr/api/StatisticSearch/" + urllib.parse.quote(path))
        if "StatisticSearch" not in d:
            msg = d.get("RESULT", {}).get("MESSAGE", d)
            raise RuntimeError(f"ECOS {stat}: {msg}")
        body = d["StatisticSearch"]
        rows += body["row"]
        i += page
        if i > body["list_total_count"]:
            break
    return {r["TIME"]: float(r["DATA_VALUE"]) for r in rows if r.get("DATA_VALUE") not in (None, "")}


def kict_ccci():
    """건설기술연구원 자료실에서 최신 '건설공사비지수 통계표' 엑셀을 받아 유형별 월 시계열을 만듭니다."""
    import openpyxl  # pip install openpyxl

    base = "https://cost.kict.re.kr"
    jar = http.cookiejar.CookieJar()
    op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
    op.addheaders = [("User-Agent", "cost-index-site/1.0")]
    op.open(base + "/getCsrfToken", timeout=60).read()
    tok = next((c.value for c in jar if c.name == "XSRF-TOKEN"), "")

    def post(path, body):
        req = urllib.request.Request(base + path, data=json.dumps(body).encode(), method="POST",
                                     headers={"Content-Type": "application/json", "X-XSRF-TOKEN": tok})
        return json.loads(op.open(req, timeout=60).read().decode("utf-8"))

    posts = post("/notice/search", {"firstCondition": "", "secondCondition": "", "keyword": ""})
    posts = [p for p in posts if p.get("board_category") == "index" and "통계표" in (p.get("fileName") or "")]
    if not posts:
        raise RuntimeError("KICT: 건설공사비지수 게시글을 찾지 못함")
    latest = max(posts, key=lambda p: p["reg_dt"])
    detail = post("/notice/get", {"board_id": latest["board_id"]})
    f = next(x for x in detail["fileList"] if "통계표" in x["file_nm"] and x["file_nm"].endswith(".xlsx"))
    url = f"{base}/file/download?fileId={f['file_id']}&fileSeq={f['file_seq']}"
    blob = op.open(url, timeout=120).read()
    ws = openpyxl.load_workbook(io.BytesIO(blob), data_only=True).worksheets[0]

    months, provisional = [], None
    for c in list(ws.iter_rows(min_row=1, max_row=1, values_only=True))[0][4:]:
        if isinstance(c, dt.datetime):
            months.append(c.strftime("%Y%m"))
        elif c:
            m = re.search(r"(\d{4})\D+(\d{1,2})", str(c))
            months.append(f"{m.group(1)}{int(m.group(2)):02d}" if m else None)
            if "잠정" in str(c) and m:
                provisional = months[-1]
        else:
            months.append(None)
    cats = {}
    for row in ws.iter_rows(min_row=2, values_only=True):
        label = next((v for v in row[:4] if v), None)
        if not label or label in cats:
            continue
        level = next(i for i, v in enumerate(row[:4]) if v)
        vals = {}
        for m, v in zip(months, row[4:]):
            if m and m >= START and isinstance(v, (int, float)):
                vals[m] = float(v)
        cats[str(label).strip()] = {"level": level, "values": vals}
    print(f"건설공사비지수: KICT '{latest['board_title']}' {len(cats)}개 유형")
    return cats, provisional, f"한국건설기술연구원 건설공사비지수 ({latest['board_title']})"


def http_text(url):
    req = urllib.request.Request(url, headers={"User-Agent": "cost-index-site/1.0"})
    with urllib.request.urlopen(req, timeout=60) as r:
        return r.read().decode("utf-8", "ignore")


def westmetall_daily(field):
    """LME 현금결제가(Cash-Settlement, 달러/톤) 일별 표. 올해 거래일 전체가 나옵니다."""
    html = http_text(f"https://www.westmetall.com/en/markdaten.php?action=table&field={field}")
    out = {}
    for d, cash in re.findall(r"<tr>\s*<td[^>]*>([^<]+)</td>\s*<td[^>]*>([^<]+)</td>", html):
        try:
            out[dt.datetime.strptime(d.strip(), "%d. %B %Y").date().isoformat()] = float(cash.replace(",", ""))
        except ValueError:
            pass
    return out


def yahoo_daily(symbol, rng="6mo"):
    """Yahoo Finance 차트 API의 일별 종가. 철광석은 공개 현물 일별 시세가 없어 CME 선물(TIO=F)을 씁니다."""
    url = f"https://query1.finance.yahoo.com/v8/finance/chart/{urllib.parse.quote(symbol)}?range={rng}&interval=1d"
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
    with urllib.request.urlopen(req, timeout=60) as r:
        res = json.loads(r.read().decode("utf-8"))["chart"]["result"][0]
    closes = res["indicators"]["quote"][0]["close"]
    return {dt.datetime.fromtimestamp(t, dt.timezone.utc).date().isoformat(): round(v, 2)
            for t, v in zip(res["timestamp"], closes) if v is not None}


def dramexchange_spot(item="DDR5 16Gb (2Gx8) 4800/5600"):
    """DRAMeXchange 첫 화면의 D램 현물가(Session Average, 달러/개). 과거 표는 없어 하루 한 값씩 쌓습니다."""
    req = urllib.request.Request("https://www.dramexchange.com/", headers={"User-Agent": "Mozilla/5.0"})
    with urllib.request.urlopen(req, timeout=60) as r:
        page = r.read().decode("utf-8", "ignore")
    text = re.sub(r"\s+", " ", unescape(re.sub(r"<[^>]+>", " ", page)))
    sec = text[text.find("DRAM Spot Price"):]
    m = re.search(r"Last Update:\s*([A-Za-z]{3})\.?\s*(\d{1,2})\s+(\d{4})", sec)
    if not m:
        raise RuntimeError("갱신 날짜를 찾지 못함")
    day = dt.datetime.strptime(f"{m.group(1)} {m.group(2)} {m.group(3)}", "%b %d %Y").date().isoformat()
    row = re.search(re.escape(item) + r"\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)", sec)
    if not row:
        raise RuntimeError(f"{item} 행을 찾지 못함")
    return {day: float(row.group(5))}


def opinet_dubai(start, end):
    """한국석유공사 오피넷 국제유가(달러/배럴) 일별 CSV에서 두바이유만."""
    form = {
        "TERM": "D", "STA_Y": start.strftime("%Y"), "STA_M": start.strftime("%m"), "STA_D": start.strftime("%d"),
        "END_Y": end.strftime("%Y"), "END_M": end.strftime("%m"), "END_D": end.strftime("%d"),
        "OILSRTCD1": "001", "OILSRTCD2": "", "OILSRTCD3": "", "OILSRTCD": "001",
        "STDDATE": start.strftime("%Y%m%d"), "ENDDATE": end.strftime("%Y%m%d"), "SEL_DIV": "div_dar",
    }
    req = urllib.request.Request("https://www.opinet.co.kr/glopcoil_csv.do", data=urllib.parse.urlencode(form).encode(),
                                 headers={"User-Agent": "cost-index-site/1.0"})
    with urllib.request.urlopen(req, timeout=60) as r:
        text = r.read().decode("cp949", "ignore")
    out = {}
    for row in csv.reader(io.StringIO(text)):
        m = re.match(r"(\d{2})년(\d{2})월(\d{2})일", row[0].strip()) if row else None
        if m and len(row) > 1 and row[1].strip():
            out[f"20{m.group(1)}-{m.group(2)}-{m.group(3)}"] = float(row[1])
    return out


def kosis_ccci():
    """KOSIS 건설공사비지수. 설정은 scripts/config.json 의 kosis 항목."""
    if os.path.exists(MANUAL_CCCI):
        out = {}
        with open(MANUAL_CCCI, encoding="utf-8-sig") as f:
            for r in csv.DictReader(f):
                m = r["month"].replace("-", "").replace(".", "")[:6]
                out[m] = float(r["value"])
        print(f"건설공사비지수: 수동 파일 {len(out)}개월")
        return out, "수동 업로드 (data/manual/construction.csv)"
    if not KOSIS_KEY:
        print("건설공사비지수: KOSIS_API_KEY 없음, 생략")
        return {}, None
    k = CONFIG["kosis"]
    q = {
        "method": "getList", "apiKey": KOSIS_KEY, "format": "json", "jsonVD": "Y",
        "orgId": k["orgId"], "tblId": k["tblId"], "prdSe": "M",
        "startPrdDe": START, "endPrdDe": dt.date.today().strftime("%Y%m"),
        "itmId": k.get("itmId", "ALL"), "objL1": k.get("objL1", "ALL"),
    }
    for extra in ("objL2", "objL3"):
        if k.get(extra):
            q[extra] = k[extra]
    d = http_json("https://kosis.kr/openapi/Param/statisticsParameterData.do?" + urllib.parse.urlencode(q))
    if isinstance(d, dict):
        raise RuntimeError(f"KOSIS: {d.get('errMsg', d)}")
    want = k.get("match_C1_NM")
    out = {}
    for r in d:
        if want and want not in (r.get("C1_NM") or ""):
            continue
        try:
            out[r["PRD_DE"]] = float(r["DT"])
        except (KeyError, ValueError):
            pass
    print(f"건설공사비지수: KOSIS {len(out)}개월")
    return out, "KOSIS (한국건설기술연구원 건설공사비지수)"


def main():
    today = dt.date.today()
    end_m = today.strftime("%Y%m")
    e = CONFIG["ecos"]
    cpi = ecos(e["cpi"]["stat"], "M", START, end_m, *e["cpi"]["items"])
    fx = ecos(e["usdkrw_m"]["stat"], "M", START, end_m, *e["usdkrw_m"]["items"])
    cu = ecos(e["copper"]["stat"], "M", START, end_m, *e["copper"]["items"])
    oil = ecos(e["oil"]["stat"], "M", START, end_m, *e["oil"]["items"])
    al = ecos(e["aluminum"]["stat"], "M", START, end_m, *e["aluminum"]["items"])
    dram = ecos(e["dram"]["stat"], "M", START, end_m, *e["dram"]["items"])
    fe = ecos(e["ironore"]["stat"], "M", START, end_m, *e["ironore"]["items"])
    d0 = today - dt.timedelta(days=CONFIG.get("daily_days", 150))
    fx_d = ecos(e["usdkrw_d"]["stat"], "D", d0.strftime("%Y%m%d"), today.strftime("%Y%m%d"), *e["usdkrw_d"]["items"])
    fx_d = {f"{k[:4]}-{k[4:6]}-{k[6:]}": v for k, v in fx_d.items()}

    # 일별 시세: 하나가 실패해도 나머지는 갱신하고, 실패한 것은 직전 값을 유지합니다.
    prev_daily = {}
    if os.path.exists(OUT):
        prev_daily = json.load(open(OUT, encoding="utf-8")).get("daily") or {}
    daily = {"usdkrw": fx_d}
    for key, fn in (("copper", lambda: westmetall_daily("LME_Cu_cash")),
                    ("aluminum", lambda: westmetall_daily("LME_Al_cash")),
                    ("ironore", lambda: yahoo_daily("TIO=F")),
                    ("dubai", lambda: opinet_dubai(d0, today)),
                    ("dram", dramexchange_spot)):
        try:
            got = fn()
            if not got:
                raise RuntimeError("빈 응답")
            merged = {r["date"]: r["v"] for r in prev_daily.get(key, [])}
            merged.update(got)
            daily[key] = merged
            print(f"일별 {key}: {len(got)}일, 최근 {max(got)}")
        except Exception as ex:  # noqa: BLE001
            print(f"경고: 일별 {key} 실패 - {ex}", file=sys.stderr)
            daily[key] = {r["date"]: r["v"] for r in prev_daily.get(key, [])}
    cut = d0.isoformat()
    daily = {k: [{"date": d, "v": v} for d, v in sorted(vals.items()) if d >= cut] for k, vals in daily.items()}
    print(f"ECOS: 소비자물가 {len(cpi)} · 환율 {len(fx)} · 구리 {len(cu)} · 유가 {len(oil)} · 일별환율 {len(fx_d)}")

    cats, provisional, ccci_src = {}, None, None
    if not os.path.exists(MANUAL_CCCI):
        try:
            cats, provisional, ccci_src = kict_ccci()
        except Exception as ex:  # noqa: BLE001
            print(f"경고: KICT 실패 - {ex}", file=sys.stderr)
    if not cats:
        try:
            vals, ccci_src = kosis_ccci()
            if vals:
                cats = {"건설": {"level": 0, "values": vals}}
        except Exception as ex:  # noqa: BLE001
            print(f"경고: {ex}", file=sys.stderr)
    if not cats and os.path.exists(OUT):  # 모두 실패하면 직전 값을 유지
        prev = json.load(open(OUT, encoding="utf-8"))
        for name, c in (prev.get("ccci_categories") or {}).items():
            cats[name] = {"level": c["level"], "values": {m.replace("-", ""): v for m, v in c["values"].items()}}
        provisional = (prev.get("ccci_provisional") or "").replace("-", "") or None
        ccci_src = prev.get("sources", {}).get("ccci")
    ccci = next(iter(cats.values()))["values"] if cats else {}

    months = sorted(set(cpi) | set(fx) | set(cu) | set(oil) | set(al) | set(dram) | set(fe) | set(ccci))
    monthly = []
    for m in months:
        monthly.append({
            "month": f"{m[:4]}-{m[4:6]}",
            "cpi": cpi.get(m), "usdkrw": fx.get(m), "copper_usd": cu.get(m), "oil_dubai": oil.get(m), "aluminum_usd": al.get(m), "dram": dram.get(m), "ironore_usd": fe.get(m), "ccci": ccci.get(m),
        })
    data = {
        "updated_at": dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "sources": {
            "cpi": "한국은행 ECOS 901Y009 소비자물가지수 총지수 (2020=100)",
            "usdkrw": "한국은행 ECOS 731Y004 원/미국달러 매매기준율 월평균",
            "usdkrw_daily": "한국은행 ECOS 731Y001 원/미국달러 매매기준율 일별",
            "aluminum_usd": "한국은행 ECOS 902Y003 국제상품가격 알루미늄 (달러/톤)",
            "dram": "한국은행 ECOS 402Y016 수출물가지수(품목별) DRAM, 달러기준 (2020=100)",
            "ironore_usd": "한국은행 ECOS 902Y003 국제상품가격 철광석 (달러/톤)",
            "ironore_daily": "CME 철광석 선물 62% Fe CFR China (Yahoo Finance, 달러/톤)",
            "copper_daily": "LME 구리 현금결제가 (Westmetall 게재, 달러/톤)",
            "aluminum_daily": "LME 알루미늄 현금결제가 (Westmetall 게재, 달러/톤)",
            "dram_daily": "DRAMeXchange D램 현물가 DDR5 16Gb (2Gx8) 4800/5600 세션 평균 (달러/개)",
            "dubai_daily": "한국석유공사 오피넷 국제유가 두바이유 (달러/배럴)",
            "copper_usd": "한국은행 ECOS 902Y003 국제상품가격 구리 (달러/톤)",
            "oil_dubai": "한국은행 ECOS 902Y003 국제상품가격 두바이유 (달러/배럴)",
            "ccci": ccci_src,
        },
        "monthly": monthly,
        "ccci_categories": {
            name: {"level": c["level"], "values": {f"{m[:4]}-{m[4:]}": v for m, v in sorted(c["values"].items())}}
            for name, c in cats.items()
        },
        "ccci_provisional": f"{provisional[:4]}-{provisional[4:]}" if provisional else None,
        "daily": daily,
    }
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=1)
    print(f"저장: {OUT} ({len(monthly)}개월, 최근 {monthly[-1]['month'] if monthly else '-'})")


if __name__ == "__main__":
    main()
