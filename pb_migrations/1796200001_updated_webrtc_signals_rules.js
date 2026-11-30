/// <reference path="../pb_data/types.d.ts" />
// 2026-11-30 — 대화 신호(webrtc_signals)는 서버(관리자 토큰)만 읽고 쓴다.
// 적용 순서: 앱·워커가 /signal/poll 수신으로 배포되고 GET /signal/health 가 ok 인 것을 확인한 뒤에 적용할 것 —
// 먼저 적용하면 옛 화면을 쓰는 사용자가 대화 요청을 받지 못한다.
migrate((db) => {
  const dao = new Dao(db)
  const collection = dao.findCollectionByNameOrId("3nq6x0w73s783bq")
  collection.listRule = null
  collection.viewRule = null
  return dao.saveCollection(collection)
}, (db) => {
  const dao = new Dao(db)
  const collection = dao.findCollectionByNameOrId("3nq6x0w73s783bq")
  collection.listRule = ""
  collection.viewRule = ""
  return dao.saveCollection(collection)
})
