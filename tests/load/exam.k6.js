// Skillsense exam load test: 200 tablets sit one exam at the same time (plan section 4, wave 3 chunk W3-4).
// Each virtual user is one tablet: sign in by employee number + the session's QR join token, start the attempt,
// save every answer (Idempotency-Key per save, one replay to prove replays are safe), resume once (Wi-Fi drop),
// then submit. API: docs/api/openapi.yaml (employeeLogin, startAttempt, saveAnswer, getAttempt, submitAttempt).
//
// Run (k6 v2.4.0, from a load machine in the same network, NOT on the 1.5 GB dev EC2 itself):
//   k6 run -e BASE_URL=https://skillsense.example.internal -e PLANT_ID=<uuid> -e SESSION_ID=<uuid> \
//          -e STAFF_LOGIN=<trainer login> -e STAFF_PASSWORD=<from a secret store> \
//          -e EMP_FILE=./employees.json tests/load/exam.k6.js
// Needs: an open exam session with 200 trainee members (seed: "load" set), their employee numbers in EMP_FILE
// (JSON array of strings), and a staff user who may read the session's join code. Nothing secret lives here.
import http from "k6/http";
import { check, group, sleep, fail } from "k6";
import { SharedArray } from "k6/data";
import { Counter, Trend } from "k6/metrics";

const BASE = (__ENV.BASE_URL || "http://127.0.0.1:8000").replace(/\/$/, "");
const API = `${BASE}/api/v1`;
const PLANT = __ENV.PLANT_ID || "";
const SESSION = __ENV.SESSION_ID || "";
const TABLETS = Number(__ENV.TABLETS || 200);
const THINK_MIN = Number(__ENV.THINK_MIN || 1); // seconds a trainee spends on a question
const THINK_MAX = Number(__ENV.THINK_MAX || 4);

// Employee numbers: a JSON file (preferred) or a generated range LOAD-0001..LOAD-0200 matching the load seed.
const EMPLOYEES = new SharedArray("employees", () => {
  if (__ENV.EMP_FILE) return JSON.parse(open(__ENV.EMP_FILE));
  const prefix = __ENV.EMP_PREFIX || "LOAD-";
  return Array.from({ length: TABLETS }, (_, i) => `${prefix}${String(i + 1).padStart(4, "0")}`);
});

const submitted = new Counter("exam_attempts_submitted");
const saveLatency = new Trend("exam_answer_save_ms", true);

export const options = {
  scenarios: {
    exam: {
      // Every tablet starts together, as when the trainer opens the test: the worst case for the server.
      executor: "per-vu-iterations",
      vus: TABLETS,
      iterations: 1,
      maxDuration: __ENV.MAX_DURATION || "30m",
      gracefulStop: "1m",
    },
  },
  thresholds: {
    http_req_duration: ["p(95)<500"],
    http_req_failed: ["rate<0.01"],
    checks: ["rate>0.99"],
    "http_req_duration{name:saveAnswer}": ["p(95)<500"],
    "http_req_duration{name:submitAttempt}": ["p(95)<500"],
    exam_attempts_submitted: [`count>=${Math.floor(TABLETS * 0.99)}`],
  },
  // Exam paths only: never let a slow login count as "fast" by timing out early.
  setupTimeout: "2m",
  summaryTrendStats: ["avg", "min", "med", "p(90)", "p(95)", "p(99)", "max"],
};

const uuid = () =>
  globalThis.crypto && globalThis.crypto.randomUUID
    ? globalThis.crypto.randomUUID()
    : "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (ch) => {
        const r = (Math.random() * 16) | 0;
        return (ch === "x" ? r : (r & 0x3) | 0x8).toString(16);
      });

const json = (token, extra = {}) => ({
  headers: Object.assign({ "Content-Type": "application/json", Accept: "application/json" }, token ? { Authorization: `Bearer ${token}` } : {}, extra),
});
const think = () => sleep(THINK_MIN + Math.random() * Math.max(0, THINK_MAX - THINK_MIN));

// A plausible answer for any question type. Right or wrong does not matter for load; the server scores it.
const answerFor = (q, seq) => {
  const body = { client_seq: seq, client_time: new Date().toISOString() };
  if (q.type === "okng") body.okng = Math.random() < 0.8 ? "OK" : "NG";
  else if (q.type === "subjective" || q.type === "text") body.text = "Answer as taught in class.";
  else body.choice = [Math.floor(Math.random() * Math.max(1, (q.options || []).length))];
  return body;
};

export function setup() {
  if (!PLANT || !SESSION) fail("Set PLANT_ID and SESSION_ID (an open exam session).");
  if (!__ENV.STAFF_LOGIN || !__ENV.STAFF_PASSWORD) fail("Set STAFF_LOGIN and STAFF_PASSWORD (a trainer who may read the join code).");
  if (EMPLOYEES.length < TABLETS) fail(`Need ${TABLETS} employee numbers, got ${EMPLOYEES.length}.`);
  const login = http.post(`${API}/auth/login`, JSON.stringify({ login: __ENV.STAFF_LOGIN, password: __ENV.STAFF_PASSWORD }), Object.assign(json(), { tags: { name: "login" } }));
  if (login.status !== 200) fail(`Staff login failed: ${login.status}`);
  const staff = login.json("access_token");
  const code = http.get(`${API}/plants/${PLANT}/exam-sessions/${SESSION}/join-code`, Object.assign(json(staff), { tags: { name: "getJoinCode" } }));
  if (code.status !== 200) fail(`Join code failed: ${code.status}`);
  return { qrToken: code.json("qr_token") };
}

export default function (data) {
  const empNo = EMPLOYEES[(__VU - 1) % EMPLOYEES.length];
  let token;
  let attempt;

  group("login", () => {
    const r = http.post(`${API}/auth/employee-login`, JSON.stringify({ plant_id: PLANT, emp_no: empNo, qr_token: data.qrToken }), Object.assign(json(), { tags: { name: "employeeLogin" } }));
    check(r, { "login 200": (x) => x.status === 200, "login gives a token": (x) => x.status === 200 && !!x.json("access_token") });
    if (r.status === 200) token = r.json("access_token");
  });
  if (!token) return;

  group("start exam", () => {
    const r = http.post(`${API}/plants/${PLANT}/exam-sessions/${SESSION}/attempts`, JSON.stringify({}), Object.assign(json(token), { tags: { name: "startAttempt" } }));
    check(r, {
      "start 201 or 200 (resume)": (x) => x.status === 201 || x.status === 200,
      "attempt is answering": (x) => (x.status === 201 || x.status === 200) && x.json("status") === "answering",
      "questions carry no answer key": (x) => (x.status === 201 || x.status === 200) && (x.json("questions") || []).every((q) => q.correct === undefined && q.answer === undefined),
    });
    if (r.status === 201 || r.status === 200) attempt = r.json();
  });
  if (!attempt) return;

  const base = `${API}/plants/${PLANT}/exam-sessions/${SESSION}/attempts/${attempt.id}`;
  const questions = attempt.questions || [];
  const resumeAt = Math.floor(questions.length / 2);

  group("save answers", () => {
    questions.forEach((q, i) => {
      think();
      const key = uuid();
      const body = JSON.stringify(answerFor(q, i + 1));
      const url = `${base}/answers/${encodeURIComponent(q.question_key)}`;
      const r = http.put(url, body, Object.assign(json(token, { "Idempotency-Key": key }), { tags: { name: "saveAnswer" } }));
      saveLatency.add(r.timings.duration);
      check(r, { "save 200": (x) => x.status === 200 });
      if (i === 0) {
        // Same key, same body: the first response comes back, marked as a replay.
        const again = http.put(url, body, Object.assign(json(token, { "Idempotency-Key": key }), { tags: { name: "saveAnswerReplay" } }));
        check(again, { "replay 200": (x) => x.status === 200, "replay is marked": (x) => String(x.headers["Idempotent-Replayed"]).toLowerCase() === "true" });
      }
      if (i === resumeAt) {
        // Wi-Fi drop: the tablet reloads the attempt and sees its saved answers and the server clock.
        const g = http.get(base, Object.assign(json(token), { tags: { name: "getAttempt" } }));
        check(g, { "resume 200": (x) => x.status === 200, "resume keeps answers": (x) => x.status === 200 && (x.json("answers") || []).length >= i + 1 });
      }
    });
  });

  group("submit", () => {
    think();
    const r = http.post(`${base}/submit`, JSON.stringify({ reason: "user" }), Object.assign(json(token, { "Idempotency-Key": uuid() }), { tags: { name: "submitAttempt" } }));
    const ok = check(r, { "submit 200": (x) => x.status === 200, "submitted": (x) => x.status === 200 && x.json("status") === "submitted" });
    if (ok) submitted.add(1);
  });
}
