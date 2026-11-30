# 실제 브라우저 검사 (개발용, 파이썬 playwright 필요)
#  1) 고정 벡터가 브라우저에서도 같은 값·판정인가
#  2) 브라우저의 꺼낼 수 없는 기기 열쇠 + 실제 WebAuthn(가상 인증기) 서명을 Node 검사기가 받아들이는가
import functools, http.server, json, os, subprocess, sys, tempfile, threading
from playwright.sync_api import sync_playwright
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
class Q(http.server.SimpleHTTPRequestHandler):
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map, '.js': 'text/javascript'}
    def log_message(self, *a): pass
srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Q, directory=ROOT)); threading.Thread(target=srv.serve_forever, daemon=True).start()
origin = f'http://localhost:{srv.server_port}'
FLOW = r'''async (origin) => {
  const B = await import('/lib/base.js'), E = await import('/lib/event.js'), R = await import('/lib/rules.js'), Lg = await import('/lib/ledger.js'), M = await import('/lib/merkle.js');
  const HOME = 'KR.JEJU.JEJU-SI.HANLIM', rnd = n => B.hex(crypto.getRandomValues(new Uint8Array(n)));
  const mkKey = () => B.keyFromSeed(crypto.getRandomValues(new Uint8Array(32)));
  const logKey = await mkKey(), attester = await mkKey();
  const rules = { net: 'navi-test', log: HOME, attester: attester.pub, rpId: 'localhost', origins: [origin] };
  const log = new Lg.WitnessLog(logKey, R.makeRules(rules));
  const passkey = async name => {
    const c = await navigator.credentials.create({ publicKey: { rp: { id: 'localhost', name: 'test' }, user: { id: crypto.getRandomValues(new Uint8Array(16)), name, displayName: name }, challenge: crypto.getRandomValues(new Uint8Array(32)), pubKeyCredParams: [{ type: 'public-key', alg: -7 }], authenticatorSelection: { userVerification: 'required' } } });
    return { id: c.rawId, pub: B.b64u(new Uint8Array(c.response.getPublicKey())) };
  };
  const join = async name => {
    const p = { dev: await B.generateDeviceKey(), pk: await passkey(name), who: '', seq: 0, prev: '' };
    const body = { kind: 'person', home: HOME, recovery: (await B.recoveryKey(B.newRecoveryCode())).pub, passkey: p.pk.pub };
    const u = { v: 2, net: 'navi-test', log: HOME, type: 'genesis', who: '', device: p.dev.pub, seq: 0, prev: '', time: Date.now(), seen: null, body };
    const now = Date.now(), claim = { purpose: 'genesis', subject: await E.subjectOf(u), device: u.device, nonce: rnd(16), issued: now, expires: now + 300000, net: 'navi-test', log: HOME };
    u.body = { ...body, attestation: { nonce: claim.nonce, issued: now, expires: claim.expires, sig: await B.sign(E.DOMAIN.attest, claim, attester) } };
    const wire = B.canon(await E.makeEvent(u, p.dev)), r = await log.submit(wire); p.who = r.id; p.seq = 1; p.prev = r.id; p.mine = { wire, receipt: r }; return p;
  };
  const send = async (p, type, body, opt = {}) => {
    const u = { v: 2, net: 'navi-test', log: HOME, type, who: p.who, device: p.dev.pub, seq: p.seq, prev: p.prev, time: Date.now(), seen: null, body };
    const e = await E.makeEvent(u, p.dev);
    if (type === 'gdc.send') {
      const challenge = B.unhex(opt.challenge || await E.eventId(u));
      const a = await navigator.credentials.get({ publicKey: { rpId: 'localhost', challenge, allowCredentials: [{ type: 'public-key', id: p.pk.id }], userVerification: 'required' } });
      const x = k => B.b64u(new Uint8Array(a.response[k]));
      e.uv = { ad: x('authenticatorData'), cdj: x('clientDataJSON'), sig: x('signature') };
    }
    const wire = B.canon(e), r = await log.submit(wire); p.seq++; p.prev = r.id; return { ...r, wire };
  };
  // 서비스(발행) 신원
  const bank = await (async () => {
    const p = { dev: await B.generateDeviceKey(), who: '', seq: 0, prev: '' };
    const u = { v: 2, net: 'navi-test', log: HOME, type: 'genesis', who: '', device: p.dev.pub, seq: 0, prev: '', time: Date.now(), seen: null, body: { kind: 'service', home: HOME } };
    const now = Date.now(), claim = { purpose: 'service', subject: await E.subjectOf(u), device: u.device, nonce: rnd(16), issued: now, expires: now + 300000, net: 'navi-test', log: HOME };
    u.body = { ...u.body, attestation: { nonce: claim.nonce, issued: now, expires: claim.expires, sig: await B.sign(E.DOMAIN.attest, claim, attester) } };
    const r = await log.submit(B.canon(await E.makeEvent(u, p.dev))); p.who = r.id; p.seq = 1; p.prev = r.id; return p;
  })();
  rules.issuer = bank.who; log.rules = R.makeRules(rules);
  const a = await join('a'), b = await join('b');
  await send(bank, 'gdc.mint', { acct_seq: 0, amount: 100, commit: rnd(32) });
  // 서비스 → 사람 (서비스는 패스키 없이)
  const u0 = { v: 2, net: 'navi-test', log: HOME, type: 'gdc.send', who: bank.who, device: bank.dev.pub, seq: bank.seq, prev: bank.prev, time: Date.now(), seen: null, body: { acct_seq: 1, to: a.who, amount: 100, commit: rnd(32) } };
  const s0 = await log.submit(B.canon(await E.makeEvent(u0, bank.dev)));
  await send(a, 'gdc.receive', { acct_seq: 0, send_id: s0.id });
  let wrong = 'accepted'; try { await send(a, 'gdc.send', { acct_seq: 1, to: b.who, amount: 1, commit: rnd(32) }, { challenge: rnd(32) }); } catch (e) { wrong = e.code || e.message; }
  const paid = await send(a, 'gdc.send', { acct_seq: 1, to: b.who, amount: 25, commit: rnd(32) });
  const ownReceipt = await Lg.checkReceipt(paid.wire, paid, logKey.pub);
  const leaf_hashes = []; for (const d of log.entries) leaf_hashes.push(B.hex(await M.leafHash(d)));
  return { wrong, ownReceipt, extractable: a.dev.priv.extractable, bundle: { sths: [await log.sth()], leaf_hashes, leaves: log.entries, receipts: [{ wire: paid.wire, receipt: paid }] }, trust: { logKey: logKey.pub, rules } };
}'''
ok = True
try:
    with sync_playwright() as p:
        exe = os.environ.get('CHROME', '/usr/bin/google-chrome')
        br = p.chromium.launch(executable_path=exe if os.path.exists(exe) else None)
        pg = br.new_page(); errors = []; pg.on('pageerror', lambda e: errors.append(str(e)))
        pg.goto(origin + '/conformance.html'); pg.wait_for_function('window.conformance !== undefined', timeout=60000)
        res = pg.evaluate('window.conformance'); print('browser', br.version, 'vectors', res, errors)
        ok &= res.get('failed') == 0 and res.get('locked') is True
        cdp = pg.context.new_cdp_session(pg); cdp.send('WebAuthn.enable')
        cdp.send('WebAuthn.addVirtualAuthenticator', {'options': {'protocol': 'ctap2', 'transport': 'internal', 'hasResidentKey': True, 'hasUserVerification': True, 'isUserVerified': True, 'automaticPresenceSimulation': True}})
        out = pg.evaluate(FLOW, origin)
        print('wrong challenge ->', out['wrong'], '| own receipt', out['ownReceipt'], '| key extractable', out['extractable'])
        ok &= out['wrong'] == 'UV_CHALLENGE' and out['ownReceipt'] is True and out['extractable'] is False
        with tempfile.TemporaryDirectory() as d:
            bp, tp = os.path.join(d, 'bundle.json'), os.path.join(d, 'trust.json')
            json.dump(out['bundle'], open(bp, 'w')); json.dump(out['trust'], open(tp, 'w'))
            c = subprocess.run(['node', os.path.join(ROOT, 'verify.js'), bp, tp], capture_output=True, text=True)
            rep = json.loads(c.stdout[:c.stdout.rindex('}') + 1]); print('node verify.js exit', c.returncode, rep['mode'], rep['checked'], rep['failures'])
            ok &= c.returncode == 0 and rep['checked']['leaves'] == len(out['bundle']['leaves'])
            out['bundle']['leaves'][-1] = out['bundle']['leaves'][-1].replace('"amount":25', '"amount":26'); json.dump(out['bundle'], open(bp, 'w'))
            c = subprocess.run(['node', os.path.join(ROOT, 'verify.js'), bp, tp], capture_output=True, text=True); print('tampered exit', c.returncode)
            ok &= c.returncode == 1
        pg.set_viewport_size({'width': 390, 'height': 700}); pg.reload(); pg.wait_for_function('window.conformance !== undefined', timeout=60000)
        if os.environ.get('SHOT'): pg.screenshot(path=os.environ['SHOT'])
        br.close()
finally:
    srv.shutdown()
print('PASS' if ok else 'FAIL'); sys.exit(0 if ok else 1)
