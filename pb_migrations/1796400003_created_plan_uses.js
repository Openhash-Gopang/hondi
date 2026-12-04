/// <reference path="../pb_data/types.d.ts" />
// plan_uses — 2026-12-05: 템플릿을 이용한 기록(사용자당 한 판에 한 건). "연속 3회 같은 수정"을 가리려면 수정 없이 끝낸 이용도 알아야 한다.
//   outcome : clean(템플릿대로 끝남) / changed(수정을 올림). keys : 올린 수정의 키 목록(plan_deviations.patch_key).
//   submitted_by : 사용자 식별값을 되돌릴 수 없게 해시한 표식. 사건 내용·목표 원문은 담지 않는다.
// 규칙은 전부 null — Worker 만 L1 관리자 토큰으로 읽고 쓴다.
migrate((db) => {
  const text = (id, name, required, max) => ({ "system": false, "id": id, "name": name, "type": "text", "required": required, "presentable": false, "unique": false, "options": { "min": null, "max": max, "pattern": "" } });
  const collection = new Collection({
    "id": "planuses0000001",
    "name": "plan_uses",
    "type": "base",
    "system": false,
    "schema": [
      text("pu01stem", "task_stem", true, 100),
      text("pu02tpl", "template_id", false, 20),
      { "system": false, "id": "pu03ver", "name": "template_version", "type": "number", "required": false, "presentable": false, "unique": false, "options": { "min": 0, "max": null, "noDecimal": true } },
      text("pu04by", "submitted_by", true, 64),
      { "system": false, "id": "pu05out", "name": "outcome", "type": "select", "required": true, "presentable": false, "unique": false, "options": { "maxSelect": 1, "values": ["clean", "changed"] } },
      { "system": false, "id": "pu06keys", "name": "keys", "type": "json", "required": false, "presentable": false, "unique": false, "options": { "maxSize": 20000 } }
    ],
    "indexes": [
      "CREATE UNIQUE INDEX idx_plan_uses_once ON plan_uses (task_stem, template_version, submitted_by)"
    ],
    "listRule": null, "viewRule": null, "createRule": null, "updateRule": null, "deleteRule": null,
    "options": {}
  });
  return Dao(db).saveCollection(collection);
}, (db) => {
  const dao = new Dao(db);
  return dao.deleteCollection(dao.findCollectionByNameOrId("planuses0000001"));
})
