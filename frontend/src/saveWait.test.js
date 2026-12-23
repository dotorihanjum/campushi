import test from "node:test";
import assert from "node:assert/strict";
import { waitingForSave } from "./saveWait.js";

test("수업을 마치면 서버가 확정하거나 보내기에 실패할 때까지만 저장 중 화면을 보여 준다(#126)", () => {
  const saving = { phase: "saving", error: "", pending: 1 };
  const failed = { phase: "waiting", error: "연결하지 못했어요.", pending: 1 };
  // 막 마쳤을 때는 이미 확정됐거나 실패했어도 잠깐은 보여 준다(깜빡임 방지).
  assert.equal(waitingForSave("start", true, { phase: "saved", error: "", pending: 0 }), true);
  assert.equal(waitingForSave("start", false, failed), true);
  assert.equal(waitingForSave("open", false, saving), true);
  // 보내기 직전(대기)은 실패가 아니다.
  assert.equal(waitingForSave("open", false, { phase: "waiting", error: "", pending: 1 }), true);
  assert.equal(waitingForSave("open", true, { phase: "saved", error: "", pending: 0 }), false);
  assert.equal(waitingForSave("open", false, failed), false);
});

test("결과를 한 번 보여 준 뒤에는 자동 재시도가 시작돼도 저장 중 화면으로 돌아가지 않는다(#126)", () => {
  assert.equal(waitingForSave("shown", false, { phase: "saving", error: "", pending: 1 }), false);
});
