/// <reference path="../pb_data/types.d.ts" />
// 프로필에는 계정의 서명 열쇠가 함께 저장된다. 누구나 지우고 다시 만들 수 있으면
// 남의 열쇠를 바꿔치기할 수 있으므로 삭제는 관리자(서버)만 가능하게 한다.
migrate((db) => {
  const dao = new Dao(db);
  const collection = dao.findCollectionByNameOrId("profiles");
  collection.deleteRule = null;
  return dao.saveCollection(collection);
}, (db) => {
  const dao = new Dao(db);
  const collection = dao.findCollectionByNameOrId("profiles");
  collection.deleteRule = "";
  return dao.saveCollection(collection);
});
