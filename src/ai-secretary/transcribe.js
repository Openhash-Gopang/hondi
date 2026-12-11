// 녹음 → 문자(화자 구분 포함). 2채널 녹음이면 채널이 곧 화자라 따로 화자 인식을 하지 않는다.
// 인식 신뢰도가 낮은 통화는 lowConfidence 로 표시해 학습에서 뺀다(잘못 들은 말이 전국으로 퍼지지 않게).
export const MIN_AVG_CONFIDENCE = 0.6;   // 임시 값
export const MIN_SEG_CONFIDENCE = 0.4;

const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim();

export async function transcribeRecording(rec, stt, { lang = 'ko' } = {}) {
  if (!rec) throw new Error('녹음이 없습니다');
  let segs = [];
  if (rec.channels === 2 && rec.tracks) {
    for (const [who, audio] of Object.entries(rec.tracks)) {
      const r = await stt.transcribe(audio, { lang, diarize: false });
      segs.push(...(r.segments || []).map((x) => ({ ...x, who })));
    }
  } else if (rec.mono) {
    const r = await stt.transcribe(rec.mono, { lang, diarize: true });
    // 화자 인식은 누가 나비인지 모른다: 첫 화자를 나비(통화를 건 쪽)로 본다 — 확인되지 않은 가정이라 meta 에 남긴다.
    const first = (r.segments || [])[0]?.speaker;
    segs = (r.segments || []).map((x) => ({ ...x, who: x.speaker === first ? 'navi' : 'staff' }));
  } else throw new Error('지원하지 않는 녹음 형식');
  segs.sort((a, b) => (a.start || 0) - (b.start || 0));
  const kept = segs.filter((s) => norm(s.text) && (s.confidence == null || s.confidence >= MIN_SEG_CONFIDENCE));
  const dropped = segs.length - kept.length;
  // 신뢰도는 학습의 근거가 되는 직원 쪽 발화만으로 잰다(나비 쪽은 합성음이라 항상 높다).
  const conf = kept.filter((s) => s.who === 'staff' && s.confidence != null).map((s) => s.confidence);
  const avg = conf.length ? conf.reduce((a, b) => a + b, 0) / conf.length : null;
  const turns = [];
  for (const s of kept) {   // 같은 화자의 연속 조각은 한 발화로
    const last = turns[turns.length - 1];
    if (last && last.who === s.who) { last.text += ' ' + norm(s.text); last.end = s.end; } else turns.push({ who: s.who, text: norm(s.text), start: s.start, end: s.end });
  }
  return { turns, meta: { avgConfidence: avg, droppedSegments: dropped, diarization: rec.channels === 2 ? 'channel' : 'assumed_first_speaker_is_navi', lowConfidence: avg != null && avg < MIN_AVG_CONFIDENCE, lang } };
}
