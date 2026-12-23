import test from "node:test";
import assert from "node:assert/strict";
import {
  accountView,
  hasGuestRecords,
  persistAccount,
  readAccount,
  clearAccountCache,
  accountLocked,
} from "./accountRecords.js";
import { initialState } from "./model.js";

test("server balance replaces guest balance and guest data is not an account cache", () => {
  const view = accountView(
    { ...initialState, credits: 999 },
    { state: { credits: 5, nickname: "계정 학생" } },
  );
  assert.equal(view.credits, 5);
  assert.equal(view.nickname, "계정 학생");
  assert.equal(hasGuestRecords(initialState), false);
  assert.equal(hasGuestRecords({ ...initialState, nickname: "학생" }), true);
});
test("cached queue is isolated by account scope and storage failure is explicit", () => {
  const map = new Map();
  const storage = {
    getItem: (k) => map.get(k),
    setItem: (k, v) => map.set(k, v),
    removeItem: k => map.delete(k),
    get length() {
      return map.size;
    },
    key: (i) => [...map.keys()][i],
  };
  assert.equal(
    persistAccount(storage, {
      scope: "A",
      queue: [{ operation_id: "one", scope: "A", changes: [] }],
    }),
    true,
  );
  persistAccount(storage, {
    scope: "B",
    queue: [{ operation_id: "two", scope: "B", changes: [] }],
  });
  clearAccountCache(storage, "B");
  assert.deepEqual(readAccount(storage, "B").queue, []);
  assert.equal(readAccount(storage, "A").queue.length, 1);
  assert.equal(
    persistAccount(
      {
        setItem() {
          throw Error("quota");
        },
      },
      { scope: "A", queue: [{ operation_id: "new", scope: "A", changes: [] }] },
    ),
    false,
  );
});

import { RecordSync, captureChanges, pendingView } from "./accountRecords.js";
const memory = () => {
  const m = new Map();
  return {
    getItem: (k) => m.get(k),
    setItem: (k, v) => m.set(k, v),
    removeItem: (k) => m.delete(k),
    get length() {
      return m.size;
    },
    key: (i) => [...m.keys()][i],
  };
};
const doc = () => ({
  scope: "account-A",
  revision: 0,
  state: { ...structuredClone(initialState), catalog: undefined },
});
test("offline queue survives reload and retries the same operation UUID", async () => {
  const storage = memory();
  let online = false,
    ids = [];
  const request = async (path, method, item) => {
    ids.push(item.operation_id);
    if (!online) throw Error("offline");
    return { ...doc(), revision: 1 };
  };
  const first = new RecordSync({ storage, request, change() {} });
  await first.open(doc());
  first.enqueue([{ kind: "enroll", department: "khu-cse" }]);
  await assert.rejects(first.flush());
  assert.equal(first.queue.length, 1);
  const id = first.queue[0].operation_id;
  first.close();
  online = true;
  const second = new RecordSync({ storage, request, change() {} });
  await second.open(doc());
  assert.deepEqual(ids, [id, id]);
  assert.equal(second.queue.length, 0);
});
test("an edit queued during an in-flight save is sent in order", async () => {
  let release,
    seen = [];
  const gate = new Promise((r) => {
    release = r;
  });
  const sync = new RecordSync({
    storage: memory(),
    change() {},
    request: async (path, method, item) => {
      seen.push(item.changes[0].kind);
      if (seen.length === 1) await gate;
      return { ...doc(), revision: seen.length };
    },
  });
  await sync.open(doc());
  sync.enqueue([{ kind: "enroll", department: "khu-cse" }]);
  const saving = sync.flush();
  sync.enqueue([
    { kind: "draft", department: "khu-cse", subject: "이산구조", text: "메모" },
  ]);
  release();
  await saving;
  assert.deepEqual(seen, ["enroll", "draft"]);
  assert.equal(sync.queue.length, 0);
});
test("closing account A prevents its late response applying to account B", async () => {
  let release;
  const gate = new Promise((r) => {
    release = r;
  });
  let notifications = 0;
  const sync = new RecordSync({
    storage: memory(),
    change() {
      notifications++;
    },
    request: async () => {
      await gate;
      return doc();
    },
  });
  await sync.open(doc());
  sync.enqueue([{ kind: "reset" }]);
  const saving = sync.flush();
  sync.close();
  const before = notifications;
  release();
  await saving;
  assert.equal(notifications, before);
  assert.equal(sync.queue.length, 1);
});
test("balance edits are never captured as commands and navigation stays local", () => {
  const before = structuredClone(initialState);
  assert.deepEqual(
    captureChanges(before, { ...before, credits: 100000, current: "khu-cse" }),
    [],
  );
  assert.deepEqual(
    captureChanges(before, { ...before, studying: "khu-cse" }),
    [],
  );
});
test("ambiguous profile response retries its original delivery UUID", async () => {
  let fail = true,
    ids = [];
  const sync = new RecordSync({
    storage: memory(),
    change() {},
    request: async (path, method, item) => {
      ids.push(item.operation_id);
      if (fail) throw Error("timeout");
      return {
        ...doc(),
        state: { ...doc().state, nickname: "학생", profileRevision: 1 },
      };
    },
  });
  await sync.open(doc());
  await assert.rejects(sync.saveProfile("학생", null));
  fail = false;
  await sync.saveProfile("학생", null);
  assert.equal(ids[0], ids[1]);
});

test("logout warns on unsent records; cancellation keeps the session and queue", async () => {
  let ended = 0;
  const sync = new RecordSync({
    storage: memory(),
    change() {},
    request: async () => {
      throw Error("offline");
    },
  });
  await sync.open(doc());
  sync.enqueue([{ kind: "reset" }]);
  await assert.rejects(
    sync.logout(async () => {
      ended++;
    }),
    (e) => e.unsaved === true,
  );
  assert.equal(ended, 0);
  assert.equal(sync.active, true);
  assert.equal(sync.queue.length, 1);
  await sync.logout(
    async () => {
      ended++;
    },
    { discard: true },
  );
  assert.equal(ended, 1);
  assert.equal(sync.active, false);
});
test("failed session termination keeps local pending data", async () => {
  const sync = new RecordSync({ storage: memory(), change() {} });
  await sync.open(doc());
  await assert.rejects(
    sync.logout(async () => {
      throw Error("session server unavailable");
    }),
  );
  assert.equal(sync.active, true);
});
test("two tabs use different queue keys for the same account", async () => {
  const storage = memory();
  const first = new RecordSync({ storage, client: "tab-A", change() {} });
  const second = new RecordSync({ storage, client: "tab-B", change() {} });
  await first.open(doc());
  await second.open(doc());
  first.enqueue([{ kind: "reset" }]);
  second.enqueue([{ kind: "enroll", department: "khu-cse" }]);
  assert.deepEqual(
    readAccount(storage, "account-A")
      .queue.map((item) => item.changes[0].kind)
      .sort(),
    ["enroll", "reset"],
  );
});

import { RAW_CSE, RAW_ID } from "./testFixtures.js";
test("server acknowledgement preserves the department being browsed before enrollment", () => {
  const local = {
    ...initialState,
    catalog: [RAW_CSE, RAW_ID],
    current: "khu-id",
  };
  const saved = {
    state: { ...structuredClone(initialState), journeys: { "khu-cse": {} } },
  };
  assert.equal(accountView(local, saved).current, "khu-id");
});
test("another account never inherits private unfinished plays", () => {
  const local = {
    ...initialState,
    plays: { "khu-cse|이산구조": { summary: "계정 A의 비공개 기록" } },
  };
  assert.deepEqual(pendingView(local, doc(), []).plays, {});
});
test("logout lock synchronously blocks another tab from adding unsaved work", async () => {
  const storage = memory();
  const a = new RecordSync({ storage, change() {} }),
    b = new RecordSync({ storage, change() {} });
  await a.open(doc());
  await b.open(doc());
  a.signal("lock");
  assert.equal(b.enqueue([{ kind: "reset" }]), false);
  assert.equal(b.queue.length, 0);
  a.signal("release");
  b.enqueue([{ kind: "reset" }]);
  assert.equal(b.queue.length, 1);
});
test("a duplicated tab recovers immutable deliveries without overwriting other work", async () => {
  const storage = memory();
  const a = new RecordSync({ storage, client: "copied-id", change() {} });
  await a.open(doc());
  a.enqueue([{ kind: "enroll", department: "khu-cse" }]);
  const b = new RecordSync({
    storage,
    client: "copied-id",
    change() {},
    request: async () => {
      throw Error("offline");
    },
  });
  await assert.rejects(b.open(doc()));
  b.enqueue([
    {
      kind: "draft",
      department: "khu-cse",
      subject: "이산구조",
      text: "새 기록",
    },
  ]);
  a.enqueue([
    {
      kind: "note",
      department: "khu-cse",
      subject: "이산구조",
      text: "다른 창 기록",
    },
  ]);
  assert.equal(readAccount(storage, "account-A").queue.length, 3);
});

test("a session rejected during periodic refresh hides the active account", async () => {
  const phases = [];
  const sync = new RecordSync({
    storage: memory(),
    change: (state) => phases.push(state.phase),
    request: async () => {
      const error = new Error("expired");
      error.status = 401;
      throw error;
    },
  });
  await sync.open(doc());
  await assert.rejects(sync.refresh());
  assert.equal(phases.at(-1), "expired");
});

test("a rejected course change rolls back while valid siblings and later writes save", async () => {
  const storage = memory();
  const sent = [];
  const received = [];
  const enrollment = { kind: "enroll", department: "khu-cse" };
  const bad = { kind: "complete", department: "khu-cse", subject: "빠진 과목" };
  const note = { kind: "note", department: "khu-cse", subject: "이산구조", text: "계속 저장" };
  const sync = new RecordSync({
    storage,
    change: (next) => received.push(next.rejectedRecord),
    request: async (_path, _method, item) => {
      sent.push(item);
      if (item.changes.includes(bad)) {
        throw Object.assign(new Error("과목을 저장할 수 없어요."), {
          status: 400, code: "record_change_rejected", changeIndex: 1,
        });
      }
      return { ...doc(), revision: sent.length,
        state: { ...doc().state, notes: { "khu-cse|이산구조": note.text } } };
    },
  });
  await sync.open(doc());
  sync.enqueue([enrollment, bad]);
  sync.enqueue([note]);
  await sync.flush();
  assert.deepEqual(sent.map((item) => item.changes), [[enrollment, bad], [enrollment], [note]]);
  assert.equal(sent[0].operation_id, sent[1].operation_id);
  assert.equal(sync.doc.state.notes["khu-cse|이산구조"], "계속 저장");
  assert.equal(readAccount(storage, sync.doc.scope).queue.length, 0);
  assert.equal(received.at(-1), "빠진 과목 기록을 저장하지 못했어요. 과목을 저장할 수 없어요. 저장된 기록으로 되돌렸어요.");
  sync.dismissRejected();
  sync.enqueue([{ ...note, text: "다음 기록" }]);
  await sync.flush();
  assert.equal(received.at(-1), "");
});

test("a terminal rejection rolls back to current server state while transient 409 stays queued", async () => {
  const storage = memory();
  const latest = { ...doc(), revision: 2, state: { ...doc().state, nickname: "다른 기기 변경" } };
  let transient = true;
  let sawFetch = false;
  const sync = new RecordSync({
    storage,
    change() {},
    request: async (path) => {
      if (path === undefined) { sawFetch = true; return latest; }
      const error = Object.assign(new Error("저장 충돌"), { status: 409 });
      if (!transient) Object.assign(error, { code: "record_change_rejected", changeIndex: 0 });
      throw error;
    },
  });
  await sync.open(doc());
  sync.enqueue([{ kind: "reset" }]);
  await assert.rejects(sync.flush(), /저장 충돌/);
  assert.equal(readAccount(storage, sync.doc.scope).queue.length, 1);
  transient = false;
  await sync.flush();
  assert.equal(sawFetch, true);
  assert.equal(sync.doc.state.nickname, "다른 기기 변경");
  assert.equal(readAccount(storage, sync.doc.scope).queue.length, 0);
});

test("only a request that never reached the server counts as offline, and it stays so while retrying (#126)", async () => {
  const seen = [];
  let answer = () => { throw Object.assign(new Error("연결하지 못했어요."), { status: 0 }); };
  const sync = new RecordSync({
    storage: memory(),
    change: (next) => seen.push([next.phase, next.offline]),
    request: async () => answer(),
  });
  await sync.open(doc());
  sync.enqueue([{ kind: "enroll", department: "khu-cse" }]);
  await assert.rejects(sync.flush());
  assert.deepEqual(seen.at(-1), ["waiting", true]);
  // 재시도를 시작해도 서버가 답하기 전까지는 끊긴 상태다.
  seen.length = 0;
  answer = () => { throw Object.assign(new Error("서버 오류"), { status: 500 }); };
  await assert.rejects(sync.flush());
  assert.deepEqual(seen, [["saving", true], ["waiting", false]]);
  answer = () => ({ ...doc(), revision: 1 });
  await sync.flush();
  assert.deepEqual(seen.at(-1), ["saved", false]);
});

test("a rejected completion is kept for the result screen until that course is completed again (#127)", async () => {
  const seen = [];
  const complete = (subject) => ({ kind: "complete", department: "khu-cse", subject });
  let reject = true;
  const sync = new RecordSync({
    storage: memory(),
    change: (next) => seen.push(next),
    request: async (path) => {
      if (path && reject) throw Object.assign(new Error("저장할 수 없어요."), { status: 400, code: "record_change_rejected", changeIndex: 0 });
      return { ...doc(), revision: seen.length + 1 };
    },
  });
  await sync.open(doc());
  sync.enqueue([complete("이산구조")]);
  await sync.flush();
  assert.deepEqual(seen.at(-1).rejectedCourse, { key: "khu-cse|이산구조", reason: "저장할 수 없어요." });
  // 마이페이지 안내를 닫거나 다른 과목을 마쳐도 이 과목의 실패는 남는다.
  sync.dismissRejected();
  reject = false;
  sync.enqueue([complete("선형대수")]);
  await sync.flush();
  assert.equal(seen.at(-1).rejectedCourse.key, "khu-cse|이산구조");
  // 다시 시도하면 보내기 전에 지우고, 저장되면 그대로 없다.
  sync.rejectedRecord = "이전 안내";
  seen.length = 0;
  sync.enqueue([complete("이산구조")]);
  assert.equal(seen[0].rejectedCourse, null);
  assert.equal(seen[0].rejectedRecord, "");
  await sync.flush();
  assert.equal(seen.at(-1).rejectedCourse, null);
  assert.equal(seen.at(-1).phase, "saved");
});

test("a rejected note is not mistaken for a rejected completion (#127)", async () => {
  let last;
  const sync = new RecordSync({
    storage: memory(),
    change: (next) => (last = next),
    request: async (path) => {
      if (path) throw Object.assign(new Error("저장할 수 없어요."), { status: 400, code: "record_change_rejected", changeIndex: 0 });
      return { ...doc(), revision: 1 };
    },
  });
  await sync.open(doc());
  sync.enqueue([{ kind: "note", department: "khu-cse", subject: "이산구조", text: "메모" }]);
  await sync.flush();
  assert.match(last.rejectedRecord, /이산구조/);
  assert.equal(last.rejectedCourse, null);
});

test("withdrawal locks other tabs, skips unsent changes and clears only after the server deleted the account", async () => {
  const storage = memory();
  const sent = [];
  const sync = new RecordSync({
    storage,
    change() {},
    request: async (path, method, body) => {
      sent.push(body);
      throw Error("offline");
    },
  });
  const other = new RecordSync({ storage, change() {} });
  await sync.open(doc());
  await other.open(doc());
  sync.enqueue([{ kind: "enroll", department: "khu-cse" }]);
  sent.length = 0;
  let lockedDuring = null;
  await sync.withdraw(async () => {
    lockedDuring = other.enqueue([{ kind: "reset" }]);
  });
  assert.equal(lockedDuring, false, "다른 창은 탈퇴 중 새 변경을 더하지 못한다");
  assert.deepEqual(sent, [], "지워질 계정에 대기 변경을 보내지 않는다");
  assert.equal(sync.active, false);
  assert.deepEqual(readAccount(storage, "account-A").queue, []);
  assert.equal(JSON.parse(storage.getItem("campushi-account-logout-v1")).phase, "ended");
});
test("failed withdrawal keeps the account copy and queue and releases the lock", async () => {
  const storage = memory();
  const sync = new RecordSync({
    storage,
    change() {},
    request: async () => {
      throw Error("offline");
    },
  });
  await sync.open(doc());
  sync.enqueue([{ kind: "enroll", department: "khu-cse" }]);
  const failure = Object.assign(Error("서버에 연결하지 못했어요."), { status: 0 });
  await assert.rejects(
    sync.withdraw(async () => {
      throw failure;
    }),
    (e) => e === failure,
  );
  assert.equal(sync.active, true);
  assert.equal(readAccount(storage, "account-A").queue.length, 1);
  assert.equal(JSON.parse(storage.getItem("campushi-account-logout-v1")).phase, "release");
  assert.notEqual(sync.enqueue([{ kind: "reset" }]), false);
});

test("#95 login check covers the screen only on a device that signed in before", () => {
  const guest = { context: { current: null }, phase: "checking", loadedUser: null };
  const checking = { loading: true, user: null };
  assert.equal(accountLocked(checking, guest, false), false);
  assert.equal(accountLocked(checking, guest, true), true);
  assert.equal(accountLocked({ loading: false, user: null }, { ...guest, phase: "guest" }, true), false);
  const user = { id: "u" };
  // A signed-in student still waits for the account copy, even on a device with no mark yet.
  assert.equal(accountLocked({ loading: false, user }, guest, false), true);
  assert.equal(accountLocked({ loading: false, user }, { ...guest, phase: "loading", loadedUser: user }, false), true);
  assert.equal(
    accountLocked({ loading: false, user }, { context: { current: {} }, phase: "saved", loadedUser: user }, false),
    false,
  );
  // After logout the account copy stays hidden until it is cleared.
  assert.equal(accountLocked({ loading: false, user: null }, { ...guest, context: { current: {} } }, false), true);
});

test("#96 note drafts typed before sending become one operation with the latest text", async () => {
  const storage = memory();
  const sent = [];
  let online = false;
  const sync = new RecordSync({
    storage,
    change: () => {},
    request: async (_path, method, item) => {
      if (method !== "POST") return doc();
      if (!online) throw new Error("offline");
      sent.push(item);
      return { ...doc(), revision: sent.length };
    },
  });
  await sync.open(doc());
  const draft = (subject, text) => ({ kind: "draft", department: "khu-cse", subject, text });
  for (const text of ["한", "한 줄", "한 줄 기록"]) sync.enqueue([draft("이산구조", text)]);
  sync.enqueue([draft("미분적분학", "다른 과목")]);
  assert.equal(sync.queue.length, 1);
  assert.deepEqual(sync.queue[0].changes, [draft("이산구조", "한 줄 기록"), draft("미분적분학", "다른 과목")]);
  // The merged item is stored, so a reload still sends the latest text once.
  assert.deepEqual(readAccount(storage, "account-A").queue[0].changes.map((op) => op.text), ["한 줄 기록", "다른 과목"]);

  // A failed attempt marks the item as sent: later typing must not change a delivery the server may already hold.
  await assert.rejects(sync.flush());
  const firstId = sync.queue[0].operation_id;
  sync.enqueue([draft("이산구조", "한 줄 기록 더")]);
  assert.equal(sync.queue.length, 2);
  assert.equal(sync.queue[0].changes[0].text, "한 줄 기록");

  // A non-draft change is never folded into drafts, and drafts are not folded into it.
  sync.enqueue([{ kind: "enroll", department: "khu-id" }]);
  sync.enqueue([draft("이산구조", "마지막")]);
  assert.equal(sync.queue.length, 4);

  online = true;
  await sync.flush();
  assert.equal(sent.length, 4);
  assert.equal(sent[0].operation_id, firstId);
  assert.ok(sent.every((item) => !("sent" in item)), "the local sent mark is not part of the delivery");
  assert.equal(readAccount(storage, "account-A").queue.length, 0);
});

test("#97 a lesson attempt is asked after pending changes are sent, and failures give no attempt", async () => {
  const calls = [];
  let fail = false;
  const sync = new RecordSync({
    storage: memory(),
    change: () => {},
    request: async (path, method, body) => {
      calls.push(path || "GET");
      if (path === "/attempts") {
        if (fail) throw Object.assign(new Error("체험을 너무 자주 시작했어요."), { status: 429 });
        assert.deepEqual(body, { department: "khu-cse", subject: "이산구조" });
        return { attempt: "11111111-2222-4333-8444-555555555555" };
      }
      return { ...doc(), revision: calls.length };
    },
  });
  await sync.open(doc());
  sync.enqueue([{ kind: "enroll", department: "khu-cse" }]);
  assert.equal(await sync.startAttempt("khu-cse", "이산구조"), "11111111-2222-4333-8444-555555555555");
  // The enrollment reached the server before the attempt, so the server sees an open course.
  assert.deepEqual(calls, ["/operations", "/attempts"]);
  fail = true;
  assert.equal(await sync.startAttempt("khu-cse", "이산구조"), null);
  sync.close();
  assert.equal(await sync.startAttempt("khu-cse", "이산구조"), null);
});

test("#97 the attempt number rides on the complete change", () => {
  const attempt = "11111111-2222-4333-8444-555555555555";
  const changes = captureChanges(initialState, initialState, {
    completion: { department: "khu-cse", subject: "이산구조", score: { correct: 9, total: 10 }, note: "", attempt },
  });
  assert.equal(changes.find((op) => op.kind === "complete").attempt, attempt);
});
