/**
 * p2p/openhash-plan.js — 이 계정의 1:1 대화에 Openhash 를 적용할지 확인한다 (2026-11-30)
 * 메신저는 무료다. Openhash 는 AI 플랜·「Openhash+대용량 저장」 플랜 가입자의 대화에만 적용한다.
 * 서버에 묻지 못하면 마지막으로 확인한 플랜 만료일이 남아 있을 때만 적용한다.
 */
import { signalPost } from './signal-auth.js';

const keyOf = (guid) => `navi_openhash_until_${guid}`;

export async function conversationHashAllowed(guid, post = signalPost) {
  try {
    const r = await post('/auth/openhash-plan', guid, {});
    if (r.ok && r.data && r.data.ok) {
      try {
        if (r.data.openhash && r.data.paid_until) localStorage.setItem(keyOf(guid), r.data.paid_until);
        else localStorage.removeItem(keyOf(guid));
      } catch { /* 저장소를 못 쓰면 이번 응답만 쓴다 */ }
      return r.data.openhash === true;
    }
  } catch { /* 아래 저장해 둔 값으로 판단 */ }
  try { return Date.parse(localStorage.getItem(keyOf(guid)) || '') > Date.now(); } catch { return false; }
}
