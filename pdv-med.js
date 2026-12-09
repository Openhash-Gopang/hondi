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

  // ── 병원 서명(2026-12-10) ──
  // 의료 기록은 병원의 디지털 서명이 반드시 붙고, 환자 본인과 환자가 승인한 의료 기관만 접근한다.
  // 기관 = ECDSA P-256 공개키(환자가 승인할 때 등록, id = 공개키 지문). 서명은 정렬된 JSON(canonical)에 건다.
  // 병원이 쓰는 기록: { org, rec, sig } — 승인된 기관이고 서명이 맞아야 받는다.
  // 병원이 읽는 요청: { org, types, from, to, ts, nonce, sig } — 인출할 때마다 서명·승인·시각(5분)·일회용 번호를 검증한다.
  var REQ_WINDOW = 5 * 60000;
  function subtle() { var c = (typeof globalThis !== 'undefined' && globalThis.crypto) || root.crypto; return c.subtle; }
  function canonical(v) {
    if (v === null || typeof v !== 'object') return JSON.stringify(v === undefined ? null : v);
    if (Array.isArray(v)) return '[' + v.map(canonical).join(',') + ']';
    return '{' + Object.keys(v).sort().filter(function (k) { return v[k] !== undefined; }).map(function (k) { return JSON.stringify(k) + ':' + canonical(v[k]); }).join(',') + '}';
  }
  function hex(buf) { return Array.prototype.map.call(new Uint8Array(buf), function (b) { return ('0' + b.toString(16)).slice(-2); }).join(''); }
  function unhex(h) { var a = new Uint8Array(h.length / 2); for (var i = 0; i < a.length; i++) a[i] = parseInt(h.substr(i * 2, 2), 16); return a; }
  function pubOnly(j) { return { kty: 'EC', crv: 'P-256', x: String(j && j.x || ''), y: String(j && j.y || '') }; }
  function orgId(pub) {
    return subtle().digest('SHA-256', new TextEncoder().encode(canonical(pubOnly(pub)))).then(function (d) { return hex(d).slice(0, 16); });
  }
  function verifySig(pub, payload, sigHex) {
    if (!pub || typeof sigHex !== 'string' || !/^[0-9a-f]{128}$/.test(sigHex)) return Promise.resolve(false);
    return subtle().importKey('jwk', pubOnly(pub), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify'])
      .then(function (k) { return subtle().verify({ name: 'ECDSA', hash: 'SHA-256' }, k, unhex(sigHex), new TextEncoder().encode(canonical(payload))); })
      .catch(function () { return false; });
  }
  /** 병원 쪽 도구·시험용: 개인키(JWK)로 서명한다(64바이트 r‖s 를 16진수로). */
  function signWith(privJwk, payload) {
    return subtle().importKey('jwk', privJwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign'])
      .then(function (k) { return subtle().sign({ name: 'ECDSA', hash: 'SHA-256' }, k, new TextEncoder().encode(canonical(payload))); }).then(hex);
  }
  function activeOrg(orgs, id) { return (orgs || []).filter(function (o) { return o.id === id && !o.revokedAt; })[0] || null; }

  /** 승인할 기관 정보를 받는다: { name, publicKey(JWK) } → { org:{id,name,pub} } */
  function makeOrg(info) {
    var name = str(info && info.name, 80);
    if (!name) return Promise.resolve({ error: 'NO_ORG' });
    var pub = info.publicKey;
    if (!pub || pub.kty !== 'EC' || pub.crv !== 'P-256' || !pub.x || !pub.y) return Promise.resolve({ error: 'BAD_KEY' });
    return orgId(pub).then(function (id) { return { org: { id: id, name: name, pub: pubOnly(pub) } }; });
  }

  /** 병원이 낸 기록 묶음({org, rec, sig}[])을 검증해 받는다. 승인되지 않은 기관·서명 불일치·형식 오류는 받지 않는다. */
  function importSigned(envs, orgs, now) {
    var accepted = [], rejected = [];
    var jobs = (Array.isArray(envs) ? envs : []).map(function (e, i) {
      var org = e && activeOrg(orgs, e.org);
      if (!org) { rejected.push({ index: i, error: 'ORG_NOT_APPROVED' }); return Promise.resolve(); }
      return verifySig(org.pub, { org: e.org, rec: e.rec }, e.sig).then(function (ok) {
        if (!ok) { rejected.push({ index: i, error: 'BAD_SIGNATURE' }); return; }
        var n = normalize(Object.assign({}, e.rec, { src: 'hospital', org: org.name }), now);
        if (n.error) { rejected.push({ index: i, error: n.error }); return; }
        accepted.push(Object.assign({}, n.rec, { orgId: org.id, sig: e.sig, signed: e.rec }, e.anchor ? { anchor: e.anchor } : {}));
      });
    });
    return Promise.all(jobs).then(function () { return { accepted: accepted, rejected: rejected }; });
  }

  /** 저장된 병원 기록의 서명을 다시 확인하고, 서명된 원문에서 기록을 다시 만든다(저장된 값이 바뀌었어도 새지 않는다). */
  function recheck(r, orgs, now) {
    if (r.src !== 'hospital') return Promise.resolve(r);
    var org = activeOrg(orgs, r.orgId);
    if (!org || !r.signed) return Promise.resolve(null);
    return verifySig(org.pub, { org: r.orgId, rec: r.signed }, r.sig).then(function (ok) {
      if (!ok) return null;
      var n = normalize(Object.assign({}, r.signed, { src: 'hospital', org: org.name }), now);
      return n.error ? null : Object.assign({}, n.rec, { id: r.id, orgId: r.orgId, sig: r.sig, signed: r.signed });
    });
  }

  /**
   * 서명된 인출 요청 처리. 인출할 때마다 (1) 승인된 기관인지 (2) 요청 서명 (3) 시각 (4) 일회용 번호를 검증한다.
   * 담기는 기록은 요청한 종류·기간뿐이고, 병원 기록은 서명을 다시 검증해 통과한 것만 담는다.
   */
  function exportSigned(all, req, orgs, seen, now) {
    now = now || Date.now();
    var org = req && activeOrg(orgs, req.org);
    if (!org) return Promise.resolve({ error: 'ORG_NOT_APPROVED' });
    var payload = { org: req.org, types: req.types, from: req.from, to: req.to, ts: req.ts, nonce: req.nonce };
    return verifySig(org.pub, payload, req.sig).then(function (ok) {
      if (!ok) return { error: 'BAD_SIGNATURE' };
      if (typeof req.nonce !== 'string' || req.nonce.length < 8) return { error: 'BAD_NONCE' };
      if (Math.abs(now - Number(req.ts)) > REQ_WINDOW) return { error: 'EXPIRED' };
      if ((seen || []).indexOf(req.nonce) >= 0) return { error: 'REPLAY' };
      return Promise.all(all.map(function (r) { return recheck(r, orgs, now); })).then(function (checked) {
        var invalid = checked.filter(function (x) { return !x; }).length;
        var b = exportBundle(checked.filter(Boolean), { types: req.types, from: req.from, to: req.to }, now);
        if (b.error) return b;
        b.org = org.id; b.orgName = org.name; b.invalid = invalid; b.ts = now;
        return { bundle: b, nonce: req.nonce };
      });
    });
  }

  function fmtAt(at) {
    var d = new Date(at), p = function (n) { return ('0' + n).slice(-2); };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }

  return { TYPES: TYPES, TYPE_LABEL: TYPE_LABEL, SRC_LABEL: SRC_LABEL, METRICS: METRICS, normalize: normalize, rxEffect: rxEffect, canonical: canonical, orgId: orgId, signWith: signWith, verifySig: verifySig, makeOrg: makeOrg, importSigned: importSigned, exportSigned: exportSigned, recheck: recheck, REQ_WINDOW: REQ_WINDOW,
    rxDays: rxDays, search: search, exportBundle: exportBundle, fmtAt: fmtAt, byTime: byTime };
});
