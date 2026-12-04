/// <reference path="../pb_data/types.d.ts" />
// 2026-12-05 — 템플릿 수정 사항 분류: triage(apply·verify·ignore), patch(적용할 수정), patch_key(같은 수정인지 세는 키).
migrate((db) => {
  const dao = new Dao(db)
  const c = dao.findCollectionByNameOrId("plandeviation01")
  c.schema.addField(new SchemaField({ "system": false, "id": "pd10tri", "name": "triage", "type": "text", "required": false, "presentable": false, "unique": false, "options": { "min": null, "max": 10, "pattern": "" } }))
  c.schema.addField(new SchemaField({ "system": false, "id": "pd11patch", "name": "patch", "type": "json", "required": false, "presentable": false, "unique": false, "options": { "maxSize": 20000 } }))
  c.schema.addField(new SchemaField({ "system": false, "id": "pd12key", "name": "patch_key", "type": "text", "required": false, "presentable": false, "unique": false, "options": { "min": null, "max": 64, "pattern": "" } }))
  return dao.saveCollection(c)
}, (db) => {
  const dao = new Dao(db)
  const c = dao.findCollectionByNameOrId("plandeviation01")
  c.schema.removeField("pd10tri"); c.schema.removeField("pd11patch"); c.schema.removeField("pd12key")
  return dao.saveCollection(c)
})
