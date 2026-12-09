/**
 * hondi-digit-core.js — 나비웹 숫자 코드 v2 (가변 자릿수) 순수 로직
 *
 * DOM/캔버스에 의존하지 않는다 → 브라우저(hondi-digit-scanner.js)와
 * Node(테스트)가 똑같은 코드를 쓴다.
 *
 * [코드 규격 v2]
 *   · 일련번호(문자열) 1~10자리, 첫 자리는 1~9 (앞에 0 없음)
 *   · 위: "naviweb.kr" 로고 (숫자 코드임을 알리는 표식 + 스케일 기준)
 *   · 아래: 로고 왼쪽 잉크 끝에 맞춘 왼쪽 정렬 숫자열, 한 칸 = 검정 테두리 박스 + 7세그먼트
 *   · 칸 피치 = 로고 잉크 폭 / 10  (10자리가 로고 폭과 딱 맞는다)
 *
 * [스캐너가 자릿수를 세는 방법]
 *   1) 세로 투영으로 "로고 덩어리(위)"와 "숫자열 덩어리(맨 아래)"를 찾는다.
 *   2) 숫자열의 가로 투영에서 박스(검정 테두리)마다 하나씩 덩어리가 생긴다.
 *      → 덩어리 개수 = 자릿수. (박스 테두리가 있어서 "1"처럼 획이 적은 숫자도 끊기지 않는다)
 *   3) 교차 검증: 박스 폭/피치(로고폭/10) 비율, 박스 가로세로비, 칸 간격 균일성,
 *      숫자열 왼쪽 끝이 로고 왼쪽 끝과 정렬되는지(잘린 프레임 방어).
 *      하나라도 어긋나면 그 프레임은 버린다 — 다른 번호로 잘못 읽는 것보다 낫다.
 */

// ── 7세그먼트 (기존 hondi-digit-code.js와 동일 정의) ─────────────
export const SEGMENT_PATTERNS = {
  0:'abcdef', 1:'bc', 2:'abged', 3:'abgcd', 4:'fgbc',
  5:'afgcd', 6:'afgecd', 7:'abc', 8:'abcdefg', 9:'abcdfg',
};
export const SEG_ORDER = ['a','b','c','d','e','f','g'];
export const SEG_BOXES = {
  a: { x1:0.20, x2:0.80, y1:0.00, y2:0.10 },
  g: { x1:0.20, x2:0.80, y1:0.45, y2:0.55 },
  d: { x1:0.20, x2:0.80, y1:0.90, y2:1.00 },
  f: { x1:0.00, x2:0.22, y1:0.08, y2:0.44 },
  b: { x1:0.78, x2:1.00, y1:0.08, y2:0.44 },
  e: { x1:0.00, x2:0.22, y1:0.56, y2:0.92 },
  c: { x1:0.78, x2:1.00, y1:0.56, y2:0.92 },
};
const DIGIT_BITS = {};
for (const [d, segs] of Object.entries(SEGMENT_PATTERNS)) {
  DIGIT_BITS[d] = SEG_ORDER.map(s => segs.includes(s) ? 1 : 0);
}

// ── 번호 규칙 ────────────────────────────────────────────────
export const MIN_DIGITS = 1;
export const MAX_DIGITS = 10;   // 세계 인구 80억 < 10^10
export const SERIAL_RE  = /^[1-9][0-9]{0,9}$/;

export function isValidSerial(s) { return SERIAL_RE.test(String(s)); }
// 전화번호 코드(2026-12-09): 기관·부서의 전화번호가 그대로 코드가 된다 — 지역번호 포함 10자리, 첫 자리 0(예 064xxxxxxx).
// 일련번호는 첫 자리가 1~9라서 둘은 절대 겹치지 않는다(앞자리 0 = 전화번호 코드). 등록·청구(claim)는 여전히 isValidSerial 만 쓴다 —
// 전화번호 코드는 사용자가 등록하는 번호가 아니라 기관 목록에서 오므로, '읽기·그리기'(스캐너·렌더러)만 받아 준다.
export const PHONE_CODE_RE = /^0[1-9][0-9]{8}$/;
export function isValidPhoneCode(s) { return PHONE_CODE_RE.test(String(s)); }
export function isValidCode(s) { return isValidSerial(s) || isValidPhoneCode(s); }
export function normalizeSerial(s) {
  const t = String(s).trim();
  if (!isValidSerial(t)) {
    throw new Error(`나비웹 숫자 코드는 1~${MAX_DIGITS}자리, 첫 자리는 1~9여야 합니다: "${t}"`);
  }
  return t;
}
export function serialToDigits(s) {
  const t = String(s).trim();
  return (isValidPhoneCode(t) ? t : normalizeSerial(t)).split('').map(Number);   // 전화번호 코드는 앞자리 0 그대로 그린다
}

// 박스 테두리 안쪽(세그먼트 영역). 인코더는 이 영역 안에 세그먼트를 그리고, 스캐너는 이 영역만 읽는다.
export const INNER = { x1: 0.058, x2: 0.942, y1: 0.071, y2: 0.929 };

// ── 레이아웃 (인코더가 그릴 때와 테스트가 렌더링할 때 공통) ───────
// 로고 이미지(assets/hondi-net-logo.png, 517×90)의 실측 잉크 범위
export const LOGO = { w: 517, h: 90, inkX1: 51, inkX2: 469, inkY1: 19, inkY2: 73 };
export const LOGO_INK_W = LOGO.inkX2 - LOGO.inkX1;      // 418
export const PITCH      = LOGO_INK_W / MAX_DIGITS;      // 41.8 — 칸 피치
export const GAP_RATIO  = 0.14;                         // 피치 대비 박스 사이 간격
export const BOX_W      = PITCH * (1 - GAP_RATIO);
export const BOX_ASPECT = 1.7;                          // 박스 세로/가로
export const BOX_H      = BOX_W * BOX_ASPECT;
export const LOGO_TO_ROW_GAP = 34;                      // 로고 잉크 아래~숫자열 위

/** 번호 → 사각형 목록(로고 이미지 좌표계 기준, 로고 왼쪽 위 = 0,0). */
export function layoutDigitCode(serial) {
  const digits = serialToDigits(serial);
  const top = LOGO.inkY2 + LOGO_TO_ROW_GAP;
  const boxes = digits.map((d, i) => {
    const bx = LOGO.inkX1 + i * PITCH;   // 첫 박스의 왼쪽 끝 = 로고 왼쪽 잉크 끝
    const ix = bx + INNER.x1 * BOX_W, iy = top + INNER.y1 * BOX_H;
    const iw = (INNER.x2 - INNER.x1) * BOX_W, ih = (INNER.y2 - INNER.y1) * BOX_H;
    const segs = [];
    for (const s of SEGMENT_PATTERNS[d]) {          // 세그먼트는 테두리 안쪽 영역 기준
      const b = SEG_BOXES[s];
      segs.push({ x: ix + b.x1 * iw, y: iy + b.y1 * ih, w: (b.x2 - b.x1) * iw, h: (b.y2 - b.y1) * ih });
    }
    return { digit: d, x: bx, y: top, w: BOX_W, h: BOX_H, segs };
  });
  return { digits, boxes, logo: LOGO,
           width: LOGO.w, height: Math.ceil(top + BOX_H + 16) };
}

// ── 이진화 ───────────────────────────────────────────────────
export function otsuThreshold(gray, lo = 0, hi = 255) {
  const hist = new Array(256).fill(0);
  let total = 0;
  for (let i = 0; i < gray.length; i++) {
    const v = gray[i];
    if (v >= lo && v <= hi) { hist[v]++; total++; }
  }
  if (!total) return 127;
  let sum = 0;
  for (let t = lo; t <= hi; t++) sum += t * hist[t];
  let sumB = 0, wB = 0, varMax = -1, threshold = (lo + hi) >> 1;
  for (let t = lo; t <= hi; t++) {
    wB += hist[t];
    if (wB === 0) continue;
    const wF = total - wB;
    if (wF === 0) break;
    sumB += t * hist[t];
    const mB = sumB / wB, mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) * (mB - mF);
    if (between > varMax) { varMax = between; threshold = t; }
  }
  return threshold;
}

// ── 1차원 투영 덩어리 탐지 ────────────────────────────────────
function runs(profile, minDark, minLen) {
  const out = [];
  let i = 0;
  while (i < profile.length) {
    if (profile[i] >= minDark) {
      let j = i;
      while (j < profile.length && profile[j] >= minDark) j++;
      if (j - i >= minLen) out.push({ p1: i, p2: j });
      i = j;
    } else i++;
  }
  return out;
}

function rowProfile(gray, w, h, thr, x1 = 0, x2 = w) {
  const p = new Uint32Array(h);
  for (let y = 0; y < h; y++) {
    let c = 0; const row = y * w;
    for (let x = x1; x < x2; x++) if (gray[row + x] <= thr) c++;
    p[y] = c;
  }
  return p;
}
function colProfile(gray, w, h, thr, y1, y2) {
  const p = new Uint32Array(w);
  for (let y = y1; y < y2; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) if (gray[row + x] <= thr) p[x]++;
  }
  return p;
}
function inkExtentX(gray, w, thr, y1, y2) {
  let min = Infinity, max = -1;
  for (let y = y1; y < y2; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) if (gray[row + x] <= thr) { if (x < min) min = x; if (x > max) max = x; }
  }
  return max < 0 ? null : { min, max: max + 1 };
}


// ── 한 칸 읽기 (박스 바운딩박스 → 100×100 영역평균 리샘플 → 7세그먼트) ──
// 세그먼트 판정: 깨끗한 코드에서 켜진 획은 영역의 ~100%, 꺼진 획은 ~0%.
//   ON  = 60% 이상 / OFF = 20% 이하 / 그 사이 = 애매(부분 가림·흐림) → 그 칸을 신뢰하지 않는다.
// [이유] 획 하나가 반쯤 가려지면 다른 유효한 숫자(8→0, 9→3 …)로 읽혀 남의 번호가 열릴 수 있다.
const SEG_MID = 0.40, SEG_ON_MIN = 0.60, SEG_OFF_MAX = 0.20;
// 어느 숫자에서도 항상 비어 있어야 하는 안쪽 두 구역(가운데 세로줄 위/아래)
const HOLLOWS = [
  { x1: 0.28, x2: 0.72, y1: 0.14, y2: 0.40 },
  { x1: 0.28, x2: 0.72, y1: 0.60, y2: 0.86 },
];
const HOLLOW_MAX = 0.12;
// 좌·우 중간 틈: 위쪽 세로획(f,b)과 아래쪽 세로획(e,c) 사이는 어느 숫자에서도 비어 있다.
// 세로로 긴 물체(손가락·그림자 줄·덧붙인 선)가 왼쪽 두 획을 함께 덮어 3→8 같은 다른 숫자로 보이게 만드는 경우를 걸러낸다.
const SIDE_GAPS = [
  { x1: 0.03, x2: 0.17, y1: 0.475, y2: 0.525 },
  { x1: 0.83, x2: 0.97, y1: 0.475, y2: 0.525 },
];
const SIDE_GAP_MAX = 0.40;
const MIN_CERTAINTY = 0;   // 켜짐≥60% / 꺼짐≤20% 밖(애매)이면 음수 → 거절

function resample(gray, W, H, box, N = 100) {
  const out = new Uint8Array(N * N);
  const bw = box.x2 - box.x1, bh = box.y2 - box.y1;
  for (let j = 0; j < N; j++) {
    const ya = box.y1 + bh * j / N, yb = box.y1 + bh * (j + 1) / N;
    const y0 = Math.max(0, Math.floor(ya)), y1 = Math.min(H, Math.max(y0 + 1, Math.ceil(yb)));
    for (let i = 0; i < N; i++) {
      const xa = box.x1 + bw * i / N, xb = box.x1 + bw * (i + 1) / N;
      const x0 = Math.max(0, Math.floor(xa)), x1 = Math.min(W, Math.max(x0 + 1, Math.ceil(xb)));
      let s = 0, c = 0;
      for (let y = y0; y < y1; y++) { const r = y * W; for (let x = x0; x < x1; x++) { s += gray[r + x]; c++; } }
      out[j * N + i] = c ? Math.round(s / c) : 255;
    }
  }
  return out;
}

function regionDark(g, thr, r) {
  const x1 = Math.round(r.x1 * 100), x2 = Math.round(r.x2 * 100), y1 = Math.round(r.y1 * 100), y2 = Math.round(r.y2 * 100);
  let dark = 0, n = 0;
  for (let y = y1; y < y2; y++) for (let x = x1; x < x2; x++) { n++; if (g[y * 100 + x] <= thr) dark++; }
  return n ? dark / n : 0;
}

export function readCell(gray, W, H, blob) {
  const bw = blob.x2 - blob.x1, bh = blob.y2 - blob.y1;
  const inner = {
    x1: blob.x1 + INNER.x1 * bw, x2: blob.x1 + INNER.x2 * bw,
    y1: blob.y1 + INNER.y1 * bh, y2: blob.y1 + INNER.y2 * bh,
  };
  const g = resample(gray, W, H, inner, 100);
  const thr = otsuThreshold(g);
  const bits = [], ratios = [];
  let certainty = Infinity;
  for (const s of SEG_ORDER) {
    const ratio = regionDark(g, thr, SEG_BOXES[s]);
    ratios.push(ratio);
    const on = ratio >= SEG_MID;
    bits.push(on ? 1 : 0);
    certainty = Math.min(certainty, on ? ratio - SEG_ON_MIN : SEG_OFF_MAX - ratio);   // 음수 = 애매
  }
  const stray = Math.max(...HOLLOWS.map(h => regionDark(g, thr, h)));
  const gapInk = Math.max(...SIDE_GAPS.map(h => regionDark(g, thr, h)));
  const scores = Object.entries(DIGIT_BITS).map(([d, p]) => {
    let diff = 0; for (let i = 0; i < 7; i++) if (bits[i] !== p[i]) diff++;
    return { digit: d, diff };
  }).sort((a, b) => a.diff - b.diff);
  // solid: 켜진 획은 꽉 차 있고(≥60%) 꺼진 획은 깨끗하며(≤20%) 안쪽 구멍에 잉크가 없다
  const solid = certainty >= MIN_CERTAINTY && stray <= HOLLOW_MAX && gapInk <= SIDE_GAP_MAX;
  return { digit: scores[0].digit, margin: scores[1].diff - scores[0].diff, bestDiff: scores[0].diff, bits, ratios, certainty, stray, gapInk, solid };
}

// ── 메인 분석 ────────────────────────────────────────────────
// [중요] 기존 hondi-digit-scanner.js의 MIN_AVG_MARGIN=3은 달성 불가능한 값이다:
//   7세그먼트에서 0·1·3·5·6·7·8·9는 다른 숫자와 획 1개만 달라 (2위-1위 차이)가 1이라
//   평균 마진의 이론상 최댓값이 2.0(2·4만으로 된 번호)이다. → 실시간 스캔이 절대 확정되지 않는다.
// 그래서 마진 대신 "모든 칸이 표준 패턴과 정확히 일치 + 켜진 획은 꽉 차고 꺼진 자리는 깨끗함"을 쓴다(readCell).

function median(a) { const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m-1] + s[m]) / 2; }
function percentile(arr, q) {
  const s = Array.from(arr).sort((x, y) => x - y);
  return s[Math.min(s.length - 1, Math.floor(s.length * q))];
}
function mergeRuns(rs, gap) {           // 간격이 gap 이하인 인접 구간을 합친다(안티에일리어싱·가는 획으로 인한 끊김 봉합)
  const out = [];
  for (const r of rs) {
    const last = out[out.length - 1];
    if (last && r.p1 - last.p2 <= gap) last.p2 = r.p2; else out.push({ ...r });
  }
  return out;
}
function sampleLevel(gray, q) {          // 밝기 분위수(종이 밝기 추정) — 7픽셀 간격 표본
  const s = []; for (let i = 0; i < gray.length; i += 7) s.push(gray[i]);
  return percentile(s, q);
}

// 기하 왜곡(회전·원근)이 원인일 수 있는 실패 사유 — 이때만 비싼 보정을 시도한다
const GEOM_REASONS = new Set(['box-aspect', 'no-boxes', 'box-width-inconsistent', 'pitch-inconsistent',
  'no-logo', 'not-left-aligned', 'boxes-merged', 'too-wide', 'logo-scale-mismatch', 'row-clipped', 'no-ink',
  'bad-pattern', 'low-certainty', 'trailing-ink', 'logo-mismatch', 'no-digit-row', 'box-off-grid']);

/**
 * @param {Uint8Array|Uint8ClampedArray} gray  W*H 회색조
 * @param {{requireLogo?:boolean, transformHint?:object}} opts
 * @returns {{ok:true, serial:string, n:number, certainty:number, cells:object[], row:object, transform?:object, crop?:object}
 *          |{ok:false, reason:string}}
 */
export function analyzeGray(gray, W, H, opts = {}) {
  const requireLogo = opts.requireLogo !== false;

  // 이전 프레임에서 찾은 보정값이 있으면 먼저 그것으로(실시간 추적) — 실패하면 처음부터
  if (opts.transformHint) {
    const w = warpGray(gray, W, H, opts.transformHint);
    const r = _tryBase(w, W, H, requireLogo);
    if (r.ok) return { ...r, transform: opts.transformHint };
  }
  const r0 = _tryBase(gray, W, H, requireLogo);
  if (r0.ok || !GEOM_REASONS.has(r0.reason) || opts.noRescue) return r0;

  // 회전/원근 보정 후보를 점수 순으로 시도
  // 추정은 국소 배경 보정을 거친 영상에서 한다 — 어두운 벽/그림자가 잉크 점으로 섞이면 각도 추정이 무너진다
  const src = flatField(gray, W, H);
  if (requireLogo && !_logoLikeBlob(src, W, H, otsuThreshold(src))) return r0;     // 로고 비슷한 덩어리가 없다 → 보정해 봐야 소용없음
  const cands = estimateTransforms(src, W, H).filter(tf => tf.deg !== 0 || tf.a !== 0 || tf.b !== 0);   // 항등 변환은 이미 시도함
  for (const tf of cands) {
    const w = warpGray(src, W, H, tf);
    const r = _both(w, W, H, otsuThreshold(w), requireLogo);       // 이미 평탄화한 영상이라 _tryBase(평탄화 재계산)까지는 필요 없다
    if (r.ok) return { ...r, transform: tf };
  }
  // 로고 기준 회전 탐색: 화면 전체의 점 분포로 각도를 못 잡는 어수선한 장면(다른 글자·버튼이 많은 화면)에서는
  // 각도를 조금씩 돌려 가며 "로고가 잡히고 숫자열까지 읽히는" 각도를 찾는다. 테두리선 판정이 기울기에 민감해서 필요하다.
  if (requireLogo) {
    // 비용: 각도마다 화면 전체를 돌려야 하므로 절반 해상도로 "로고가 잡히는 각도"만 찾고,
    // 읽기(확정)는 항상 원해상도에서 다시 한다 — 낮은 해상도의 읽기 결과는 절대 그대로 받아들이지 않는다.
    const W2 = W >> 1, H2 = H >> 1, half = new Uint8Array(W2 * H2);
    for (let y = 0; y < H2; y++) { const r0i = 2 * y * W, ro = y * W2; for (let x = 0; x < W2; x++) { const i = r0i + 2 * x; half[ro + x] = (src[i] + src[i + 1] + src[i + W] + src[i + W + 1]) >> 2; } }
    for (const deg of [1.5, -1.5, 3, -3, 4.5, -4.5, 6, -6, 8, -8, 10, -10, 12.5, -12.5, 15, -15, 18, -18, 22, -22]) {
      const w2 = warpGray(half, W2, H2, { deg, a: 0, b: 0 });
      const r2 = _analyzeAnchored(w2, W2, H2, otsuThreshold(w2));
      if (!r2.ok && !(r2.logoScore != null && r2.logoScore >= LOGO_MIN_NCC)) continue;      // 이 각도에서는 로고가 안 잡힘
      const w = warpGray(src, W, H, { deg, a: 0, b: 0 });
      const r = _analyzeAnchored(w, W, H, otsuThreshold(w));
      if (r.ok) return { ...r, transform: { deg, a: 0, b: 0 } };
    }
  }
  return r0;
}

// 여러 이진화 전략: ① 전체 Otsu ② 종이만 잘라 Otsu(밝은 종이가 어두운 벽 위에 있을 때) ③ 어두운 쪽만 다시 Otsu
function _tryBase(gray, W, H, requireLogo) {
  const t1 = otsuThreshold(gray);
  const first = _both(gray, W, H, t1, requireLogo);
  if (first.ok) return { ...first, threshold: t1 };

  // ② 국소 배경 보정 후 Otsu — 어두운 벽/그림자 위의 종이에 가장 강하다
  const ff = flatField(gray, W, H);
  const tf = otsuThreshold(ff);
  const rf = _both(ff, W, H, tf, requireLogo);
  if (rf.ok) return { ...rf, threshold: tf, flat: true };

  const pb = paperBox(gray, W, H, t1);
  if (pb) {
    const cw = pb.x2 - pb.x1, ch = pb.y2 - pb.y1, crop = new Uint8Array(cw * ch);
    for (let y = 0; y < ch; y++) crop.set(gray.subarray((pb.y1 + y) * W + pb.x1, (pb.y1 + y) * W + pb.x2), y * cw);
    const r = _both(crop, cw, ch, otsuThreshold(crop), requireLogo);
    if (r.ok) {
      const bx = r.row.boxes.map(b => ({ x1: b.x1 + pb.x1, x2: b.x2 + pb.x1, y1: b.y1 + pb.y1, y2: b.y2 + pb.y1 }));
      const lr = r.row.logoRow ? { p1: r.row.logoRow.p1 + pb.y1, p2: r.row.logoRow.p2 + pb.y1 } : null;
      const li = r.row.logoInk ? { min: r.row.logoInk.min + pb.x1, max: r.row.logoInk.max + pb.x1 } : null;
      return { ...r, crop: pb, row: { ...r.row, boxes: bx, logoRow: lr, logoInk: li } };
    }
  }
  const t2 = otsuThreshold(gray, 0, t1);
  if (t2 < t1 - 8) { const r = _both(gray, W, H, t2, requireLogo); if (r.ok) return { ...r, threshold: t2 }; }
  return first;
}

// 국소 배경 보정: 각 픽셀을 "주변에서 가장 밝은 값(종이/벽)"으로 나눠 정규화한다.
// 어두운 벽·그림자·조명 얼룩 위의 종이도 "배경=흰색, 잉크=검정" 두 값으로 정리된다.
export function flatField(gray, W, H) {
  const B = 4, gw = Math.ceil(W / B), gh = Math.ceil(H / B);
  const blk = new Float32Array(gw * gh);
  for (let by = 0; by < gh; by++) for (let bx = 0; bx < gw; bx++) {
    let sum = 0, n = 0;
    for (let y = by * B; y < Math.min(H, by * B + B); y++) { const r = y * W; for (let x = bx * B; x < Math.min(W, bx * B + B); x++) { sum += gray[r + x]; n++; } }
    blk[by * gw + bx] = sum / n;
  }
  const R = Math.max(5, Math.round(W * 0.02 / B) * 2 + 4);              // 가장 굵은 획보다 넓은 반경(블록 단위)
  const tmp = new Float32Array(gw * gh), bg = new Float32Array(gw * gh);
  for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {          // 가로 최대값 필터
    let m = 0; for (let k = Math.max(0, x - R); k <= Math.min(gw - 1, x + R); k++) { const v = blk[y * gw + k]; if (v > m) m = v; }
    tmp[y * gw + x] = m;
  }
  for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {          // 세로 최대값 필터
    let m = 0; for (let k = Math.max(0, y - R); k <= Math.min(gh - 1, y + R); k++) { const v = tmp[k * gw + x]; if (v > m) m = v; }
    bg[y * gw + x] = m;
  }
  // 닫힘(closing) = 최대값 필터 뒤 최소값 필터: 가는 획은 메우고, 넓은 어두운 영역(벽)은 그대로 둔다.
  // (최대값 필터만 쓰면 종이 가장자리 주변의 벽이 "종이 밝기 기준"으로 눌려 어두운 테두리 띠가 생긴다)
  for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
    let m = 255; for (let k = Math.max(0, x - R); k <= Math.min(gw - 1, x + R); k++) { const v = bg[y * gw + k]; if (v < m) m = v; }
    tmp[y * gw + x] = m;
  }
  for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
    let m = 255; for (let k = Math.max(0, y - R); k <= Math.min(gh - 1, y + R); k++) { const v = tmp[k * gw + x]; if (v < m) m = v; }
    bg[y * gw + x] = m;
  }
  const out = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) {
    const gy = Math.min(gh - 1, (y / B) | 0);
    for (let x = 0; x < W; x++) {
      const b = Math.max(40, bg[gy * gw + Math.min(gw - 1, (x / B) | 0)]);
      const v = gray[y * W + x] * 255 / b;
      out[y * W + x] = v > 255 ? 255 : v;
    }
  }
  return out;
}

function paperBox(gray, W, H, t1) {
  const rowB = new Uint32Array(H), colB = new Uint32Array(W);
  for (let y = 0; y < H; y++) { const r = y * W; for (let x = 0; x < W; x++) if (gray[r + x] > t1) { rowB[y]++; colB[x]++; } }
  const mr = Math.max(...rowB), mc = Math.max(...colB);
  if (!mr || !mc) return null;
  let y1 = 0, y2 = H, x1 = 0, x2 = W;
  while (y1 < H && rowB[y1] < mr * 0.25) y1++;
  while (y2 > y1 && rowB[y2 - 1] < mr * 0.25) y2--;
  while (x1 < W && colB[x1] < mc * 0.25) x1++;
  while (x2 > x1 && colB[x2 - 1] < mc * 0.25) x2--;
  x1 += 3; y1 += 3; x2 -= 3; y2 -= 3;
  const area = (x2 - x1) * (y2 - y1);
  if (area < W * H * 0.05 || area > W * H * 0.9) return null;      // 종이가 프레임 전체면 자를 필요 없음
  return { x1, y1, x2, y2 };
}

// ── 회전·원근 추정/보정 ───────────────────────────────────────
// 모델: 점을 중심 기준으로 θ만큼 회전 → 세로 위치에 비례해 가로 배율(a, 키스톤)과 밀림(b, 전단)을 준다.
//   x1 = x·cosθ + y·sinθ,  y1 = −x·sinθ + y·cosθ,  x3 = x1·(1 − a·y1/H) + b·y1
// θ는 "가로줄이 가장 또렷해지는 각"(행 투영 제곱합 최대)으로, (a,b)는 "세로선이 가장 또렷해지는 값"(열 투영)으로 찾는다.
export function estimateTransforms(gray, W, H, maxCands = 3, abMax = 0.35, abStep = 0.05) {      // abMax/abStep: 키스톤(a)·밀림(b) 탐색 범위 — 기본값은 옛 배치와 같다
  const f = Math.max(1, Math.round(W / 400));
  const w2 = Math.floor(W / f), h2 = Math.floor(H / f);
  const t = otsuThreshold(gray);
  const pts = [];
  for (let by = 0; by < h2; by++) for (let bx = 0; bx < w2; bx++) {
    let mn = 255;
    for (let y = by * f; y < by * f + f; y++) { const r = y * W; for (let x = bx * f; x < bx * f + f; x++) { const v = gray[r + x]; if (v < mn) mn = v; } }
    if (mn <= t) pts.push(bx - w2 / 2, by - h2 / 2);
  }
  const n = pts.length / 2;
  if (n < 50) return [];
  const step = n > 40000 ? Math.ceil(n / 40000) : 1;
  const P = []; for (let i = 0; i < n; i += step) P.push(pts[2*i], pts[2*i+1]);
  const m = P.length / 2;
  const span = Math.ceil(Math.hypot(w2, h2)) + 4, off = span / 2;

  const rowScore = deg => {
    const c = Math.cos(deg * Math.PI / 180), s = Math.sin(deg * Math.PI / 180);
    const hist = new Uint32Array(span);
    for (let i = 0; i < m; i++) { const y1 = -P[2*i] * s + P[2*i+1] * c; hist[Math.max(0, Math.min(span - 1, Math.round(y1 + off)))]++; }
    let sc = 0; for (let i = 0; i < span; i++) sc += hist[i] * hist[i];
    return sc;
  };
  let best = { deg: 0, sc: -1 };
  for (let d = -30; d <= 30; d += 1) { const sc = rowScore(d); if (sc > best.sc) best = { deg: d, sc }; }
  for (let d = best.deg - 0.75; d <= best.deg + 0.75; d += 0.25) { const sc = rowScore(d); if (sc > best.sc) best = { deg: d, sc }; }

  const th = best.deg * Math.PI / 180, c = Math.cos(th), s = Math.sin(th);
  const X1 = new Float32Array(m), Y1 = new Float32Array(m);
  for (let i = 0; i < m; i++) { X1[i] = P[2*i] * c + P[2*i+1] * s; Y1[i] = -P[2*i] * s + P[2*i+1] * c; }
  const colSpan = span * 2, coff = colSpan / 2;
  const scored = [];
  const AB = []; const KK = Math.round(abMax / abStep); for (let k = -KK; k <= KK; k++) AB.push(k * abStep);
  for (const a of AB) for (const b of AB) {
    const hist = new Uint32Array(colSpan);
    for (let i = 0; i < m; i++) {
      const x3 = X1[i] * (1 - a * Y1[i] / h2) + b * Y1[i];
      hist[Math.max(0, Math.min(colSpan - 1, Math.round(x3 + coff)))]++;
    }
    let sc = 0; for (let i = 0; i < colSpan; i++) sc += hist[i] * hist[i];
    scored.push({ a, b, sc });
  }
  scored.sort((p, q) => q.sc - p.sc);
  const out = [], seen = [];
  const zero = scored.find(e => e.a === 0 && e.b === 0);
  for (const e of [zero, ...scored]) {
    if (!e || seen.some(q => Math.abs(q.a - e.a) < abStep * 1.8 && Math.abs(q.b - e.b) < abStep * 1.8)) continue;
    seen.push(e); out.push({ deg: best.deg, a: e.a, b: e.b });
    if (out.length >= maxCands) break;
  }
  return out;
}

export function warpGray(gray, W, H, tf) {
  const th = tf.deg * Math.PI / 180, c = Math.cos(th), s = Math.sin(th);
  const cx = W / 2, cy = H / 2;
  const out = new Uint8Array(W * H);
  const fill = sampleLevel(gray, 0.9);
  for (let Y = 0; Y < H; Y++) {
    const y1 = Y - cy, k = 1 - tf.a * y1 / H;
    for (let X = 0; X < W; X++) {
      const x2 = (X - cx) - tf.b * y1;
      const x1 = x2 / k;
      const sx = x1 * c - y1 * s + cx, sy = x1 * s + y1 * c + cy;
      if (sx < 0 || sy < 0 || sx >= W - 1 || sy >= H - 1) { out[Y * W + X] = fill; continue; }
      const ix = sx | 0, iy = sy | 0, fx = sx - ix, fy = sy - iy, i0 = iy * W + ix;
      out[Y * W + X] = (gray[i0] * (1 - fx) + gray[i0 + 1] * fx) * (1 - fy) + (gray[i0 + W] * (1 - fx) + gray[i0 + W + 1] * fx) * fy;
    }
  }
  return out;
}

// 로고의 좌우 끝: 세로 줄(종이 가장자리·벽 모서리)이 로고 행에 걸쳐 잡혀도 넓어지지 않도록,
// 글자 간격보다 크게 떨어진 덩어리는 다른 물체로 보고 잉크가 가장 많은 덩어리만 로고로 삼는다.
function logoExtentX(gray, W, thr, y1, y2) {
  const rowH = y2 - y1, colDark = new Uint32Array(W);
  for (let y = y1; y < y2; y++) { const r = y * W; for (let x = 0; x < W; x++) if (gray[r + x] <= thr) colDark[x]++; }
  const minC = Math.max(1, Math.round(rowH * 0.06)), gap = Math.max(3, Math.round(rowH * 0.5));
  const groups = []; let cur = null, lastX = -1e9;
  for (let x = 0; x < W; x++) {
    if (colDark[x] < minC) continue;
    if (!cur || x - lastX > gap) { cur = { min: x, max: x + 1, ink: 0 }; groups.push(cur); }
    cur.max = x + 1; cur.ink += colDark[x]; lastX = x;
  }
  if (!groups.length) return null;
  groups.sort((a, b) => b.ink - a.ink);
  return { min: groups[0].min, max: groups[0].max };
}

// ── 로고 검증 ("naviweb.kr"이 맞는지) ─────────────────────────────
// 로고 잉크 영역을 48×8 격자로 나눠 칸별 어두운 정도를 구하고, 저장해 둔 원본 로고와 정규화 상관(NCC)을 낸다.
// 크기·블러·밝기가 달라도 글자가 만드는 굴곡 모양은 유지되므로 견딘다. 검은 막대·블록·다른 글자는 걸러진다.
export const LOGO_GX = 48, LOGO_GY = 8;
export const LOGO_TEMPLATE = [0.66,0.66,0.38,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0.15,0.7,0.7,0.34,0,0.76,0.91,0.08,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0.44,0.52,0,1,1,0.58,0.03,0.03,0,0,0,0.03,0.06,0,0,0,0,0,0,0.08,0,0,0,0,0.2,0.99,1,0.49,0,0.7,0.85,0.08,0,0,0,0,0,0,0.06,0.04,0,0,0,0.05,0.07,0,0,0.04,0.83,0.75,0,0.67,1,0.77,0.87,0.87,0.23,0.01,0.47,0.88,0.93,0.74,0.19,0.38,0.77,0.65,0.66,0.96,0.7,0.05,0.25,0.77,0.78,0.87,1,0.49,0.31,0.8,0.81,0.3,0,0,0.1,0.77,0.77,0.54,0.92,0.86,0.21,0.02,0.54,0.92,0.94,0.63,0.12,0.77,1,0.94,0.72,0.51,1,0.99,0.98,1,0.57,0.26,0.99,0.89,0.67,1,0.73,0.5,1,0.98,0.99,1,1,0.26,0.75,1,0.85,0.92,1,0.49,0.41,1,1,0.39,0,0,0.13,1,1,0.96,0.99,1,0.56,0.3,1,0.85,0.64,1,0.52,1,1,1,0.94,0.51,1,0.62,0.5,1,0.62,0.51,1,0.65,0.25,1,0.96,0.12,0.92,1,0.32,0.91,1,0.33,0.92,1,0.34,0.63,1,0.49,0.05,0.87,1,0.39,0,0,0.01,0.62,1,0.61,0.55,1,0.61,0.52,1,0.87,0.74,1,0.65,0.45,1,0.76,0.16,0.63,1,0.68,0.53,1,0.7,0.54,1,0.66,0.26,1,0.94,0.19,0.94,1,0.4,0.89,1,0.44,0.91,1,0.35,0.66,1,0.63,0.13,0.89,1,0.52,0.23,0.52,0.08,0.68,1,0.69,0.58,1,0.71,0.56,1,0.78,0.36,0.66,0.46,0.41,1,0.75,0.48,1,1,1,0.75,1,1,0.43,0.97,0.91,0.74,1,0.68,0.49,1,1,0.77,0.89,1,0.79,0.74,1,0.86,0.93,1,1,0.54,1,1,0.87,0.67,1,0.43,1,1,1,0.74,1,1,0.48,0.99,0.9,0.54,0.96,0.4,0.34,1,0.94,0.76,0.71,0.71,0.71,0.54,0.71,0.71,0.16,0.37,0.83,0.89,0.68,0.13,0.35,0.71,0.71,0.55,0.64,0.71,0.57,0.25,0.81,0.77,0.53,0.71,0.71,0.38,0.71,0.71,0.62,0.44,0.84,0.22,0.71,0.71,0.71,0.53,0.71,0.71,0.17,0.44,0.87,0.9,0.62,0.04,0.08,0.77,0.93,0.44];   // tests/digit-v2/make-logo-template.mjs 로 생성
// 실측(합성 3,300장 중 정상 코드 209장 표본): 진짜 로고 NCC 최소 0.75(작고 흐린 경우) · 대부분 0.99,
// 가짜(검은 막대·블록·점·줄무늬·다른 글자·굵은 활자체) 최대 0.43 → 사이인 0.6으로 정한다.
export const LOGO_MIN_NCC = 0.6;

export function logoDescriptor(gray, W, H, ink, row, paper, inkLevel, GX = LOGO_GX, GY = LOGO_GY) {
  const x1 = ink.min, x2 = ink.max, y1 = row.p1, y2 = row.p2;
  const out = new Float32Array(GX * GY);
  const span = Math.max(1, paper - inkLevel);
  for (let gy = 0; gy < GY; gy++) {
    const ya = y1 + (y2 - y1) * gy / GY, yb = y1 + (y2 - y1) * (gy + 1) / GY;
    const ys = Math.max(0, Math.floor(ya)), ye = Math.min(H, Math.max(ys + 1, Math.ceil(yb)));
    for (let gx = 0; gx < GX; gx++) {
      const xa = x1 + (x2 - x1) * gx / GX, xb = x1 + (x2 - x1) * (gx + 1) / GX;
      const xs = Math.max(0, Math.floor(xa)), xe = Math.min(W, Math.max(xs + 1, Math.ceil(xb)));
      let sum = 0, n = 0;
      for (let y = ys; y < ye; y++) { const r = y * W; for (let x = xs; x < xe; x++) {
        const d = (paper - gray[r + x]) / span * 1.5;          // 파란/빨간 글자(회색조 85)도 "잉크"로 포화
        sum += d < 0 ? 0 : d > 1 ? 1 : d; n++;
      } }
      out[gy * GX + gx] = n ? sum / n : 0;
    }
  }
  return out;
}

export function ncc(a, b) {
  const n = a.length; let ma = 0, mb = 0;
  for (let i = 0; i < n; i++) { ma += a[i]; mb += b[i]; }
  ma /= n; mb /= n;
  let sab = 0, saa = 0, sbb = 0;
  for (let i = 0; i < n; i++) { const da = a[i] - ma, db = b[i] - mb; sab += da * db; saa += da * da; sbb += db * db; }
  if (saa < 1e-6 || sbb < 1e-6) return 0;                       // 무늬 없는 덩어리(검은 막대 등)
  return sab / Math.sqrt(saa * sbb);
}

// 숫자열 위·아래 테두리선 찾기: 박스마다 폭 ≈ BOX_W 의 가로선이 위와 아래에 있다.
// 행 투영 대신 "그 행에서 가장 긴 연속 어두운 구간"을 보므로 코드 옆·아래의 다른 화면 요소나 칸이 1개뿐인 코드에도 흔들리지 않는다.
function findDigitRowByLines(gray, W, H, lineThr, x1, x2, yLo, yHi, boxW, boxH, topMax) {
  const need = boxW * 0.8, isLine = new Uint8Array(Math.max(0, yHi - yLo + 1));
  for (let y = yLo; y <= yHi; y++) {
    const row = y * W; let run = 0, best = 0;
    for (let x = x1; x < x2; x++) { if (gray[row + x] <= lineThr) { run++; if (run > best) best = run; } else run = 0; }
    isLine[y - yLo] = best >= need && best <= boxW * 1.6 ? 1 : 0;      // 박스 폭 안팎의 선만(카드 테두리 같은 긴 선은 제외)
  }
  const groups = [];
  for (let i = 0; i < isLine.length; i++) if (isLine[i]) { let j = i; while (j + 1 < isLine.length && isLine[j + 1]) j++; groups.push({ a: yLo + i, b: yLo + j }); i = j; }
  const maxThick = Math.max(3, boxH * 0.2);      // 테두리선은 박스 폭 전체(≈1.0), 세그먼트 가로획(a·g·d)은 ≈0.53 → 0.8 이상만 테두리로 본다
  const cand = groups.filter(g => g.b - g.a + 1 <= maxThick);
  for (const top of cand) {
    if (top.a > topMax) break;
    let best = null;
    for (const bot of cand) {
      const h = bot.b - top.a + 1;
      if (bot.a > top.b && h >= boxH * 0.75 && h <= boxH * 1.3 && (!best || Math.abs(h - boxH) < Math.abs(best.h - boxH))) best = { bot, h };
    }
    if (best) return { p1: top.a, p2: best.bot.b + 1 };
  }
  return null;
}

// 로고 비슷한 "넓적한 진한 덩어리"가 아예 없으면(빈 벽·글자뿐인 화면 등) 비싼 회전·원근 탐색을 건너뛴다.
// 기울면 행 투영 높이가 커져 종횡비가 줄어들므로 넉넉히 본다(정확한 판정은 이후 NCC가 한다).
function _logoLikeBlob(gray, W, H, thr) {
  const paper = Math.max(thr + 30, sampleLevel(gray, 0.95));
  const thrRow = thr + 0.25 * (paper - thr);
  const rp = rowProfile(gray, W, H, thrRow);
  const base = percentile(rp, 0.3);
  const minDark = Math.max(3, Math.round(base * 3 + W * 0.003));
  const rows = mergeRuns(runs(rp, minDark, 1), Math.max(2, Math.round(H * 0.008))).filter(r => r.p2 - r.p1 >= Math.max(6, Math.round(H * 0.015)));
  for (const rb of rows) {
    const ink = logoExtentX(gray, W, thrRow, rb.p1, rb.p2);
    if (!ink) continue;
    const w = ink.max - ink.min, h = rb.p2 - rb.p1;
    if (w >= W * 0.10 && w / h >= 1.2 && w / h <= 14) return true;      // 종횡비 1.2 ≈ 30° 회전까지
  }
  return false;
}

// ── 로고 우선 탐색 ──────────────────────────────────────────────
// "맨 아래 덩어리 = 숫자열" 가정은 코드만 찍힌 화면에서만 성립한다. 실제 화면에는 코드 아래에 다른 글자·버튼이 있다.
// 그래서 먼저 "naviweb.kr" 로고를 프레임 어디에서든 찾고(모양 검증), 숫자열은 로고 바로 아래
// (로고 폭에서 정해지는 거리·높이)에서만 찾는다. 로고가 곧 기준점이다.
export function _analyzeAnchored(gray, W, H, thr) {
  if (LOGO_TEMPLATE.length !== LOGO_GX * LOGO_GY) return { ok: false, reason: 'no-logo' };
  const paper = Math.max(thr + 30, sampleLevel(gray, 0.95));
  const thrRow = thr + 0.25 * (paper - thr);
  const rp = rowProfile(gray, W, H, thrRow);
  const base = percentile(rp, 0.3);
  const minDark = Math.max(3, Math.round(base * 3 + W * 0.003));
  const minLen = Math.max(6, Math.round(H * 0.015));
  const rowBlobs = mergeRuns(runs(rp, minDark, 1), Math.max(2, Math.round(H * 0.008))).filter(r => r.p2 - r.p1 >= minLen);
  if (!rowBlobs.length) return { ok: false, reason: 'no-ink' };
  const inkLevel = sampleLevel(gray, 0.02);

  let best = null;
  for (const rb of rowBlobs) {
    const ink = logoExtentX(gray, W, thrRow, rb.p1, rb.p2);
    if (!ink) continue;
    const w = ink.max - ink.min, h = rb.p2 - rb.p1;
    if (w < W * 0.10 || w / h < 5.0 || w / h > 11) continue;          // 로고 잉크 종횡비 7.74 (기울기·원근 여유)
    const score = ncc(logoDescriptor(gray, W, H, ink, rb, paper, inkLevel), LOGO_TEMPLATE);
    if (!best || score > best.score) best = { rb, ink, score };
  }
  if (!best) return { ok: false, reason: 'no-logo' };
  if (best.score < LOGO_MIN_NCC) return { ok: false, reason: 'logo-mismatch', logoScore: best.score };

  const w = best.ink.max - best.ink.min, sc = w / LOGO_INK_W, p = PITCH * sc;
  const boxH = BOX_H * sc, gap = LOGO_TO_ROW_GAP * sc;
  const x1 = Math.max(0, Math.floor(best.ink.min - 0.8 * p)), x2 = Math.min(W, Math.ceil(best.ink.max + 0.8 * p));
  const lineThr2 = Math.min(255, thr + 0.4 * (paper - thr));
  const lo = Math.floor(best.rb.p2 + 0.3 * gap), hi = Math.ceil(best.rb.p2 + 3.2 * gap);
  const digitRow = findDigitRowByLines(gray, W, H, lineThr2, x1, x2, lo, Math.min(H - 1, Math.ceil(hi + boxH * 1.4)), BOX_W * sc, boxH, hi);
  if (!digitRow) return { ok: false, reason: 'no-digit-row', logoScore: best.score };
  if (digitRow.p2 >= H - 1) return { ok: false, reason: 'row-clipped' };
  const rr = _analyzeAt(gray, W, H, thr, true, { digitRow, logoRow: best.rb, x1, x2 });
  if (!rr.ok && rr.logoScore == null) rr.logoScore = best.score;
  return rr;
}

// 로고 우선 → (실패하면) 기존 "맨 아래 덩어리" 방식 순서로 시도
function _both(gray, W, H, thr, requireLogo) {
  if (requireLogo) { const a = _analyzeAnchored(gray, W, H, thr); if (a.ok) return a; }
  return _analyzeAt(gray, W, H, thr, requireLogo);
}

export function _analyzeAt(gray, W, H, thr, requireLogo, anchor = null) {
  const paper = Math.max(thr + 30, sampleLevel(gray, 0.95));       // 종이(밝은 쪽) 밝기 추정
  const thrRow = thr + 0.25 * (paper - thr);                      // 블러로 옅어진 가는 선까지 잡는 문턱
  const lineThr = Math.min(255, thr + 0.4 * (paper - thr));

  let digitRow, logoRow;
  if (anchor) {                       // 로고를 먼저 찾은 경우: 숫자열 행/좌우 범위가 이미 정해져 있다
    digitRow = anchor.digitRow; logoRow = anchor.logoRow;
  } else {
    // 1) 세로 투영 → 내용 덩어리(로고, 숫자열).  배경 잡음 수준을 재서 문턱을 정한다.
    const rp = rowProfile(gray, W, H, thrRow);
    const base = percentile(rp, 0.3);
    const minDark = Math.max(3, Math.round(base * 3 + W * 0.003));
    const minLen  = Math.max(3, Math.round(H * 0.02));
    const rowBlobs = mergeRuns(runs(rp, minDark, 1), Math.max(2, Math.round(H * 0.01))).filter(r => r.p2 - r.p1 >= minLen);
    if (!rowBlobs.length) return { ok: false, reason: 'no-ink' };

    digitRow = rowBlobs[rowBlobs.length - 1];
    logoRow = rowBlobs.length >= 2 ? rowBlobs[rowBlobs.length - 2] : null;
    if (requireLogo && !logoRow) return { ok: false, reason: 'no-logo' };
    if (digitRow.p2 >= H - 1 || digitRow.p1 <= 0) return { ok: false, reason: 'row-clipped' };
  }
  const rowH = digitRow.p2 - digitRow.p1;

  // 2) 숫자열 박스 덩어리: 박스마다 "위 테두리선 + 아래 테두리선"이 있다 — 윗띠·아랫띠 둘 다 어두운 열만 박스 안.
  const band = Math.max(2, Math.round(rowH * 0.1));
  const inBox = new Uint8Array(W);
  const xa = anchor ? anchor.x1 : 0, xb = anchor ? anchor.x2 : W;
  for (let x = xa; x < xb; x++) {
    let top = false, bot = false;
    for (let y = digitRow.p1; y < digitRow.p1 + band; y++) if (gray[y * W + x] <= lineThr) { top = true; break; }
    for (let y = digitRow.p2 - band; y < digitRow.p2; y++) if (gray[y * W + x] <= lineThr) { bot = true; break; }
    inBox[x] = top && bot ? 1 : 0;
  }
  const boxRuns = mergeRuns(runs(inBox, 1, 1), 1).filter(r => r.p2 - r.p1 >= Math.max(3, rowH * 0.15));
  if (!boxRuns.length) return { ok: false, reason: 'no-boxes' };
  if (boxRuns[0].p1 <= 0 || boxRuns[boxRuns.length - 1].p2 >= W) return { ok: false, reason: 'row-clipped' };
  const boxes = boxRuns.map(b => ({ x1: b.p1, x2: b.p2, y1: digitRow.p1, y2: digitRow.p2 }));

  // 3) 교차 검증
  const bw = median(boxes.map(b => b.x2 - b.x1));
  if (boxes.some(b => Math.abs((b.x2 - b.x1) - bw) > bw * 0.25)) return { ok: false, reason: 'box-width-inconsistent', boxes };
  const aspect = rowH / bw;
  if (aspect < 1.35 || aspect > 2.2) return { ok: false, reason: 'box-aspect' };
  if (boxes.length > 1) {
    const step = [];
    for (let i = 1; i < boxes.length; i++) step.push(boxes[i].x1 - boxes[i-1].x1);
    const ms = median(step);
    if (step.some(v => Math.abs(v - ms) > ms * 0.2)) return { ok: false, reason: 'pitch-inconsistent' };
    if (ms < bw * 1.03) return { ok: false, reason: 'boxes-merged' };
  }
  let logoInk = null, logoScore = null;
  if (logoRow) {
    logoInk = logoExtentX(gray, W, thrRow, logoRow.p1, logoRow.p2);
    if (!logoInk) return { ok: false, reason: 'no-logo' };
    const pitchLogo = (logoInk.max - logoInk.min) / MAX_DIGITS;
    const ratio = bw / pitchLogo;                                  // 설계값 0.86
    if (ratio < 0.74 || ratio > 0.98) return { ok: false, reason: 'logo-scale-mismatch' };     // 설계값 0.86 — 테두리가 흐려 칸이 좁게 잡히면 읽는 위치가 어긋난다
    if (LOGO_TEMPLATE.length === LOGO_GX * LOGO_GY) {
      logoScore = ncc(logoDescriptor(gray, W, H, logoInk, logoRow, paper, sampleLevel(gray, 0.02)), LOGO_TEMPLATE);
      if (LOGO_MIN_NCC > 0 && logoScore < LOGO_MIN_NCC) return { ok: false, reason: 'logo-mismatch', logoScore };
    }
    if (Math.abs(boxes[0].x1 - logoInk.min) > pitchLogo * 0.4) return { ok: false, reason: 'not-left-aligned' };
    // 로고가 정하는 칸 위치와 실제 검출한 박스가 어긋나면 읽는 자리가 틀어진 것이다 → 오독하느니 거절
    for (let i = 0; i < boxes.length; i++) {
      const pred = logoInk.min + i * pitchLogo;
      if (Math.abs(boxes[i].x1 - pred) > pitchLogo * (0.22 + 0.02 * i)) return { ok: false, reason: 'box-off-grid' };
    }
    if (boxes[boxes.length - 1].x2 - logoInk.max > pitchLogo * 0.6) return { ok: false, reason: 'too-wide' };
  }
  if (boxes.length > MAX_DIGITS) return { ok: false, reason: 'too-many-digits' };

  // 마지막 박스 바로 오른쪽 한 칸 폭에 잉크가 있으면 박스를 놓친 것 → 자릿수를 덜 읽은 것이므로 버린다
  {
    const st = [];
    for (let i = 1; i < boxes.length; i++) st.push(boxes[i].x1 - boxes[i-1].x1);
    const pitchEst = boxes.length > 1 ? median(st) : bw / (1 - GAP_RATIO);
    const x0 = boxes[boxes.length - 1].x2 + 1, x1 = Math.min(anchor ? anchor.x2 : W, Math.round(x0 + pitchEst * 0.95));
    let dark = 0, n = 0;
    for (let y = digitRow.p1; y < digitRow.p2; y++) { const r = y * W; for (let x = x0; x < x1; x++) { n++; if (gray[r + x] <= thr) dark++; } }
    if (n > 0 && dark / n > 0.04) return { ok: false, reason: 'trailing-ink' };
  }

  // 4) 칸 읽기 — 표준 패턴과 정확히 일치 + 켜진 획은 꽉 참 + 꺼진 자리/구멍은 깨끗함
  const cells = boxes.map(b => readCell(gray, W, H, b));
  if (cells.some(c => c.bestDiff !== 0)) return { ok: false, reason: 'bad-pattern' };
  if (cells.some(c => !c.solid)) return { ok: false, reason: 'low-certainty' };
  const certainty = Math.min(...cells.map(c => c.certainty));
  const serial = cells.map(c => c.digit).join('');
  if (!isValidCode(serial)) return { ok: false, reason: 'invalid-serial' };      // 앞자리 0 이어도 전화번호 코드(0+9자리)는 받는다
  return { ok: true, serial, n: cells.length, certainty, logoScore, cells, row: { digitRow, logoRow, boxes, logoInk } };
}


// ════════════════════════════════════════════════════════════════
// 레이아웃 v3 — "나비" 로고 칸 + 숫자열 (한 줄, 2026-10)
//
//   [ 나비 로고(노란 바탕) ]  [ 칸1 ][ 칸2 ] … [ 칸10 ]      ← 칸은 최대 10개, 짧은 코드는 뒤쪽 칸을 그리지 않고 비워 둔다
//
// 옛 배치(로고 위·숫자 아래, 위 코드)와 달리 로고 폭이 가로 눈금자가 아니다. 대신
//   · 로고 그림(나비)의 잉크 상자 크기가 스케일 기준이다(칸 높이 = 블록 높이 = 98, 로고 잉크는 66×78).
//   · 칸 피치 76, 칸 폭 62(박스 테두리 포함), 첫 칸은 로고 잉크 오른쪽 끝에서 53 떨어진 곳에서 시작한다.
// 노란 바탕은 색일 뿐 인식에 쓰지 않는다: 인식은 "빨강 채널"로 한다 — 노랑은 R≈254라 종이와 같고,
// 검은 잉크(로고 그림·칸 테두리·세그먼트)만 어둡게 남는다. (R+G+B 평균은 노랑이 154라 문턱에 걸려 쓸 수 없다)
// 옛 코드(hondi.net 로고)는 그대로 읽힌다 — analyzeRGBA()가 두 배치를 모두 시도한다.
// ════════════════════════════════════════════════════════════════
export const V3 = {
  w: 916, h: 122, margin: 12,
  block: { x: 12, y: 12, w: 120, h: 98 },                         // 노란 바탕 로고 블록
  art:   { x1: 39, y1: 22, x2: 105, y2: 100 },                // 블록 안 검은 그림(나비)의 잉크 범위
  firstBoxX: 158, pitch: 76, boxW: 62, boxH: 98, boxY: 12,
};
export const V3_ART_W = V3.art.x2 - V3.art.x1;                    // 66
export const V3_ART_H = V3.art.y2 - V3.art.y1;                    // 78
export const V3_ART_TO_FIRST_BOX = V3.firstBoxX - V3.art.x2;      // 53
export const V3_ART_TOP_TO_BOX_TOP = V3.art.y1 - V3.boxY;         // 10

/** 번호 → 사각형 목록(코드 이미지 좌표계, 왼쪽 위 = 0,0). layoutDigitCode()와 같은 모양(boxes[].segs). */
export function layoutDigitCodeV3(serial) {
  const digits = serialToDigits(serial);
  const boxes = digits.map((d, i) => {
    const bx = V3.firstBoxX + i * V3.pitch, by = V3.boxY;
    const ix = bx + INNER.x1 * V3.boxW, iy = by + INNER.y1 * V3.boxH;
    const iw = (INNER.x2 - INNER.x1) * V3.boxW, ih = (INNER.y2 - INNER.y1) * V3.boxH;
    const segs = [];
    for (const s of SEGMENT_PATTERNS[d]) {
      const b = SEG_BOXES[s];
      segs.push({ x: ix + b.x1 * iw, y: iy + b.y1 * ih, w: (b.x2 - b.x1) * iw, h: (b.y2 - b.y1) * ih });
    }
    return { digit: d, x: bx, y: by, w: V3.boxW, h: V3.boxH, segs };
  });
  return { digits, boxes, block: V3.block, art: V3.art, width: V3.w, height: V3.h };
}

// 로고 그림 검증용 격자(잉크 상자를 24×16으로 나눈 칸별 어두운 정도) — tests/digit-v2/make-logo3-template.mjs 로 생성
export const LOGO3_GX = 24, LOGO3_GY = 16;
export const LOGO3_TEMPLATE = [0,0,0,0,0,0.01,0.56,0.96,0.79,0.14,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0.46,1,1,1,0.85,0.06,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0.03,0.94,1,0.73,0.06,0.11,0.35,0,0,0,0.06,0.48,0.79,0.92,0.76,0.24,0,0,0,0,0,0,0,0,0.28,1,0.98,0.1,0,0,0.06,0.06,0,0.28,0.88,1,0.97,0.92,1,0.85,0.03,0,0,0,0,0,0,0,0.51,1,0.67,0,0,0,0,0,0.49,0.99,1,0.62,0.06,0,0.67,0.94,0.05,0,0,0,0.33,0,0,0,0.62,1,0.33,0,0,0,0,0.55,1,0.98,0.45,0,0,0,0.74,0.7,0.01,0,0,0,0.63,0.11,0,0,0.61,0.95,0.07,0,0,0,0.54,1,0.87,0.2,0,0,0,0.18,0.99,0.31,0,0,0,0,0.09,0.41,0,0,0.54,0.78,0,0,0,0.41,1,0.76,0.09,0,0,0,0.01,0.76,0.67,0.01,0,0,0,0,0,0.11,0.24,0,0.29,0.67,0,0,0.28,0.99,0.63,0.02,0,0,0,0,0.61,0.89,0.05,0,0,0,0,0,0,0,0.08,0.29,0.04,0.32,0,0.1,0.92,0.57,0.01,0,0,0,0,0.43,1,0.64,0.2,0.01,0,0,0,0,0,0,0.19,0.79,0.82,0.36,0.03,0.42,0.53,0,0,0,0,0,0,0.02,0.33,0.74,1,0.91,0.6,0.25,0.01,0,0,0,0,0.28,0.75,0.99,0.89,0.47,0.25,0.12,0.01,0,0,0,0,0,0,0,0.28,0.73,1,0.99,0.74,0.16,0,0,0,0,0,0.04,0.17,0.39,0.91,0.95,0.64,0.62,0.69,0.6,0.48,0.36,0.24,0.12,0.02,0,0.29,0.98,1,0.95,0,0,0,0,0,0,0,0,0.16,0.85,0.8,0.04,0.05,0.26,0.46,0.65,0.81,0.94,0.92,0.81,0.79,0.96,0.72,0.32,0,0,0,0,0,0,0.21,0.77,0.81,0.32,0.64,0.7,0.02,0,0,0,0,0,0.03,0.08,0.09,0.02,0,0,0,0,0,0,0,0,0.2,0.72,0.72,0.21,0.01,0.42,0.43,0,0,0,0,0,0,0,0,0,0,0];   // tests/digit-v2/make-logo3-template.mjs 로 생성
export const LOGO3_MIN_NCC = 0.6;
// 노란 블록 기준점 경로용 거친 검증(8×10)과 문턱. 실제 폰으로 작고 흐리게 찍은 진짜 로고 ≈ 0.75~0.85, 절반만 있는 가짜 ≈ 0.53~0.60, 막대·블록·줄무늬·점은 더 낮다 (tests/digit-v2/make-logo3c-template.mjs)
export const LOGO3C_GX = 8, LOGO3C_GY = 10;
export const LOGO3C_TEMPLATE = [0,0.05,0.86,0.13,0,0,0,0,0,0.31,0.68,0.2,0.04,0.58,0.28,0,0,0.47,0.29,0.02,0.61,0.62,0.6,0,0.14,0.54,0.1,0.22,0.75,0.01,0.49,0,0.19,0.47,0,0.66,0.13,0.19,0.29,0,0.09,0.29,0.17,0.43,0,0.53,0.01,0,0.04,0.57,0.34,0.02,0,0.44,0.68,0.11,0,0.31,0.59,0.43,0.25,0.04,0.36,0.83,0,0,0.14,0.54,0.28,0.59,0.57,0.54,0,0,0.63,0.35,0.09,0,0,0];
export const LOGO3C_MIN_NCC = 0.65;

// 열 투영에서 "덩어리"로 묶기: 간격이 gapTol 이하면 한 덩어리
function colGroups(gray, W, thr, y1, y2, gapTol, minC) {
  const colDark = new Uint32Array(W);
  for (let y = y1; y < y2; y++) { const r = y * W; for (let x = 0; x < W; x++) if (gray[r + x] <= thr) colDark[x]++; }
  const groups = []; let cur = null, lastX = -1e9;
  for (let x = 0; x < W; x++) {
    if (colDark[x] < minC) continue;
    if (!cur || x - lastX > gapTol) { cur = { min: x, max: x + 1, ink: 0 }; groups.push(cur); }
    cur.max = x + 1; cur.ink += colDark[x]; lastX = x;
  }
  return groups;
}
function levelIn(gray, W, x1, x2, y1, y2, q) {          // 상자 안 밝기 분위수
  const s = [];
  for (let y = y1; y < y2; y++) { const r = y * W; for (let x = x1; x < x2; x++) s.push(gray[r + x]); }
  s.sort((a, b) => a - b);
  return s.length ? s[Math.min(s.length - 1, Math.floor(s.length * q))] : 0;
}
// x 범위 안에서 잉크가 있는 행의 위·아래 끝
function inkRowsIn(gray, W, thr, x1, x2, y1, y2) {
  const need = Math.max(1, Math.round((x2 - x1) * 0.01));
  let a = -1, b = -1;
  for (let y = y1; y < y2; y++) {
    const r = y * W; let c = 0;
    for (let x = x1; x < x2; x++) if (gray[r + x] <= thr) c++;
    if (c >= need) { if (a < 0) a = y; b = y + 1; }
  }
  return a < 0 ? null : { p1: a, p2: b };
}

/**
 * 레이아웃 v3 분석 (한 장면, 한 문턱). 입력은 "빨강 채널" 회색조(노랑=종이처럼 밝음).
 * 순서: ① 행 투영으로 내용 띠 → ② 띠 안에서 로고 그림 덩어리(모양 검증 NCC) → ③ 로고 크기로 칸 위치·크기 예측
 *       → ④ 예측 위치에서 숫자열 테두리선 → ⑤ 칸 검출·교차 검증 → ⑥ 칸 읽기(표준 패턴 정확 일치).
 * 로고가 곧 기준점이라 코드 옆·위·아래의 다른 화면 요소에는 영향받지 않는다.
 */
export function _analyzeSide(gray, W, H, thr, anchors = null) {
  if (LOGO3_TEMPLATE.length !== LOGO3_GX * LOGO3_GY) return { ok: false, reason: 'no-logo' };
  const paper = Math.max(thr + 30, sampleLevel(gray, 0.95));
  const thrRow = thr + 0.25 * (paper - thr);
  const lineThr = Math.min(255, thr + 0.4 * (paper - thr));
  const rp = rowProfile(gray, W, H, thrRow);
  const base = percentile(rp, 0.3);
  const minDark = Math.max(3, Math.round(base * 3 + W * 0.003));
  const minLen = Math.max(6, Math.round(H * 0.015));
  const rowBlobs = mergeRuns(runs(rp, minDark, 1), Math.max(2, Math.round(H * 0.008))).filter(r => r.p2 - r.p1 >= minLen);
  if (!rowBlobs.length && !(anchors && anchors.length)) return { ok: false, reason: 'no-ink' };

  let fail = { ok: false, reason: 'no-logo' }, failRank = 0;
  const bump = (rank, obj) => { if (rank > failRank) { failRank = rank; fail = obj; } };

  const bests = [];
  for (const rb of rowBlobs) {
    const bandH = rb.p2 - rb.p1;
    if (bandH < 8) continue;
    const groups = colGroups(gray, W, thrRow, rb.p1, rb.p2, Math.max(2, 0.24 * bandH), Math.max(1, Math.round(bandH * 0.04)));
    // ② 로고 후보: 폭/띠높이 ≈ 65/98 = 0.67 (회전·원근 여유로 0.4~1.4), 잉크 상자 가로세로비 ≈ 0.84 (0.55~1.3)
    let best = null;
    for (const g of groups) {
      const w = g.max - g.min;
      if (w / bandH < 0.4 || w / bandH > 1.4) continue;
      const rows = inkRowsIn(gray, W, thrRow, g.min, g.max, rb.p1, rb.p2);
      if (!rows) continue;
      const h = rows.p2 - rows.p1;
      if (w / h < 0.55 || w / h > 1.3) continue;
      // 잉크 밝기는 "로고 상자 안"에서 잰다. 프레임 전체의 하위 2%를 쓰면, 짧은 코드(잉크가 프레임의 2% 미만)에서
      // 잉크 밝기가 종이 밝기로 잡혀 설명자가 무너진다(옛 배치는 로고가 커서 문제가 없었다).
      const inkLevel = levelIn(gray, W, g.min, g.max, rows.p1, rows.p2, 0.03);
      const score = ncc(logoDescriptor(gray, W, H, { min: g.min, max: g.max }, rows, paper, inkLevel, LOGO3_GX, LOGO3_GY), LOGO3_TEMPLATE);
      if (!best || score > best.score) best = { g, rows, score };
    }
    if (!best) continue;
    if (best.score < LOGO3_MIN_NCC) { bump(1, { ok: false, reason: 'logo-mismatch', logoScore: best.score }); continue; }
    bests.push(best);
  }
  // 노란 블록 기준점(색): 나비 그림이 작거나 흐려서 모양 검증을 못 넘어도, 노란 블록은 또렷하다 — 블록 위치·크기로 로고를 정하고
  // 블록 안 그림은 거친 격자로만 확인한다. 이후 숫자열 테두리선·칸 읽기는 같은 엄격한 검사를 그대로 거친다.
  for (const a of anchors || []) {
    const inkLevelA = levelIn(gray, W, a.g.min, a.g.max, a.rows.p1, a.rows.p2, 0.03);
    const cs = ncc(logoDescriptor(gray, W, H, { min: a.g.min, max: a.g.max }, a.rows, paper, inkLevelA, LOGO3C_GX, LOGO3C_GY), LOGO3C_TEMPLATE);
    if (!(cs >= LOGO3C_MIN_NCC)) { bump(1, { ok: false, reason: 'logo-mismatch', logoScore: cs }); continue; }
    bests.push({ g: a.g, rows: a.rows, score: cs, anchor: true });
  }
  for (const best of bests) {

    const aw = best.g.max - best.g.min, ah = best.rows.p2 - best.rows.p1;
    const scW = aw / V3_ART_W, scH = ah / V3_ART_H;
    if (Math.abs(scW / scH - 1) > 0.25) { bump(2, { ok: false, reason: 'logo-scale-mismatch', logoScore: best.score }); continue; }
    const sc = (scW + scH) / 2, pitch = V3.pitch * sc, boxW = V3.boxW * sc, boxH = V3.boxH * sc;
    const firstX = best.g.max + V3_ART_TO_FIRST_BOX * sc;
    const predTop = best.rows.p1 - V3_ART_TOP_TO_BOX_TOP * sc;
    const xa = Math.max(0, Math.floor(firstX - 0.5 * pitch)), xb = Math.min(W, Math.ceil(firstX + 9 * pitch + boxW + 0.5 * pitch));
    const yLo = Math.max(0, Math.floor(predTop - 0.35 * boxH)), yHi = Math.min(H - 1, Math.ceil(predTop + 1.4 * boxH));
    const digitRow = findDigitRowByLines(gray, W, H, lineThr, xa, xb, yLo, yHi, boxW, boxH, Math.ceil(predTop + 0.35 * boxH));
    if (!digitRow) { bump(3, { ok: false, reason: 'no-digit-row', logoScore: best.score }); continue; }
    if (digitRow.p2 >= H - 1 || digitRow.p1 <= 0) { bump(3, { ok: false, reason: 'row-clipped', logoScore: best.score }); continue; }
    const rr = _readRowSide(gray, W, H, thr, lineThr, digitRow, xa, xb, { logo: best, sc, pitch, boxW, firstX });
    if (rr.ok) return rr;
    if (rr.logoScore == null) rr.logoScore = best.score;
    bump(4, rr);
  }
  return fail;
}

function _readRowSide(gray, W, H, thr, lineThr, digitRow, xa, xb, geo) {
  const { logo, sc, pitch: pitchPred, boxW: boxWPred, firstX } = geo;
  const rowH = digitRow.p2 - digitRow.p1;
  const band = Math.max(2, Math.round(rowH * 0.1));
  const inBox = new Uint8Array(W);
  for (let x = xa; x < xb; x++) {
    let top = false, bot = false;
    for (let y = digitRow.p1; y < digitRow.p1 + band; y++) if (gray[y * W + x] <= lineThr) { top = true; break; }
    for (let y = digitRow.p2 - band; y < digitRow.p2; y++) if (gray[y * W + x] <= lineThr) { bot = true; break; }
    inBox[x] = top && bot ? 1 : 0;
  }
  const boxRuns = mergeRuns(runs(inBox, 1, 1), 1).filter(r => r.p2 - r.p1 >= Math.max(3, rowH * 0.15));
  if (!boxRuns.length) return { ok: false, reason: 'no-boxes' };
  if (boxRuns[0].p1 <= 0 || boxRuns[boxRuns.length - 1].p2 >= W) return { ok: false, reason: 'row-clipped' };
  const boxes = boxRuns.map(b => ({ x1: b.p1, x2: b.p2, y1: digitRow.p1, y2: digitRow.p2 }));

  const bw = median(boxes.map(b => b.x2 - b.x1));
  if (boxes.some(b => Math.abs((b.x2 - b.x1) - bw) > bw * 0.25)) return { ok: false, reason: 'box-width-inconsistent', boxes };
  const aspect = rowH / bw;
  if (aspect < 1.35 || aspect > 2.2) return { ok: false, reason: 'box-aspect' };
  if (bw / boxWPred < 0.8 || bw / boxWPred > 1.2) return { ok: false, reason: 'logo-scale-mismatch' };       // 칸 폭이 로고 크기가 정하는 값과 다르다
  let pitchEst;
  if (boxes.length > 1) {
    const step = [];
    for (let i = 1; i < boxes.length; i++) step.push(boxes[i].x1 - boxes[i - 1].x1);
    const ms = median(step);
    if (step.some(v => Math.abs(v - ms) > ms * 0.2)) return { ok: false, reason: 'pitch-inconsistent' };
    if (ms < bw * 1.03) return { ok: false, reason: 'boxes-merged' };
    if (ms / pitchPred < 0.85 || ms / pitchPred > 1.15) return { ok: false, reason: 'logo-scale-mismatch' };
    pitchEst = ms;
  } else pitchEst = pitchPred;
  if (boxes.length > MAX_DIGITS) return { ok: false, reason: 'too-many-digits' };
  // 첫 칸은 로고 그림 오른쪽 끝에서 정해진 거리에 있어야 한다 — 앞쪽 칸이 잘렸거나 다른 물체를 칸으로 본 경우를 막는다
  if (Math.abs(boxes[0].x1 - firstX) > pitchPred * 0.4) return { ok: false, reason: 'not-left-aligned' };
  for (let i = 0; i < boxes.length; i++) {
    const pred = firstX + i * pitchPred;
    if (Math.abs(boxes[i].x1 - pred) > pitchPred * (0.25 + 0.02 * i)) return { ok: false, reason: 'box-off-grid' };
  }
  // 마지막 칸 바로 오른쪽 한 칸에 잉크가 있으면 칸을 놓친 것이다 → 자릿수를 덜 읽었으니 버린다
  {
    const x0 = boxes[boxes.length - 1].x2 + 1, x1 = Math.min(W, Math.round(x0 + pitchEst * 0.95));
    let dark = 0, n = 0;
    for (let y = digitRow.p1; y < digitRow.p2; y++) { const r = y * W; for (let x = x0; x < x1; x++) { n++; if (gray[r + x] <= thr) dark++; } }
    if (n > 0 && dark / n > 0.04) return { ok: false, reason: 'trailing-ink' };
  }
  const cells = boxes.map(b => readCell(gray, W, H, b));
  if (cells.some(c => c.bestDiff !== 0)) return { ok: false, reason: 'bad-pattern' };
  if (cells.some(c => !c.solid)) return { ok: false, reason: 'low-certainty' };
  const certainty = Math.min(...cells.map(c => c.certainty));
  const serial = cells.map(c => c.digit).join('');
  if (!isValidCode(serial)) return { ok: false, reason: 'invalid-serial' };
  return { ok: true, layout: 'side', serial, n: cells.length, certainty, logoScore: logo.score, cells,
           row: { digitRow, logoRow: logo.rows, boxes, logoInk: { min: logo.g.min, max: logo.g.max } } };
}

// 레이아웃 v3 전체 흐름(analyzeGray와 같은 구조: 여러 이진화 → 회전·원근 보정 → 로고 기준 각도 탐색)
function _sideBoth(gray, W, H, thr, anchors = null) { return _analyzeSide(gray, W, H, thr, anchors); }

/** 노란 바탕 픽셀 판별 평면(255 = 노랑). 노랑은 R 높음·G 중간·B 낮음 — 종이(R≈G≈B)·검정과 구별되고, 카메라 노출·화이트밸런스가 달라도 이 비율은 유지된다. */
export function yellowPlane(rgba, W, H) {
  const n = W * H, yp = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const r = rgba[i * 4], g = rgba[i * 4 + 1], b = rgba[i * 4 + 2];
    if (r >= 40 && b <= 0.42 * r && g >= 0.42 * r && g <= 0.97 * r && r - b >= 0.35 * r) yp[i] = 255;
  }
  return yp;
}

/**
 * 노란 블록 후보 → 로고 그림 위치(art 잉크 상자) 후보. 블록은 120×98 단위의 노란 직사각형이다.
 * 축소 격자에서 연결 성분을 찾아 가로세로비·채움률을 보고, 블록 위치·크기로 그림 상자를 계산한다.
 */
export function findYellowAnchors(yp, W, H, maxN = 3) {
  const f = Math.max(1, Math.round(W / 400)), gw = Math.ceil(W / f), gh = Math.ceil(H / f);
  const cell = new Uint8Array(gw * gh);
  for (let y = 0; y < H; y++) { const r = y * W, gr = ((y / f) | 0) * gw; for (let x = 0; x < W; x++) if (yp[r + x]) { const gi = gr + ((x / f) | 0); if (cell[gi] < 255) cell[gi]++; } }
  const thrC = Math.max(1, Math.round(f * f * 0.3));
  const on = new Uint8Array(gw * gh);
  for (let i = 0; i < on.length; i++) on[i] = cell[i] >= thrC ? 1 : 0;
  const seen = new Uint8Array(gw * gh), out = [], stack = [];
  for (let st = 0; st < on.length; st++) {
    if (!on[st] || seen[st]) continue;
    let x1 = gw, x2 = -1, y1 = gh, y2 = -1, cnt = 0;
    stack.length = 0; stack.push(st); seen[st] = 1;
    while (stack.length) {
      const c = stack.pop(), cx = c % gw, cy = (c / gw) | 0;
      cnt++; if (cx < x1) x1 = cx; if (cx > x2) x2 = cx; if (cy < y1) y1 = cy; if (cy > y2) y2 = cy;
      if (cx > 0 && on[c - 1] && !seen[c - 1]) { seen[c - 1] = 1; stack.push(c - 1); }
      if (cx < gw - 1 && on[c + 1] && !seen[c + 1]) { seen[c + 1] = 1; stack.push(c + 1); }
      if (cy > 0 && on[c - gw] && !seen[c - gw]) { seen[c - gw] = 1; stack.push(c - gw); }
      if (cy < gh - 1 && on[c + gw] && !seen[c + gw]) { seen[c + gw] = 1; stack.push(c + gw); }
    }
    const bw = x2 - x1 + 1, bh = y2 - y1 + 1;
    if (bw < 5 || bh < 5) continue;
    const asp = bw / bh;
    if (asp < 0.8 || asp > 1.8) continue;                       // 설계 1.22 (회전·원근 여유)
    if (cnt / (bw * bh) < 0.5) continue;
    out.push({ x1: x1 * f, x2: (x2 + 1) * f, y1: y1 * f, y2: (y2 + 1) * f, area: cnt });
  }
  out.sort((a, b) => b.area - a.area);
  const kx = V3.block.w, ky = V3.block.h;
  return out.slice(0, maxN).map(b => {
    const ux = (b.x2 - b.x1) / kx, uy = (b.y2 - b.y1) / ky;
    return {
      g: { min: Math.round(b.x1 + (V3.art.x1 - V3.block.x) * ux), max: Math.round(b.x1 + (V3.art.x2 - V3.block.x) * ux) },
      rows: { p1: Math.round(b.y1 + (V3.art.y1 - V3.block.y) * uy), p2: Math.round(b.y1 + (V3.art.y2 - V3.block.y) * uy) },
      block: b,
    };
  }).filter(a => a.g.max > a.g.min && a.rows.p2 > a.rows.p1);
}

function boxBlur3(g, W, H) {
  const tmp = new Uint16Array(W * H), out = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) { const r = y * W; for (let x = 0; x < W; x++) tmp[r + x] = g[r + Math.max(0, x - 1)] + g[r + x] + g[r + Math.min(W - 1, x + 1)]; }
  for (let y = 0; y < H; y++) { const a = Math.max(0, y - 1) * W, b = y * W, c = Math.min(H - 1, y + 1) * W; for (let x = 0; x < W; x++) out[b + x] = (tmp[a + x] + tmp[b + x] + tmp[c + x]) / 9; }
  return out;
}

function _sideTryBase(gray, W, H, anchors = null) {
  const t1 = otsuThreshold(gray);
  const first = _sideBoth(gray, W, H, t1, anchors);
  if (first.ok) return { ...first, threshold: t1 };
  const ff = flatField(gray, W, H), tf = otsuThreshold(ff);
  const rf = _sideBoth(ff, W, H, tf, anchors);
  if (rf.ok) return { ...rf, threshold: tf, flat: true };
  const pb = paperBox(gray, W, H, t1);
  if (pb) {
    const cw = pb.x2 - pb.x1, ch = pb.y2 - pb.y1, crop = new Uint8Array(cw * ch);
    for (let y = 0; y < ch; y++) crop.set(gray.subarray((pb.y1 + y) * W + pb.x1, (pb.y1 + y) * W + pb.x2), y * cw);
    const r = _sideBoth(crop, cw, ch, otsuThreshold(crop));
    if (r.ok) {
      const bx = r.row.boxes.map(b => ({ x1: b.x1 + pb.x1, x2: b.x2 + pb.x1, y1: b.y1 + pb.y1, y2: b.y2 + pb.y1 }));
      return { ...r, crop: pb, row: { ...r.row, boxes: bx,
        logoRow: { p1: r.row.logoRow.p1 + pb.y1, p2: r.row.logoRow.p2 + pb.y1 }, logoInk: { min: r.row.logoInk.min + pb.x1, max: r.row.logoInk.max + pb.x1 } } };
    }
  }
  const t2 = otsuThreshold(gray, 0, t1);
  if (t2 < t1 - 8) { const r = _sideBoth(gray, W, H, t2, anchors); if (r.ok) return { ...r, threshold: t2 }; }
  // 노이즈가 아주 큰 화면: 3×3 평균으로 알갱이를 눌러서 한 번 더 (실패한 프레임에서만 비용을 낸다)
  const dn = boxBlur3(gray, W, H), rd = _sideBoth(dn, W, H, otsuThreshold(dn), anchors);
  if (rd.ok) return { ...rd, denoised: true };
  return first.logoScore != null ? first : (rf.logoScore != null ? rf : (rd.logoScore != null ? rd : first));      // 로고를 찾은 쪽의 실패 사유를 돌려 준다
}

/** 레이아웃 v3만 분석. gray는 반드시 "빨강 채널"(노랑 바탕이 종이처럼 밝게 보이는 채널) 회색조. */
export function analyzeSideGray(gray, W, H, opts = {}) {
  const yp = opts.yp || null;                                  // 노란 바탕 평면(없으면 노란 블록 기준점 경로는 쓰지 않는다)
  const ancOf = (pl, w, h) => (pl ? findYellowAnchors(pl, w, h) : null);
  if (opts.transformHint) {
    const w = warpGray(gray, W, H, opts.transformHint);
    const r = _sideTryBase(w, W, H, ancOf(yp && warpGray(yp, W, H, opts.transformHint), W, H));
    if (r.ok) return { ...r, transform: opts.transformHint };
  }
  const r0 = _sideTryBase(gray, W, H, ancOf(yp, W, H));
  if (r0.ok || !GEOM_REASONS.has(r0.reason) || opts.noRescue) return r0;
  const src = flatField(gray, W, H);
  // 새 배치는 가로로 아주 긴 띠(≈7.5:1)라 같은 원근에서도 옆으로 훨씬 크게 밀린다 → 밀림·키스톤 탐색 범위를 넓힌다(±0.7)
  const cands = estimateTransforms(src, W, H, 4, 0.7, 0.07).filter(tf => tf.deg !== 0 || tf.a !== 0 || tf.b !== 0);
  for (const tf of cands) {
    const w = warpGray(src, W, H, tf);
    const r = _sideBoth(w, W, H, otsuThreshold(w), ancOf(yp && warpGray(yp, W, H, tf), W, H));
    if (r.ok) return { ...r, transform: tf };
  }
  const W2 = W >> 1, H2 = H >> 1, half = new Uint8Array(W2 * H2);
  for (let y = 0; y < H2; y++) { const r0i = 2 * y * W, ro = y * W2; for (let x = 0; x < W2; x++) { const i = r0i + 2 * x; half[ro + x] = (src[i] + src[i + 1] + src[i + W] + src[i + W + 1]) >> 2; } }
  let halfYp = null;
  if (yp) { halfYp = new Uint8Array(W2 * H2); for (let y = 0; y < H2; y++) for (let x = 0; x < W2; x++) { const i = 2 * y * W + 2 * x; halfYp[y * W2 + x] = (yp[i] | yp[i + 1] | yp[i + W] | yp[i + W + 1]) ? 255 : 0; } }
  for (const deg of [1.5, -1.5, 3, -3, 4.5, -4.5, 6, -6, 8, -8, 10, -10, 12.5, -12.5, 15, -15, 18, -18, 22, -22]) {
    const w2 = warpGray(half, W2, H2, { deg, a: 0, b: 0 });
    const r2 = _analyzeSide(w2, W2, H2, otsuThreshold(w2), ancOf(halfYp && warpGray(halfYp, W2, H2, { deg, a: 0, b: 0 }), W2, H2));
    if (!r2.ok && !(r2.logoScore != null && r2.logoScore >= LOGO3_MIN_NCC)) continue;      // 이 각도에서는 로고가 안 잡힘
    const w = warpGray(src, W, H, { deg, a: 0, b: 0 });
    const r = _analyzeSide(w, W, H, otsuThreshold(w), ancOf(yp && warpGray(yp, W, H, { deg, a: 0, b: 0 }), W, H));
    if (r.ok) return { ...r, transform: { deg, a: 0, b: 0 } };
  }
  return r0;
}

/**
 * 컬러(RGBA) 프레임 분석 — 두 배치를 모두 읽는다.
 *   · 옛 배치(hondi.net 로고 위 + 숫자 아래): R+G+B 평균 회색조 (기존과 동일 공식, analyzeGray)
 *   · 새 배치(나비 로고 칸 + 숫자열): 빨강 채널 회색조 (analyzeSideGray)
 * 비싼 보정(회전·원근 탐색)은 두 배치의 "빠른 시도"가 모두 실패한 뒤에만 한다.
 * @param {Uint8Array|Uint8ClampedArray} rgba  W*H*4
 * @param {{noRescue?:boolean, transformHint?:object, hintLayout?:'stacked'|'side', layout?:'stacked'|'side'}} opts
 */
export function analyzeRGBA(rgba, W, H, opts = {}) {
  const n = W * H, avg = new Uint8Array(n), red = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const a = rgba[i * 4 + 3] / 255, r = rgba[i * 4] * a + 255 * (1 - a), g = rgba[i * 4 + 1] * a + 255 * (1 - a), b = rgba[i * 4 + 2] * a + 255 * (1 - a);
    avg[i] = Math.round((r + g + b) / 3); red[i] = Math.round(r);
  }
  const run = {
    stacked: o => analyzeGray(avg, W, H, o),
    side: o => analyzeSideGray(red, W, H, { ...o, yp: yellowPlane(rgba, W, H) }),
  };
  const order = opts.layout ? [opts.layout] : (opts.hintLayout === 'side' ? ['side', 'stacked'] : ['stacked', 'side']);
  const tag = (r, layout) => (r.ok ? { ...r, layout } : r);
  const fails = {};
  // 1) 빠른 시도(보정 없음, 추적 힌트가 있으면 그것으로)
  for (const layout of order) {
    const o = { noRescue: true };
    if (opts.transformHint && (!opts.hintLayout || opts.hintLayout === layout)) o.transformHint = opts.transformHint;
    const r = tag(run[layout](o), layout);
    if (r.ok) return r;
    fails[layout] = r;
  }
  // 2) 보정 탐색
  if (!opts.noRescue) {
    for (const layout of order) {
      const r = tag(run[layout]({}), layout);
      if (r.ok) return r;
      fails[layout] = r;
    }
  }
  // 실패 사유는 "더 멀리 간" 쪽(나비 로고를 찾았으면 그쪽)을 돌려 준다 — 안내 문구가 정확해진다
  const side = fails.side, st = fails.stacked;
  if (side && side.logoScore != null && side.logoScore >= LOGO3_MIN_NCC) return side;
  return st || side || { ok: false, reason: 'no-ink' };
}
