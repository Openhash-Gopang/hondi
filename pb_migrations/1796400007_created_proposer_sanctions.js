/// <reference path="../pb_data/types.d.ts" />
// proposer_sanctions — 2026-12-10: 갱신 제안 제출자 제재(경고·정지·제명)와 이의 신청 기록. 규칙 전부 null — Worker 만 관리자 토큰으로 읽고 쓴다.
//   by: agency_proposals.by 와 같은 해시. 규칙은 src/worker/agency-sanction.js 머리말.
migrate((db) => {
  const text = (id, name, required, max) => ({ "system": false, "id": id, "name": name, "type": "text", "required": required, "presentable": false, "unique": false, "options": { "min": null, "max": max, "pattern": "" } });
  const date = (id, name) => ({ "system": false, "id": id, "name": name, "type": "date", "required": false, "presentable": false, "unique": false, "options": { "min": "", "max": "" } });
  const sel = (id, name, values, required) => ({ "system": false, "id": id, "name": name, "type": "select", "required": required, "presentable": false, "unique": false, "options": { "maxSelect": 1, "values": values } });
  const collection = new Collection({
    "id": "proposersanc001",
    "name": "proposer_sanctions",
    "type": "base",
    "system": false,
    "schema": [
      text("ps01by", "by", true, 64),
      sel("ps02kd", "kind", ["warn", "suspend", "expel"], true),
      text("ps03rs", "reason", true, 500),
      text("ps04pr", "proposal_id", false, 20),
      sel("ps05st", "status", ["active", "lifted"], true),
      date("ps06sa", "starts_at"),
      date("ps07ea", "ends_at"),
      date("ps08ad", "appeal_deadline"),
      text("ps09at", "appeal_text", false, 2000),
      date("ps10aa", "appeal_at"),
      sel("ps11ar", "appeal_result", ["upheld", "lifted"], false),
      text("ps12an", "appeal_note", false, 1000),
      text("ps13db", "decided_by", false, 100),
      date("ps14da", "decided_at")
    ],
    "indexes": ["CREATE INDEX idx_proposer_sanctions_by ON proposer_sanctions (by)"],
    "listRule": null, "viewRule": null, "createRule": null, "updateRule": null, "deleteRule": null,
    "options": {}
  });
  return Dao(db).saveCollection(collection);
}, (db) => {
  const dao = new Dao(db);
  return dao.deleteCollection(dao.findCollectionByNameOrId("proposersanc001"));
})
