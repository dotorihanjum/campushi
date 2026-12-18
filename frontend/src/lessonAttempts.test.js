import test from "node:test";
import assert from "node:assert/strict";
import { ATTEMPT_MAX_MS, ATTEMPT_MIN_MS, attemptBlock, createLessonAttempts } from "./lessonAttempts.js";

const KEY = "khu-cse|미분적분학";

test("#97 체험한 뒤 수업을 나갔다 다시 들어오면 앞의 시도를 이어 쓴다(새 시도로 20초가 다시 시작되지 않는다)", () => {
  const attempts = createLessonAttempts();
  // 처음 연다: 새 시도를 시작하고 서버가 번호를 준다.
  const n = attempts.open(KEY, { played: false, now: 1000 });
  assert.equal(typeof n, "number");
  attempts.fill(KEY, n, "attempt-1");
  // 66초 풀고 기록 단계에서 뒤로 나갔다가 다시 들어온다(화면이 새로 마운트된다). 체험 결과(plays)가 있으니 이어 쓴다.
  assert.equal(attempts.open(KEY, { played: true, now: 70000 }), null);
  // 8.6초 뒤 성적 받기: 처음 연 시각의 시도를 쓴다.
  assert.deepEqual(attempts.take(KEY), { id: "attempt-1", at: 1000, n });
  // 한 번 쓰면 지운다.
  assert.deepEqual(attempts.take(KEY), { id: null, at: 0, n: 0 });
});

test("#97 체험하지 않은 채 다시 열거나 다시 듣기를 누르면 새 시도를 받고, 늦게 온 이전 응답은 버린다", () => {
  const attempts = createLessonAttempts();
  const first = attempts.open(KEY, { played: false, now: 1000 });
  // 체험 결과 없이 다시 들어오면 수업을 처음부터 하므로 새 시도다.
  const second = attempts.open(KEY, { played: false, now: 5000 });
  assert.notEqual(first, second);
  attempts.fill(KEY, first, "late");
  assert.equal(attempts.take(KEY).id, null);
  // 다시 듣기(begin)도 새 시도이고, 그 응답만 남는다.
  const third = attempts.begin(KEY, 9000);
  attempts.fill(KEY, third, "attempt-3");
  assert.deepEqual(attempts.take(KEY), { id: "attempt-3", at: 9000, n: third });
  // 체험 결과가 있어도 보관한 시도가 없으면(이미 썼거나 새로고침) 새 시도를 받는다.
  assert.equal(typeof attempts.open(KEY, { played: true, now: 12000 }), "number");
  // 다른 과목 시도와 섞이지 않는다.
  attempts.fill("khu-cse|선형대수", 99, "other");
  assert.equal(attempts.take("khu-cse|선형대수").id, null);
});

test("#121 오프라인으로 연 수업(번호 받기 실패)은 다시 들어올 때 새 시도를 받는다", () => {
  const attempts = createLessonAttempts();
  // 오프라인으로 연다: 번호 요청이 null로 끝난다.
  const first = attempts.open(KEY, { played: false, now: 1000 });
  attempts.fill(KEY, first, null);
  // 체험을 마치고 기록 단계에서 뒤로 → 연결이 돌아온 뒤 다시 들어온다. 실패한 시도를 이어 쓰지 않고 새로 받는다.
  const second = attempts.open(KEY, { played: true, now: 90000 });
  assert.equal(typeof second, "number");
  assert.notEqual(second, first);
  attempts.fill(KEY, second, "attempt-2");
  // 20초를 지키고 성적 받기: 새 시도로 크레딧을 받는다.
  const used = attempts.take(KEY);
  assert.deepEqual(used, { id: "attempt-2", at: 90000, n: second });
  assert.equal(attemptBlock(used, 90000 + ATTEMPT_MIN_MS), null);
});

test("#121 번호를 아직 받는 중이면 다시 열어도 그 시도를 이어 쓴다", () => {
  const attempts = createLessonAttempts();
  const n = attempts.open(KEY, { played: false, now: 1000 });
  assert.equal(attempts.open(KEY, { played: true, now: 5000 }), null);
  attempts.fill(KEY, n, "attempt-1");
  assert.equal(attempts.take(KEY).id, "attempt-1");
});

test("#97·#121 크레딧을 못 받는 이유: 번호 없음, 20초 전, 하루 지남", () => {
  const used = { id: "attempt-1", at: 1000, n: 1 };
  assert.equal(attemptBlock({ id: null, at: 1000, n: 1 }, 1000 + ATTEMPT_MIN_MS), "attempt");
  assert.equal(attemptBlock(undefined), "attempt");
  assert.equal(attemptBlock(used, 1000 + ATTEMPT_MIN_MS - 1), "fast");
  assert.equal(attemptBlock(used, 1000 + ATTEMPT_MIN_MS), null);
  assert.equal(attemptBlock(used, 1000 + ATTEMPT_MAX_MS - 1), null);
  // 서버는 하루가 지난 시도에 크레딧을 주지 않는다(started_at > now() - 1 day).
  assert.equal(attemptBlock(used, 1000 + ATTEMPT_MAX_MS), "expired");
});
