# 건설·물가·원자재 지수 변동현황

건설공사비지수, 소비자물가, 원/달러 환율, 국제 구리·알루미늄·철광석 가격, D램 수출물가, 국제유가를 한 화면에서 비교하는 정적 웹사이트입니다.
GitHub Actions가 매일 아침 공공 API에서 자료를 받아 `data/data.json`을 갱신하고, GitHub Pages가 그대로 보여줍니다.

## 들어가는 자료

| 지표 | 출처 | 주기 |
|---|---|---|
| 건설공사비지수 (2020=100, 20개 공사 유형) | 한국건설기술연구원 [cost.kict.re.kr](https://cost.kict.re.kr/#/notice/file/index) 자료실 통계표 | 월 (매월 말 전월분, 최근월은 잠정) |
| 소비자물가지수 총지수 (2020=100) | 한국은행 ECOS 901Y009 | 월 |
| 원/달러 환율 (매매기준율, 월평균·일별) | 한국은행 ECOS 731Y004, 731Y001 | 월 · 영업일 |
| D램 (2020=100) | 한국은행 ECOS 402Y016 수출물가지수(품목별) DRAM, 달러기준 | 월 (다음 달 중순 공표) |
| D램 현물 (달러/개) | [DRAMeXchange](https://www.dramexchange.com/) 첫 화면 DDR5 16Gb (2Gx8) 4800/5600 세션 평균. 과거 기록은 유료라 하루씩 쌓음 | 평일 하루 2번 |
| 구리·알루미늄 (달러/톤) | 월: 한국은행 ECOS 902Y003 / 일: LME 현금결제가([Westmetall](https://www.westmetall.com/en/markdaten.php)) | 월 · 거래일 |
| 철광석 (달러/톤) | 월: 한국은행 ECOS 902Y003 / 일: CME 철광석 선물 62% Fe (Yahoo Finance, 현물 월평균보다 2~3% 낮게 나옴) | 월 · 거래일 |
| 국제유가 두바이유 (달러/배럴) | 월: 한국은행 ECOS 902Y003 / 일: 한국석유공사 [오피넷](https://www.opinet.co.kr/glopcoilSelect.do) | 월 · 거래일 |

## 처음 한 번 설정

1. **GitHub Pages 켜기**: 저장소 **Settings → Pages → Build and deployment**에서 Source를 `Deploy from a branch`, Branch를 `main` / `/(root)`로 저장합니다. 몇 분 뒤 `https://<계정>.github.io/<저장소>/` 주소가 생깁니다.
2. **한국은행 인증키 넣기 (권장)**: [ECOS Open API](https://ecos.bok.or.kr/api/)에서 무료 인증키를 발급받아 **Settings → Secrets and variables → Actions → New repository secret**에 이름 `ECOS_API_KEY`로 저장합니다. 키가 없어도 공개 샘플 키로 동작하지만 요청이 느리고 막힐 수 있습니다.
3. **바로 한 번 돌려보기**: **Actions → 데이터 갱신 → Run workflow**.

> 팀원 공유: 저장소가 공개(public)면 위 주소를 누구나 볼 수 있습니다. 비공개 저장소에서 Pages를 쓰려면 유료 플랜(Team/Enterprise)이 필요합니다.

월평균이 아직 공표되지 않은 달(예: 이번 달)은 일별 시세 평균으로 채워 '진행 중'으로 표시합니다.

## 건설공사비지수를 직접 넣고 싶을 때

자동 수집이 실패하거나 다른 자료를 쓰고 싶으면 `data/manual/construction.csv`를 만들어 올리세요. 이 파일이 있으면 가장 먼저 씁니다.

```csv
month,value
2025-01,131.10
2025-02,131.40
```

KOSIS를 대신 쓰려면 `KOSIS_API_KEY` 시크릿을 넣고 `scripts/config.json`의 `kosis.tblId`를 KOSIS 통계표 화면의 OpenAPI 정보에 맞게 고치세요. (건설기술연구원 수집이 실패했을 때만 사용됩니다.)

## 로컬에서 보기

```bash
pip install openpyxl
python scripts/fetch_data.py
python -m http.server 8000
```

브라우저에서 http://localhost:8000 을 엽니다.

## 파일 구성

- `index.html`, `assets/` — 화면 (d3.js 포함, 외부 의존 없음. 글꼴만 jsDelivr의 Pretendard)
- `data/data.json` — 자동 갱신되는 자료
- `scripts/fetch_data.py`, `scripts/config.json` — 수집 스크립트와 통계 코드
- `.github/workflows/update-data.yml` — 매일 08:41(KST) 자동 실행
