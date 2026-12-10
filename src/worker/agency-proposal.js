// 기관·부서 SP 갱신 제안 — 순수 함수(검증·표시용). 서버 처리는 agency-proposal-handler.js.
// 설계: docs/agency-sp-self-update-design.html. 제안은 항상 검토 대기로만 쌓이고 자동으로 SP 에 반영되지 않는다.
export const WARN_VER = 'v1.1';                                   // 경고문 버전(문구를 바꾸면 올리고 동의를 다시 받는다). v1.1 = 변호사 검토 전 임시 완화 문구(2026-12-11)
export const CHANGE_TYPES = { correction: '정정', addition: '추가', removal: '삭제' };
export const TARGETS = { duties: '업무·소관', contact: '전화·팩스', address: '주소·위치', link: '누리집·링크', name: '명칭·조직', other: '기타' };
export const STATUSES = { submitted: '제출됨', format_rejected: '형식 반려', verified: '검증 통과', hold: '보류', rejected: '반려', reviewed: '검토 완료', published: '반영됨', superseded: '대체됨' };
export const REVIEW_STATUSES = ['verified', 'hold', 'rejected', 'reviewed', 'published', 'superseded'];
export const MAX_FILES = 5;
export const MAX_FILE_BYTES = 5 * 1024 * 1024;
export const MAX_PER_DAY = 5;
export const FILE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/haansofthwp', 'application/x-hwp'];

const CODE = /^0\d{9}$/;
const clean = (s, n) => String(s == null ? '' : s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim().slice(0, n);

export function maskName(n) {
  const s = [...String(n || '').trim()];
  if (!s.length) return '(이름 없음)';
  if (s.length === 1) return s[0] + '*';
  if (s.length === 2) return s[0] + '*';
  return s[0] + '*'.repeat(s.length - 2) + s[s.length - 1];
}

export function sanitizeProposal(f = {}) {
  const code = clean(f.code, 10);
  if (!CODE.test(code)) return { ok: false, code: 'BAD_CODE', message: '기관·부서 코드(0으로 시작하는 10자리)가 올바르지 않습니다' };
  const change_type = clean(f.change_type, 20);
  if (!CHANGE_TYPES[change_type]) return { ok: false, code: 'BAD_CHANGE_TYPE', message: '변경 유형을 고르세요(정정·추가·삭제)' };
  const target = clean(f.target, 20);
  if (!TARGETS[target]) return { ok: false, code: 'BAD_TARGET', message: '바꿀 항목을 고르세요' };
  const after_text = clean(f.after_text, 4000);
  if (after_text.length < 2) return { ok: false, code: 'AFTER_REQUIRED', message: '바꾸려는 내용을 적어 주세요' };
  const before_text = clean(f.before_text, 4000);
  const reason = clean(f.reason, 2000);
  if (reason.length < 5) return { ok: false, code: 'REASON_REQUIRED', message: '바꾸는 이유와 근거를 적어 주세요(5자 이상)' };
  const urls = [];
  for (const line of String(f.evidence_urls || '').split(/\s+/)) {
    if (!line) continue;
    if (!/^https?:\/\/[^\s]{4,300}$/i.test(line)) return { ok: false, code: 'BAD_URL', message: '근거 주소는 http(s)://로 시작해야 합니다: ' + line.slice(0, 40) };
    urls.push(line);
  }
  if (urls.length > 5) return { ok: false, code: 'TOO_MANY_URLS', message: '근거 주소는 5개까지입니다' };
  const effective_date = clean(f.effective_date, 10);
  if (effective_date && !/^\d{4}-\d{2}-\d{2}$/.test(effective_date)) return { ok: false, code: 'BAD_DATE', message: '시행일은 YYYY-MM-DD 형식입니다' };
  const base_ver = /^v\d+\.\d+$/.test(clean(f.base_ver, 12)) ? clean(f.base_ver, 12) : '';
  if (clean(f.warn_ver, 12) !== WARN_VER || String(f.agree) !== '1') return { ok: false, code: 'CONSENT_REQUIRED', message: '경고문을 읽고 동의해야 제출할 수 있습니다' };
  return { ok: true, value: { code, change_type, target, before_text, after_text, reason, evidence_urls: urls, effective_date, base_ver, warn_ver: WARN_VER } };
}

export function checkFiles(files = []) {
  if (files.length > MAX_FILES) return { ok: false, code: 'TOO_MANY_FILES', message: `첨부는 ${MAX_FILES}개까지입니다` };
  for (const f of files) {
    if (!FILE_TYPES.includes(f.type)) return { ok: false, code: 'BAD_FILE_TYPE', message: `허용하지 않는 파일 형식입니다: ${clean(f.name, 40)} (이미지·PDF·Word·Excel·한글)` };
    if (f.size > MAX_FILE_BYTES) return { ok: false, code: 'FILE_TOO_BIG', message: `파일은 5MB 이하여야 합니다: ${clean(f.name, 40)}` };
  }
  return { ok: true };
}

// 검증 SP 가 쓴 한 줄 요약(change_summary)만 쓰고, 너무 길거나 비면 쓰지 않는다(그때는 본문 앞부분).
export const cleanSummary = (t) => { const x = String(t == null ? '' : t).replace(/\s+/g, ' ').trim(); return x.length >= 4 && x.length <= 120 ? x : ''; };

// 목록에 내려주는 공개용 모양 — 실명은 가리고, 날짜 네 가지(제출·검토·갱신)를 그대로 싣는다.
export function listView(r, viewerBy) {
  const ds = (v) => (v ? String(v).slice(0, 10) : '');
  return {
    id: r.id, by_name: maskName(r.by_name), mine: !!viewerBy && r.by === viewerBy,
    submitted_at: ds(r.created), verified_at: ds(r.verified_at), applied_at: ds(r.applied_at), applied_ver: r.applied_ver || '',
    status: r.status, status_label: STATUSES[r.status] || r.status,
    change_label: CHANGE_TYPES[r.change_type] || '', target_label: TARGETS[r.target] || '',
    // 검토 전 내용은 작성자 본인과 관리자만 본다(개인정보·허위 내용이 목록에 그대로 나가지 않게). 검토 완료·반영된 것만 요약을 공개한다.
    summary: (r.by === viewerBy || r.status === 'reviewed' || r.status === 'published') ? (cleanSummary(r.verdict_json && r.verdict_json.change_summary) || String(r.after_text || '').replace(/\s+/g, ' ').slice(0, 80)) : '(검토 전 — 내용은 작성자와 검토자만 볼 수 있습니다)',
    base_ver: r.base_ver || '', files: Array.isArray(r.attachments) ? r.attachments.length : 0,
    verdict_note: (r.by === viewerBy && (r.status === 'rejected' || r.status === 'hold')) ? String(r.verdict_note || '').slice(0, 200) : '',
  };
}
