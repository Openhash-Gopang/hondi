/// <reference path="../pb_data/types.d.ts" />
// plan_deviations — 2026-12-05 신설(주피터 지시: 계획서 DB — 계획과 실제의 차이를 기록해 같은 목표의 다음 사용자에게 고친 계획서를 낸다).
// 3계층 중 ② 차이 기록이다. ① 사용자별 계획서(목표 원문·개정 이력)는 사용자의 PDV 에만 있고, ③ 최종 템플릿은 task_procedures 에 있다.
// 여기에는 "어느 계획서 몇 판의 몇 번 단계가 어떻게 달랐는지"만 담는다 — 이름·사건 내용·번호·목표 원문은 담지 않는다.
//   review : pending(검토 대기) → accepted(새 판에 반영할 근거) / rejected / merged(새 판에 반영됨)
//   submitted_by : 사용자 식별값을 되돌릴 수 없게 해시한 표식. 같은 사용자의 같은 차이는 한 번만 센다.
// 규칙은 전부 null — Worker(src/worker/task-procedure-handler.js)만 L1 관리자 토큰으로 읽고 쓴다.
migrate((db) => {
  const text = (id, name, required, max) => ({ "system": false, "id": id, "name": name, "type": "text", "required": required, "presentable": false, "unique": false, "options": { "min": null, "max": max, "pattern": "" } });
  const num = (id, name) => ({ "system": false, "id": id, "name": name, "type": "number", "required": false, "presentable": false, "unique": false, "options": { "min": 0, "max": null, "noDecimal": true } });
  const pick = (id, name, values) => ({ "system": false, "id": id, "name": name, "type": "select", "required": true, "presentable": false, "unique": false, "options": { "maxSelect": 1, "values": values } });
  const collection = new Collection({
    "id": "plandeviation01",
    "created": "2026-12-05 00:00:00.000Z",
    "updated": "2026-12-05 00:00:00.000Z",
    "name": "plan_deviations",
    "type": "base",
    "system": false,
    "schema": [
      text("pd01stem", "task_stem", true, 100),
      text("pd02tpl", "template_id", false, 20),
      num("pd03ver", "template_version"),
      num("pd04seq", "step_seq"),
      pick("pd05kind", "kind", ["added", "removed", "changed", "reordered", "site_changed", "doc_changed"]),
      text("pd06site", "site", false, 60),
      text("pd07note", "note", true, 300),
      pick("pd08rev", "review", ["pending", "accepted", "rejected", "merged"]),
      text("pd09by", "submitted_by", true, 64)
    ],
    "indexes": [
      "CREATE UNIQUE INDEX idx_plan_deviations_once ON plan_deviations (task_stem, template_version, step_seq, kind, submitted_by)",
      "CREATE INDEX idx_plan_deviations_stem ON plan_deviations (task_stem, review)"
    ],
    "listRule": null, "viewRule": null, "createRule": null, "updateRule": null, "deleteRule": null,
    "options": {}
  });
  return Dao(db).saveCollection(collection);
}, (db) => {
  const dao = new Dao(db);
  return dao.deleteCollection(dao.findCollectionByNameOrId("plandeviation01"));
})
