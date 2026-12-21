#!/usr/bin/env python3
"""공공 API에서 지표를 받아 data/data.json 을 만듭니다.

- 한국은행 ECOS: 소비자물가지수, 원/달러 환율(월평균·일별), 국제 구리 가격, 두바이유
- 한국건설기술연구원(cost.kict.re.kr) 자료실: 건설공사비지수 통계표 엑셀 (인증키 불필요)
- 위가 실패하면 KOSIS (KOSIS_API_KEY 가 있을 때만)
- data/manual/construction.csv 가 있으면 그 파일을 가장 먼저 씁니다.
- 대한건설협회(www.cak.or.kr) 건설업 임금실태조사 보고서: 내선전공 등 직종별 노임단가 (연 2회, 1월·9월 적용)

환경변수
  ECOS_API_KEY   한국은행 ECOS 인증키 (없으면 'sample' 키로 10건씩 나눠 받음)
  KOSIS_API_KEY  KOSIS 공유서비스 인증키 (없으면 건설공사비지수 생략)
표준 라이브러리만 사용합니다.
"""
import csv
import datetime as dt
import http.cookiejar
import io
import json
import re
import shutil
import subprocess
import tempfile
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


CAK = "https://www.cak.or.kr"
CAK_BOARD = CAK + "/lay1/bbs/S1T41C42/A/14"
DATE_RE = re.compile(r"(20\d{2})\.\s?(\d{1,2})\.\s?1\b")
NUM_RE = re.compile(r"^\d{1,3}(?:,\d{3})+$")


def http_text(url):
    req = urllib.request.Request(url, headers={"User-Agent": "cost-index-site/1.0"})
    with urllib.request.urlopen(req, timeout=60) as r:
        return r.read().decode("utf-8", "ignore")


def http_bytes(url):
    req = urllib.request.Request(url, headers={"User-Agent": "cost-index-site/1.0"})
    with urllib.request.urlopen(req, timeout=120) as r:
        return r.read()


def cak_reports(pages=3):
    """임금실태조사 보고서 게시글 목록: [(정렬키, article_seq, 제목)] 최신순."""
    seen, out = set(), []
    for p in range(1, pages + 1):
        html = http_text(f"{CAK_BOARD}/list.do?cpage={p}&rows=10")
        for m in re.finditer(r'view\.do\?article_seq=(\d+)[^"]*"[^>]*>(.*?)</a>', html, re.S):
            title = re.sub(r"<[^>]+>|\s+", " ", m.group(2)).strip()
            y = re.search(r"(20\d{2})\s*년?\s*(상|하)반기", title)
            if m.group(1) in seen or "보고서" not in title or not y:
                continue
            seen.add(m.group(1))
            out.append(((int(y.group(1)), y.group(2) == "하"), m.group(1), title))
    return sorted(out, reverse=True)


def _pick(dates, nums):
    return {f"{y}-{int(mo):02d}": int(n.replace(",", "")) for (y, mo), n in zip(dates, nums)}


def wages_from_tokens(tokens, job):
    """표의 칸 단위 텍스트에서 '직종번호, 직종명, 금액×4' 를 찾고, 그 앞의 날짜 머리글 4개와 짝짓습니다."""
    for i, t in enumerate(tokens):
        if re.sub(r"\s+", "", t) != job or i == 0 or not re.fullmatch(r"\d{4}", tokens[i - 1].strip()):
            continue
        nums = [x.strip() for x in tokens[i + 1:i + 5]]
        if len(nums) < 4 or not all(NUM_RE.match(x) for x in nums):
            continue
        for j in range(i - 1, 3, -1):
            ds = [DATE_RE.search(x) for x in tokens[j - 3:j + 1]]
            if all(ds) and all(DATE_RE.fullmatch(x.strip()) for x in tokens[j - 3:j + 1]):
                return _pick([d.groups() for d in ds], nums)
    return {}


def wages_from_lines(lines, job):
    """pdftotext 줄 단위 텍스트용. 글자 사이 공백을 지우고 직종명을 찾습니다."""
    for i, line in enumerate(lines):
        if not re.match(r"^\s*\d{4}\s", line) or not re.sub(r"\s+", "", line)[4:].startswith(job):
            continue
        nums = re.findall(r"\d{1,3}(?:,\d{3})+", line)
        if len(nums) < 4:
            continue
        for j in range(i - 1, -1, -1):
            ds = DATE_RE.findall(lines[j])
            if len(ds) >= 4:
                return _pick(ds[:4], nums[:4])
    return {}


def cak_report_wages(seq, jobs):
    html = http_text(f"{CAK_BOARD}/view.do?article_seq={seq}")
    files = sorted(set(re.findall(r"download\.do\?uuid=([^\"&]+)", html)))
    hwpx = [f for f in files if f.endswith(".hwpx")]
    pdf = [f for f in files if f.endswith(".pdf")]
    if hwpx:
        import zipfile
        z = zipfile.ZipFile(io.BytesIO(http_bytes(f"{CAK}/download.do?uuid={hwpx[0]}")))
        xml = "".join(z.read(n).decode("utf-8") for n in z.namelist() if n.startswith("Contents/section"))
        tokens = re.findall(r"<hp:t>([^<]*)</hp:t>", xml)
        return {job: wages_from_tokens(tokens, job) for job in jobs}
    if pdf and shutil.which("pdftotext"):
        with tempfile.TemporaryDirectory() as d:
            fp = os.path.join(d, "r.pdf")
            open(fp, "wb").write(http_bytes(f"{CAK}/download.do?uuid={pdf[0]}"))
            txt = subprocess.run(["pdftotext", "-layout", fp, "-"], capture_output=True, text=True, check=True).stdout
        lines = txt.splitlines()
        return {job: wages_from_lines(lines, job) for job in jobs}
    return {job: {} for job in jobs}


def cak_wages(prev):
    """직종별 노임단가 {직종: {"YYYY-MM": 원}}. 이전 값에 최신 보고서를 덧붙이고, 2020년부터 빈 곳은 예전 보고서로 채웁니다."""
    jobs = CONFIG.get("wage_jobs", ["내선전공"])
    out = {job: dict((prev or {}).get(job, {})) for job in jobs}
    start = f"{START[:4]}-{START[4:]}"
    fresh = {job: set() for job in jobs}  # 이번 실행에서 더 최신 보고서가 이미 정한 값
    for _, seq, title in cak_reports():
        got = cak_report_wages(seq, jobs)
        new = sum(1 for job in jobs for m in got[job] if m not in out[job])
        for job in jobs:
            for m, v in got[job].items():
                if m not in fresh[job]:  # 최신 보고서 값(재공표 포함)이 우선
                    out[job][m] = v
                    fresh[job].add(m)
        print(f"노임단가: {title} → {sum(len(v) for v in got.values())}개 값 (새 값 {new})")
        covered = all(any(m <= start for m in out[job]) for job in jobs)
        if covered and new == 0:
            break
    return {job: dict(sorted(v.items())) for job, v in out.items()}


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
    d_start = (today - dt.timedelta(days=120)).strftime("%Y%m%d")
    fx_d = ecos(e["usdkrw_d"]["stat"], "D", d_start, today.strftime("%Y%m%d"), *e["usdkrw_d"]["items"])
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

    prev_wages = None
    if os.path.exists(OUT):
        prev_wages = json.load(open(OUT, encoding="utf-8")).get("wages")
    try:
        wages = cak_wages(prev_wages)
    except Exception as ex:  # noqa: BLE001
        print(f"경고: 노임단가 실패 - {ex}", file=sys.stderr)
        wages = prev_wages or {}

    months = sorted(set(cpi) | set(fx) | set(cu) | set(oil) | set(ccci))
    monthly = []
    for m in months:
        monthly.append({
            "month": f"{m[:4]}-{m[4:6]}",
            "cpi": cpi.get(m), "usdkrw": fx.get(m), "copper_usd": cu.get(m), "oil_dubai": oil.get(m), "ccci": ccci.get(m),
        })
    data = {
        "updated_at": dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "sources": {
            "cpi": "한국은행 ECOS 901Y009 소비자물가지수 총지수 (2020=100)",
            "usdkrw": "한국은행 ECOS 731Y004 원/미국달러 매매기준율 월평균",
            "usdkrw_daily": "한국은행 ECOS 731Y001 원/미국달러 매매기준율 일별",
            "copper_usd": "한국은행 ECOS 902Y003 국제상품가격 구리 (달러/톤)",
            "oil_dubai": "한국은행 ECOS 902Y003 국제상품가격 두바이유 (달러/배럴)",
            "wages": "대한건설협회 건설업 임금실태조사 (직종별 평균임금, 1월·9월 적용)",
            "ccci": ccci_src,
        },
        "monthly": monthly,
        "ccci_categories": {
            name: {"level": c["level"], "values": {f"{m[:4]}-{m[4:]}": v for m, v in sorted(c["values"].items())}}
            for name, c in cats.items()
        },
        "ccci_provisional": f"{provisional[:4]}-{provisional[4:]}" if provisional else None,
        "wages": wages,
        "daily_fx": [{"date": f"{d[:4]}-{d[4:6]}-{d[6:]}", "usdkrw": v} for d, v in sorted(fx_d.items())],
    }
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=1)
    print(f"저장: {OUT} ({len(monthly)}개월, 최근 {monthly[-1]['month'] if monthly else '-'})")


if __name__ == "__main__":
    main()
