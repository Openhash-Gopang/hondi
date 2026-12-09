/* pdv-evidence.js — PDV 사건 자료 인출(재판 등) 순수 로직 (2026-12-10)
   PDV 에 저장된 기록에는 데이터 제공 기관의 디지털 서명이 붙고, 기록 시점 이후 위·변조가 없었음은 OpenHash Network 가 보장한다.
   재판(K-Law·K-Med)이 사건 개요를 확정할 때 원고·피고 각자의 PDV 에서 사건 관련 기록을 꺼낼 때도 병원 인출(pdv-med.js)과 같은 과정을 거친다.
   - 제공 기관 봉투: { org, rec, sig, anchor? }  sig = 기관 서명({org, rec}),  anchor = { contentHash, entryHash, blockHeight, timestamp }
     anchor.contentHash 는 sha256(canonical({org, rec, sig})) 이어야 하고, 앵커 시각은 기록 시각(rec.at)보다 앞설 수 없다.
   - OpenHash 확인: anchorCheck(anchor) 훅이 네트워크에 묻는다(true 확인 · false 거부 · null 확인 못함). 훅이 없거나 null 이면 'unconfirmed' 로 표시하고 지어내지 않는다.
   - 재판부 요청: { org(재판부 기관 id), case, side('plaintiff'|'defendant'), scope:{from,to,keywords,kinds}, ts, nonce, sig } — 인출마다 서명·승인(역할 court)·5분·일회용 번호를 검증한다.
   - 서명 없는 기록은 사건 자료로 내보내지 않는다. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./pdv-med.js'));
  else root.PdvEvidence = factory(root.PdvMed);
})(typeof self !== 'undefined' ? self : this, function (Med) {
  'use strict';
  var DAY = 86400000;
  function subtle() { var c = (typeof globalThis !== 'undefined' && globalThis.crypto) || (typeof self !== 'undefined' && self.crypto); return c.subtle; }
  function sha256hex(s) { return subtle().digest('SHA-256', new TextEncoder().encode(s)).then(function (d) { return Array.prototype.map.call(new Uint8Array(d), function (b) { return ('0' + b.toString(16)).slice(-2); }).join(''); }); }
  function roleOk(o, roles) { var r = o.role || 'med'; return roles.indexOf(r) >= 0; }
  function active(orgs, id, roles) { return (orgs || []).filter(function (o) { return o.id === id && !o.revokedAt && roleOk(o, roles); })[0] || null; }
  var PROVIDER = ['med', 'provider'];

  /** 봉투의 해시·서명 묶음 값(앵커에 올리는 값). */
  function envHash(env) { return sha256hex(Med.canonical({ org: env.org, rec: env.rec, sig: env.sig })); }

  /** 봉투 한 건 검증 → { ok, openhash:'confirmed'|'unconfirmed'|'none', error } */
  function checkRecord(env, orgs, anchorCheck) {
    var org = env && active(orgs, env.org, PROVIDER);
    if (!org) return Promise.resolve({ ok: false, error: 'ORG_NOT_APPROVED' });
    if (!env.rec || !(Number(env.rec.at) > 0)) return Promise.resolve({ ok: false, error: 'NO_TIME' });
    return Med.verifySig(org.pub, { org: env.org, rec: env.rec }, env.sig).then(function (ok) {
      if (!ok) return { ok: false, error: 'BAD_SIGNATURE' };
      var a = env.anchor;
      if (!a) return { ok: true, openhash: 'none', org: org };
      return envHash(env).then(function (h) {
        if (h !== a.contentHash) return { ok: false, error: 'ANCHOR_MISMATCH' };           // 기록이 앵커링된 뒤 바뀜
        if (Number(a.timestamp) < Number(env.rec.at)) return { ok: false, error: 'ANCHOR_BEFORE_RECORD' };
        return Promise.resolve(anchorCheck ? anchorCheck(a) : null).then(function (c) {
          if (c === false) return { ok: false, error: 'ANCHOR_REJECTED' };
          return { ok: true, openhash: c === true ? 'confirmed' : 'unconfirmed', org: org };
        }, function () { return { ok: true, openhash: 'unconfirmed', org: org }; });
      });
    });
  }

  /** 사건 범위(기간·낱말·종류)에 드는 기록인지. 낱말은 하나라도 들어 있으면 해당. */
  function inScope(rec, scope) {
    scope = scope || {};
    var at = Number(rec.at);
    if (scope.from && at < Number(scope.from)) return false;
    if (scope.to && at > Number(scope.to)) return false;
    if (scope.kinds && scope.kinds.length && scope.kinds.indexOf(rec.mtype || rec.kind || 'ev') < 0) return false;
    var kw = (scope.keywords || []).map(function (k) { return String(k).toLowerCase(); }).filter(Boolean);
    if (!kw.length) return true;
    var hay = JSON.stringify(rec).toLowerCase();
    return kw.some(function (k) { return hay.indexOf(k) >= 0; });
  }

  /**
   * 재판부의 서명된 요청에 응해 한쪽 당사자의 PDV 에서 사건 관련 기록을 꺼낸다.
   * 요청 검증(서명·court 승인·5분·일회용 번호) → 기록마다 제공 기관 서명·앵커 검증 → 통과한 것만 담는다.
   * all: 봉투 목록(PDV 에 저장된 제공 기관 서명 기록). 서명이 없는 기록은 목록에 들어올 수 없다.
   */
  function exportCase(all, req, orgs, seen, anchorCheck, now) {
    now = now || Date.now();
    var court = req && active(orgs, req.org, ['court']);
    if (!court) return Promise.resolve({ error: 'ORG_NOT_APPROVED' });
    var payload = { org: req.org, case: req.case, side: req.side, scope: req.scope, ts: req.ts, nonce: req.nonce };
    return Med.verifySig(court.pub, payload, req.sig).then(function (ok) {
      if (!ok) return { error: 'BAD_SIGNATURE' };
      if (req.side !== 'plaintiff' && req.side !== 'defendant') return { error: 'BAD_SIDE' };
      if (typeof req.nonce !== 'string' || req.nonce.length < 8) return { error: 'BAD_NONCE' };
      if (Math.abs(now - Number(req.ts)) > Med.REQ_WINDOW) return { error: 'EXPIRED' };
      if ((seen || []).indexOf(req.nonce) >= 0) return { error: 'REPLAY' };
      var cand = all.filter(function (e) { return e && e.rec && inScope(e.rec, req.scope); });
      return Promise.all(cand.map(function (e) { return checkRecord(e, orgs, anchorCheck); })).then(function (rs) {
        var items = [], excluded = [];
        rs.forEach(function (r, i) {
          var e = cand[i];
          if (!r.ok) { excluded.push({ error: r.error, at: e.rec.at }); return; }
          items.push({ org: e.org, orgName: r.org.name, orgPub: r.org.pub, rec: e.rec, sig: e.sig, anchor: e.anchor || null, openhash: r.openhash });
        });
        items.sort(function (a, b) { return a.rec.at - b.rec.at; });
        return { bundle: { schema: 'pdv-evidence/1', court: court.id, courtName: court.name, case: req.case, side: req.side, scope: req.scope, ts: now,
          count: items.length, excluded: excluded.length, excludedWhy: excluded.map(function (x) { return x.error; }), items: items }, nonce: req.nonce };
      });
    });
  }

  return { checkRecord: checkRecord, exportCase: exportCase, inScope: inScope, envHash: envHash, active: active };
});
