/// <reference path="../pb_data/types.d.ts" />
// agency_proposals — 2026-12-10: 기관·부서 SP 갱신 제안서(docs/agency-sp-self-update-design.html). 규칙 전부 null — Worker 만 L1 관리자 토큰으로 읽고 쓴다.
//   by: 제출자 식별값을 되돌릴 수 없게 해시한 표식, by_name: 가입 실명(관리자 전용, 목록에는 가려서 나간다)
//   created=제출일, verified_at=사실 확인(검증 SP·검토자) 날짜, applied_at=SP 에 반영된 날짜
migrate((db) => {
  const text = (id, name, required, max) => ({ "system": false, "id": id, "name": name, "type": "text", "required": required, "presentable": false, "unique": false, "options": { "min": null, "max": max, "pattern": "" } });
  const date = (id, name) => ({ "system": false, "id": id, "name": name, "type": "date", "required": false, "presentable": false, "unique": false, "options": { "min": "", "max": "" } });
  const sel = (id, name, values) => ({ "system": false, "id": id, "name": name, "type": "select", "required": true, "presentable": false, "unique": false, "options": { "maxSelect": 1, "values": values } });
  const collection = new Collection({
    "id": "agencyprop00001",
    "name": "agency_proposals",
    "type": "base",
    "system": false,
    "schema": [
      text("ap01code", "code", true, 10),
      sel("ap02type", "change_type", ["correction", "addition", "removal"]),
      sel("ap03tgt", "target", ["duties", "contact", "address", "link", "name", "other"]),
      text("ap04bef", "before_text", false, 4000),
      text("ap05aft", "after_text", true, 4000),
      text("ap06rsn", "reason", true, 2000),
      { "system": false, "id": "ap07url", "name": "evidence_urls", "type": "json", "required": false, "presentable": false, "unique": false, "options": { "maxSize": 4000 } },
      date("ap08eff", "effective_date"),
      text("ap09bv", "base_ver", false, 12),
      sel("ap10st", "status", ["submitted", "format_rejected", "verified", "hold", "rejected", "reviewed", "published", "superseded"]),
      text("ap11by", "by", true, 64),
      text("ap12nm", "by_name", false, 40),
      text("ap13wv", "warn_ver", true, 12),
      date("ap14cn", "consented_at"),
      date("ap15vf", "verified_at"),
      text("ap16vn", "verdict_note", false, 1000),
      text("ap17rb", "reviewed_by", false, 100),
      date("ap18ap", "applied_at"),
      text("ap19av", "applied_ver", false, 12),
      { "system": false, "id": "ap20fl", "name": "attachments", "type": "file", "required": false, "presentable": false, "unique": false, "options": { "maxSelect": 5, "maxSize": 5242880, "mimeTypes": ["image/jpeg", "image/png", "image/webp", "application/pdf", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "application/haansofthwp", "application/x-hwp"], "thumbs": [], "protected": true } }
    ],
    "indexes": [
      "CREATE INDEX idx_agency_proposals_code ON agency_proposals (code)",
      "CREATE INDEX idx_agency_proposals_by ON agency_proposals (by)"
    ],
    "listRule": null, "viewRule": null, "createRule": null, "updateRule": null, "deleteRule": null,
    "options": {}
  });
  return Dao(db).saveCollection(collection);
}, (db) => {
  const dao = new Dao(db);
  return dao.deleteCollection(dao.findCollectionByNameOrId("agencyprop00001"));
})
