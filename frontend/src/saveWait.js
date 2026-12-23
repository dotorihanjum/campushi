// 로그인 중 수업 결과를 보여 주기 전에 서버 확인을 기다리는 규칙(#126). React를 쓰지 않아 테스트(node)에서도 읽는다.

// 저장 중 화면을 적어도 이만큼은 보여 준다. 서버가 빨리 답해도 화면이 깜빡이지 않는다.
export const SAVE_MIN_MS = 600;
// 서버가 이만큼 답하지 않으면 더 붙잡지 않고 결과를 먼저 보여 준다. 크레딧은 확인되는 대로 결과 화면에 나온다.
export const SAVE_MAX_MS = 10 * 1000;

/**
 * 아직 저장 중 화면을 보여 줄지.
 * stage: "start"(막 마쳤다) → "open"(SAVE_MIN_MS가 지났다) → "shown"(결과를 보여 줬다. 다시 저장 중으로 돌아가지 않는다)
 * confirmed: 서버가 이번 기록을 확정했는지(model.js serverCreditOf)
 * sync: 기록 동기화 상태 { phase, error }. 보내기에 실패하면 phase가 "waiting"이고 error에 이유가 있다(다음 재시도를 기다린다).
 */
export function waitingForSave(stage, confirmed, sync) {
  if (stage === "shown") return false;
  if (stage === "start") return true;
  return !confirmed && !(sync?.phase === "waiting" && sync.error);
}
