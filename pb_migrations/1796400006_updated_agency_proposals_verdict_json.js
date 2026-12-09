/// <reference path="../pb_data/types.d.ts" />
// 2026-12-10 — 사실 확인 SP 의 점검 결과(항목별 ok·근거·사람이 볼 점)를 담는 verdict_json 추가.
migrate((db) => {
  const dao = new Dao(db)
  const c = dao.findCollectionByNameOrId("agencyprop00001")
  c.schema.addField(new SchemaField({ "system": false, "id": "ap21vj", "name": "verdict_json", "type": "json", "required": false, "presentable": false, "unique": false, "options": { "maxSize": 20000 } }))
  return dao.saveCollection(c)
}, (db) => {
  const dao = new Dao(db)
  const c = dao.findCollectionByNameOrId("agencyprop00001")
  c.schema.removeField("ap21vj")
  return dao.saveCollection(c)
})
