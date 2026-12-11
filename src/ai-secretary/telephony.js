// 전화 공급자 계약과 시험용 모의 공급자 (2026-12-11).
// 저장소에는 실제 통신망(PSTN/SIP) 연동이 없다. 아래 계약을 만족하는 공급자 어댑터를 붙이면 callAgent 가 그대로 돈다.
//
// provider = {
//   dial(phone, { record: 'dual' }) → { callId }            // 걸기. record 'dual' = 나비 쪽·상대 쪽을 별도 채널로 녹음(화자 구분에 쓴다)
//   speak(callId, text)             → void                  // 나비의 말(음성 합성은 공급자가 한다)
//   listen(callId, { timeoutMs })   → { text?, transferred?: '부서', ended?: true }   // 상대의 다음 말 또는 연결·종료 신호
//   hangup(callId)                  → void
//   recording(callId)               → { mime, channels: 2|1, tracks?: { navi: Bytes, staff: Bytes }, mono?: Bytes }
// }
// stt = { transcribe(audio, { lang, diarize }) → { segments: [{ start, end, text, confidence, speaker? }] } }
export class TelephonyError extends Error { constructor(m, code) { super(m); this.code = code; } }

export function createTelephony(provider) {
  for (const f of ['dial', 'speak', 'listen', 'hangup', 'recording']) if (typeof provider?.[f] !== 'function') throw new TelephonyError(`공급자에 ${f} 가 없습니다`, 'BAD_PROVIDER');
  return provider;
}

// 시험용: script = [{ staff: '말', transferred?: '건축과', ended?: true }, …]. 나비가 말한 것은 spoken 에 쌓인다. 녹음은 모의 음성(문자열 트랙).
export function mockProvider(script = []) {
  const st = { i: 0, spoken: [], hung: false, dialed: null, segs: [] };
  let t = 0;
  return {
    state: st,
    async dial(phone, opts) { st.dialed = { phone, opts }; return { callId: 'mock-1' }; },
    async speak(_id, text) { st.spoken.push(text); st.segs.push({ speaker: 'navi', start: t, end: t += 3, text, confidence: 0.95 }); },
    async listen() {
      const s = script[st.i++];
      if (!s) return { ended: true };
      if (s.staff) st.segs.push({ speaker: 'staff', start: t, end: t += 4, text: s.staff, confidence: s.confidence ?? 0.92 });
      return { text: s.staff, transferred: s.transferred, ended: s.ended };
    },
    async hangup() { st.hung = true; },
    async recording() {
      // 모의 녹음: 트랙 = JSON 문자열. 모의 STT(mockStt)가 그대로 읽는다.
      return { mime: 'audio/mock', channels: 2, tracks: { navi: JSON.stringify(st.segs.filter((x) => x.speaker === 'navi')), staff: JSON.stringify(st.segs.filter((x) => x.speaker === 'staff')) } };
    },
  };
}
export function mockStt() {
  return { async transcribe(audio) { return { segments: JSON.parse(String(audio)) }; } };
}
