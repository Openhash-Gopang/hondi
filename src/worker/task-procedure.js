// 표준 업무 절차(task_procedures) 순수 로직 — 이름 맞추기, 입력 검사, 개인정보 거절 (2026-11-26)
// 원칙: 공용 기록에는 절차와 "필요한 항목의 이름"만 남긴다. 값(주민번호·전화·이메일·사업자번호·카드)은 거절한다.
//       주소는 공공기관 https 주소만 받는다 — 도우미가 이 주소를 열고 양식을 채우므로 아무 사이트나 들어오면 안 된다.

export const STAGES = ['draft', 'received', 'completed'];
export const STALE_DAYS = 90;
const PUBLIC_ORG_HOSTS = ['nps.or.kr', 'nhis.or.kr', 'comwel.or.kr', 'kcomwel.or.kr', 'koroad.or.kr', 'kotsa.or.kr', 'ts2020.kr', 'lbsc.kr'];

export function isOfficialUrl(u) {
  let x; try { x = new URL(String(u || '')); } catch { return false; }
  if (x.protocol !== 'https:' || x.username || x.password || x.port) return false;
  const h = x.hostname.toLowerCase();
  return h === 'gov.kr' || h.endsWith('.gov.kr') || h.endsWith('.go.kr') || PUBLIC_ORG_HOSTS.some((d) => h === d || h.endsWith('.' + d));
}

// 같은 업무를 다른 말로 부른 것("위치기반서비스 등록" · "위치기반서비스사업 신고 해 줘")은 같은 줄기가 된다.
// 줄기가 정확히 같을 때만 같은 업무로 본다 — "위치정보사업 등록"은 줄기가 달라 섞이지 않는다.
export function taskStem(name) {
  let s = String(name || '').replace(/[?？!.,·ㆍ()'"“”‘’]/g, ' ').trim();
  s = s.replace(/\s*(?:좀\s*)?(?:해\s*(?:줘|주세요|줄래|주십시오|달라)|해줘|부탁(?:해|해요|합니다|드려요)?|하고\s*싶(?:어|어요|습니다)|하려고\s*(?:해|합니다)|할래)\s*$/, '');
  s = s.replace(/\s+/g, '');
  s = s.replace(/(?:등록|신고|신청)(?:하기|절차|방법)?$/, '');
  // "…사업 신고"·"…사업자 신고" → 업무 이름이 네 글자 이상 남으면 "사업(자)"를 뗀다. "사업자 등록"·"개인사업자 등록"처럼 그 자체가 업무 이름인 짧은 말은 남긴다(2026-11-27).
  s = s.replace(/^(.{4,}?)사업자?$/, '$1').replace(/사업$/, '');
  return s.toLowerCase().slice(0, 100);
}

const PII = [
  ['주민·외국인등록번호', /\d{6}\s*-?\s*[1-8]\d{6}/],
  ['휴대전화번호', /01[016789][\s.-]?\d{3,4}[\s.-]?\d{4}/],
  ['이메일 주소', /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/],
  ['사업자등록번호', /\b\d{3}-\d{2}-\d{5}\b/],
  ['법인등록번호', /\b\d{6}-\d{7}\b/],
  ['카드번호', /(?:\d{4}[\s-]){3}\d{4}|\b\d{15,16}\b/],
];
export function findPersonalData(value) {
  const stack = [value];
  while (stack.length) {
    const v = stack.pop();
    if (typeof v === 'string') { const hit = PII.find(([, re]) => re.test(v)); if (hit) return hit[0]; }
    else if (v && typeof v === 'object') stack.push(...Object.values(v));
  }
  return '';
}

const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const names = (v, max) => (Array.isArray(v) ? v.slice(0, 60).map((x) => str(x, max)).filter(Boolean) : []);

// 저장할 초안으로 다듬는다. 허용한 칸만 남기므로 입력값(values 등)이 함께 와도 저장되지 않는다.
// → { ok:true, record } | { ok:false, code, message }
export function sanitizeDraft(body, today) {
  const bad = (code, message) => ({ ok: false, code, message });
  const title = str(body?.title, 100), agency = str(body?.agency, 100), entry = str(body?.entry_url, 500);
  const stem = taskStem(title);
  if (title.length < 2 || stem.length < 2) return bad('INVALID_TITLE', 'title(업무 이름)이 필요합니다');
  if (!agency) return bad('MISSING_AGENCY', 'agency(처리 기관)가 필요합니다');
  if (!isOfficialUrl(entry)) return bad('UNOFFICIAL_URL', 'entry_url 은 공공기관 https 주소여야 합니다');
  const steps = [];
  for (const s of Array.isArray(body.steps) ? body.steps.slice(0, 40) : []) {
    const action = str(s?.action, 300), actor = s?.actor === 'user' ? 'user' : 'helper';
    if (!action) continue;
    const step = { actor, action };
    if (s.url) { if (!isOfficialUrl(s.url)) return bad('UNOFFICIAL_URL', '절차 안의 주소도 공공기관 https 주소여야 합니다'); step.url = str(s.url, 500); }
    // 제출 단계는 실행 전에 사용자 확인을 받는다 — 기록하는 쪽이 끌 수 없다.
    if (s.submit === true || /제출|접수하기|신청하기|신고하기/.test(action)) { step.submit = true; step.confirm_before = true; }
    steps.push(step);
  }
  if (!steps.length) return bad('MISSING_STEPS', 'steps 가 1개 이상 필요합니다');
  const sources = [];
  for (const s of Array.isArray(body.sources) ? body.sources.slice(0, 10) : []) {
    if (s && isOfficialUrl(s.url)) sources.push({ title: str(s.title, 200), url: str(s.url, 500) });
  }
  if (!sources.length) return bad('MISSING_SOURCE', '근거가 되는 공공기관 출처(sources)가 1개 이상 필요합니다');
  const record = {
    task_stem: stem, title, aliases: names(body.aliases, 100), variant: str(body.variant, 120), conditions: names(body.conditions, 200),
    legal_kind: str(body.legal_kind, 40), agency, entry_url: entry, legal_basis: str(body.legal_basis, 500),
    steps, required_fields: names(body.required_fields, 60), documents: names(body.documents, 100), sources,
    stage: 'draft', approval: 'pending', verified_at: today,   // 단계·승인은 올리는 쪽이 정하지 못한다
  };
  const pii = findPersonalData({ ...record, verified_at: '', entry_url: '', sources: sources.map((s) => s.title), steps: steps.map((s) => s.action) });
  if (pii) return bad('PERSONAL_DATA', `공용 절차에는 개인 자료를 담을 수 없습니다(${pii})`);
  return { ok: true, record };
}

// 승인된 기록 중에서 요청과 같은 업무를 고른다. 같은 조건(variant)은 가장 새 판만 남긴다.
export function matchProcedures(rows, query) {
  const stem = taskStem(query);
  if (!stem) return [];
  const hit = rows.filter((r) => r.approval === 'approved' && (r.task_stem === stem || (r.aliases || []).some((a) => taskStem(a) === stem)));
  const latest = new Map();
  for (const r of hit) { const k = r.task_stem + '|' + (r.variant || ''); if (!latest.has(k) || latest.get(k).version < r.version) latest.set(k, r); }
  return [...latest.values()];
}

export function publicView(r, nowMs) {
  const age = r.verified_at ? (nowMs - Date.parse(r.verified_at)) / 86400000 : Infinity;
  return {
    id: r.id, title: r.title, variant: r.variant || '', conditions: r.conditions || [], legal_kind: r.legal_kind || '', agency: r.agency,
    entry_url: r.entry_url, legal_basis: r.legal_basis || '', steps: r.steps || [], required_fields: r.required_fields || [], documents: r.documents || [],
    sources: r.sources || [], stage: r.stage, version: r.version, verified_at: r.verified_at || '',
    // 접수·완료가 확인되지 않았거나 확인한 지 오래된 절차는 쓰기 전에 공식 출처를 다시 확인해야 한다.
    needs_recheck: r.stage === 'draft' || !(age <= STALE_DAYS),
  };
}
