import { cn } from "@/lib/cn";
import { GENERAL, drawTotal, marksRange, topicOf, type PaperDoc } from "@/store/content";
import { Segmented, Stepper, Switch } from "@/ui";

/** Paper settings (issue 41): one fixed paper or a question bank (questions per topic), total marks, shuffle. */
export function DrawPanel({ paper, subtopics, locked, onChange }: { paper: PaperDoc; subtopics: string[]; locked: boolean; onChange: (p: PaperDoc) => void }) {
  const topics = [...subtopics, ...(paper.questions.some((q) => !q.subtopic) ? [GENERAL] : [])];
  const pool = (t: string) => paper.questions.filter((q) => topicOf(q) === t);
  const on = !!paper.draw?.on;
  const per = paper.draw?.perTopic ?? {};
  const totalMarks = paper.draw?.totalMarks ?? 0;
  // Every change keeps the total marks (issue 28: a count change or a Publish-as switch used to drop it).
  const set = (t: string, n: number) => onChange({ ...paper, draw: { on: true, perTopic: { ...per, [t]: n }, totalMarks } });
  // Switching on starts with about half of each topic's questions.
  const turn = (v: boolean) => onChange({ ...paper, draw: { on: v, perTopic: v && !Object.keys(per).length ? Object.fromEntries(topics.map((t) => [t, Math.ceil(pool(t).length / 2)])) : per, totalMarks } });
  const total = drawTotal(paper);
  const setTotal = (v: number) => onChange({ ...paper, draw: { on, perTopic: per, totalMarks: v } });
  const [lo, hi] = marksRange(paper);
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1.5"><span className="t-label font-bold">Publish as</span>
        <Segmented value={on ? "bank" : "paper"} disabled={locked || !paper.questions.length} onChange={(v) => turn(v === "bank")}
          options={[{ value: "paper", label: "One fixed paper" }, { value: "bank", label: "Question bank" }]} />
        <span className="t-meta">{on ? `Each trainee gets ${total} of the ${paper.questions.length} questions, picked per topic.` : `Everyone gets all ${paper.questions.length} questions.`}</span>
      </div>
      {on && (
        <table className="w-full">
          <thead><tr className="border-b border-line">{["Sub-topic", "In the bank", "In each test"].map((h, i) => <th key={h} className={cn("t-label pb-2 font-bold", i ? "text-center" : "text-left")}>{h}</th>)}</tr></thead>
          <tbody>
            {topics.map((t) => {
              const p = pool(t), n = per[t] ?? 0, bad = n > p.length;
              return (
                <tr key={t || "general"} className="border-b border-line last:border-0">
                  <td className="py-2 font-semibold">{t || "No sub-topic"}</td>
                  <td className="num text-center">{p.length}</td>
                  <td className="py-1.5 text-center"><Stepper value={n} min={0} max={Math.max(p.length, n)} disabled={locked} onChange={(v) => set(t, v)} label={`${t || "No sub-topic"} questions per test`} className={cn(bad && "shadow-[inset_0_0_0_1.5px_var(--bad)]")} /></td>
                </tr>
              );
            })}
          </tbody>
          <tfoot><tr><td className="pt-2 font-bold">Each test</td><td className="num pt-2 text-center">{paper.questions.length}</td><td className="num pt-2 text-center text-[1.125em]">{total}</td></tr></tfoot>
        </table>
      )}
      <div className="flex flex-wrap items-center gap-3"><span className="t-label flex-1 font-bold">Total marks</span>
        <Stepper value={totalMarks} min={0} max={1000} disabled={locked} onChange={setTotal} label="Total marks" />
        <span className="t-meta w-full">{totalMarks ? (lo === totalMarks && hi === totalMarks ? "Questions match the total." : `Questions now give ${lo === hi ? lo : `${lo} to ${hi}`} marks.`) : "0 = no fixed total."}</span>
      </div>
      <label className="flex items-center gap-3 font-bold"><span className="t-label flex-1 font-bold">Shuffle questions</span>
        <Switch checked={paper.settings.shuffle} disabled={locked} onChange={(shuffle) => onChange({ ...paper, settings: { ...paper.settings, shuffle } })} label="Shuffle questions" />
      </label>
    </div>
  );
}
