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
  const B = await import('/lib/base.js'), E = await import('/lib/event.js'), R = await import('/lib/rules.js'), Lg = await import('/lib/ledger.js'), M = await import('/lib/merkle.js'), T = await import('/lib/tx.js'), U = await import('/lib/userchain.js');
  const HOME = 'KR.JEJU.JEJU-SI.HANLIM', rnd = n => B.hex(crypto.getRandomValues(new Uint8Array(n)));
  const mkKey = () => B.keyFromSeed(crypto.getRandomValues(new Uint8Array(32)));
  const logKey = await mkKey(), attester = await mkKey();
  const rules = { net: 'navi-test', log: HOME, attester: attester.pub, rpId: 'localhost', origins: [origin] };
  const log = new Lg.MemoryLedger(logKey, R.makeRules(rules));
  const passkey = async name => {
    const c = await navigator.credentials.create({ publicKey: { rp: { id: 'localhost', name: 'test' }, user: { id: crypto.getRandomValues(new Uint8Array(16)), name, displayName: name }, challenge: crypto.getRandomValues(new Uint8Array(32)), pubKeyCredParams: [{ type: 'public-key', alg: -7 }], authenticatorSelection: { userVerification: 'required' } } });
    return { id: c.rawId, pub: B.b64u(new Uint8Array(c.response.getPublicKey())) };
  };
  const join = async (kind, name) => {
    const p = { kind, dev: await B.generateDeviceKey(), pk: kind === 'person' ? await passkey(name) : null };
    const body = { kind, home: HOME };
    if (kind === 'person') { body.recovery = (await B.recoveryKey(B.newRecoveryCode())).pub; body.passkey = p.pk.pub; }
    const u = { v: 2, net: 'navi-test', log: HOME, type: 'genesis', who: '', device: p.dev.pub, seq: 0, prev: '', time: Date.now(), seen: null, body };
    const now = Date.now(), claim = { purpose: kind === 'person' ? 'genesis' : 'service', subject: await E.subjectOf(u), device: u.device, nonce: rnd(16), issued: now, expires: now + 300000, net: 'navi-test', log: HOME };
    u.body = { ...body, attestation: { nonce: claim.nonce, issued: now, expires: claim.expires, sig: await B.sign(E.DOMAIN.attest, claim, attester) } };
    const r = await log.submit(B.canon(await E.makeEvent(u, p.dev))); p.who = r.id; p.book = U.newUserLedger(r.id, [p.dev.pub]); return p;
  };
  const trade = async (A, Bp, kind, amount, opt = {}) => {
    const side = p => ({ who: p.who, home: HOME, device: p.dev.pub, seq: p.book.seq, prev: p.book.head });
    const now = Date.now(), body = { v: 2, net: 'navi-test', kind, amount, commit: rnd(32), A: side(A), B: side(Bp), created: now, expires: now + 600000, tax: rnd(32) };
    U.checkBeforeSign(A.book, body, A.dev.pub, now); U.checkBeforeSign(Bp.book, body, Bp.dev.pub, now);
    const tx = { b: body, sa: await T.signTx(body, A.dev), sb: await T.signTx(body, Bp.dev) };
    if (A.kind === 'person' && amount > 0) {
      const challenge = B.unhex(opt.challenge || await T.txId(body));
      const a = await navigator.credentials.get({ publicKey: { rpId: 'localhost', challenge, allowCredentials: [{ type: 'public-key', id: A.pk.id }], userVerification: 'required' } });
      const x = k => B.b64u(new Uint8Array(a.response[k]));
      tx.uva = { ad: x('authenticatorData'), cdj: x('clientDataJSON'), sig: x('signature') };
    }
    const r = await log.submitTx(B.canon(tx));
    A.book = await U.record(A.book, r, logKey.pub); Bp.book = await U.record(Bp.book, r, logKey.pub); return r;
  };
  const bank = await join('service', 'bank');
  rules.issuer = bank.who; log.rules = R.makeRules(rules);
  const a = await join('person', 'a'), b = await join('person', 'b');
  await trade(bank, a, 'gdc.mint', 100);
  let wrong = 'accepted'; try { await trade(a, b, 'gdc.transfer', 1, { challenge: rnd(32) }); } catch (e) { wrong = e.code || e.message; }
  const paid = await trade(a, b, 'gdc.transfer', 25);
  const ownReceipt = await Lg.checkTxReceipt(paid, logKey.pub);
  await U.verifyUserLedger(a.book, logKey.pub); await U.verifyUserLedger(b.book, logKey.pub);
  const hashes = async isTx => { const out = []; for (const d of log.journal) if (!!JSON.parse(d).tx === isTx) out.push(B.hex(await M.leafHash(d))); return out; };
  return { wrong, ownReceipt, balances: [a.book.balance, b.book.balance], extractable: a.dev.priv.extractable, bundle: { sths: [await log.sth()], leaf_hashes: await hashes(true), reg_hashes: await hashes(false), leaves: log.journal, receipts: [paid] }, trust: { logKey: logKey.pub, rules } };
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
        print('wrong challenge ->', out['wrong'], '| own receipt', out['ownReceipt'], '| balances', out['balances'], '| key extractable', out['extractable'])
        ok &= out['wrong'] == 'UV_CHALLENGE' and out['ownReceipt'] is True and out['balances'] == [75, 25] and out['extractable'] is False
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
