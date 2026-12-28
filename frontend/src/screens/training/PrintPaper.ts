import { qText, sectionsOf, type Question } from "@/store/content";
import { batchPaper, batchQuestions, currentTest, preTestQuestions, testLabel, testTopicsOf, type Batch } from "@/store/evaluation";
import type { Training } from "@/store/trainings";

/** The questions of the paper handed out (or shown) for the current test, or for the pre-test (objective questions of
    the whole paper). Everyone gets the same set. The answer key uses the same set, so its numbers match the paper. */
export const paperQuestions = (b: Batch, pre = false): Question[] => {
  const { paper } = batchPaper(b);
  return pre ? preTestQuestions(paper, `${b.id}|paper`) : batchQuestions(paper, testTopicsOf(b), `${b.id}|paper|${b.taken?.length ?? 0}`);
};

/** The current test (or the pre-test) as a paper (24 Dec): to print and hand out, or to show on the screen. Questions
    in sections (one per sub-topic, as in the app), boxes for the choices, lines for written answers, marks per question.
    `key`: the answer key for the evaluator, after the test: the same questions with the right choices and the correct
    written answers, to mark the papers. The evaluator then types each trainee's marks or uploads them from Excel. */
export function openTestPaper(b: Batch, t: Training, mode: "print" | "screen" | "key", pre = false, limitMin: number | undefined = b.limit?.min) {
  const qs = paperQuestions(b, pre);
  const cur = currentTest(b);
  return openPaperWindow({ title: t.name, name: pre ? "Pre-test" : testLabel(b), topics: !pre && cur?.topics.length ? cur.topics.join(", ") : "", who: b.name, qs, order: t.subtopics.map((s) => s.title), mode, limitMin });
}

/** Any paper (training or assessment test) in a new window: to print, to show on the screen, or as the answer key. */
export type PaperSpec = { title: string; name: string; topics: string; who: string; qs: Question[]; order: string[]; mode: "print" | "screen" | "key"; limitMin?: number };
export function openPaperWindow(p: PaperSpec) {
  const { qs, mode, limitMin } = p;
  const sections = sectionsOf(qs, p.order, false);
  const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
  const total = qs.reduce((a, q) => a + q.marks, 0);
  const key = mode === "key";
  const name = p.name;
  let n = 0;
  const body = sections.map((s, si) => `
    <section><h2>Section ${si + 1} · ${esc(s.title)}</h2>
    ${s.questions.map((q) => {
      n++;
      const choice = q.type === "single" || q.type === "multi";
      const opts = choice ? `<ol class="opts">${q.options.filter(Boolean).map((o, k) => { const ok = key && q.correct.includes(k); return `<li class="${ok ? "right" : key ? "dim" : ""}"><span class="box">${ok ? "✓" : ""}</span>${String.fromCharCode(65 + k)}. ${esc(o)}</li>`; }).join("")}</ol>`
        : q.type === "okng" ? (key ? `<div class="ans">Right answer: <b>${q.okng}</b></div>` : `<div class="opts row"><span><span class="box"></span>OK</span><span><span class="box"></span>NG</span></div>`)
        : key ? `<div class="ans">${q.key?.trim() ? `<b>Correct answer:</b> ${esc(q.key)}` : `<i>No correct answer in the paper: use your judgement.</i>`}</div>`
        : `<div class="lines">${"<div></div>".repeat(4)}</div>`;
      return `<div class="q"><div class="qh"><b>${n}.</b> ${esc(qText(q))}<span class="m">${q.marks} marks</span></div>${q.type === "multi" && !key ? `<div class="hint">Tick all that are right</div>` : ""}${opts}</div>`;
    }).join("")}
    </section>`).join("");
  const big = mode === "screen";
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>${esc(p.title)} · ${esc(name)}${key ? " · answer key" : ""}</title><style>
    body{font-family:"Segoe UI",Arial,sans-serif;color:#111;margin:${big ? "40px 60px" : "24px 36px"};font-size:${big ? "26px" : "14px"};line-height:1.45}
    h1{font-size:1.6em;margin:0 0 4px} .meta{color:#555;margin-bottom:14px}
    .who{display:${big || key ? "none" : "grid"};grid-template-columns:1fr 1fr 1fr;gap:16px;margin:10px 0 18px}
    .who div{border-bottom:1.5px solid #333;padding-bottom:4px;color:#555}
    h2{font-size:1.2em;margin:22px 0 8px;padding:6px 10px;background:#eef1fb;border-radius:8px;color:#171c8f}
    .q{break-inside:avoid;margin:0 0 14px} .qh{display:flex;gap:8px} .qh .m{margin-left:auto;color:#555;white-space:nowrap;font-size:.85em}
    .opts{list-style:none;padding:0;margin:6px 0 0 24px;display:grid;grid-template-columns:1fr 1fr;gap:4px 24px} .opts.row{display:flex;gap:40px}
    .box{display:inline-grid;place-items:center;width:.9em;height:.9em;border:1.5px solid #333;border-radius:3px;margin-right:8px;vertical-align:-2px;font-size:.9em;line-height:1}
    .right{color:#0f7a37;font-weight:700} .right .box{border-color:#0f7a37;background:#e1f6e8} .dim{color:#777}
    .ans{margin:6px 0 0 24px;padding:8px 12px;border-radius:8px;background:#e1f6e8;color:#0f5a2a}
    .lines div{border-bottom:1px solid #999;height:1.6em;margin-left:24px} .hint{color:#666;font-size:.85em;margin-left:24px}
    .bar{display:flex;gap:10px;margin-bottom:14px} .bar button{font:inherit;padding:6px 16px;border-radius:999px;border:0;background:#171c8f;color:#fff;cursor:pointer}
    @media print{body{margin:12mm 14mm} .bar{display:none} h2,.right .box,.ans{-webkit-print-color-adjust:exact;print-color-adjust:exact}}
  </style></head><body>
    ${key ? `<div class="bar"><button onclick="print()">Print the answer key</button></div>` : ""}
    <h1>${esc(p.title)}${key ? " · Answer key" : ""}</h1>
    <div class="meta">${esc(name)}${p.topics ? ` · ${esc(p.topics)}` : ""} · ${esc(p.who)} · ${new Date().toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" })} · ${qs.length} questions · ${total} marks${limitMin ? ` · Time: ${limitMin} minutes` : ""}${key ? " · for the evaluator only" : ""}</div>
    <div class="who"><div>Name</div><div>Employee ID</div><div>Signature</div></div>
    ${body || "<p>No questions: tick the topics taught first.</p>"}
    ${mode === "print" ? "<script>window.onload=()=>setTimeout(()=>window.print(),200)</script>" : ""}
  </body></html>`;
  const w = window.open("", "_blank");
  if (!w) return false;
  w.document.open(); w.document.write(html); w.document.close();
  return true;
}
