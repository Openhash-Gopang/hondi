/// <reference path="../pb_data/types.d.ts" />
// 2026-11-30 — 대화 초대(p2p_pending_invites)는 서버(관리자 토큰)만 읽고 쓴다.
// 적용 순서: 앱·워커가 /invite/* 로 배포되고 GET /invite/health 가 ok 인 것을 확인한 뒤에 적용할 것.
migrate((db) => {
  const dao = new Dao(db)
  const collection = dao.findCollectionByNameOrId("mh5xaq8sw177foy")
  collection.listRule = null
  collection.viewRule = null
  collection.createRule = null
  collection.updateRule = null
  return dao.saveCollection(collection)
}, (db) => {
  const dao = new Dao(db)
  const collection = dao.findCollectionByNameOrId("mh5xaq8sw177foy")
  collection.listRule = ""
  collection.viewRule = ""
  collection.createRule = ""
  collection.updateRule = ""
  return dao.saveCollection(collection)
})
