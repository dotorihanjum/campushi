import { cleanLessonGames } from "./lessonGames.js";
import { gameFor, isGame } from "./games.js";
import { groupExperience, GROUPS } from "./groups.js";
import { better, cleanScore, gradeOf, isGrade, passes, PASS } from "./grades.js";
import { isOpenCampus } from "./campus.js";
import { CONDITIONS, addedSince, labOf } from "./labs/index.js";
import { cleanProfilePhoto } from "./profilePhoto.js";

// 학기 없이 학년 단위로 진행한다(2026-11-09 사용자 결정). 열린 학년의 과목은 아무 순서로나 듣고,
// 그 학년 필수과목(전공기초·전공필수) 중 체험이 있는 것을 모두 B- 이상(작품 체험은 P)으로 이수하면 다음 학년이 열린다.
// 성적은 체험 결과의 정답률로 매기고(grades.js), 한 줄 기록은 남기지 않아도 된다(2026-11-13 사용자 결정으로 11-10 이전 방식으로 되돌림).
// 이전 학기제 기록(campushi-v1)과 형식이 달라 새 키로 저장한다.
export const STORAGE_KEY = "campushi-v2";
export const OLD_STORAGE_KEYS = ["campushi-v1"];
export const YEARS = [1, 2, 3, 4];
export const REQUIRED_KINDS = ["전공기초", "전공필수"];
export const ELECTIVE = "전공선택";

// 졸업 과제. 틀 A(칠해서 완성하는 작품)는 artwork, 그 밖의 틀(G AI 가르치기 등)은 수업 안에서 끝까지 해보는 프로젝트다.
const asFinal = (data) => ({ kind: data.template === "A" ? "artwork" : "project", name: data.title, ...data });

// 과목을 이수하면 받는 크레딧. 같은 과목을 다시 이수하면 마지막으로 받은 날부터 7일이 지났을 때만 다시 준다
// (2026-11-15 사용자 결정, manyfast 크레딧 정책). 모은 크레딧은 멘토링이 생기면 쓴다.
export const CREDIT_PER_PASS = 5;
export const CREDIT_COOLDOWN_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

/** 이 과목을 지금 이수하면 크레딧을 받기까지 남은 날(올림). 0이면 지금 받을 수 있다. */
export function creditWaitDays(state, id, subject, now = Date.now()) {
  const again = creditAgainAt(state.creditedAt?.[courseKey(id, subject)], now);
  return again ? Math.ceil((again - now) / DAY_MS) : 0;
}
/**
 * 마지막 지급 시각(last)으로 같은 과목 크레딧을 다시 받을 수 있는 시각(ms). 이미 받을 수 있거나 지급 기록이 없으면 0.
 * 서버(record_rules.py)도 마지막 지급 시각 + 7일부터 다시 준다.
 */
export function creditAgainAt(last, now = Date.now()) {
  if (!Number.isFinite(last)) return 0;
  const again = last + CREDIT_COOLDOWN_DAYS * DAY_MS;
  return again > now ? again : 0;
}
// 한국 시간으로 "12월 8일 오후 11시 5분"처럼 쓴다(#123). 기기 시간대와 상관없이 같은 글이 나오게 UTC+9로 직접 센다.
// 분 아래는 올린다: 01:08:20이면 "1시 9분"이라 적힌 시각에 다시 이수하면 반드시 받는다.
export function kstDateTimeText(ms) {
  const t = new Date(Math.ceil(ms / 60000) * 60000 + 9 * 60 * 60 * 1000);
  const hour = t.getUTCHours();
  const minute = t.getUTCMinutes();
  const h12 = hour % 12 === 0 ? 12 : hour % 12;
  return `${t.getUTCMonth() + 1}월 ${t.getUTCDate()}일 ${hour < 12 ? "오전" : "오후"} ${h12}시${minute ? ` ${minute}분` : ""}`;
}
/**
 * 로그인한 학생의 수업 결과에서 서버가 확정한 크레딧(#98). 서버가 확정하기 전에는 지급을 알리지 않는다.
 * before: 수업을 마칠 때의 서버 값 { at, attempts }(at: 그 과목의 마지막 지급 시각, 없으면 null. attempts: 그 과목을 들은 횟수),
 * state: 지금 화면 상태(로그인 중에 보낼 기록이 없으면 records·creditedAt이 서버 문서 값이다), key: 과목 키,
 * sync: 기록 동기화 상태 { phase, pending }(useAccountRecords). 보낼 기록이 남아 있거나 저장 중이면 아직 확정 전이다.
 * 반환: { confirmed, accepted, credits, again }
 *   accepted: 서버가 이번 기록을 받았는지(그 과목을 들은 횟수가 늘었는지). 거부됐으면 크레딧도 7일 안내도 없다.
 *   credits: 그 과목의 지급 시각이 바뀌었으면 CREDIT_PER_PASS. 서버는 한 번에 한 과목 5만 주므로 잔액 차이로 세지 않는다
 *            (다른 과목 지급이 같은 동기화에 섞여도 +10이 되지 않게).
 *   again: 받았는데 지급하지 않았으면 서버의 지급 시각 기준으로 다시 받을 수 있는 시각(ms), 아니면 0(이수하지 못한 성적인지는 부르는 쪽이 본다).
 */
export function serverCreditOf(before, state, key, sync, now = Date.now()) {
  if (!before || !sync || sync.pending > 0 || sync.phase !== "saved") return { confirmed: false, accepted: false, credits: 0, again: 0 };
  const accepted = (state.records?.[key]?.attempts || 0) > (before.attempts || 0);
  const at = state.creditedAt?.[key];
  const granted = accepted && (at ?? null) !== before.at;
  return { confirmed: true, accepted, credits: granted ? CREDIT_PER_PASS : 0, again: accepted && !granted ? creditAgainAt(at, now) : 0 };
}
// 마이페이지 프로필에 쓰는 이름(이 브라우저에만 저장, 계정과 상관없다)의 최대 글자 수.
export const NICKNAME_MAX = 12;
// 앞뒤 공백과 줄바꿈을 지우고 NICKNAME_MAX자(한글 한 글자 = 1자)까지 자른다. 이름으로 쓸 수 없으면 "".
export function cleanNickname(value) {
  if (typeof value !== "string") return "";
  return [...value.replace(/\s+/g, " ").trim()].slice(0, NICKNAME_MAX).join("").trim();
}

export const initialState = {
  version: 2,
  // 입학한 학과: { 학과id: { enrolledAt } }. enrolledAt은 입학한 시각(ms)이고, 입학 시각을 남기기 전(2026-11-18)에 입학한 기록은 {}다.
  journeys: {},
  // 지금 보고 있는 학과와, 홈에 보여 주던(지금 체험 중인) 학과.
  current: null,
  studying: null,
  // 과목 성적: { "학과id|과목": { grade, percent, attempts } }. 재수강하면 가장 좋은 성적을 남긴다.
  records: {},
  // 수업 중 마지막으로 끝낸 체험: { "학과id|과목": { game, summary, score } }. 완료하면 지운다.
  plays: {},
  // 과목마다 남긴 한 줄 기록과 쓰던 기록.
  notes: {},
  drafts: {},
  // 서버에서 받은 학과 데이터. 저장해 두었다가 서버에 닿지 않아도 진행 중인 체험을 이어간다.
  catalog: [],
  // 모은 크레딧(모든 학과 공용).
  credits: 0,
  // 과목마다 마지막으로 크레딧을 받은 시각(ms): { "학과id|과목": 숫자 }. 7일 규칙에 쓰고, 처음부터 다시 시작해도 지우지 않는다.
  creditedAt: {},
  // 마이페이지 프로필의 이름. 정하지 않았으면 "".
  nickname: "",
  // null이면 현재 학년에 맞는 기본 캐릭터를 표시한다.
  profilePhoto: null,
  onboarded: false,
  // 캠퍼스에 도착하는 인트로를 봤는지.
  introSeen: false,
  // 시작하기 다음에 고른 캠퍼스(campus.js의 CAMPUSES id). 열린 캠퍼스만 고를 수 있다.
  campus: null,
  // 이 기록에 적용된 이수 조건 버전(labs/index.js의 CONDITIONS). 새로 시작하면 지금 버전이다.
  conditions: CONDITIONS,
  // 다음 학년이 이미 열린 뒤에 체험이 생긴 필수과목: { "학과id|과목": true }. 다음 학년이 열리는 조건에서 뺀다(다시 잠그지 않는다).
  exempt: {},
};

const text = (value, limit = 200) => (typeof value === "string" && value.trim() && value.length <= limit ? value : null);
const subjectList = (value) => (Array.isArray(value) ? [...new Set(value.filter((s) => text(s)))] : []);
export const courseKey = (id, subject) => `${id}|${subject}`;
// 실제로 있는 날짜의 "YYYY-MM-DD"만 그대로 돌려준다. 아니면 null.
const isoDate = (value) => {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value ? value : null;
};

/** 학과 출처의 교육과정 연도·확인일 한 줄("2026년 교육과정 · 2026-11-03 확인"). 둘 다 없으면 "". */
export const sourceNote = (source) =>
  [source?.year ? `${source.year}년 교육과정` : "", source?.checkedAt ? `${source.checkedAt} 확인` : ""].filter(Boolean).join(" · ");

/** 마이페이지 "자료 출처"의 학과 줄. 학과 상세와 같은 sourceNote를 쓴다("컴퓨터공학과 2026년 교육과정 · 2026-11-03 확인"). */
export const sourceLabel = (name, source) => {
  if (source?.year) return `${name} ${sourceNote(source)}`;
  const note = sourceNote(source);
  return `${name} 교육과정${note ? ` · ${note}` : ""}`;
};

/** 서버의 학과 데이터를 화면에서 쓰는 학과로 만든다. 형식이 틀리면 null. */
export function createDepartment(raw) {
  if (!raw || typeof raw !== "object") return null;
  const id = text(raw.id, 60);
  const school = text(raw.school, 60);
  const name = text(raw.name, 60);
  const group = GROUPS.some((item) => item.id === raw.group) ? raw.group : null;
  if (!id || !school || !name || !group || id.includes("|")) return null;
  const years = Object.fromEntries(YEARS.map((year) => [year, subjectList(raw.years?.[year])]));
  const finalSubject = text(raw.final) && years[4].includes(raw.final) ? raw.final : null;
  const groupFinal = groupExperience(group, "final");
  if (YEARS.some((year) => !years[year].length) || !finalSubject || !groupFinal) return null;
  const all = new Set(YEARS.flatMap((year) => years[year]));
  // 과목 → 이수구분. 편성표에 없는 과목은 버리고, 적히지 않은 과목은 전공선택이다.
  const kinds = {};
  for (const kind of REQUIRED_KINDS) for (const subject of subjectList(raw.kinds?.[kind])) if (all.has(subject) && !kinds[subject]) kinds[subject] = kind;
  const practice = groupExperience(group, "practice");
  const practiceSubject = practice && all.has(raw.practice) ? raw.practice : null;
  const url = text(raw.source?.url, 500);
  return {
    id,
    school,
    name,
    officialName: text(raw.official_name) || name,
    // 소속 단과대학. 공식 이름("소프트웨어융합대학 컴퓨터공학부 컴퓨터공학과")의 첫 마디가 "…대학"일 때만 쓴다.
    college: (text(raw.official_name) || "").split(" ").find((word, i) => i === 0 && word.endsWith("대학")) || "",
    category: text(raw.category, 20) || "",
    // 학과가 있는 국제캠퍼스 건물(campus.js의 건물 이름).
    building: text(raw.building, 60) || "",
    studyGroup: group,
    duration: text(raw.duration, 20) || "4년",
    intro: text(raw.intro, 300) || "",
    tags: subjectList(raw.tags).slice(0, 3),
    source: {
      title: text(raw.source?.title) || "",
      url: url && /^https:\/\//.test(url) ? url : "",
      year: Number.isInteger(raw.source?.curriculum_year) ? raw.source.curriculum_year : null,
      // 출처 문서를 확인한 날. 없거나 형식이 틀리면 null(학과는 그대로 연다).
      checkedAt: isoDate(raw.source?.checked_at),
    },
    // 공식 편성표의 학년별 과목.
    years,
    kinds,
    lessonGames: cleanLessonGames(raw.games),
    practice,
    practiceSubject,
    final: asFinal(groupFinal),
    finalSubject,
  };
}

// 과목의 이수구분: 전공기초·전공필수·전공선택.
export const kindOf = (d, subject) => d.kinds[subject] || ELECTIVE;
export const isRequired = (d, subject) => !!d.kinds[subject];
// 과목이 편성된 학년(처음 나오는 학년). 편성표에 없으면 null.
export const yearOf = (d, subject) => YEARS.find((year) => d.years[year].includes(subject)) ?? null;
// 과목의 체험: 졸업 과제 과목이면 final, 실습 과목이면 학과군 실습(group:학과군), 진짜 수업 체험(labs)이 있으면 lab:<id>,
// 연습 문제가 있으면 그 유형, 없으면 null(구현 예정). 체험이 있는 과목의 연습 문제는 배우기 단계의 연습(성적 없음)으로 쓴다.
export const gameOf = (d, subject) => {
  if (subject === d.finalSubject) return "final";
  if (subject === d.practiceSubject) return `group:${d.studyGroup}`;
  const lab = labOf(d.id, subject);
  return lab ? `lab:${lab.id}` : gameFor(subject, d.lessonGames);
};
// 과목의 진짜 수업 체험 데이터. 없으면 null.
export const labFor = (d, subject) => (subject === d.finalSubject || subject === d.practiceSubject ? null : labOf(d.id, subject));
// 체험이 아직 없는(구현 예정) 과목인지.
export const isPlanned = (d, subject) => !gameOf(d, subject);

// 저장된 학과 데이터로 만든 학과 목록.
export const departmentsOf = (state) => (state.catalog || []).map(createDepartment).filter(Boolean);
const findDepartment = (state, id) => departmentsOf(state).find((d) => d.id === id) || null;
export const recordOf = (state, id, subject) => state.records?.[courseKey(id, subject)] || null;
/** 과목을 이수했는지: B- 이상 또는 P를 받았다. */
export const isPassed = (state, id, subject) => {
  const record = recordOf(state, id, subject);
  return !!record && passes(record.grade);
};

/**
 * 학과의 진행 상황. 학년마다 과목 상태와 열렸는지, 다음 학년까지 남은 필수과목(체험이 있는 것만)을 계산한다.
 * 1학년은 늘 열려 있고, 앞 학년이 열려 있고 그 학년의 남은 필수과목이 없으면 다음 학년이 열린다.
 * 졸업: 4학년이 열렸고 4학년 남은 필수과목이 없으며 졸업 과제를 이수했을 때.
 */
export function progressOf(state, d, { ignore } = {}) {
  const enrolled = !!state.journeys?.[d.id];
  const years = [];
  for (const year of YEARS) {
    const courses = d.years[year].map((subject) => {
      // ignore: 계산에서 체험이 없던 것으로 볼 과목(이전 이수 조건으로 계산할 때, normalize).
      const planned = isPlanned(d, subject) || !!ignore?.has(subject);
      // 체험이 빠져 구현 예정이 된 과목(예: 2026-11-12에 뺀 웹/파이선·자료구조)의 지난 성적은 저장해 두되 보여 주지 않는다.
      const record = isPlanned(d, subject) ? null : recordOf(state, d.id, subject);
      const passed = !!record && passes(record.grade);
      const exempt = !planned && !!state.exempt?.[courseKey(d.id, subject)];
      return {
        subject,
        year,
        kind: kindOf(d, subject),
        required: isRequired(d, subject),
        planned,
        final: subject === d.finalSubject,
        record,
        passed,
        // 다음 학년이 열린 뒤에 생긴 체험이라 조건에서 빠진 과목. 이수하기 전까지 "새 체험이 추가됐어요"로 알린다.
        exempt,
        added: exempt && !passed,
      };
    });
    const left = courses.filter((course) => course.required && !course.planned && !course.passed && !course.exempt);
    const open = year === 1 || (years[year - 2].open && years[year - 2].left.length === 0);
    years.push({ year, open, courses, left });
  }
  const openYear = Math.max(...years.filter((item) => item.open).map((item) => item.year));
  const finalRecord = recordOf(state, d.id, d.finalSubject);
  const graduated = enrolled && years[3].open && years[3].left.length === 0 && !!finalRecord && isPassed(state, d.id, d.finalSubject);
  const taken = years.flatMap((item) => item.courses).filter((course) => course.record);
  // 졸업까지 해야 할 것: 체험이 있는 필수과목과 졸업 과제. 그중 이수한 비율.
  const goals = years.flatMap((item) => item.courses).filter((course) => (course.required && !course.planned && !course.exempt) || course.final);
  const done = goals.filter((course) => course.passed).length;
  return {
    enrolled,
    years,
    openYear,
    graduated,
    taken,
    passedCount: taken.filter((course) => course.passed).length,
    percent: goals.length ? Math.round((done / goals.length) * 100) : 0,
  };
}

/** 학과에 입학한다(입학한 시각을 남긴다). 이미 입학한 학과면 입학 시각을 덮어쓰지 않고 상태를 그대로 돌려준다. */
export function enroll(state, id, now = Date.now()) {
  if (state.journeys?.[id]) return state;
  return { ...state, journeys: { ...state.journeys, [id]: { enrolledAt: now } } };
}

/**
 * 학과를 그만둔다(입학 취소). 그 학과의 입학 기록과 성적·체험 결과·한 줄 기록·쓰던 기록·조건 예외("학과id|과목" 키)를 지운다.
 * 크레딧과 크레딧을 받은 시각(creditedAt)은 남긴다. 그래서 다시 입학해 7일 안에 같은 과목을 이수하면 크레딧을 다시 받지 않는다.
 * 체험 중인(또는 보고 있는) 학과였으면 남은 학과 중 가장 최근에 입학한 학과로 바꾸고, 남은 학과가 없으면 null이다.
 * 입학하지 않은 학과면 상태를 그대로 돌려준다.
 */
export function leaveDepartment(state, id) {
  if (typeof id !== "string" || !Object.hasOwn(state.journeys || {}, id)) return state;
  // "학과id|"로 시작하는 키만 지운다. 구분자까지 비교하므로 "khu-cse"를 지워도 "khu-cse2|…"는 남는다.
  const prefix = courseKey(id, "");
  const without = (map) => Object.fromEntries(Object.entries(map || {}).filter(([key]) => !key.startsWith(prefix)));
  const { [id]: left, ...journeys } = state.journeys;
  const latest = Object.keys(journeys).at(-1) ?? null;
  return {
    ...state,
    journeys,
    records: without(state.records),
    plays: without(state.plays),
    notes: without(state.notes),
    drafts: without(state.drafts),
    exempt: without(state.exempt),
    studying: state.studying === id ? latest : state.studying,
    current: state.current === id ? latest : state.current,
  };
}

/**
 * 수업을 마치고 성적을 받는다. 입학한 학과의 열린 학년 과목이고, 그 과목의 체험을 끝까지 해본 결과(plays)가 있어야 한다.
 * 성적은 체험 결과의 정답률로 매기고(점수가 없는 작품 체험은 P), 다시 들으면 더 좋은 성적을 남기고 들은 횟수를 늘린다.
 * 한 줄 기록은 적었으면 남기고(없어도 마칠 수 있다), 쓰던 기록과 체험 결과는 지운다.
 */
export function completeCourse(state, id, subject, note = "", now = Date.now()) {
  const d = findDepartment(state, id);
  if (!d || !state.journeys?.[id]) return state;
  const year = yearOf(d, subject);
  const game = gameOf(d, subject);
  if (!year || !game || !progressOf(state, d).years[year - 1].open) return state;
  const key = courseKey(id, subject);
  const play = state.plays?.[key];
  const result = play?.game === game ? gradeOf(play.score) : null;
  if (!result) return state;
  const text = String(note).trim();
  const old = state.records?.[key];
  // 이번 성적이 더 좋거나(같은 등급이면 정답률이 더 높으면) 이번 것을 남긴다.
  const improved =
    !old || (better(old.grade, result.grade) === result.grade && (old.grade !== result.grade || (result.percent ?? -1) > (old.percent ?? -1)));
  const grade = improved ? result.grade : old.grade;
  const percent = improved ? result.percent : old.percent;
  const { [key]: finishedPlay, ...plays } = state.plays;
  const { [key]: finishedDraft, ...drafts } = state.drafts || {};
  const credited = passes(result.grade) && creditWaitDays(state, id, subject, now) === 0;
  return {
    ...state,
    plays,
    drafts,
    credits: (state.credits || 0) + (credited ? CREDIT_PER_PASS : 0),
    creditedAt: credited ? { ...state.creditedAt, [key]: now } : state.creditedAt || {},
    notes: text ? { ...state.notes, [key]: text.slice(0, 3000) } : state.notes,
    records: { ...state.records, [key]: { grade, percent, attempts: (old?.attempts || 0) + 1, last: result.grade } },
  };
}

/**
 * 다음 학년(4학년이면 졸업)까지의 진행: 지금 열린 마지막 학년의 필수과목(체험이 있는 것, 4학년은 졸업 과제 포함) 중 이수한 수.
 * target은 열릴 학년(4학년이면 null = 졸업).
 */
export function nextStepOf(progress) {
  const year = progress.openYear;
  const goals = progress.years[year - 1].courses.filter((course) => (course.required && !course.planned && !course.exempt) || (year === 4 && course.final));
  const done = goals.filter((course) => course.passed).length;
  return {
    target: year < 4 ? year + 1 : null,
    done,
    total: goals.length,
    percent: progress.graduated || !goals.length ? 100 : Math.round((done / goals.length) * 100),
  };
}

/**
 * 바로 넘어간 학년: 열려 있지만 체험이 있는 필수과목이 하나도 없어, 들은 것 없이 다음 학년이 함께 열린 학년(1~3학년).
 * progressOf의 해금 규칙(남은 필수과목이 없으면 다음 학년이 열림)을 그대로 읽기만 한다. 4학년은 다음 학년이 없어 넣지 않는다.
 * 다음 학년이 열린 뒤 체험이 생겨 조건에서 빠진 과목(exempt)이 있는 학년은 체험이 있는 학년이므로 넣지 않는다("새 체험"으로 알린다).
 */
export const skippedYears = (progress) =>
  progress.years.filter((item) => item.year < 4 && item.open && !item.courses.some((course) => course.required && !course.planned)).map((item) => item.year);

/**
 * 체험 입학 완료 화면(Welcome)의 학년 안내(#40). 해금 규칙은 progressOf·skippedYears·nextStepOf를 읽기만 한다.
 * 필수 수는 학과 홈("남은 필수 N개")과 같은 nextStepOf로 센다: 체험이 있는 필수과목만(4학년은 졸업 과제 포함, #107).
 * 바로 넘어간 학년이 있으면 그 사실을 한 줄 더 알린다.
 */
export function welcomeGuide(d, progress) {
  const skipped = skippedYears(progress);
  const year = progress.openYear;
  const courses = progress.years[year - 1].courses;
  const requiredLabs = courses.filter((course) => course.required && !course.planned && !course.exempt && !course.final).length;
  const title = `${year}학년 과목 ${courses.length}개 · 필수 ${nextStepOf(progress).total}개`;
  const rule = "체험이 있는 필수과목을 B- 이상으로 이수하면 다음 학년이 열려요.";
  const body =
    year < 4
      ? skipped.length
        ? rule
        : `${rule}\n4학년에는 졸업 과제에 도전해요.`
      : requiredLabs
        ? "체험이 있는 필수과목과 졸업 과제를 이수하면 졸업해요."
        : "졸업 과제를 이수하면 졸업해요.";
  return { skipped: skipped.length ? `체험할 필수과목이 없어 ${skipped.join("·")}학년은 바로 넘어갔어요.` : null, title, body };
}

// 수업 중 체험을 끝냈을 때 결과를 남긴다(완료 전까지는 마지막 결과만 둔다).
export function savePlay(state, id, subject, game, summary, score) {
  const clean = cleanScore(score);
  if (!clean || (!isGame(game) && game !== "final")) return state;
  return { ...state, plays: { ...state.plays, [courseKey(id, subject)]: { game, summary: String(summary || "").slice(0, 200), score: clean } } };
}
// 학과 상세의 학년별 과목: [{ year, open: [체험할 수 있는 과목], others: [체험 구현 예정인 과목] }].
export function yearSubjects(d) {
  return YEARS.map((year) => {
    const subjects = d.years[year];
    const open = subjects.filter((subject) => !isPlanned(d, subject));
    return { year, open, others: subjects.filter((subject) => !open.includes(subject)) };
  });
}

/* 저장 ----------------------------------------------------------------- */

// 크레딧을 받은 시각 기록. 학과 데이터가 아직 없거나 과목이 빠져도 7일 규칙이 풀리지 않게 과목 이름은 검사하지 않는다.
function cleanCreditedAt(value) {
  if (!value || typeof value !== "object") return {};
  return Object.fromEntries(
    Object.entries(value).filter(([key, at]) => typeof key === "string" && key.indexOf("|") > 0 && Number.isFinite(at) && at > 0),
  );
}

// Date가 나타낼 수 있는 가장 늦은 시각(ms). 이보다 크면 날짜로 읽히지 않는다.
const MAX_TIME = 8.64e15;
// 입학 기록 하나. 입학 시각은 날짜로 읽히는 값일 때만 남기고, 없거나 잘못되면 입학 기록만 남긴다(입학 시각을 남기기 전의 기록 {}).
function cleanJourney(item) {
  const at = item?.enrolledAt;
  return Number.isFinite(at) && at > 0 && at <= MAX_TIME ? { enrolledAt: at } : {};
}

/** 저장된 값(또는 새 학과 데이터를 넣은 상태)을 지금 형식에 맞게 정리한다. 맞지 않는 기록은 버린다. */
export function normalize(value) {
  if (!value || typeof value !== "object") return structuredClone(initialState);
  const catalog = Array.isArray(value.catalog) ? value.catalog.filter((raw) => createDepartment(raw)) : [];
  const built = new Map(catalog.map((raw) => [raw.id, createDepartment(raw)]));
  // "학과id|과목" 키가 지금 학과 데이터의 과목인지.
  const courseOf = (key) => {
    if (typeof key !== "string") return null;
    const at = key.indexOf("|");
    const d = at > 0 ? built.get(key.slice(0, at)) : null;
    const subject = d && key.slice(at + 1);
    return d && yearOf(d, subject) ? { d, subject } : null;
  };
  const pick = (source, keep) =>
    Object.fromEntries(Object.entries(source && typeof source === "object" ? source : {}).flatMap(([key, item]) => {
      const course = courseOf(key);
      const kept = course ? keep(item, course) : null;
      return kept ? [[key, kept]] : [];
    }));
  const journeys = Object.fromEntries(Object.keys(value.journeys || {}).filter((id) => built.has(id)).map((id) => [id, cleanJourney(value.journeys[id])]));
  const records = pick(value.records, (item, { d }) =>
      journeys[d.id] && isGrade(item?.grade)
        ? {
            grade: item.grade,
            percent: item.grade === PASS || !Number.isInteger(item.percent) ? null : Math.min(100, Math.max(0, item.percent)),
            attempts: Math.max(1, Math.floor(Number(item.attempts) || 1)),
            last: isGrade(item.last) ? item.last : item.grade,
          }
        : null,
  );
  const exempt = pick(value.exempt, (item, { d, subject }) => (item === true && journeys[d.id] && !isPlanned(d, subject) ? true : null));
  // 저장된 기록의 이수 조건 버전. 버전이 없는 기록은 이수 조건이 생기기 전(0)이다.
  const conditions = Number.isInteger(value.conditions) && value.conditions >= 0 ? Math.min(value.conditions, CONDITIONS) : 0;
  if (conditions < CONDITIONS)
    for (const id of Object.keys(journeys)) Object.assign(exempt, grandfather({ journeys, records, exempt }, built.get(id), conditions));
  return {
    ...structuredClone(initialState),
    catalog,
    journeys,
    records,
    conditions: CONDITIONS,
    exempt,
    plays: pick(value.plays, (item, { d, subject }) =>
      item?.game === gameOf(d, subject) && cleanScore(item.score) ? { game: item.game, summary: String(item.summary || "").slice(0, 200), score: cleanScore(item.score) } : null,
    ),
    notes: pick(value.notes, (item) => (typeof item === "string" && item.trim() ? item.slice(0, 3000) : null)),
    drafts: pick(value.drafts, (item) => (typeof item === "string" ? item.slice(0, 3000) : null)),
    credits: Number.isInteger(value.credits) && value.credits > 0 ? value.credits : 0,
    creditedAt: cleanCreditedAt(value.creditedAt),
    nickname: cleanNickname(value.nickname),
    profilePhoto: cleanProfilePhoto(value.profilePhoto),
    introSeen: !!value.introSeen,
    campus: isOpenCampus(value.campus) ? value.campus : null,
    current: built.has(value.current) ? value.current : null,
    studying: Object.hasOwn(journeys, value.studying) ? value.studying : null,
    onboarded: !!value.onboarded,
  };
}

/**
 * 이수 조건 버전 from 이후에 체험이 생긴(진짜 수업 체험, 다시 공개한 이론 퀴즈 — labs/index.js의 addedSince) 필수과목 가운데, 그 체험이 없던 조건으로 계산했을 때 이미 다음 학년이 열려 있던
 * (4학년 과목은 이미 졸업한) 과목을 예외로 돌려준다: { "학과id|과목": true }. 아직 다음 학년이 열리지 않은 사용자는 새 조건을 따른다.
 */
export function grandfather(state, d, from) {
  if (!d || !state.journeys?.[d.id]) return {};
  const added = addedSince(d.id, from).filter((subject) => !isPlanned(d, subject) && isRequired(d, subject));
  if (!added.length) return {};
  const before = progressOf(state, d, { ignore: new Set(added) });
  return Object.fromEntries(
    added
      .filter((subject) => {
        const year = yearOf(d, subject);
        return year < 4 ? before.years[year].open : before.graduated;
      })
      .map((subject) => [courseKey(d.id, subject), true]),
  );
}

// 저장된 기록을 읽는다. 이전 형식(학기제) 기록은 쓸 수 없어 지우되, 시작 화면을 지나왔는지는 이어 받는다.
export function loadState(storage) {
  try {
    const saved = storage.getItem(STORAGE_KEY);
    if (saved) return normalize(JSON.parse(saved));
    let onboarded = false;
    for (const key of OLD_STORAGE_KEYS) {
      const old = storage.getItem(key);
      if (old) onboarded = onboarded || !!JSON.parse(old)?.onboarded;
      storage.removeItem(key);
    }
    return { ...structuredClone(initialState), onboarded };
  } catch {
    return structuredClone(initialState);
  }
}

// 서버에서 새로 받은 학과 데이터로 바꾼다. 형식이 맞지 않는 학과는 빼고, 바뀐 편성에 맞지 않는 기록은 정리한다.
// 받은 데이터에 쓸 수 있는 학과가 하나도 없으면 저장해 둔 데이터를 그대로 쓴다.
export function refreshCatalog(state, raws) {
  if (!Array.isArray(raws) || !raws.some((raw) => createDepartment(raw))) return state;
  return normalize({ ...state, catalog: raws });
}
