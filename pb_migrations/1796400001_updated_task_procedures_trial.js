/// <reference path="../pb_data/types.d.ts" />
// 2026-12-05 — 계획서 DB: 사용자가 일을 마친 뒤 나비(일머리 SP)가 올리는 "최종본"을 담는 상태를 더한다.
//   approval 에 trial(검증 중)을 더한다 — 한 사용자의 경험만 있는 계획서. 검색에는 나가지만 "검증 중"으로 표시한다.
//   signature : 단계 구조(순번·주체·사이트·종류)의 해시. 서로 다른 사용자가 같은 구조의 최종본을 올렸는지 센다.
//   서로 다른 사용자 N명(기본 3)이 같은 signature 를 올리면 서버가 자동으로 approved 로 올린다(관리자는 retired 로 되돌릴 수 있다).
migrate((db) => {
  const dao = new Dao(db)
  const collection = dao.findCollectionByNameOrId("taskprocedur001")
  const appr = collection.schema.getFieldById("tp15appr")
  appr.options.values = ["pending", "approved", "rejected", "retired", "trial"]
  collection.schema.addField(new SchemaField({
    "system": false, "id": "tp21sig", "name": "signature", "type": "text",
    "required": false, "presentable": false, "unique": false, "options": { "min": null, "max": 64, "pattern": "" }
  }))
  return dao.saveCollection(collection)
}, (db) => {
  const dao = new Dao(db)
  const collection = dao.findCollectionByNameOrId("taskprocedur001")
  collection.schema.removeField("tp21sig")
  collection.schema.getFieldById("tp15appr").options.values = ["pending", "approved", "rejected", "retired"]
  return dao.saveCollection(collection)
})
