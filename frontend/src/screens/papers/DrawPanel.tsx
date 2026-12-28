import { cn } from "@/lib/cn";
import { GENERAL, drawTotal, topicOf, type PaperDoc } from "@/store/content";
import { Stepper, Switch } from "@/ui";

/** Random questions: how many questions each test asks per sub-topic. Each trainee gets their own random set. */
export function DrawPanel({ paper, subtopics, locked, onChange }: { paper: PaperDoc; subtopics: string[]; locked: boolean; onChange: (p: PaperDoc) => void }) {
  const topics = [...subtopics, ...(paper.questions.some((q) => !q.subtopic) ? [GENERAL] : [])];
  const pool = (t: string) => paper.questions.filter((q) => topicOf(q) === t);
  const on = !!paper.draw?.on;
  const per = paper.draw?.perTopic ?? {};
  const set = (t: string, n: number) => onChange({ ...paper, draw: { on: true, perTopic: { ...per, [t]: n } } });
  // Switching on starts with about half of each topic's questions.
  const turn = (v: boolean) => onChange({ ...paper, draw: { on: v, perTopic: v && !paper.draw ? Object.fromEntries(topics.map((t) => [t, Math.ceil(pool(t).length / 2)])) : per } });
  const total = drawTotal(paper);
  return (
    <div className="flex flex-col gap-3">
      <label className="flex items-center gap-3 rounded-[14px] bg-subtle px-3 py-2.5">
        <Switch checked={on} onChange={turn} disabled={locked || !paper.questions.length} label="Select random questions" />
        <span className="flex-1 font-semibold">Select random questions</span>
        <span className="num font-bold text-fg-2">{on ? `${total} of ${paper.questions.length}` : `All ${paper.questions.length}`}</span>
      </label>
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
    </div>
  );
}
