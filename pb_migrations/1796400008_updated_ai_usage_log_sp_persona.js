/// <reference path="../pb_data/types.d.ts" />
// 2026-12-12 — SP 토큰 절감 실측용: 전문가 대화의 직역 이름(sp_persona)과 시스템 프롬프트 크기(sys_bytes)를 요청별로 남긴다.
// 둘 다 선택 필드이며 과금·정산에는 쓰지 않는다. 적용 전에는 PocketBase가 모르는 필드를 무시하므로 기록 코드는 먼저 배포해도 안전하다.
migrate((db) => {
  const dao = new Dao(db)
  const c = dao.findCollectionByNameOrId("a1u5g3l0g0000n1")
  c.schema.addField(new SchemaField({ "system": false, "id": "aul0000000010", "name": "sp_persona", "type": "text", "required": false, "presentable": false, "unique": false, "options": { "min": null, "max": 64, "pattern": "" } }))
  c.schema.addField(new SchemaField({ "system": false, "id": "aul0000000011", "name": "sys_bytes", "type": "number", "required": false, "presentable": false, "unique": false, "options": { "min": 0, "max": null, "noDecimal": true } }))
  return dao.saveCollection(c)
}, (db) => {
  const dao = new Dao(db)
  const c = dao.findCollectionByNameOrId("a1u5g3l0g0000n1")
  c.schema.removeField("aul0000000010")
  c.schema.removeField("aul0000000011")
  return dao.saveCollection(c)
})
