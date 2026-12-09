/// <reference path="../pb_data/types.d.ts" />
// 2026-12-09 — 고위험 기관 SP 초안(운영자 승인 후 생성)도 sp_gov_draft_realtime 에 담을 수 있게 risk_tier 에 "high" 를 허용한다.
migrate((db) => {
  const dao = new Dao(db)
  const c = dao.findCollectionByNameOrId("sp_gov_draft_realtime")
  const f = c.schema.getFieldByName("risk_tier")
  f.options = { maxSelect: 1, values: ["low", "high"] }
  return dao.saveCollection(c)
}, (db) => {
  const dao = new Dao(db)
  const c = dao.findCollectionByNameOrId("sp_gov_draft_realtime")
  const f = c.schema.getFieldByName("risk_tier")
  f.options = { maxSelect: 1, values: ["low"] }
  return dao.saveCollection(c)
})
