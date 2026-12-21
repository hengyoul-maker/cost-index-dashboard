(() => {
  'use strict';
  const SERIES = [
    { key: 'ccci', name: '건설공사비지수', short: '공사비', unit: '2020=100', dp: 2, color: 'var(--c-ccci)' },
    { key: 'cpi', name: '소비자물가', short: '물가', unit: '2020=100', dp: 2, color: 'var(--c-cpi)' },
    { key: 'fx', name: '원/달러 환율', short: '환율', unit: '원', dp: 1, color: 'var(--c-fx)', daily: 'usdkrw' },
    { key: 'cu', name: '구리', unit: '달러/톤', dp: 0, color: 'var(--c-cu)', daily: 'copper' },
    { key: 'al', name: '알루미늄', unit: '달러/톤', dp: 0, color: 'var(--c-al)', daily: 'aluminum' },
    { key: 'oil', name: '국제유가(두바이)', short: '유가', unit: '달러/배럴', dp: 2, color: 'var(--c-oil)', daily: 'dubai' },
    { key: 'dram', name: 'D램(수출물가)', short: 'D램', unit: '2020=100', dp: 1, color: 'var(--c-ni)', daily: 'dram', noMtd: true, kpiMonthly: true, dailyName: 'D램 현물(DDR5 16Gb)', dailyUnit: '달러/개', dailyDp: 2 },
    // 철광석 일별은 CME 선물이라 월평균(현물)과 수준이 달라, 월별 차트의 '진행 중' 값에는 쓰지 않습니다(noMtd).
    { key: 'fe', name: '철광석', unit: '달러/톤', dp: 2, color: 'var(--c-fe)', daily: 'ironore', noMtd: true },
  ];
  const S = Object.fromEntries(SERIES.map((s) => [s.key, s]));
  const nm = (k) => k === 'ccci' && state.cat && state.cat !== '건설' ? `${S[k].name}(${state.cat})` : S[k].name;
  const state = { range: 0, base: '2020', visible: {}, cat: null, gran: 'month', split: true, log: true };
  // 나눠 보기 묶음: 움직임이 작은 국내 비용 지표·환율과 크게 출렁이는 국제 원자재를 따로 그립니다.
  const GROUPS = [
    { box: 'chart-a', keys: ['cpi', 'ccci'] },
    { box: 'chart-b', keys: ['fx', 'oil', 'cu', 'al'] },
    { box: 'chart-c', keys: ['fe', 'dram'] },
  ];
  const $ = (id) => document.getElementById(id);
  const parse = d3.utcParse('%Y-%m');
  const parseD = d3.utcParse('%Y-%m-%d');
  const fmt = (k, v) => v == null ? '—' : d3.format(',.' + S[k].dp + 'f')(v);
  const pct = (v) => v == null || !isFinite(v) ? '—' : (v > 0 ? '+' : '') + v.toFixed(1) + '%';
  const cls = (v) => v == null ? 'flat' : v > 0.05 ? 'up' : v < -0.05 ? 'down' : 'flat';
  const ym = (m) => { const [y, mm] = m.split('-'); return `${y}년 ${+mm}월`; };
  const tip = $('tip');
  let DATA, rows, keys;

  function el(tag, attrs = {}, ...kids) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === 'style') e.style.cssText = v; else if (k === 'class') e.className = v; else e.setAttribute(k, v);
    }
    kids.flat().forEach((c) => c != null && e.append(c));
    return e;
  }

  function showTip(ev, children) {
    tip.replaceChildren(...children);
    tip.hidden = false;
    const pad = 14, w = tip.offsetWidth, h = tip.offsetHeight;
    let x = ev.clientX + pad, y = ev.clientY + pad;
    if (x + w > innerWidth - 8) x = ev.clientX - w - pad;
    if (y + h > innerHeight - 8) y = ev.clientY - h - pad;
    tip.style.left = Math.max(8, x) + 'px';
    tip.style.top = Math.max(8, y) + 'px';
  }
  const hideTip = () => { tip.hidden = true; };
  const tipRow = (k, val, raw) => el('div', { class: 'r' },
    el('span', {}, el('i', { style: `--c:${S[k].color}` }), nm(k)),
    el('span', {}, val, raw ? el('span', { class: 'raw' }, raw) : null));

  // ---------- data ----------
  function prepare(d) {
    const cats = d.ccci_categories || {};
    const cv = state.cat && cats[state.cat] ? cats[state.cat].values : null;
    const r = d.monthly.map((m) => ({
      month: m.month,
      ccci: cv ? (cv[m.month] ?? null) : m.ccci, cpi: m.cpi, fx: m.usdkrw, cu: m.copper_usd, al: m.aluminum_usd, oil: m.oil_dubai,
      dram: m.dram, fe: m.ironore_usd,
    }));
    // 아직 월평균이 공표되지 않은 달은 일별 시세의 평균(진행 중)으로 채웁니다.
    SERIES.filter((s) => s.daily && !s.noMtd).forEach((s) => {
      const days = (d.daily || {})[s.daily] || [];
      let lastM = null;
      r.forEach((x) => { if (x[s.key] != null) lastM = x.month; });
      d3.groups(days, (p) => p.date.slice(0, 7)).forEach(([mon, list]) => {
        if (lastM && mon <= lastM) return;
        let row = r.find((x) => x.month === mon);
        if (!row) { row = { month: mon }; r.push(row); }
        row[s.key] = d3.mean(list, (p) => p.v);
        row.mtd = row.mtd || {};
        row.mtd[s.key] = { n: list.length, to: list[list.length - 1].date };
      });
    });
    r.sort((a, b) => d3.ascending(a.month, b.month));
    keys = SERIES.map((s) => s.key).filter((k) => r.some((x) => x[k] != null));
    keys.forEach((k) => { if (state.visible[k] == null) state.visible[k] = true; });
    return r;
  }
  const lastOf = (k) => { for (let i = rows.length - 1; i >= 0; i--) if (rows[i][k] != null) return rows[i]; return null; };
  const arrow = (v) => v > 0.05 ? '▲ ' : v < -0.05 ? '▼ ' : '';
  // 올해 들어 지금까지의 평균을 작년 한 해 평균과 비교합니다(작년 자료가 12개월 다 있을 때만).
  const yearAvgOf = (k, r) => {
    if (!r) return null;
    const yr = +r.month.slice(0, 4);
    const cur = rows.filter((x) => x.month.startsWith(yr + '-') && x[k] != null);
    const prev = rows.filter((x) => x.month.startsWith((yr - 1) + '-') && x[k] != null);
    if (!cur.length || prev.length < 12) return null;
    const n = +cur[cur.length - 1].month.slice(5);
    return { v: (d3.mean(cur, (x) => x[k]) / d3.mean(prev, (x) => x[k]) - 1) * 100, label: `${String(yr).slice(2)}년 1~${n}월 ÷ ${String(yr - 1).slice(2)}년` };
  };
  const yoyOf = (k, r) => {
    if (!r) return null;
    const [y, m] = r.month.split('-');
    const p = rows.find((x) => x.month === `${+y - 1}-${m}`);
    return p && p[k] != null ? (r[k] / p[k] - 1) * 100 : null;
  };

  // ---------- header ----------
  function renderHeader() {
    const u = new Date(DATA.updated_at);
    $('updated').textContent = d3.timeFormat('%Y.%m.%d %H:%M')(u);
    // 지표마다 최신 시점이 달라(공사비지수 10월, 물가 11월, 시세는 이번 달 진행 중) 각자의 시점을 괄호로 밝힙니다.
    const lead = $('takeaway');
    lead.replaceChildren();
    keys.forEach((k) => {
      const r = lastOf(k);
      let when = '';
      if (r && r.mtd && r.mtd[k]) when = `${+r.month.slice(5)}월 1~${+r.mtd[k].to.slice(8)}일 평균`;
      else if (r) when = `${+r.month.slice(5)}월`;
      const y = yoyOf(k, r), a = yearAvgOf(k, r);
      lead.append(el('div', { class: 'tk', style: `--c:${S[k].color}` },
        el('div', { class: 'tk-n' }, nm(k)),
        el('div', { class: 'tk-v ' + cls(y) }, arrow(y) + pct(y)),
        el('div', { class: 'tk-s' }, `전년 같은 달 · ${when}`),
        el('div', { class: 'tk-a', title: a ? `올해 평균 ÷ 작년 평균 (${a.label})` : '' }, el('span', {}, '연평균 대비'), el('b', { class: cls(a && a.v) }, a ? arrow(a.v) + pct(a.v) : '—'))));
    });
    const src = Object.values(DATA.sources).filter(Boolean);
    $('sources').textContent = src.join(' · ');
    $('ccci-note').hidden = keys.includes('ccci');
  }

  // ---------- KPI cards ----------
  function renderKpis() {
    const box = $('kpis');
    box.replaceChildren();
    keys.forEach((k) => {
      if (S[k].daily && !S[k].kpiMonthly && dailyOf(k).length) { box.append(dailyCard(k)); return; }
      const r = lastOf(k), y = yoyOf(k, r);
      const spark = el('div');
      const card = el('div', { class: 'kpi', style: `--c:${S[k].color}` },
        el('div', { class: 'label' }, el('span', {}, S[k].name, k === 'ccci' && state.cat && state.cat !== '건설' ? el('span', { class: 'cat' }, state.cat) : null),
          el('small', {}, r ? r.month.replace('-', '.') : '', k === 'ccci' && r && r.month === DATA.ccci_provisional ? el('span', { class: 'prov' }, '잠정') : null)),
        el('div', { class: 'val' }, fmt(k, r && r[k]), el('span', { class: 'unit' }, S[k].unit)),
        el('div', { class: 'chg ' + cls(y) }, (y > 0 ? '▲ ' : y < 0 ? '▼ ' : '') + pct(y), el('span', { class: 'sub' }, '전년 동월 대비'), el('span', { class: 'sub-s' }, '전년비')),
        spotLine(k),
        spark);
      box.append(card);
      const pts = rows.filter((x) => x[k] != null).slice(-24);
      const W = 200, H = 34;
      const x = d3.scaleLinear().domain([0, pts.length - 1]).range([2, W - 2]);
      const yy = d3.scaleLinear().domain(d3.extent(pts, (p) => p[k])).range([H - 3, 3]);
      const svg = d3.select(spark).append('svg').attr('class', 'spark').attr('viewBox', `0 0 ${W} ${H}`).attr('preserveAspectRatio', 'none').attr('aria-hidden', 'true');
      svg.append('path').attr('d', d3.area().x((p, i) => x(i)).y0(H).y1((p) => yy(p[k]))(pts)).style('fill', S[k].color).style('opacity', .12);
      svg.append('path').attr('d', d3.line().x((p, i) => x(i)).y((p) => yy(p[k]))(pts)).style('stroke', S[k].color).attr('fill', 'none').attr('stroke-width', 1.8).attr('vector-effect', 'non-scaling-stroke');
    });
  }

  const dailyOf = (k) => ((DATA.daily || {})[S[k].daily] || []).map((p) => ({ t: parseD(p.date), v: p.v, date: p.date }));
  const md = (date) => `${+date.slice(5, 7)}.${date.slice(8)}`;
  function sparkline(box, pts, k) {
    const W = 200, H = 34;
    const x = d3.scaleLinear().domain([0, pts.length - 1]).range([2, W - 2]);
    const yy = d3.scaleLinear().domain(d3.extent(pts)).range([H - 3, 3]);
    const svg = d3.select(box).append('svg').attr('class', 'spark').attr('viewBox', `0 0 ${W} ${H}`).attr('preserveAspectRatio', 'none').attr('aria-hidden', 'true');
    svg.append('path').attr('d', d3.area().x((p, i) => x(i)).y0(H).y1((p) => yy(p))(pts)).style('fill', S[k].color).style('opacity', .12);
    svg.append('path').attr('d', d3.line().x((p, i) => x(i)).y((p) => yy(p))(pts)).style('stroke', S[k].color).attr('fill', 'none').attr('stroke-width', 1.8).attr('vector-effect', 'non-scaling-stroke');
  }
  // 시장 가격(환율·구리·알루미늄·유가)은 최신 일별 값과 전 거래일 대비 변동, 이번 달 평균을 보여 줍니다.
  function dailyCard(k) {
    const d = dailyOf(k), last = d[d.length - 1], prev = d[d.length - 2];
    const ch = prev ? (last.v / prev.v - 1) * 100 : null;
    const mon = last.date.slice(0, 7), mList = d.filter((p) => p.date.startsWith(mon));
    // 이번 달 평균은 같은 출처의 지난달 일별 평균과 비교합니다(출처가 달라 생기는 차이를 피함).
    const pList = d.filter((p) => p.date.startsWith(prevMonth(mon)));
    const mAvg = d3.mean(mList, (p) => p.v);
    const mChg = pList.length ? (mAvg / d3.mean(pList, (p) => p.v) - 1) * 100 : null;
    const spark = el('div');
    const card = el('div', { class: 'kpi', style: `--c:${S[k].color}` },
      el('div', { class: 'label' }, el('span', {}, S[k].name), el('small', {}, md(last.date), el('span', { class: 'prov live' }, k === 'fe' ? '선물' : '일별'))),
      el('div', { class: 'val' }, fmt(k, last.v), el('span', { class: 'unit' }, S[k].unit)),
      el('div', { class: 'chg ' + cls(ch) }, (ch > 0 ? '▲ ' : ch < 0 ? '▼ ' : '') + pct(ch), el('span', { class: 'sub' }, '전 거래일 대비'), el('span', { class: 'sub-s' }, '전일비')),
      el('div', { class: 'mtd' }, `${+mon.slice(5)}월 평균 `, el('b', {}, fmt(k, mAvg)), mChg == null ? '' : el('span', { class: cls(mChg) }, ` (전월 ${pct(mChg)})`)),
      spark);
    sparkline(spark, d.slice(-90).map((p) => p.v), k);
    return card;
  }
  const fmtD = (k, v) => S[k].dailyDp == null ? fmt(k, v) : d3.format(`,.${S[k].dailyDp}f`)(v);
  // 월별 지수 카드 아래에 일별 현물가(있으면)를 한 줄 덧붙입니다.
  function spotLine(k) {
    if (!S[k].kpiMonthly) return null;
    const d = dailyOf(k), last = d[d.length - 1], prev = d[d.length - 2];
    if (!last) return null;
    const ch = prev ? (last.v / prev.v - 1) * 100 : null;
    return el('div', { class: 'mtd' }, '현물 DDR5 16Gb ', el('b', {}, `${fmtD(k, last.v)}달러`), ` (${md(last.date)}`,
      ch == null ? ')' : el('span', {}, ', ', el('span', { class: cls(ch) }, pct(ch)), ')'));
  }
  const prevMonth = (m) => { let [y, mm] = m.split('-').map(Number); mm -= 1; if (!mm) { y -= 1; mm = 12; } return `${y}-${String(mm).padStart(2, '0')}`; };

  // ---------- legend ----------
  function renderLegend() {
    const box = $('legend');
    box.replaceChildren();
    keys.forEach((k) => {
      const b = el('button', { type: 'button', 'aria-pressed': String(state.visible[k]), 'data-k': k, style: `--c:${S[k].color}` }, el('i'), S[k].name);
      b.addEventListener('click', () => {
        if (state.visible[k] && keys.filter((x) => state.visible[x]).length === 1) return;
        state.visible[k] = !state.visible[k];
        b.setAttribute('aria-pressed', String(state.visible[k]));
        renderMain();
      });
      b.addEventListener('mouseenter', () => highlight(k));
      b.addEventListener('mouseleave', () => highlight(null));
      b.addEventListener('focus', () => highlight(k));
      b.addEventListener('blur', () => highlight(null));
      box.append(b);
    });
    const la = $('legend-annual');
    la.replaceChildren(...keys.map((k) => el('button', { type: 'button', tabindex: '-1', style: `--c:${S[k].color}` }, el('i'), S[k].name)));
  }
  const hls = {};
  const highlight = (k) => Object.values(hls).forEach((f) => f(k));

  // ---------- main line chart ----------
  // 반기(1~6월, 7~12월) 평균. 공표된 달만 평균하며, 6개월이 다 차지 않은 반기는 '진행 중'으로 표시합니다.
  function halfRows() {
    const g = d3.group(rows, (r) => r.month.slice(0, 4) + (+r.month.slice(5) <= 6 ? '-01' : '-07'));
    return [...g].sort((a, b) => d3.ascending(a[0], b[0])).map(([key, list]) => {
      const y = key.slice(0, 4), h1 = key.endsWith('-01');
      const o = { month: key, label: `${y}년 ${h1 ? '상반기' : '하반기'}`, short: `'${y.slice(2)} ${h1 ? '상' : '하'}`, n: {} };
      keys.forEach((k) => {
        const v = list.filter((r) => r[k] != null);
        o[k] = v.length ? d3.mean(v, (r) => r[k]) : null;
        o.n[k] = v.length;
      });
      o.partial = keys.some((k) => o.n[k] > 0 && o.n[k] < 6);
      if (o.partial) o.label += ' (진행 중)';
      return o;
    });
  }

  function renderMain() {
    $('panels').hidden = !state.split;
    $('main-chart').hidden = state.split;
    if (state.split) {
      delete hls.all;
      GROUPS.forEach((g) => drawPanel($(g.box), g.keys, g.box));
    } else {
      GROUPS.forEach((g) => delete hls[g.box]);
      drawPanel($('main-chart'), SERIES.map((x) => x.key), 'all');
    }
    $('trend-desc').textContent = (state.base === '2020'
      ? '각 지표를 2020년 평균 = 100으로 맞춰 비교합니다.'
      : '선택한 기간의 첫 달 = 100으로 맞춰, 그 이후 얼마나 올랐는지 비교합니다.')
      + (state.log ? ' 세로축은 로그 눈금이라 같은 높이 차이가 같은 비율의 변화(예: +10%)를 뜻합니다.' : '')
      + ' 선 끝의 숫자는 화면에 보이는 기간의 처음 대비 상승률입니다.'
      + (state.split ? ' 성격이 비슷한 지표끼리 세 묶음으로 나눠 그리며, 차트마다 세로축 범위가 다릅니다.' : '')
      + (state.gran === 'half' ? ' 반기 보기는 1~6월·7~12월 평균이며, 속이 빈 점은 아직 6개월이 다 차지 않은 반기입니다.' : '');
  }

  // 로그 눈금에서도 보기 좋은 값(100, 120, 150 …)을 고르되, 화면에서 고르게 떨어지도록 걸러냅니다.
  function logTicks(y, n) {
    const [a, b] = y.domain();
    if (!y.base) return y.ticks(n);
    const cand = d3.ticks(a, b, n * 2).filter((v) => v > 0);
    const gap = (Math.log(b) - Math.log(a)) / (n + 1);
    const out = [];
    cand.forEach((v) => { if (!out.length || Math.log(v) - Math.log(out[out.length - 1]) >= gap) out.push(v); });
    return out;
  }

  function drawPanel(box, group, slot) {
    box.replaceChildren();
    const half = state.gran === 'half';
    const src = half ? halfRows() : rows;
    const span = half ? Math.ceil(state.range / 6) : state.range;
    let r = span ? src.slice(-span - 1) : src;
    const ks = keys.filter((k) => state.visible[k] && group.includes(k));
    if (!ks.length) { box.append(el('div', { class: 'msg' }, '이 묶음에서 켜 둔 지표가 없습니다. 위 범례를 눌러 켜 주세요.')); return; }
    // base
    const base = {};
    ks.forEach((k) => {
      if (state.base === '2020') {
        const v = rows.filter((x) => x.month.startsWith('2020-') && x[k] != null);
        base[k] = d3.mean(v, (x) => x[k]);
      } else {
        const f = r.find((x) => x[k] != null);
        base[k] = f ? f[k] : null;
      }
    });
    const idx = r.map((x) => {
      const o = { month: x.month, raw: x, label: x.label, short: x.short };
      ks.forEach((k) => { o[k] = x[k] != null && base[k] ? x[k] / base[k] * 100 : null; });
      return o;
    });
    const W = box.clientWidth || 800, H = state.split ? Math.max(230, Math.min(320, W * 0.32)) : Math.max(300, Math.min(440, W * 0.48));
    const vals = idx.flatMap((o) => ks.map((k) => o[k])).filter((v) => v != null);
    // 나눠 보기에서는 세로축을 자료 범위에 맞춰 작은 움직임도 보이게 하고, 한 차트에서는 기준선 100을 항상 포함합니다.
    let [lo, hi] = d3.extent(state.split ? vals : vals.concat([100]));
    let y;
    if (state.log && lo > 0) {
      // 로그 눈금: 같은 비율(예: +10%)의 변화가 어느 높이에서든 같은 간격으로 보입니다.
      const r = Math.max(Math.pow(hi / lo, 0.06), 1.004);
      y = d3.scaleLog().domain([lo / r, hi * r]);
    } else {
      if (state.split) { const pad = Math.max((hi - lo) * 0.08, 0.5); lo -= pad; hi += pad; }
      y = d3.scaleLinear().domain([lo, hi]).nice();
    }
    const yTicks = logTicks(y, 6);
    const M = { t: 12, r: W < 520 ? 66 : 104, b: 28, l: 44 };
    const x = d3.scaleUtc().domain(d3.extent(idx, (o) => parse(o.month))).range([M.l, W - M.r]);
    y.range([H - M.b, M.t]);
    const svg = d3.select(box).append('svg').attr('viewBox', `0 0 ${W} ${H}`).attr('height', H)
      .attr('role', 'img').attr('aria-label', '지표별 지수 추이 선그래프');
    svg.append('g').attr('class', 'grid').attr('transform', `translate(${M.l},0)`).call(d3.axisLeft(y).tickValues(yTicks).tickSize(-(W - M.l - M.r)).tickFormat(''));
    const nTick = Math.max(2, Math.min(10, Math.floor((W - 60) / 80)));
    if (half) {
      const every = Math.ceil(idx.length / nTick);
      const tv = idx.filter((o, i) => (idx.length - 1 - i) % every === 0);
      const lab = new Map(tv.map((o) => [+parse(o.month), o.short]));
      svg.append('g').attr('transform', `translate(0,${H - M.b})`).call(d3.axisBottom(x).tickValues(tv.map((o) => parse(o.month))).tickFormat((d) => lab.get(+d)));
    } else {
      svg.append('g').attr('transform', `translate(0,${H - M.b})`).call(d3.axisBottom(x).ticks(nTick).tickFormat(d3.utcFormat("'%y.%m")));
    }
    svg.append('g').attr('transform', `translate(${M.l},0)`).call(d3.axisLeft(y).tickValues(yTicks).tickFormat(d3.format(',~r'))).call((g) => g.select('.domain').remove());
    if (y.domain()[0] <= 100 && y.domain()[1] >= 100) svg.append('line').attr('x1', M.l).attr('x2', W - M.r).attr('y1', y(100)).attr('y2', y(100)).style('stroke', 'var(--muted)').attr('stroke-dasharray', '3 4').style('opacity', .6);
    const paths = svg.append('g').selectAll('path').data(ks).join('path')
      .attr('d', (k) => d3.line().defined((o) => o[k] != null).x((o) => x(parse(o.month))).y((o) => y(o[k]))(idx))
      .attr('fill', 'none').style('stroke', (k) => S[k].color).attr('stroke-width', 2.2).attr('stroke-linejoin', 'round').attr('stroke-linecap', 'round');
    if (half) {
      const pts = idx.flatMap((o) => ks.filter((k) => o[k] != null).map((k) => ({ o, k })));
      svg.append('g').selectAll('circle').data(pts).join('circle')
        .attr('cx', (p) => x(parse(p.o.month))).attr('cy', (p) => y(p.o[p.k])).attr('r', 3)
        .style('fill', (p) => p.o.raw.partial ? 'var(--panel)' : S[p.k].color).style('stroke', (p) => S[p.k].color).attr('stroke-width', 1.5);
    }
    if (!half) {
      const pts = idx.flatMap((o) => ks.filter((k) => o[k] != null && o.raw.mtd && o.raw.mtd[k]).map((k) => ({ o, k })));
      svg.append('g').selectAll('circle').data(pts).join('circle')
        .attr('cx', (p) => x(parse(p.o.month))).attr('cy', (p) => y(p.o[p.k])).attr('r', 4)
        .style('fill', 'var(--panel)').style('stroke', (p) => S[p.k].color).attr('stroke-width', 2);
    }
    const endDots = svg.append('g').selectAll('circle').data(ks).join('circle')
      .each(function (k) { let o = null; for (let i = idx.length - 1; i >= 0; i--) if (idx[i][k] != null) { o = idx[i]; break; } if (o) d3.select(this).attr('cx', x(parse(o.month))).attr('cy', y(o[k])); })
      .attr('r', (k) => { if (half) return 0; const o = [...idx].reverse().find((q) => q[k] != null); return o && o.raw.mtd && o.raw.mtd[k] ? 0 : 3.5; }).style('fill', (k) => S[k].color);
    // 선 끝에 지표 이름과, 화면에 보이는 기간의 처음 대비 상승률을 적습니다. 겹치면 위아래로 벌려 놓습니다.
    const ends = ks.map((k) => {
      const have = idx.filter((o) => o[k] != null);
      if (have.length < 2) return null;
      const a = have[0].raw[k], b = have[have.length - 1].raw[k];
      return { k, y: y(have[have.length - 1][k]), pct: (b / a - 1) * 100 };
    }).filter(Boolean).sort((p, q) => p.y - q.y);
    const narrow = W < 520, gap = narrow ? 27 : 15;
    ends.forEach((e, i) => { e.ly = i ? Math.max(e.y, ends[i - 1].ly + gap) : Math.max(e.y, M.t + (narrow ? 10 : 4)); });
    for (let i = ends.length - 1; i >= 0; i--) {
      const lim = i === ends.length - 1 ? H - M.b - (narrow ? 12 : 2) : ends[i + 1].ly - gap;
      if (ends[i].ly > lim) ends[i].ly = lim;
    }
    const labs = svg.append('g').attr('class', 'end-labels').selectAll('text').data(ends).join('text')
      .attr('x', W - M.r + 10).attr('y', (e) => e.ly).attr('dy', narrow ? '-0.2em' : '0.35em')
      .style('fill', (e) => S[e.k].color).style('font-size', '11.5px').style('font-weight', 600);
    labs.append('tspan').text((e) => S[e.k].short || S[e.k].name);
    (narrow ? labs.append('tspan').attr('x', W - M.r + 10).attr('dy', '1.15em') : labs.append('tspan').attr('dx', 4)).style('font-weight', 700)
      .text((e) => (e.pct >= 0 ? '+' : '−') + Math.abs(e.pct).toFixed(Math.abs(e.pct) < 10 ? 1 : 0) + '%');
    if (matchMedia('(prefers-reduced-motion: no-preference)').matches) {
      paths.each(function () { const L = this.getTotalLength(); d3.select(this).attr('stroke-dasharray', `${L} ${L}`).attr('stroke-dashoffset', L).transition().duration(900).ease(d3.easeCubicOut).attr('stroke-dashoffset', 0).on('end', function () { d3.select(this).attr('stroke-dasharray', null); }); });
    }
    hls[slot] = (hk) => {
      paths.style('opacity', (k) => !hk || k === hk ? 1 : 0.18).attr('stroke-width', (k) => k === hk ? 3.2 : 2.2);
      endDots.style('opacity', (k) => !hk || k === hk ? 1 : 0.18);
      labs.style('opacity', (e) => !hk || e.k === hk ? 1 : 0.25);
    };
    const hl = svg.append('line').attr('y1', M.t).attr('y2', H - M.b).style('stroke', 'var(--muted)').style('opacity', 0);
    const dots = svg.append('g').selectAll('circle').data(ks).join('circle').attr('r', 4.5).style('fill', 'var(--panel)').style('stroke', (k) => S[k].color).attr('stroke-width', 2).style('opacity', 0);
    const bis = d3.bisector((o) => parse(o.month)).center;
    svg.append('rect').attr('x', M.l).attr('y', M.t).attr('width', W - M.l - M.r).attr('height', H - M.t - M.b).attr('fill', 'transparent')
      .on('pointermove', (ev) => {
        const [px] = d3.pointer(ev);
        const o = idx[bis(idx, x.invert(px))];
        if (!o) return;
        const cx = x(parse(o.month));
        hl.attr('x1', cx).attr('x2', cx).style('opacity', .5);
        dots.attr('cx', cx).attr('cy', (k) => o[k] != null ? y(o[k]) : -99).style('opacity', (k) => o[k] != null ? 1 : 0);
        const list = ks.filter((k) => o[k] != null).sort((a, b) => o[b] - o[a]);
        const mt = o.raw.mtd ? Object.values(o.raw.mtd)[0] : null;
        showTip(ev, [el('div', { class: 't' }, o.label || (ym(o.month) + (mt ? ` (${+mt.to.slice(8)}일까지 일별 평균)` : ''))), ...list.map((k) => tipRow(k, o[k].toFixed(1),
          S[k].unit === '2020=100' ? (state.base === '2020' ? null : fmt(k, o.raw[k])) : `${fmt(k, o.raw[k])} ${S[k].unit}`))]);
      })
      .on('pointerleave', () => { hideTip(); hl.style('opacity', 0); dots.style('opacity', 0); });
  }

  // ---------- annual bars ----------
  function annualRows() {
    const by = d3.group(rows, (r) => r.month.slice(0, 4));
    const years = [...by.keys()].sort();
    const out = [];
    for (let i = 1; i < years.length; i++) {
      const cur = by.get(years[i]), prevYear = by.get(years[i - 1]);
      // 지표마다 공표된 달이 달라, 올해 값이 있는 달과 같은 달의 전년 평균끼리 비교합니다.
      const partial = cur.length < 12 || cur.some((r) => r.mtd);
      const o = { label: years[i] + (partial ? '(진행 중)' : '') };
      keys.forEach((k) => {
        const c = cur.filter((r) => r[k] != null);
        const ms = new Set(c.map((r) => r.month.slice(5)));
        const p = prevYear.filter((r) => r[k] != null && ms.has(r.month.slice(5)));
        const a = d3.mean(c, (r) => r[k]), b = d3.mean(p, (r) => r[k]);
        o[k] = c.length && p.length === c.length ? (a / b - 1) * 100 : null;
      });
      out.push(o);
    }
    return out;
  }
  function renderAnnual() {
    const box = $('annual-chart');
    box.replaceChildren();
    const data = annualRows();
    const W = box.clientWidth || 600, H = 280, M = { t: 16, r: 6, b: 28, l: 42 };
    const x0 = d3.scaleBand().domain(data.map((d) => d.label)).range([M.l, W - M.r]).paddingInner(0.22);
    const x1 = d3.scaleBand().domain(keys).range([0, x0.bandwidth()]).padding(0.08);
    const ext = d3.extent(data.flatMap((d) => keys.map((k) => d[k])).filter((v) => v != null).concat([0]));
    const y = d3.scaleLinear().domain(ext).nice().range([H - M.b, M.t]);
    const svg = d3.select(box).append('svg').attr('viewBox', `0 0 ${W} ${H}`).attr('height', H).attr('role', 'img').attr('aria-label', '연도별 상승률 막대그래프');
    svg.append('g').attr('class', 'grid').attr('transform', `translate(${M.l},0)`).call(d3.axisLeft(y).ticks(6).tickSize(-(W - M.l - M.r)).tickFormat(''));
    svg.append('g').attr('transform', `translate(${M.l},0)`).call(d3.axisLeft(y).ticks(6).tickFormat((v) => v + '%')).call((g) => g.select('.domain').remove());
    svg.append('line').attr('x1', M.l).attr('x2', W - M.r).attr('y1', y(0)).attr('y2', y(0)).style('stroke', 'var(--muted)').style('opacity', .5);
    svg.append('g').attr('transform', `translate(0,${H - M.b})`).call(d3.axisBottom(x0).tickSize(0).tickPadding(8)).call((g) => g.select('.domain').remove());
    const g = svg.append('g').selectAll('g').data(data).join('g').attr('transform', (d) => `translate(${x0(d.label)},0)`);
    g.selectAll('rect').data((d) => keys.filter((k) => d[k] != null).map((k) => ({ k, v: d[k], d }))).join('rect')
      .attr('x', (b) => x1(b.k)).attr('width', x1.bandwidth()).attr('rx', 2)
      .attr('y', (b) => y(Math.max(0, b.v))).attr('height', (b) => Math.max(1, Math.abs(y(b.v) - y(0))))
      .style('fill', (b) => S[b.k].color)
      .on('pointermove', (ev, b) => showTip(ev, [el('div', { class: 't' }, b.d.label), ...keys.filter((k) => b.d[k] != null).map((k) => {
        const r = tipRow(k, pct(b.d[k])); if (k === b.k) r.style.fontWeight = '700'; return r;
      })]))
      .on('pointerleave', hideTip);
  }

  // ---------- daily fx ----------
  let dailyKey = 'fx';
  function renderFx() {
    const box = $('fx-chart');
    box.replaceChildren();
    const k = dailyKey;
    const d = dailyOf(k);
    if (!d.length) { box.append(el('div', { class: 'msg' }, '일별 자료가 없습니다.')); return; }
    const last = d[d.length - 1], prev = d[d.length - 2];
    $('fx-now').textContent = fmtD(k, last.v);
    $('fx-unit').textContent = S[k].dailyUnit || S[k].unit;
    const ch = prev ? (last.v / prev.v - 1) * 100 : null;
    const c = $('fx-now-chg');
    c.className = 'chg ' + cls(ch);
    c.textContent = ch == null ? '' : `${ch > 0 ? '▲' : ch < 0 ? '▼' : ''} ${pct(ch)} (${md(last.date)}, 전 거래일 대비)`;
    const col = S[k].color;
    const W = box.clientWidth || 400, H = 250, M = { t: 10, r: 10, b: 26, l: 48 };
    const x = d3.scaleUtc().domain(d3.extent(d, (p) => p.t)).range([M.l, W - M.r]);
    const y = d3.scaleLinear().domain(d3.extent(d, (p) => p.v)).nice().range([H - M.b, M.t]);
    const svg = d3.select(box).append('svg').attr('viewBox', `0 0 ${W} ${H}`).attr('height', H).attr('role', 'img').attr('aria-label', `최근 일별 ${S[k].dailyName || S[k].name} 선그래프`);
    svg.append('g').attr('class', 'grid').attr('transform', `translate(${M.l},0)`).call(d3.axisLeft(y).ticks(5).tickSize(-(W - M.l - M.r)).tickFormat(''));
    svg.append('g').attr('transform', `translate(0,${H - M.b})`).call(d3.axisBottom(x).ticks(Math.max(2, Math.floor(W / 110))).tickFormat(d3.utcFormat('%m.%d')));
    svg.append('g').attr('transform', `translate(${M.l},0)`).call(d3.axisLeft(y).ticks(5).tickFormat(d3.format(',.0f'))).call((g) => g.select('.domain').remove());
    svg.append('path').attr('d', d3.area().x((p) => x(p.t)).y0(H - M.b).y1((p) => y(p.v))(d)).style('fill', col).style('opacity', .1);
    svg.append('path').attr('d', d3.line().x((p) => x(p.t)).y((p) => y(p.v))(d)).attr('fill', 'none').style('stroke', col).attr('stroke-width', 2);
    const dot = svg.append('circle').attr('r', 4).style('fill', 'var(--panel)').style('stroke', col).attr('stroke-width', 2).style('opacity', 0);
    const bis = d3.bisector((p) => p.t).center;
    svg.append('rect').attr('x', M.l).attr('y', M.t).attr('width', W - M.l - M.r).attr('height', H - M.t - M.b).attr('fill', 'transparent')
      .on('pointermove', (ev) => {
        const p = d[bis(d, x.invert(d3.pointer(ev)[0]))];
        dot.attr('cx', x(p.t)).attr('cy', y(p.v)).style('opacity', 1);
        showTip(ev, [el('div', { class: 't' }, p.date.replaceAll('-', '.')), tipRow(k, `${fmtD(k, p.v)} ${S[k].dailyUnit || S[k].unit}`)]);
      })
      .on('pointerleave', () => { hideTip(); dot.style('opacity', 0); });
  }

  // ---------- table + csv ----------
  function renderTable() {
    const t = $('table');
    t.replaceChildren(
      el('thead', {}, el('tr', {}, el('th', {}, '월'), ...keys.map((k) => el('th', {}, `${nm(k)} (${S[k].unit})`)))),
      el('tbody', {}, rows.slice().reverse().map((r) => el('tr', {}, el('td', {}, r.month.replace('-', '.') + (r.mtd ? '*' : '')), ...keys.map((k) => el('td', {}, fmt(k, r[k])))))));
  }
  $('csv').addEventListener('click', () => {
    const head = ['month', ...keys.map((k) => `${nm(k)}(${S[k].unit})`)];
    const lines = [head.join(',')].concat(rows.map((r) => [r.month, ...keys.map((k) => r[k] == null ? '' : +r[k].toFixed(S[k].dp + 2))].join(',')));
    const blob = new Blob(['\ufeff' + lines.join('\n')], { type: 'text/csv;charset=utf-8' });
    const a = el('a', { href: URL.createObjectURL(blob), download: `지수현황_${rows[rows.length - 1].month}.csv` });
    document.body.append(a); a.click(); a.remove();
  });

  // ---------- controls ----------
  function seg(id, attr, fn) {
    $(id).querySelectorAll('button').forEach((b) => b.addEventListener('click', () => {
      $(id).querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
      fn(b.dataset[attr]);
      renderMain();
    }));
  }
  seg('range', 'range', (v) => { state.range = +v; });
  seg('base', 'base', (v) => { state.base = v; });
  seg('gran', 'gran', (v) => { state.gran = v; });
  seg('split', 'split', (v) => { state.split = v === '1'; });
  seg('yscale', 'yscale', (v) => { state.log = v === 'log'; });
  $('dsel').querySelectorAll('button').forEach((b) => b.addEventListener('click', () => {
    $('dsel').querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    dailyKey = b.dataset.k; renderFx();
  }));

  let rt;
  addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(() => { renderMain(); renderAnnual(); renderFx(); }, 150); });

  fetch('data/data.json', { cache: 'no-cache' })
    .then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); })
    .then((d) => {
      DATA = d;
      const cats = Object.keys(d.ccci_categories || {});
      if (cats.length) {
        state.cat = cats[0];
        const sel = $('cat');
        const lv = d.ccci_categories;
        sel.replaceChildren(...cats.map((c) => { const o = new Option('\u00a0'.repeat(lv[c].level * 3) + (c === '건설' ? '건설 (전체)' : c), c); return o; }));
        sel.addEventListener('change', () => { state.cat = sel.value; rows = prepare(DATA); renderAll(); });
        $('cat-wrap').hidden = false;
      }
      rows = prepare(d);
      renderAll();
    })
    .catch((e) => {
      $('takeaway').textContent = '자료를 불러오지 못했습니다. 잠시 후 새로고침해 주세요.';
      console.error(e);
    });
  function renderAll() {
      renderHeader(); renderKpis(); renderLegend(); renderMain(); renderAnnual(); renderFx(); renderTable();
  }
})();
