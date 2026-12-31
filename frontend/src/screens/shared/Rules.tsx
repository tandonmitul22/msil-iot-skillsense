import { useState, type ReactNode } from "react";
import { ArrowDown, ArrowUp, Award, CalendarClock, Check, Download, Link2, Plus, RefreshCw, Trash2, UserRound, X } from "lucide-react";
import { cn } from "@/lib/cn";
import { downloadJson } from "@/lib/sheets";
import { toast } from "@/store/core";
import { roleName, useMasters } from "@/store/masters";
import { API_SYSTEMS, EVAL_METHODS, PERIOD_UNITS, SYNC_FREQ, TEST_PLANS, critLabel, expiryOn, expiryPlanLabel, resolveChain, rewardsOf, OKNG_PASS, PASS_MIN, type Criterion, type EvalMethod, type Period, type Rules, type SubTopic } from "@/store/trainings";
import { Avatar, Badge, Button, Input, Segmented, Select, Stepper } from "@/ui";
import { Tile } from "@/ui/b";
import { MultiSelect } from "@/ui/MultiSelect";
import { Help, HoldButton } from "@/ui/overlay";
import { Changed, Field, METHOD_ICON, More } from "./bits";
import { ExpiryDialog } from "./ExpiryDialog";

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
/** Sample of what a system sends for one trainee (the same fields as the Excel upload template). */
const API_TEMPLATE = {
  results: [{ employeeId: "<employee id>", employeeName: "<name>", trainingCode: "<training code>", evaluationDate: "YYYY-MM-DD", score: 82, subtopics: [{ name: "<sub-topic>", score: 90 }] }],
};

/** Passing criteria of the course (only when there is an evaluation): a minimum %, or with an OK/NG check
    the fixed rule "every point OK". Whether there is an evaluation at all is asked at the top of Tests. */
export function CritEditor({ value, onChange, disabled, method }: { value: Criterion; onChange: (c: Criterion) => void; disabled?: boolean; method?: EvalMethod }) {
  if (method === "OkNg") return <span className="w-fit rounded-full bg-ok-soft px-3 py-1 font-bold text-ok-ink">Pass = every point OK</span>;
  return (
    <span className="flex items-center gap-2">
      <span className="font-semibold text-fg-2">Score at least</span>
      <Stepper disabled={disabled} value={value.score} min={PASS_MIN} max={100} step={5} suffix="%" onChange={(score) => onChange({ type: "Score", score })} label="Score at least" />
    </span>
  );
}

/** One sub-topic's own rule: a minimum %, or no criteria (only the course total counts for it). */
export function SubCrit({ value, onChange, disabled, label }: { value: Criterion; onChange: (c: Criterion) => void; disabled?: boolean; label: string }) {
  return (
    <span className="flex items-center gap-1.5">
      <Select disabled={disabled} value={value.type === "None" ? "none" : "score"} onChange={(e) => onChange(e.target.value === "none" ? { ...value, type: "None" } : { type: "Score", score: value.score ?? 70 })} className="w-40" aria-label={`${label} rule`}>
        <option value="score">Score at least</option>
        <option value="none">No criteria</option>
      </Select>
      {value.type !== "None" && <Stepper disabled={disabled} value={value.score} min={PASS_MIN} max={100} step={5} suffix="%" onChange={(score) => onChange({ type: "Score", score })} label={`${label} minimum`} />}
    </span>
  );
}

/** One line that says how the pass rule is decided (28 Dec). The logic is in store/evaluation.ts (passMark, subFails). */
export const PassRuleLine = () => <p className="t-meta">Pass only when the course and every sub-topic reach their marks.</p>;

/** Sub-topics with their own pass rule (v4 subPass). `base` marks the ones a pathway changed. */
export function SubPassList({ subs, onChange, base, disabled, onReset, course, method }: { subs: SubTopic[]; onChange: (id: string, c: Criterion) => void; base?: SubTopic[]; disabled?: boolean; onReset?: (id: string) => void; course?: Criterion; method?: EvalMethod }) {
  if (!subs.length) return <p className="text-fg-3">No sub-topics. The whole training has one pass rule.</p>;
  // Linked to the course rule: test marks with their own minimum %, all OK for an OK/NG check, none without evaluation.
  if (course) {
    if (course.type === "None") return <p className="text-fg-3">No sub-topic rules: attending is the pass.</p>;
    const okng = method === "OkNg";
    return (
      <div className="flex flex-col gap-1.5">
      <PassRuleLine />
      <ol className="flex flex-col gap-1.5">
        {subs.map((s, i) => (
          <li key={s.id} className="flex items-center gap-2 rounded-[14px] bg-subtle px-3 py-2">
            <span className="num grid size-6 shrink-0 place-items-center rounded-full bg-surface text-[12px] text-fg-2 shadow-card">{i + 1}</span>
            <span className="min-w-0 flex-1 truncate font-semibold">{s.title}</span>
            {okng ? <span className="text-[0.875em] font-bold text-ok-ink">All points OK</span>
              : <SubCrit disabled={disabled} value={s.criterion} label={s.title} onChange={(c) => onChange(s.id, c)} />}
          </li>
        ))}
      </ol>
      </div>
    );
  }
  return (
    <ol className="flex flex-col gap-1.5">
      {subs.map((s, i) => {
        const b = base?.find((x) => x.id === s.id);
        const changed = !!b && !same(b.criterion, s.criterion);
        return (
          <li key={s.id} className="flex flex-wrap items-center gap-2 rounded-[14px] bg-subtle px-3 py-2">
            <span className="num grid size-6 shrink-0 place-items-center rounded-full bg-surface text-[12px] text-fg-2 shadow-card">{i + 1}</span>
            <span className="min-w-0 flex-1 truncate font-semibold">{s.title}</span>
            <Changed on={changed} onReset={onReset && (() => onReset(s.id))} disabled={disabled} />
            {method === "OkNg" ? <span className="text-[0.875em] font-bold text-ok-ink">All points OK</span>
              : <SubCrit disabled={disabled} value={s.criterion} label={s.title} onChange={(c) => onChange(s.id, c)} />}
          </li>
        );
      })}
    </ol>
  );
}

/** A row of N small bars for a repeated test; click one to mark it missed (scores 0). */
export function RepeatStrip({ count, missed = [], onToggle, scores }: { count: number; missed?: number[]; onToggle?: (i: number) => void; scores?: number[] }) {
  return (
    <div className="flex items-end gap-1">
      {Array.from({ length: count }, (_, i) => {
        const m = missed.includes(i);
        const h = scores ? Math.max(8, (scores[i] ?? 0) * 0.42) : 18;
        return (
          <button key={i} type="button" disabled={!onToggle} onClick={() => onToggle?.(i)} title={m ? `Test ${i + 1}: missed, counts 0` : `Test ${i + 1}${scores ? `: ${Math.round(scores[i] ?? 0)}%` : ""}`}
            className={cn("w-full min-w-2 rounded-[5px] transition-all", m ? "bg-bad-soft shadow-[inset_0_0_0_1.5px_var(--bad)]" : "bg-primary", onToggle && "hover:opacity-80")} style={{ height: m ? 18 : h, opacity: m ? 1 : 0.45 + (i / Math.max(1, count)) * 0.55 }} />
        );
      })}
    </div>
  );
}

const PeriodInput = ({ value, onChange, disabled }: { value: Period; onChange: (p: Period) => void; disabled?: boolean }) => (
  <span className="inline-flex flex-wrap items-center gap-2">
    <span className="font-semibold text-fg-2">Every</span>
    <Stepper disabled={disabled} value={value.n} min={1} max={60} onChange={(n) => onChange({ ...value, n })} label="Number" />
    <Segmented size="sm" disabled={disabled} value={value.unit} onChange={(unit) => onChange({ ...value, unit })} options={PERIOD_UNITS.map((u) => ({ value: u, label: u }))} />
  </span>
);

/** A titled block that separates one group of rules from the next. */
const Group = ({ title, children }: { title: string; children: ReactNode }) => (
  <section className="flex flex-col gap-5 rounded-[18px] p-4 shadow-[inset_0_0_0_1.5px_var(--line)]">
    <h3 className="t-sub text-primary-text">{title}</h3>
    {children}
  </section>
);

type RuleField = { value: Rules; onChange: (p: Partial<Rules>) => void; disabled?: boolean; aside?: ReactNode };
/** What passing gives (levels, certificates). */
function RewardField({ value, onChange, disabled, aside }: RuleField) {
  const outcomes = useMasters((s) => s.outcomes);
  return (
    <Field label="Reward" aside={<>{aside}<Help>A reward is the qualification a person earns when they pass. It shows on their profile.</Help></>}>
      <MultiSelect aria-label="Reward" disabled={disabled} value={rewardsOf(value)} onChange={(ids) => onChange(ids.length ? { rewardIds: ids } : { rewardIds: undefined, expiry: undefined, expiryPlan: undefined })} placeholder="None"
        options={outcomes.map((o) => ({ value: o.id, label: o.name, icon: <Award className="size-4 text-award" /> }))} />
    </Field>
  );
}
/** A refresher every N days / months / years; the qualification then ends on the refresher date. The refresher is a
    training of its own (24 Dec): `link` shows it (or "Not made yet"), so there is no "same / separate paper" choice. */
function RefresherField({ value, onChange, disabled, aside, link }: RuleField & { link?: ReactNode }) {
  return (
    <Field label="Refresher training" aside={<>{aside}<Help>A refresher is a short repeat training after some months or years. Passing it renews the qualification.</Help></>}>
      <div className="flex flex-col gap-2">
        <Segmented disabled={disabled} value={value.refresher ? "on" : "off"} onChange={(v) => onChange({ refresher: v === "on" ? value.refresher ?? { n: 1, unit: "years" } : undefined })} options={[{ value: "off", label: "None" }, { value: "on", label: <><RefreshCw /> Refresher</> }]} />
        {value.refresher && <PeriodInput disabled={disabled} value={value.refresher} onChange={(refresher) => onChange({ refresher })} />}
        {value.refresher && <span className="flex items-center gap-1.5 font-semibold text-warn-ink"><CalendarClock className="size-4" />Qualification expires on the refresher date. Passing the refresher renews it.</span>}
        {value.refresher && link}
      </div>
    </Field>
  );
}
/** Without a refresher the qualification may still expire after a while. Only on a training with a reward (25 Dec):
    switching it on asks what happens at the expiry (retest or retrain, deskill) in one small dialog. */
function ExpiryField({ value, onChange, disabled, aside, trainingId }: RuleField & { trainingId?: string }) {
  const [asking, setAsking] = useState(false);
  return (
    <Field label="Qualification expires" aside={aside}>
      <div className="flex flex-col gap-2">
        <Segmented disabled={disabled} value={value.expiry ? "on" : "off"} onChange={(v) => { onChange(v === "on" ? { expiry: value.expiry ?? { n: 12, unit: "months" }, expiryPlan: value.expiryPlan ?? { action: "retest" } } : { expiry: undefined, expiryPlan: undefined }); if (v === "on" && !value.expiry) setAsking(true); }} options={[{ value: "off", label: "Never" }, { value: "on", label: "Expires" }]} />
        {value.expiry && <PeriodInput disabled={disabled} value={value.expiry} onChange={(expiry) => onChange({ expiry })} />}
        {value.expiry && (
          <span className="flex flex-wrap items-center gap-2"><span className="font-semibold text-fg-2">Then: {expiryPlanLabel(value)}</span>
            {!disabled && <Button size="sm" variant="ghost" onClick={() => setAsking(true)}>Change</Button>}</span>
        )}
      </div>
      {asking && <ExpiryDialog value={value} trainingId={trainingId} onClose={() => setAsking(false)} onSave={(expiryPlan) => { onChange({ expiryPlan }); setAsking(false); }} />}
    </Field>
  );
}/** Reward, refresher and when the qualification expires, on one screen (the last step of Add a training). */
export function ExtraSettings({ value, onChange, disabled, trainingId }: Omit<RuleField, "aside"> & { trainingId?: string }) {
  return (
    <div className="flex flex-col gap-5">
      <RewardField value={value} onChange={onChange} disabled={disabled} />
      <RefresherField value={value} onChange={onChange} disabled={disabled} />
      {/* With a refresher the qualification always ends on the refresher date. */}
      {!value.refresher && rewardsOf(value).length > 0 && <ExpiryField value={value} onChange={onChange} disabled={disabled} trainingId={trainingId} />}
    </div>
  );
}

/** All rule settings. `base` = the training's defaults: values that differ show "Changed" with a reset. */
/** "Repeat the test" was removed on 24 Dec: how many tests a batch has is set by the trainer when forming the batch. */
export function RulesForm({ value, onChange, base, disabled, station, sections = ["method", "pass", "reward", "more"], onReset, subtopics, refresherLink, trainingId }: {
  value: Rules; onChange: (p: Partial<Rules>) => void; base?: Rules; disabled?: boolean; station?: boolean;
  sections?: ("method" | "pass" | "repeat" | "reward" | "more")[]; onReset?: (keys: (keyof Rules)[]) => void;
  /** Sub-topic pass rules, shown inside the Course group. */
  subtopics?: ReactNode;
  /** The training's refresher training (or "Not made yet"), shown under the refresher period. */
  refresherLink?: ReactNode;
  /** The training being edited (for the pathways listed when deskilling on expiry). */
  trainingId?: string;
}) {
  const ch = (...keys: (keyof Rules)[]) => !!base && keys.some((k) => !same(base[k], value[k]));
  const reset = (...keys: (keyof Rules)[]) => onReset && (() => onReset(keys));
  const setApi = (p: Partial<Rules["api"]>) => onChange({ api: { ...value.api, status: "idle", message: undefined, ...p } });
  const checkApi = () => {
    if (!/^https:\/\/[^\s/]+\.[^\s]+$/i.test(value.api.endpoint.trim())) return setApi({ status: "error", message: "Enter a valid https:// address" });
    setApi({ status: "ok", message: "Settings look valid" });
  };
  void station;
  const moreCount = [value.refresher, expiryOn(value)].filter(Boolean).length;
  // "Will there be an evaluation?" No = no test at all: attending is the pass (criterion "None").
  const evals = value.criterion.type !== "None";
  const setEval = (on: boolean) => onChange(on
    ? { criterion: { type: "Score", score: value.method === "OkNg" ? OKNG_PASS : value.criterion.score ?? 70 } }
    : { criterion: { ...value.criterion, type: "None" }, testPlan: "post" });
  const hasTests = sections.includes("method") || sections.includes("pass");
  const hasCourse = (evals && (sections.includes("pass") || !!subtopics)) || sections.includes("reward");
  return (
    <div className="flex flex-col gap-4">
      {/* Rules for each test: is there one at all, how it is scored, pre/post test. */}
      {hasTests && <Group title="Tests">
      <Field label="Will there be an evaluation?" aside={<Changed on={!!base && base.criterion.type !== value.criterion.type} onReset={reset("criterion", "testPlan")} disabled={disabled} />}>
        <Segmented disabled={disabled} value={evals ? "yes" : "no"} onChange={(v) => setEval(v === "yes")}
          options={[{ value: "yes", label: "Yes" }, { value: "no", label: "No", title: "Passed when the trainee attends" }]} />
      </Field>
      {evals && sections.includes("method") && (
        <Field label="How tests are scored" aside={<Changed on={ch("method", "api")} onReset={reset("method", "api")} disabled={disabled} />}>
          <div role="radiogroup" className="grid grid-cols-3 gap-2">
            {EVAL_METHODS.map((m) => { const I = METHOD_ICON[m.value]; return <Tile key={m.value} compact on={value.method === m.value} disabled={disabled} onClick={() => onChange(m.value === "OkNg" ? { method: m.value, criterion: { type: "Score", score: OKNG_PASS } } : { method: m.value, criterion: value.method === "OkNg" ? { type: "Score", score: 70 } : value.criterion })} icon={<I />} label={m.label} note={m.note} />; })}
          </div>
          {value.method === "API" && (
            <div className="mt-3 grid grid-cols-2 gap-2 rounded-[16px] bg-subtle p-3">
              <Field label="System"><Select disabled={disabled} value={value.api.system} onChange={(e) => setApi({ system: e.target.value })}>{API_SYSTEMS.map((x) => <option key={x}>{x}</option>)}</Select></Field>
              <Field label="Sync"><Select disabled={disabled} value={value.api.frequency} onChange={(e) => setApi({ frequency: e.target.value })}>{SYNC_FREQ.map((x) => <option key={x}>{x}</option>)}</Select></Field>
              <Field label="Address" className="col-span-2"><Input disabled={disabled} value={value.api.endpoint} placeholder="https://lms.company.com/api/scores" onChange={(e) => setApi({ endpoint: e.target.value })} /></Field>
              <div className="col-span-2 flex items-center gap-2">
                <Button size="sm" disabled={disabled} onClick={checkApi}><Link2 /> Check</Button>
                {value.api.message && <Badge tone={value.api.status === "ok" ? "ok" : "bad"}>{value.api.status === "ok" ? <Check /> : <X />}{value.api.message}</Badge>}
                {/* What the other system must send: the same fields as the Excel template, as JSON. */}
                <Button size="sm" className="ml-auto" onClick={() => { downloadJson("score_api_template.json", API_TEMPLATE); toast("Template downloaded"); }}><Download /> Template</Button>
              </div>
            </div>
          )}

        </Field>
      )}
      {/* Pre-test / post-test works with every way of scoring (in-app, OK/NG, trainer, system, Excel). */}
      {evals && (
        <Field label="Pre-test / post-test" aside={<Changed on={ch("testPlan")} onReset={reset("testPlan")} disabled={disabled} />}>
          <Segmented disabled={disabled} value={value.testPlan} onChange={(testPlan) => onChange({ testPlan })} options={TEST_PLANS.map((p) => ({ value: p.value, label: p.label }))} />
        </Field>
      )}

      </Group>}
      {/* Rules for the whole course: when it counts as passed, sub-topic marks, what it gives. */}
      {hasCourse && <Group title="Course">
      {evals && sections.includes("pass") && (
        <Field label="Passing criteria" aside={<Changed on={ch("criterion")} onReset={reset("criterion")} disabled={disabled} />}><CritEditor disabled={disabled} value={value.criterion} method={value.method} onChange={(criterion) => onChange({ criterion })} /></Field>
      )}
      {evals && subtopics && <Field label="Sub-topic pass rules">{subtopics}</Field>}
      {sections.includes("reward") && <RewardField value={value} onChange={onChange} disabled={disabled} aside={<Changed on={ch("rewardIds")} onReset={reset("rewardIds")} disabled={disabled} />} />}
      </Group>}
      {sections.includes("more") && (
        <More count={moreCount}>
          <RefresherField value={value} onChange={onChange} disabled={disabled} link={refresherLink} aside={<Changed on={ch("refresher")} onReset={reset("refresher")} disabled={disabled} />} />
          {!value.refresher && rewardsOf(value).length > 0 && <ExpiryField value={value} onChange={onChange} disabled={disabled} trainingId={trainingId} aside={<Changed on={ch("expiry", "expiryPlan")} onReset={reset("expiry", "expiryPlan")} disabled={disabled} />} />}
        </More>
      )}
    </div>
  );
}

/** Evaluator + ordered approvers (roles), with the people they resolve to in this shop. */
export function ChainEditor({ evaluator, approvers, shopId, disabled, onChange, assignees, onAssign }: {
  evaluator: string; approvers: string[]; shopId: string; disabled?: boolean; onChange?: (evaluator: string, approvers: string[]) => void;
  assignees?: string[]; onAssign?: (i: number, personId: string) => void;
}) {
  const roles = useMasters((s) => s.roles).filter((r) => r.scope !== "Trainee" && r.scope !== "External");
  const chain = resolveChain({ evaluatorRole: evaluator, approverRoles: approvers }, shopId);
  const [adding, setAdding] = useState("");
  const set = (e: string, a: string[]) => onChange?.(e, a);
  return (
    <ol className="flex flex-col gap-1.5">
      {chain.map((s, i) => {
        const chosen = s.people.find((p) => p.id === assignees?.[i]) ?? s.people[0];
        return (
          <li key={i} className="relative flex items-center gap-3 rounded-[16px] bg-subtle px-3 py-2.5">
            {i < chain.length - 1 && <span className="absolute top-[42px] left-[27px] h-3 w-0.5 bg-line-strong" />}
            <span className={cn("grid size-8 shrink-0 place-items-center rounded-full text-[12px] font-extrabold text-white", i === 0 ? "bg-primary" : "bg-ok")}>{i === 0 ? <UserRound className="size-4" /> : i}</span>
            <span className="min-w-0 flex-1">
              <span className="t-label block">{s.label}</span>
              {onChange && !disabled ? (
                <Select className="mt-0.5" value={s.roleId} onChange={(e) => (i === 0 ? set(e.target.value, approvers) : set(evaluator, approvers.map((x, k) => (k === i - 1 ? e.target.value : x))))}>{!s.roleId && <option value="">Pick a role</option>}{roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</Select>
              ) : <span className="block font-bold">{roleName(s.roleId)}</span>}
            </span>
            <span className="flex min-w-[150px] items-center gap-2">
              {chosen ? <><Avatar name={chosen.name} />{onAssign && s.people.length > 1 && !disabled ? <Select className="w-40" value={chosen.id} onChange={(e) => onAssign(i, e.target.value)}>{s.people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select> : <span className="truncate font-semibold">{chosen.name}</span>}</> : <Badge tone="warn">Nobody mapped</Badge>}
            </span>
            {onChange && !disabled && i > 0 && (
              <span className="flex">
                <Button size="icon-sm" variant="ghost" aria-label="Earlier" disabled={i === 1} onClick={() => { const a = [...approvers]; [a[i - 2], a[i - 1]] = [a[i - 1], a[i - 2]]; set(evaluator, a); }}><ArrowUp /></Button>
                <Button size="icon-sm" variant="ghost" aria-label="Later" disabled={i === chain.length - 1} onClick={() => { const a = [...approvers]; [a[i], a[i - 1]] = [a[i - 1], a[i]]; set(evaluator, a); }}><ArrowDown /></Button>
                <HoldButton size="icon-sm" variant="ghost" label="Remove approver" onDone={() => set(evaluator, approvers.filter((_, k) => k !== i - 1))}><Trash2 /></HoldButton>
              </span>
            )}
          </li>
        );
      })}
      {onChange && !disabled && (
        <li className="flex items-center gap-2">
          <Select className="w-56" value={adding} onChange={(e) => setAdding(e.target.value)}><option value="">Add an approver…</option>{roles.filter((r) => r.id !== evaluator && !approvers.includes(r.id)).map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</Select>
          <Button size="sm" disabled={!adding} onClick={() => { set(evaluator, [...approvers, adding]); setAdding(""); }}><Plus /> Add</Button>
        </li>
      )}
    </ol>
  );
}

export const critShort = critLabel;
