/* pdv-med.js — PDV 의료 기록(생체 정보·진단·검사·투약 처치·과거력) 순수 로직 (2026-12-10)
   PDV 는 환자의 의료 정보 곳간이다. 이 파일은 화면·저장소와 무관한 계산만 한다(브라우저·Node 양쪽에서 쓴다).
   - 기록 종류(mtype): vital(생체 측정) · dx(진단) · test(검사 결과) · rx(투약·처치) · hx(과거력·가족력)
   - 모든 기록에는 발생 시각(at, ms)과 출처(src: self 본인 · hospital 병원 · navi 나비)가 있다.
   - 투약 전후 변화: rx 의 시작·종료 시각을 기준으로 같은 항목(metric)의 직전 값과 이후 값을 짝지어 보여 준다.
   값을 지어내거나 추정하지 않는다 — 전·후 값이 없으면 "기록 없음"으로 둔다. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PdvMed = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var TYPES = ['vital', 'dx', 'test', 'rx', 'hx'];
  var TYPE_LABEL = { vital: '생체 정보', dx: '진단', test: '검사', rx: '투약·처치', hx: '과거력·가족력' };
  var SRC = ['self', 'hospital', 'navi'];
  var SRC_LABEL = { self: '본인', hospital: '병원', navi: '나비' };
  var DAY = 86400000;

  // 생체 정보 항목: 이름 → 단위. 사용자가 다른 항목을 적을 수도 있다(단위는 적은 대로 둔다).
  var METRICS = {
    '체온': '℃', '맥박': '회/분', '호흡수': '회/분', '수축기 혈압': 'mmHg', '이완기 혈압': 'mmHg',
    '혈당': 'mg/dL', '산소포화도': '%', '체중': 'kg', '신장': 'cm'
  };

  function str(v, n) { return typeof v === 'string' ? v.trim().slice(0, n) : ''; }
  function num(v) { if (v === '' || v == null) return null; var x = Number(v); return isFinite(x) ? x : null; }
  function ms(v) { var x = typeof v === 'number' ? v : Date.parse(v); return isFinite(x) && x > 0 ? x : null; }

  /** 입력을 저장 꼴로 정리한다. 받을 수 없으면 { error } 를 돌려준다. */
  function normalize(rec, now) {
    now = now || Date.now();
    if (!rec || TYPES.indexOf(rec.mtype) < 0) return { error: 'BAD_TYPE' };
    var at = ms(rec.at);
    if (!at) return { error: 'NO_TIME' };
    if (at > now + DAY) return { error: 'FUTURE' };   // 하루 넘게 앞선 시각은 받지 않는다
    var out = {
      mtype: rec.mtype, at: at,
      src: SRC.indexOf(rec.src) >= 0 ? rec.src : 'self',
      org: str(rec.org, 80),                    // 기록한 기관(병원 이름)
      note: str(rec.note, 500)
    };
    if (rec.mtype === 'vital' || rec.mtype === 'test') {
      out.metric = str(rec.metric, 40);
      if (!out.metric) return { error: 'NO_METRIC' };
      out.value = num(rec.value);
      if (out.value == null) { if (rec.mtype === 'test' && str(rec.text, 200)) out.text = str(rec.text, 200); else return { error: 'NO_VALUE' }; }
      out.unit = str(rec.unit, 20) || (METRICS[out.metric] || '');
      if (rec.mtype === 'test') out.ref = str(rec.ref, 60);   // 기준 범위(검사기관이 적은 그대로)
    } else if (rec.mtype === 'dx') {
      out.title = str(rec.title, 120); if (!out.title) return { error: 'NO_TITLE' };
      out.code = str(rec.code, 20);              // 질병 분류 코드(KCD 등, 아는 경우만)
    } else if (rec.mtype === 'rx') {
      out.drug = str(rec.drug, 120); if (!out.drug) return { error: 'NO_DRUG' };
      out.dose = str(rec.dose, 60);              // 1회 용량 "500 mg" 처럼 적은 그대로
      out.freq = str(rec.freq, 60);              // "하루 3회"
      var end = rec.end == null || rec.end === '' ? null : ms(rec.end);
      if (end && end < at) return { error: 'END_BEFORE_START' };
      out.end = end;                             // 복용 종료 시각(복용 중이면 null)
      out.kind = rec.kind === 'procedure' ? 'procedure' : 'drug';   // 약물 / 처치
    } else if (rec.mtype === 'hx') {
      out.title = str(rec.title, 120); if (!out.title) return { error: 'NO_TITLE' };
      out.rel = str(rec.rel, 20);                // 본인이면 빈 값, 가족이면 관계
    }
    return { rec: out };
  }

  function byTime(a, b) { return b.at - a.at; }

  /** 같은 항목의 측정값 중 기준 시각 직전(≤ t)과 직후(≥ t)의 가장 가까운 값. window 안에서만 찾는다. */
  function nearest(list, metric, t, dir, windowMs) {
    var best = null;
    list.forEach(function (r) {
      if (r.metric !== metric || r.value == null) return;
      var d = dir < 0 ? t - r.at : r.at - t;
      if (d < 0 || d > windowMs) return;
      if (!best || d < best.d) best = { d: d, r: r };
    });
    return best ? best.r : null;
  }

  /**
   * 투약·처치 전후 생체 정보 변화.
   * before: 시작 시각 직전의 측정, after: 종료 시각(복용 중이면 가장 최근 측정) 이후의 측정.
   * 값이 없으면 null 로 둔다(추정하지 않는다). window: 전후로 찾는 기간(기본 7일).
   */
  function rxEffect(rx, all, windowDays) {
    var w = (windowDays || 7) * DAY;
    var pool = all.filter(function (r) { return r.mtype === 'vital' || r.mtype === 'test'; });
    var metrics = {};
    pool.forEach(function (r) { if (r.value != null) metrics[r.metric] = 1; });
    var rows = Object.keys(metrics).map(function (m) {
      var b = nearest(pool, m, rx.at, -1, w);
      var a = rx.end ? nearest(pool, m, rx.end, +1, w)
        : (function () { var last = null; pool.forEach(function (r) { if (r.metric === m && r.value != null && r.at >= rx.at && (!last || r.at > last.at)) last = r; }); return last; })();
      if (!b && !a) return null;
      return { metric: m, unit: (b || a).unit || '', before: b ? { value: b.value, at: b.at } : null, after: a ? { value: a.value, at: a.at } : null,
        delta: b && a ? Math.round((a.value - b.value) * 100) / 100 : null };
    }).filter(Boolean);
    return rows;
  }

  /** 복용 기간(일). 종료가 없으면 now 까지(복용 중). */
  function rxDays(rx, now) { var e = rx.end || now || Date.now(); return Math.max(0, Math.round((e - rx.at) / DAY * 10) / 10); }

  /** 검색: 공백으로 나눈 낱말이 모두 들어 있는 기록(종류·항목·약물·진단·기관·메모). */
  function search(list, q) {
    var ws = String(q || '').toLowerCase().split(/\s+/).filter(Boolean);
    if (!ws.length) return list.slice();
    return list.filter(function (r) {
      var hay = [TYPE_LABEL[r.mtype], r.metric, r.drug, r.title, r.code, r.org, r.note, r.dose, r.text, r.rel].join(' ').toLowerCase();
      return ws.every(function (w) { return hay.indexOf(w) >= 0; });
    });
  }

  /**
   * 병원 인출 묶음. 환자가 고른 종류(types)와 기간(from~to)의 기록만 담는다.
   * 투약 기록에는 전후 변화도 함께 넣는다. 받는 곳·시각은 인출 이력에 따로 남긴다.
   */
  function exportBundle(all, opt, now) {
    opt = opt || {};
    var types = (opt.types || []).filter(function (t) { return TYPES.indexOf(t) >= 0; });
    if (!types.length) return { error: 'NO_SCOPE' };
    var from = ms(opt.from) || 0, to = ms(opt.to) || (now || Date.now());
    var recs = all.filter(function (r) { return types.indexOf(r.mtype) >= 0 && r.at >= from && r.at <= to; }).sort(byTime);
    var items = recs.map(function (r) {
      var o = {}; Object.keys(r).forEach(function (k) { if (k !== 'id') o[k] = r[k]; });
      if (r.mtype === 'rx') o.effect = rxEffect(r, all);
      return o;
    });
    return { schema: 'pdv-med/1', types: types, from: from, to: to, count: items.length, items: items };
  }

  /** 병원이 새로 기록하려는 검사·진단·투약을 받는다. 출처는 hospital 로 고정하고 기관 이름이 없으면 받지 않는다. */
  function importFromHospital(input, org, now) {
    org = str(org, 80);
    if (!org) return { error: 'NO_ORG', accepted: [], rejected: [] };
    var accepted = [], rejected = [];
    (Array.isArray(input) ? input : []).forEach(function (r, i) {
      var n = normalize(Object.assign({}, r, { src: 'hospital', org: org }), now);
      if (n.error) rejected.push({ index: i, error: n.error }); else accepted.push(n.rec);
    });
    return { accepted: accepted, rejected: rejected };
  }

  function fmtAt(at) {
    var d = new Date(at), p = function (n) { return ('0' + n).slice(-2); };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }

  return { TYPES: TYPES, TYPE_LABEL: TYPE_LABEL, SRC_LABEL: SRC_LABEL, METRICS: METRICS, normalize: normalize, rxEffect: rxEffect,
    rxDays: rxDays, search: search, exportBundle: exportBundle, importFromHospital: importFromHospital, fmtAt: fmtAt, byTime: byTime };
});
