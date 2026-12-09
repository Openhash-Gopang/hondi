/**
 * hondi-digit-scanner-v2.js — 숫자 코드 스캐너 v2 (가변 자릿수 1~10, 로고 기준)
 * 두 배치를 모두 읽는다: 새 배치(나비 로고 칸 + 숫자열 한 줄)와 옛 배치(hondi.net 로고 위 + 숫자 아래). 판별은 코어의 analyzeRGBA()가 한다.
 * 분석 로직은 전부 hondi-digit-core.js(브라우저/Node 공용, 시뮬레이션 테스트 대상). 여기는 카메라·확정·UI 연결만 한다.
 * 기존 hondi-digit-scanner.js(고정 10칸, 전화번호 방식)는 건드리지 않는다 — link-scan.html 등이 아직 사용 중.
 */
import { analyzeRGBA } from './hondi-digit-core.js';

const SCAN_MS = Math.round(1000 / 15);
export const LOCK_FRAMES = 3;
// 분석 창(ROI): 숫자 코드는 가로로 긴 모양(옛 배치 ≈ 2.8:1, 새 배치 ≈ 7.5:1)이라 프레임 중앙의 가로띠만 본다.
// 테스트 페이지의 뷰파인더도 같은 비율로 보여 주므로 화면에 보이는 것 = 분석하는 것이다(다른 화면 요소가 덜 섞인다).
export const ROI_ASPECT = 2.7;
// 가로로 긴 인식 창(2026-12-09): 새 배치 코드 그림은 916×122(≈7.5:1)다. 화면 전체가 아니라 이 비율의 창 하나만 보여 주고,
// 분석도 그 창(위아래로 ROI_PAD 만큼 여유)만 잘라 읽는다 — 화면에 보이는 것 = 분석하는 것.
export const FRAME_ASPECT = 916 / 122;
export const ROI_PAD = 0.3;            // 창 높이의 30%씩 위아래 여유(기울어진 코드·손떨림 대비)
let _frameEl = null;
/** 인식 창 요소를 지정한다(없으면 예전처럼 영상 중앙 가로띠). */
export function setScanFrame(el) { _frameEl = el || null; }
// 창(화면 좌표) → 영상 픽셀 좌표. 영상은 object-fit:cover 로 컨테이너를 채우므로 잘려 나간 부분을 보정한다.
function _roiRect(video) {
  if (!_frameEl) return null;
  const vr = video.getBoundingClientRect(), fr = _frameEl.getBoundingClientRect();
  const vw = video.videoWidth, vh = video.videoHeight;
  if (!vr.width || !vr.height || !fr.width || !fr.height || !vw || !vh) return null;
  const sc = Math.max(vr.width / vw, vr.height / vh), ox = (vw * sc - vr.width) / 2, oy = (vh * sc - vr.height) / 2;
  const padY = fr.height * ROI_PAD;
  let x = (fr.left - vr.left + ox) / sc, y = (fr.top - vr.top - padY + oy) / sc, w = fr.width / sc, h = (fr.height + 2 * padY) / sc;
  x = Math.max(0, x); y = Math.max(0, y); w = Math.min(vw - x, w); h = Math.min(vh - y, h);
  return w > 8 && h > 8 ? { x: Math.floor(x), y: Math.floor(y), w: Math.floor(w), h: Math.floor(h) } : null;
}

const REASON_HINT = {
  'no-ink': '코드를 화면에 비춰주세요.',
  'logo-mismatch': '나비 로고가 또렷하게 보이도록 비춰주세요. (다른 글자·무늬는 코드로 읽지 않아요)',
  'no-digit-row': '로고는 찾았어요. 로고 옆(옛 코드는 아래)의 숫자 칸이 전부 보이게 비춰주세요.',
  'box-off-grid': '칸 위치가 로고와 맞지 않아요. 정면에서 비춰주세요.',
  'no-logo': '나비 로고와 숫자가 함께 보이도록 비춰주세요.',
  'row-clipped': '숫자열이 화면 끝에 걸렸어요. 조금 더 멀리서 비춰주세요.',
  'not-left-aligned': '숫자열이 잘렸을 수 있어요. 로고와 숫자를 모두 화면 안에 넣어주세요.',
  'too-wide': '숫자열이 로고보다 넓어요. 코드 전체가 보이게 다시 비춰주세요.',
  'logo-scale-mismatch': '코드가 아닌 것 같아요. 숫자 코드를 정면에서 비춰주세요.',
  'low-certainty': '조금 흐려요. 초점을 맞추고 잠시 멈춰주세요.',
  'bad-pattern': '숫자가 또렷하지 않아요. 조명을 확인해 주세요.',
  'no-boxes': '숫자 칸을 찾지 못했어요. 더 가까이 비춰주세요.',
  'box-aspect': '비스듬해요. 정면에서 비춰주세요.',
  'box-width-inconsistent': '일부가 가려졌거나 잘렸어요.',
  'pitch-inconsistent': '칸 간격이 고르지 않아요. 정면에서 비춰주세요.',
  'boxes-merged': '너무 멀거나 흐려요. 더 가까이 비춰주세요.',
};

let _stream = null, _rafId = null, _lastTime = 0, _lockCount = 0, _lastKey = null, _locked = false;
let _hint = null, _hintLayout = null, _frameNo = 0;      // 직전에 성공한 회전/원근 보정값(추적)·배치 · 프레임 번호
let _onResult = null, _onStatus = null, _onFrame = null, _overlay = null;

export async function startScanner(video, canvas, overlayCanvas, onResult, onStatus, onFrame) {
  _onResult = onResult; _onStatus = onStatus; _onFrame = onFrame; _overlay = overlayCanvas;
  _lockCount = 0; _lastKey = null; _locked = false; _hint = null; _hintLayout = null; _frameNo = 0;
  try {
    _stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false,
    });
    video.srcObject = _stream; await video.play();
    _onStatus?.('나비 로고와 숫자열이 함께 보이게 비춰주세요.');
    _schedule(video, canvas);
  } catch (e) {
    const msg = e.name === 'NotAllowedError' ? '카메라 권한이 거부됐습니다. 설정에서 허용해 주세요.'
      : e.name === 'NotFoundError' ? '카메라를 찾을 수 없습니다.'
      : e.name === 'NotReadableError' ? '카메라가 다른 앱에서 사용 중입니다.' : `카메라 오류: ${e.message}`;
    _onStatus?.(msg); throw e;
  }
}
export function stopScanner() {
  if (_rafId) { cancelAnimationFrame(_rafId); _rafId = null; }
  if (_stream) { _stream.getTracks().forEach(t => t.stop()); _stream = null; }
}
function _schedule(video, canvas) {
  _rafId = requestAnimationFrame(ts => {
    if (_locked) return;
    if (ts - _lastTime >= SCAN_MS) { _lastTime = ts; _frame(video, canvas); }
    _schedule(video, canvas);
  });
}

function analyzeImageData(imageData, opts = {}) {
  const t0 = performance.now();
  const r = analyzeRGBA(imageData.data, imageData.width, imageData.height, opts);   // 컬러 그대로 — 새 배치는 빨강 채널, 옛 배치는 R+G+B 평균으로 읽는다
  r.ms = performance.now() - t0;
  return r;
}

function _frame(video, canvas) {
  if (video.readyState < 2) return;
  const vw = video.videoWidth, vh = video.videoHeight;
  const rr = _roiRect(video);       // 가로로 긴 인식 창(있으면)
  const W = rr ? rr.w : vw, H = rr ? rr.h : Math.min(vh, Math.round(vw / ROI_ASPECT)), y0 = rr ? rr.y : Math.floor((vh - H) / 2), x0 = rr ? rr.x : 0;   // 없으면 중앙 가로띠
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(video, x0, y0, W, H, 0, 0, W, H);
  // 회전·원근 보정 탐색은 비싸다(수백 ms) → 매 6번째 프레임에서만 시도하고, 성공하면 그 보정값을 다음 프레임에 재사용한다.
  _frameNo++;
  const r = analyzeImageData(ctx.getImageData(0, 0, W, H), { transformHint: _hint, hintLayout: _hintLayout, noRescue: _frameNo % 6 !== 0 });
  if (r.ok) { _hint = r.transform || null; _hintLayout = r.layout || null; }
  if (!_frameEl) _drawOverlay(r, W, H); else if (_overlay) { const oc = _overlay.getContext('2d'); oc.clearRect(0, 0, _overlay.width, _overlay.height); }   // 창 모드는 창 테두리가 안내한다
  _onFrame?.(r);                                    // 테스트 페이지용: 프레임마다 결과/사유 전달
  if (!r.ok) { _lockCount = 0; _lastKey = null; _onStatus?.(REASON_HINT[r.reason] || `인식 중… (${r.reason})`); return; }
  const key = `${r.n}:${r.serial}`;                 // 자릿수까지 같아야 같은 결과로 친다
  if (key === _lastKey) _lockCount++; else { _lockCount = 1; _lastKey = key; }
  _onStatus?.(`인식 중… ${Math.round(_lockCount / LOCK_FRAMES * 100)}%  (${r.n}자리)`);
  if (_lockCount >= LOCK_FRAMES) {
    _locked = true; stopScanner();
    if (navigator.vibrate) navigator.vibrate([60, 30, 60]);
    _beep();
    _onResult?.(r.serial, r);
  }
}

function _drawOverlay(r, W, H) {
  if (!_overlay) return;
  _overlay.width = W; _overlay.height = H;
  const oc = _overlay.getContext('2d'); oc.clearRect(0, 0, W, H);
  const row = r?.row; if (!row || r.transform) return;      // 보정된 좌표계의 상자는 원본 화면에 그리지 않는다
  oc.lineWidth = 2;
  if (row.logoInk && row.logoRow) { oc.strokeStyle = 'rgba(80,160,255,.9)'; oc.strokeRect(row.logoInk.min, row.logoRow.p1, row.logoInk.max - row.logoInk.min, row.logoRow.p2 - row.logoRow.p1); }
  oc.strokeStyle = r.ok ? 'rgba(60,220,90,.95)' : 'rgba(255,220,0,.9)';
  for (const b of row.boxes) oc.strokeRect(b.x1, b.y1, b.x2 - b.x1, b.y2 - b.y1);
}
function _beep() {
  try {
    const ac = new (window.AudioContext || window.webkitAudioContext)(), o = ac.createOscillator(), g = ac.createGain();
    o.connect(g); g.connect(ac.destination); o.frequency.value = 1320;
    g.gain.setValueAtTime(0.18, ac.currentTime); g.gain.exponentialRampToValueAtTime(0.001, ac.currentTime + 0.12);
    o.start(); o.stop(ac.currentTime + 0.12);
  } catch {}
}

/** 정지 사진 1장 분석(파일 선택/스크린샷) */
export function analyzePhoto(imageData, onResult, onStatus) {
  const r = analyzeImageData(imageData);
  if (r.ok) onResult?.(r.serial, r);
  else onStatus?.(REASON_HINT[r.reason] || `인식 실패 (${r.reason})`);
  return r;
}

/** 번호 → 상태/소유자 조회 (서버: GET /digit/status) */
export async function lookupSerial(serial, base = '') {
  const res = await fetch(`${base}/digit/status?serial=${encodeURIComponent(serial)}`, { signal: AbortSignal.timeout(5000) });
  if (!res.ok) throw new Error(`조회 실패: ${res.status}`);
  return res.json();
}
