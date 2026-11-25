/// <reference path="../pb_data/types.d.ts" />
// task_procedures — 2026-11-26 신설(주피터 지시: 표준 업무 절차 DB).
// 한 번 수립한 업무 절차를 다른 사용자의 같은 요청에 다시 쓰기 위한 공용 기록이다. 절차와 필요한 항목의 "이름"만 담고,
// 이름·사업자번호·입력값·첨부파일 같은 개인 자료는 담지 않는다(개인 자료는 사용자의 PDV 에만 둔다).
//   stage    : draft(초안) → received(접수 확인) → completed(완료 확인)
//   approval : pending(관리자 검토 대기) → approved / rejected / retired. approved 만 검색 결과로 나간다.
// procedure_maps(혜택 카탈로그·K-Compose 용)와는 섞지 않는다.
// 규칙은 전부 null — Worker(src/worker/task-procedure-handler.js)만 L1 관리자 토큰으로 읽고 쓴다.
migrate((db) => {
  const text = (id, name, required, max) => ({ "system": false, "id": id, "name": name, "type": "text", "required": required, "presentable": false, "unique": false, "options": { "min": null, "max": max, "pattern": "" } });
  const json = (id, name) => ({ "system": false, "id": id, "name": name, "type": "json", "required": false, "presentable": false, "unique": false, "options": { "maxSize": 200000 } });
  const pick = (id, name, values) => ({ "system": false, "id": id, "name": name, "type": "select", "required": true, "presentable": false, "unique": false, "options": { "maxSelect": 1, "values": values } });
  const collection = new Collection({
    "id": "taskprocedur001",
    "created": "2026-11-26 00:00:00.000Z",
    "updated": "2026-11-26 00:00:00.000Z",
    "name": "task_procedures",
    "type": "base",
    "system": false,
    "schema": [
      text("tp01stem", "task_stem", true, 100),
      text("tp02title", "title", true, 100),
      json("tp03alias", "aliases"),
      text("tp04var", "variant", false, 120),
      json("tp05cond", "conditions"),
      text("tp06kind", "legal_kind", false, 40),
      text("tp07agency", "agency", true, 100),
      text("tp08url", "entry_url", true, 500),
      text("tp09basis", "legal_basis", false, 500),
      json("tp10steps", "steps"),
      json("tp11fields", "required_fields"),
      json("tp12docs", "documents"),
      json("tp13src", "sources"),
      pick("tp14stage", "stage", ["draft", "received", "completed"]),
      pick("tp15appr", "approval", ["pending", "approved", "rejected", "retired"]),
      { "system": false, "id": "tp16ver", "name": "version", "type": "number", "required": true, "presentable": false, "unique": false, "options": { "min": 1, "max": null, "noDecimal": true } },
      text("tp17vdate", "verified_at", false, 10),
      text("tp18by", "submitted_by", false, 64),
      text("tp19rby", "reviewed_by", false, 100),
      text("tp20note", "review_note", false, 500)
    ],
    "indexes": [
      "CREATE UNIQUE INDEX idx_task_procedures_key ON task_procedures (task_stem, variant, version)"
    ],
    "listRule": null, "viewRule": null, "createRule": null, "updateRule": null, "deleteRule": null,
    "options": {}
  });
  return Dao(db).saveCollection(collection);
}, (db) => {
  const dao = new Dao(db);
  return dao.deleteCollection(dao.findCollectionByNameOrId("taskprocedur001"));
})
