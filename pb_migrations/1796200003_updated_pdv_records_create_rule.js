/// <reference path="../pb_data/types.d.ts" />
// 2026-11-30 — PDV 기록(pdv_records)은 서버(관리자 토큰)만 만든다. 읽기·수정·삭제는 이미 관리자 전용이다.
// 적용 순서: 서버가 관리자 토큰으로 기록하도록 배포되고 GET /pdv/report-health 가 ok 인 것을 확인한 뒤에 적용할 것.
migrate((db) => {
  const dao = new Dao(db)
  const collection = dao.findCollectionByNameOrId("f02ztpjp0b2vc18")
  collection.createRule = null
  return dao.saveCollection(collection)
}, (db) => {
  const dao = new Dao(db)
  const collection = dao.findCollectionByNameOrId("f02ztpjp0b2vc18")
  collection.createRule = ""
  return dao.saveCollection(collection)
})
