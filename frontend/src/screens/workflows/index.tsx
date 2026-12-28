import { Fragment, useEffect, useMemo, useState, type ReactNode } from "react";
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Bell, Check, ChevronRight, CircleCheck, ClipboardCheck, Clock, Eye, GitBranch, GitFork, GraduationCap, Lock, Pencil, Plus, Repeat, RotateCcw, Search, SkipForward, Trash2, Undo2, UserCheck, Users, X } from "lucide-react";
import { Page } from "@/app/Page";
import { cn } from "@/lib/cn";
import { ApplyButton, onEnter } from "@/lib/applied";
import { Link, navigate, useQuery } from "@/lib/router";
import { uid } from "@/lib/util";
import { peopleForRole, personById, stepPeople } from "@/data/org";
import { useMe, useSession } from "@/store/core";
import { DEFAULT_FAIL, EVAL_METHODS, failRuleOf, flowOf, needsFlow, shopOf, templateOf, useHeads, useTrainings, withFlow, withTemplate, type Due, type FailRule, type FlowStep, type ResultFlow, type SignRule, type StepWhen, type Training } from "@/store/trainings";
import { roleName, rolesIn, useCan, useMasters } from "@/store/masters";
import { useRosterVersion } from "@/store/roster";
import { FLOW_USES, TOUCHES, flowMeta, getSetup, singleFlow, singleId, templatesOf, useSetup, useWorkflows, workflowIssues, type FlowUse, type MraStep, type MraWorkflow } from "@/store/workflows";
import { working } from "@/store/versioned";
import { DEFAULT_REFRESHER_FLOW, LEAD_UNITS, flowIssues, leadLabel, normFlow, runRefreshers, useRefreshers, type Lead, type RefresherFlow } from "@/store/refreshers";
import { Avatar, Badge, Button, Checkbox, EmptyState, Input, Segmented, Select, Stepper, Switch } from "@/ui";
import { HeadBar, headBg, headTone } from "@/ui/b";
import { Dialog, HoldButton } from "@/ui/overlay";
import { MultiSelect } from "@/ui/MultiSelect";
import { FormatTile, Panel } from "../shared/bits";

/* ---------- Workflows, built to be read at first glance ----------
   - A workflow page shows a small summary strip (a picture only: nothing to drag) and a short list of questions,
     each with its answer in plain words and one Change button.
   - A NEW workflow is set up by answering the same questions one at a time, in a step-by-step pop-up.
   - Extra rules (telling someone, a step with an "if", signing together, time limits) sit in one
     "Any extra steps?" question, each behind one switch. */

export default function WorkflowsScreen({ id }: { id?: string }) {
  if (id?.startsWith("training-")) return <ResultPage id={decodeURIComponent(id.slice(9))} />;
  return id ? <SetupPage id={id} /> : <List />;
}

/* ---------- Small parts ---------- */
export function PeoplePicker({ roleId, shopId, value, onChange, disabled }: { roleId: string; shopId: string; value?: string[]; onChange: (v: string[] | undefined) => void; disabled?: boolean }) {
  useRosterVersion();
  if (!roleId) return null;
  const ps = peopleForRole(roleId, shopId);
  if (!ps.length) return <p className="mt-1.5 font-semibold text-warn">Nobody in this shop has this role</p>;
  if (ps.length === 1) return null;
  const on = (id: string) => !value?.length || value.includes(id);
  const lost = !!value?.length && !ps.some((p) => value.includes(p.id));
  const toggle = (id: string) => {
    const cur = lost ? [] : ps.filter((p) => on(p.id)).map((p) => p.id);
    const next = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id];
    if (!next.length) return; // at least one person signs
    onChange(next.length === ps.length ? undefined : next);
  };
  return (
    <div className="mt-2 flex flex-wrap gap-1.5">
      {lost && <p className="w-full font-semibold text-bad">The people picked here left this role. Pick someone, or nobody can sign.</p>}
      {ps.map((p) => (
        <button key={p.id} type="button" disabled={disabled} aria-pressed={on(p.id)} onClick={() => toggle(p.id)}
          className={cn("inline-flex h-8 items-center gap-1.5 rounded-full pr-3 pl-2 text-[0.875em] font-semibold shadow-[inset_0_0_0_1.5px_var(--line)]", on(p.id) ? "bg-primary-soft text-primary-text shadow-[inset_0_0_0_1.5px_var(--primary)]" : "text-fg-3 line-through")}>
          {on(p.id) ? <Check className="size-3.5" /> : <X className="size-3.5" />}{p.name}
        </button>
      ))}
    </div>
  );
}
const useRoleOptions = () => useMasters((s) => s.roles).filter((r) => r.scope !== "Trainee" && r.scope !== "External");
function RoleSelect({ label, value, onChange, none }: { label: string; value: string; onChange: (v: string) => void; none?: string }) {
  const roles = useRoleOptions();
  return <Select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}><option value="">{none ?? "Choose a role…"}</option>{roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</Select>;
}
/** A labelled part of a question. */
const Q = ({ label, children }: { label: string; children: ReactNode }) => <div><div className="t-label mb-1.5">{label}</div>{children}</div>;

/* ---------- Plain-words helpers ---------- */
const rn = (r?: string) => (r ? roleName(r) : "Not set");
const countIn = (roleId: string, shopId: string, people?: string[]) => (roleId ? peopleForRole(roleId, shopId).filter((p) => !people?.length || people.includes(p.id)).length : 0);
type Signer = { id: string; roleId: string; people?: string[]; sign?: SignRule; n?: number; all?: boolean; with?: { roleId: string; people?: string[] }[] };
const signText = (s: Signer, shopId: string) => {
  const n = countIn(s.roleId, shopId, s.people);
  if (n <= 1) return "";
  const r = s.sign ?? (s.all ? "all" : "any");
  return r === "all" ? ` · all ${n} sign` : r === "n" ? ` · at least ${Math.min(n, s.n ?? 2)} sign` : "";
};
const cap = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : "");
/** "All 3 sign" / "At least 2 sign" ("" when one person signs). */
const signNote = (s: Signer, shopId: string) => cap(signText(s, shopId).replace(/^ · /, ""));
/** The people who may act on a step. */
const idsOf = (roleId: string, shopId: string, people?: string[]) => (roleId ? stepPeople(roleId, shopId, people).map((p) => p.id) : []);
const withNames = (w?: { roleId: string }[]) => (w?.length ? ` + ${w.map((x) => rn(x.roleId)).join(" + ")}` : "");
const dueText = (d?: Due) => (!d ? "" : `Time limit: ${d.days} day${d.days === 1 ? "" : "s"}, then ${d.then === "remind" ? "a reminder" : d.then === "auto" ? "it is approved" : `it goes to ${rn(d.to)}`}`);
const whenTag = (s: Pick<FlowStep, "when" | "low">) => (s.when === "anyFail" ? "if someone fails" : s.when === "allPass" ? "if all pass" : s.when === "low" ? `if a score is below ${s.low ?? 60}%` : "");
const touchLabel = (v: string) => TOUCHES.find((x) => x.value === v)?.label ?? v;

/* ---------- The flow picture: big step cards in the app's colours (a picture only: nothing to drag) ---------- */
type NodeTone = "start" | "step" | "if" | "tell" | "end" | "fail";
type FlowNode = { icon: ReactNode; top: string; title: string; people?: string[]; note?: string; tone: NodeTone; tag?: string };
const NODE_TONE: Record<NodeTone, { bar: string; soft: string; ink: string }> = {
  start: { bar: "var(--info)", soft: "var(--info-soft)", ink: "var(--info)" },
  step: { bar: "var(--primary)", soft: "var(--primary-soft)", ink: "var(--primary-text)" },
  if: { bar: "var(--warn)", soft: "var(--warn-soft)", ink: "var(--warn-ink)" },
  tell: { bar: "var(--line-strong)", soft: "var(--subtle)", ink: "var(--fg-2)" },
  end: { bar: "var(--ok)", soft: "var(--ok-soft)", ink: "var(--ok-ink)" },
  fail: { bar: "var(--bad)", soft: "var(--bad-soft)", ink: "var(--bad-ink)" },
};
function NodeCard({ n, small }: { n: FlowNode; small?: boolean }) {
  const c = NODE_TONE[n.tone];
  const ps = (n.people ?? []).map((id) => personById(id)).filter((p): p is NonNullable<ReturnType<typeof personById>> => !!p);
  return (
    <div className={cn("relative flex min-w-[170px] flex-1 flex-col gap-2 overflow-hidden rounded-[18px] bg-surface shadow-card", small ? "max-w-[260px] p-3.5 pt-4" : "p-4 pt-5", n.tone === "if" && "outline-2 -outline-offset-2 outline-dashed outline-warn")}>
      <span aria-hidden className="absolute inset-x-0 top-0 h-1.5" style={{ background: c.bar }} />
      <span className="flex items-center gap-2.5">
        <span className={cn("grid shrink-0 place-items-center rounded-[12px]", small ? "size-8 [&_svg]:size-4" : "size-10 [&_svg]:size-5")} style={{ background: c.soft, color: c.ink }}>{n.icon}</span>
        <span className="text-[0.8em] font-bold tracking-wide uppercase" style={{ color: c.ink }}>{n.top}</span>
      </span>
      <span className={cn("font-bold leading-snug", small ? "text-[1.05em]" : "text-[1.25em]")}>{n.title}</span>
      {n.tag && <span className="w-fit rounded-full bg-warn-soft px-2.5 py-0.5 text-[0.8em] font-bold text-warn-ink">{n.tag}</span>}
      {ps.length > 0 && (
        <span className="mt-auto flex items-center gap-2">
          <span className="flex -space-x-1.5">{ps.slice(0, 4).map((p) => <Avatar key={p.id} name={p.name} className="size-6 text-[10px] ring-2 ring-surface" />)}</span>
          <span className="t-meta truncate">{ps.length === 1 ? ps[0].name : `${ps.length} people`}</span>
        </span>
      )}
      {n.note && <span className="t-meta">{n.note}</span>}
    </div>
  );
}
const Arrow = () => <span aria-hidden className="flex w-9 shrink-0 items-center self-center text-fg-3"><span className="h-[3px] flex-1 rounded-full bg-current" /><ChevronRight className="-ml-2 size-5" /></span>;
const NodeRow = ({ nodes, small }: { nodes: FlowNode[]; small?: boolean }) => (
  <div className="flex flex-wrap items-stretch gap-y-3">{nodes.map((n, i) => <Fragment key={i}>{i > 0 && <Arrow />}<NodeCard n={n} small={small} /></Fragment>)}</div>
);
/** The whole workflow as a picture: the main steps, and (results) what happens when someone fails. */
function FlowPicture({ nodes, branch, compact }: { nodes: FlowNode[]; branch?: { label: string; nodes: FlowNode[] }; compact?: boolean }) {
  return (
    <section aria-label="How the workflow runs" className="card-b overflow-hidden">
      {!compact && <HeadBar tone="primary"><GitBranch className="size-5 text-primary-text" /><h2 className="t-section flex-1">How it runs</h2></HeadBar>}
      <div className={compact ? "p-4" : "px-6 py-6"}><NodeRow nodes={nodes} small={compact} /></div>
      {branch && (
        <div className={cn("rounded-[18px]", compact ? "mx-4 mb-4 p-3" : "mx-6 mb-6 p-4")} style={{ background: "color-mix(in srgb, var(--bad-soft) 70%, transparent)" }}>
          <div className="mb-3 flex items-center gap-2 text-bad-ink"><RotateCcw className="size-5" /><span className="t-title">{branch.label}</span></div>
          <NodeRow nodes={branch.nodes} small />
        </div>
      )}
    </section>
  );
}
/** One question of a workflow page as a card: number, question, its answer, one Change button. */
function QCard({ n, q, children, onChange, wide }: { n: number; q: string; children: ReactNode; onChange?: () => void; wide?: boolean }) {
  return (
    <article className={cn("card-b flex flex-col", wide && "col-span-2")}>
      <header className="flex items-center gap-3 border-b border-line px-5 py-3.5">
        <span className="num grid size-8 shrink-0 place-items-center rounded-full bg-primary-soft font-bold text-primary-text">{n}</span>
        <h3 className="t-sub min-w-0 flex-1">{q}</h3>
        {onChange && <Button size="sm" onClick={onChange}><Pencil /> Change</Button>}
      </header>
      <div className="flex-1 px-5 py-4">{children}</div>
    </article>
  );
}
/* ---------- Answers, drawn ---------- */
function PeopleChips({ ids }: { ids: string[] }) {
  const ps = ids.map((id) => personById(id)).filter((p): p is NonNullable<ReturnType<typeof personById>> => !!p);
  if (!ps.length) return <span className="font-semibold text-warn-ink">Nobody in this shop has this role</span>;
  return <div className="flex flex-wrap gap-1.5">{ps.map((p) => <span key={p.id} className="inline-flex items-center gap-1.5 rounded-full bg-surface py-0.5 pr-3 pl-0.5 text-[0.875em] font-semibold shadow-[inset_0_0_0_1px_var(--line)]"><Avatar name={p.name} className="size-6 text-[10px]" />{p.name}</span>)}</div>;
}
function RoleBlock({ roleId, people, shopId, note, extra }: { roleId: string; people?: string[]; shopId: string; note?: string; extra?: string }) {
  if (!roleId) return <span className="font-semibold text-bad-ink">Not set</span>;
  return (
    <div className="flex flex-col gap-2">
      <span className="flex flex-wrap items-center gap-2"><span className="text-[1.125em] font-bold">{roleName(roleId)}{extra}</span>{note && <Badge tone="primary">{note}</Badge>}</span>
      <PeopleChips ids={idsOf(roleId, shopId, people)} />
    </div>
  );
}
function SignerBlock({ list, shopId, none }: { list: Signer[]; shopId: string; none: string }) {
  if (!list.length) return <span className="text-fg-3">{none}</span>;
  return (
    <ol className="flex flex-col gap-2">
      {list.map((s, i) => (
        <li key={s.id} className="flex items-start gap-3 rounded-[14px] bg-subtle px-3 py-2.5">
          <span className="num mt-0.5 grid size-7 shrink-0 place-items-center rounded-full bg-surface text-[12px] font-bold shadow-card">{i + 1}</span>
          <div className="min-w-0 flex-1"><RoleBlock roleId={s.roleId} people={s.people} shopId={shopId} note={signNote(s, shopId)} extra={withNames(s.with) ? `${withNames(s.with)} (together)` : undefined} /></div>
        </li>
      ))}
    </ol>
  );
}
const Facts = ({ items }: { items: [string, string][] }) => (
  <dl className="grid grid-cols-2 gap-2">{items.map(([k, v]) => <div key={k} className="rounded-[14px] bg-subtle px-3 py-2.5"><dt className="t-meta">{k}</dt><dd className="text-[1.05em] font-bold">{v}</dd></div>)}</dl>
);
const ExtraList = ({ items }: { items: { icon: ReactNode; text: string }[] }) => (items.length
  ? <ul className="flex flex-col gap-2">{items.map((x, i) => <li key={i} className="flex items-center gap-3 rounded-[14px] bg-subtle px-3 py-2.5"><span className="grid size-8 shrink-0 place-items-center rounded-[10px] bg-primary-soft text-primary-text [&_svg]:size-4">{x.icon}</span><span className="font-semibold">{x.text}</span></li>)}</ul>
  : <span className="text-fg-3">None</span>);
/** Question cards in two columns; an odd last card spans both. */
const QGrid = ({ children }: { children: ReactNode }) => <div className="grid grid-cols-2 gap-3">{children}</div>;
/** Step pills on top of the step-by-step pop-up. */
function StepBar({ steps, at, onPick, open = [] }: { steps: string[]; at: number; onPick: (i: number) => void; open?: number[] }) {
  return (
    <ol className="mb-4 flex flex-wrap items-center gap-1.5">
      {steps.map((s, i) => (
        <li key={s}><button type="button" onClick={() => onPick(i)} className={cn("flex items-center gap-1.5 rounded-full px-3 py-1 font-semibold", i === at ? "bg-primary text-white" : i < at && open.includes(i) ? "bg-warn-soft text-warn-ink" : i < at ? "bg-ok-soft text-ok-ink" : "bg-subtle text-fg-3")}>
          {i < at && !open.includes(i) ? <Check className="size-4" /> : <span className="num">{i + 1}</span>}{s}
        </button></li>
      ))}
    </ol>
  );
}
/** Step-by-step pop-up: one question per page, then a check page with the summary strip, then Save. */
/** `open`: the questions still unanswered (shown in the step bar). */
function Wizard({ title, qs, ask, check, issues, open, onSave, onClose }: { title: string; qs: { q: string; short: string }[]; ask: (i: number) => ReactNode; check: ReactNode; issues: string[]; open?: number[]; onSave: () => void; onClose: () => void }) {
  const [i, setI] = useState(0);
  const last = i >= qs.length;
  return (
    <Dialog open onClose={onClose} width={760} icon={<GitBranch />} title={title}
      footer={<>
        {i > 0 && <Button variant="ghost" className="mr-auto" onClick={() => setI(i - 1)}><ArrowLeft /> Back</Button>}
        <Button variant="ghost" onClick={onClose}>Cancel</Button>
        {last ? <Button variant="primary" disabled={issues.length > 0} onClick={onSave}><Check /> Save workflow</Button> : <Button variant="primary" onClick={() => setI(i + 1)}>Next <ArrowRight /></Button>}
      </>}>
      <StepBar steps={[...qs.map((q) => q.short), "Check"]} at={i} onPick={setI} open={open} />
      <h3 className="t-sub mb-3">{last ? "Check and save" : qs[i].q}</h3>
      {last ? check : ask(i)}
    </Dialog>
  );
}
function CheckPage({ strip, issues }: { strip: ReactNode; issues: string[] }) {
  return (
    <div className="flex flex-col gap-3">
      {strip}
      {issues.length > 0 ? <ul className="flex flex-col gap-1 rounded-[14px] bg-bad-soft px-4 py-2.5 font-semibold text-bad-ink">{issues.map((x) => <li key={x}>{x}</li>)}</ul>
        : <p className="flex items-center gap-2 rounded-[14px] bg-ok-soft px-4 py-2.5 font-semibold text-ok-ink"><CircleCheck className="size-4" />Ready to save</p>}
    </div>
  );
}
/** One question in a pop-up, on a copy: Save keeps it, Cancel drops it. */
function AskDialog<T>({ title, value, onSave, onClose, children }: { title: string; value: T; onSave: (v: T) => void; onClose: () => void; children: (v: T, set: (fn: (v: T) => T) => void) => ReactNode }) {
  const [draft, setDraft] = useState<T>(() => structuredClone(value));
  return (
    <Dialog open onClose={onClose} width={760} title={title}
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" onClick={() => { onSave(draft); onClose(); }}><Check /> Save</Button></>}>
      {children(draft, (fn) => setDraft((d) => fn(d)))}
    </Dialog>
  );
}

/* ---------- Building blocks inside the questions ---------- */
function SignSelect({ s, shopId, onChange }: { s: Signer; shopId: string; onChange: (p: Partial<Signer>) => void }) {
  const n = countIn(s.roleId, shopId, s.people);
  if (n <= 1) return null;
  const r = s.sign ?? (s.all ? "all" : "any");
  const v = r === "n" ? `n${Math.min(n, s.n ?? 2)}` : r;
  return (
    <Select className="w-44" aria-label="Who must sign" value={v} onChange={(e) => { const x = e.target.value; onChange(x.startsWith("n") ? { sign: "n", n: Number(x.slice(1)), all: undefined } : { sign: x as SignRule, n: undefined, all: undefined }); }}>
      <option value="any">Any one signs</option>
      {Array.from({ length: Math.max(0, n - 2) }, (_, k) => <option key={k} value={`n${k + 2}`}>At least {k + 2} sign</option>)}
      <option value="all">All {n} sign</option>
    </Select>
  );
}
/** People who sign, in order: a role each, the people in it, and how many must sign. */
function SignerList<T extends Signer>({ list, onChange, shopId, make, add, empty }: { list: T[]; onChange: (l: T[]) => void; shopId: string; make: () => T; add: string; empty: string }) {
  const set = (id: string, p: Partial<T>) => onChange(list.map((x) => (x.id === id ? { ...x, ...p } : x)));
  const move = (i: number, d: number) => { const n = [...list]; [n[i], n[i + d]] = [n[i + d], n[i]]; onChange(n); };
  return (
    <div className="flex flex-col gap-2">
      {!list.length && <p className="rounded-md bg-subtle px-3 py-2.5 text-fg-2">{empty}</p>}
      {list.map((s, i) => (
        <div key={s.id} className="rounded-md bg-subtle p-3">
          <div className="flex items-center gap-2">
            <span className="num grid size-7 shrink-0 place-items-center rounded-full bg-surface font-bold shadow-card">{i + 1}</span>
            <div className="min-w-0 flex-1"><RoleSelect label={`Signer ${i + 1}`} value={s.roleId} onChange={(roleId) => set(s.id, { roleId, people: undefined, sign: undefined, n: undefined, all: undefined } as Partial<T>)} /></div>
            <SignSelect s={s} shopId={shopId} onChange={(p) => set(s.id, p as Partial<T>)} />
            {list.length > 1 && <>
              <Button size="icon-sm" variant="ghost" aria-label="Earlier" disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp /></Button>
              <Button size="icon-sm" variant="ghost" aria-label="Later" disabled={i === list.length - 1} onClick={() => move(i, 1)}><ArrowDown /></Button>
            </>}
            <Button size="icon-sm" variant="ghost" aria-label="Remove" onClick={() => onChange(list.filter((x) => x.id !== s.id))}><X /></Button>
          </div>
          <PeoplePicker roleId={s.roleId} shopId={shopId} value={s.people} onChange={(people) => set(s.id, { people } as Partial<T>)} />
          {!!s.with?.length && <p className="t-meta mt-1.5">Signs together with {s.with.map((x) => rn(x.roleId)).join(", ")}</p>}
        </div>
      ))}
      <Button size="sm" variant="ghost" className="w-fit" onClick={() => onChange([...list, make()])}><Plus /> {add}</Button>
    </div>
  );
}
/** One extra rule: a switch with its title; its few fields show only when it is on. */
function Extra({ title, on, onToggle, disabled, children }: { title: string; on: boolean; onToggle: (v: boolean) => void; disabled?: boolean; children?: ReactNode }) {
  return (
    <div className={cn("rounded-md p-3 shadow-[inset_0_0_0_1.5px_var(--line)]", on && "shadow-[inset_0_0_0_1.5px_var(--primary)]")}>
      <label className={cn("flex items-center gap-3", !disabled && "cursor-pointer")}><Switch checked={on} disabled={disabled} onChange={onToggle} label={title} /><span className="t-title flex-1">{title}</span></label>
      {on && children && <div className="mt-3 flex flex-col gap-2">{children}</div>}
    </div>
  );
}
function TimeLimit({ due, onChange }: { due: Due; onChange: (d: Due) => void }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Stepper value={due.days} min={1} max={60} suffix="d" onChange={(days) => onChange({ ...due, days })} label="Days to sign" />
      <span className="font-semibold text-fg-2">then</span>
      <Select className="w-52" aria-label="When time runs out" value={due.then} onChange={(e) => onChange({ ...due, then: e.target.value as Due["then"] })}><option value="remind">remind them</option><option value="escalate">pass it to…</option><option value="auto">approve it</option></Select>
      {due.then === "escalate" && <div className="w-56"><RoleSelect label="Pass it to" value={due.to ?? ""} onChange={(to) => onChange({ ...due, to })} /></div>}
    </div>
  );
}
/** Each signer, with who signs at the same time (parallel). */
function TogetherRows<T extends Signer>({ list, onChange }: { list: T[]; onChange: (l: T[]) => void }) {
  if (!list.length) return <p className="text-fg-3">Add a signer first.</p>;
  return (
    <ul className="flex flex-col gap-1.5">
      {list.map((s, i) => (
        <li key={s.id} className="flex items-center gap-2">
          <span className="w-52 truncate font-semibold">{i + 1} · {rn(s.roleId)}</span>
          <span className="text-fg-2">together with</span>
          <div className="w-60"><RoleSelect none="Nobody" label={`Signs together with ${rn(s.roleId)}`} value={s.with?.[0]?.roleId ?? ""} onChange={(r) => onChange(list.map((x) => (x.id === s.id ? { ...x, with: r ? [{ roleId: r }] : undefined } : x)))} /></div>
        </li>
      ))}
    </ul>
  );
}
function RoleMulti({ value, onChange, label }: { value: string[]; onChange: (v: string[]) => void; label: string }) {
  const roles = useRoleOptions();
  return <MultiSelect aria-label={label} value={value} onChange={onChange} placeholder="Pick roles" options={roles.map((r) => ({ value: r.id, label: r.name }))} />;
}

/* ============ Evaluator and Approver: one result workflow per training ============ */
type RQ = "tester" | "fail" | "approvers" | "extras";
const R_Q: { key: RQ; q: string; short: string }[] = [
  { key: "tester", q: "Who takes the test?", short: "Test" },
  { key: "fail", q: "What happens if someone fails?", short: "If someone fails" },
  { key: "approvers", q: "Who approves the results?", short: "Approvers" },
  { key: "extras", q: "Any extra steps?", short: "Extra steps" },
];
const plainOf = (f: ResultFlow) => f.normal.filter((s) => !s.inform && (!s.when || s.when === "always"));
const condsOf = (f: ResultFlow) => f.normal.filter((s) => !s.inform && !!s.when && s.when !== "always");
const tellsOf = (f: ResultFlow) => f.normal.filter((s) => s.inform);
const afterText = (r: FailRule) => (r.after === "decide" ? `${rn(r.decideRole)} decides` : r.after === "whole" ? "Whole training again" : "Stop");
const resultNodes = (f: ResultFlow, shopId: string): FlowNode[] => [
  { icon: <ClipboardCheck />, top: "Tests", title: rn(f.conductRole), people: idsOf(f.conductRole, shopId, f.conductPeople), tone: "start" },
  ...f.normal.filter((s) => !s.inform).map((s): FlowNode => {
    const cond = !!s.when && s.when !== "always";
    return { icon: <UserCheck />, top: cond ? "Also signs" : "Approves", title: `${rn(s.roleId)}${withNames(s.with)}`, people: idsOf(s.roleId, shopId, s.people), note: signNote(s, shopId) || (s.with?.length ? "Sign together" : undefined), tone: cond ? "if" : "step", tag: cond ? cap(whenTag(s)) : undefined };
  }),
  ...tellsOf(f).map((s): FlowNode => ({ icon: <Bell />, top: "Notified", title: rn(s.roleId), people: idsOf(s.roleId, shopId), tone: "tell" })),
  { icon: <CircleCheck />, top: "Done", title: "Results recorded", tone: "end" },
];
const resultBranch = (f: ResultFlow) => {
  const r = failRuleOf({ flow: f });
  const nodes: FlowNode[] = [
    { icon: <GraduationCap />, top: "Re-train", title: r.retrain === "failed" ? "Failed sub-topics" : "Whole training", tone: "fail" },
    { icon: <ClipboardCheck />, top: "Retest", title: r.retest === "failed" ? "Failed sub-topics" : "All sub-topics", tone: "fail" },
    { icon: <Repeat />, top: "Rounds", title: `Up to ${r.tries}`, tone: "fail" },
    { icon: <UserCheck />, top: "After the last round", title: afterText(r), tone: "fail" },
  ];
  return { label: "If someone fails", nodes };
};
const resultPicture = (f: ResultFlow, shopId: string, compact?: boolean) => <FlowPicture nodes={resultNodes(f, shopId)} branch={resultBranch(f)} compact={compact} />;
const resultIssues = (f: ResultFlow, shopId: string) => {
  const r = failRuleOf({ flow: f });
  // No 2nd test in the same batch any more (24 Dec): a retest only comes after re-training, in its own batch.
  const signing = f.normal;
  return [
    ...(!f.conductRole ? ["Pick who takes the test"] : []),
    ...(plainOf(f).some((s) => s.roleId && s.roleId === f.conductRole) ? ["An approver must be someone else than the tester"] : []),
    ...(signing.some((s) => !s.roleId) ? ["Every step needs a role"] : []),
    ...(r.after === "decide" && !r.decideRole ? ["Pick who decides after the last round"] : []),
    ...(f.due?.then === "escalate" && !f.due.to ? ["Pick who a late step goes to"] : []),
    ...([...signing, { roleId: f.conductRole, people: f.conductPeople }].some((s) => s.roleId && s.people?.length && !peopleForRole(s.roleId, shopId).some((p) => s.people!.includes(p.id))) ? ["A step has nobody left to sign"] : []),
  ];
};
const resultAnswer = (k: RQ, f: ResultFlow, shopId: string): ReactNode => {
  if (k === "tester") return <RoleBlock roleId={f.conductRole} people={f.conductPeople} shopId={shopId} />;
  if (k === "fail") {
    const r = failRuleOf({ flow: f });
    return <Facts items={[["Re-train", r.retrain === "failed" ? "Failed sub-topics only" : "Whole training"], ["Retest", r.retest === "failed" ? "Failed sub-topics only" : "All sub-topics"], ["Rounds", `Up to ${r.tries}`], ["After the last round", afterText(r)]]} />;
  }
  if (k === "approvers") return (
    <div className="flex flex-col gap-3">
      <SignerBlock list={plainOf(f)} shopId={shopId} none="Nobody · results are final at once" />
      {f.secondTest && <div><div className="t-label mb-1.5">After a 2nd test</div><SignerBlock list={f.retest} shopId={shopId} none="Not set" /></div>}
    </div>
  );
  return <ExtraList items={[
    ...(tellsOf(f).length ? [{ icon: <Bell />, text: `${tellsOf(f).map((s) => rn(s.roleId)).join(", ")} notified when results are final` }] : []),
    ...condsOf(f).map((s) => ({ icon: <GitFork />, text: `${rn(s.roleId)} also signs ${whenTag(s)}` })),
    ...plainOf(f).filter((s) => s.with?.length).map((s) => ({ icon: <Users />, text: `${rn(s.roleId)} and ${s.with!.map((x) => rn(x.roleId)).join(", ")} sign together` })),
    ...(f.due ? [{ icon: <Clock />, text: dueText(f.due) }] : []),
  ]} />;
};
/** One result-workflow question, editing a draft. */
function ResultAsk({ k, f, set, shopId }: { k: RQ; f: ResultFlow; set: (p: Partial<ResultFlow>) => void; shopId: string }) {
  const plain = plainOf(f), conds = condsOf(f), tells = tellsOf(f);
  const put = (p: { plain?: FlowStep[]; conds?: FlowStep[]; tells?: FlowStep[] }) => set({ normal: [...(p.plain ?? plain), ...(p.conds ?? conds), ...(p.tells ?? tells)] });
  if (k === "tester") return (
    <div className="flex flex-col gap-1">
      <RoleSelect label="Who takes the test" value={f.conductRole} onChange={(conductRole) => set({ conductRole, conductPeople: undefined })} />
      <PeoplePicker roleId={f.conductRole} shopId={shopId} value={f.conductPeople} onChange={(conductPeople) => set({ conductPeople })} />
    </div>
  );
  if (k === "fail") {
    const r = failRuleOf({ flow: f });
    const fail = (p: Partial<FailRule>) => set({ onFail: { ...r, ...p } });
    return (
      <div className="flex flex-col gap-4">
        <Q label="What do they re-train?"><Segmented value={r.retrain} onChange={(retrain) => fail({ retrain })} options={[{ value: "failed", label: "Failed sub-topics only" }, { value: "all", label: "Whole training" }]} /></Q>
        <Q label="What is retested?"><Segmented value={r.retest} onChange={(retest) => fail({ retest })} options={[{ value: "failed", label: "Failed sub-topics only" }, { value: "all", label: "All sub-topics" }]} /></Q>
        <Q label="How many rounds?"><Stepper value={r.tries} min={1} max={9} onChange={(tries) => fail({ tries })} label="How many rounds" /></Q>
        <Q label="After the last round?">
          <div className="flex flex-wrap items-center gap-2">
            <Segmented value={r.after} onChange={(after) => fail({ after })} options={[{ value: "decide", label: "Someone decides" }, { value: "whole", label: "Whole training again" }, { value: "stop", label: "Stop" }]} />
            {r.after === "decide" && <div className="w-56"><RoleSelect label="Who decides" value={r.decideRole ?? ""} onChange={(decideRole) => fail({ decideRole })} /></div>}
          </div>
        </Q>
        <label className="flex cursor-pointer items-center gap-3 rounded-md bg-subtle px-3 py-2.5"><Switch checked={f.secondTest} onChange={(secondTest) => set({ secondTest })} label="Allow one 2nd test first" /><span className="t-title">Allow one 2nd test first (an approver orders it)</span></label>
      </div>
    );
  }
  if (k === "approvers") return (
    <div className="flex flex-col gap-4">
      <SignerList list={plain} onChange={(l) => put({ plain: l })} shopId={shopId} make={() => ({ id: uid("fs"), roleId: "" })} add="Add approver" empty="Nobody · results are final at once" />
      {f.secondTest && <Q label="After a 2nd test, who approves?"><SignerList list={f.retest} onChange={(retest) => set({ retest })} shopId={shopId} make={() => ({ id: uid("fs"), roleId: "" })} add="Add approver" empty="Pick who approves after a 2nd test" /></Q>}
    </div>
  );
  return <ResultExtras f={f} set={set} plain={plain} conds={conds} tells={tells} put={put} />;
}
function ResultExtras({ f, set, plain, conds, tells, put }: { f: ResultFlow; set: (p: Partial<ResultFlow>) => void; plain: FlowStep[]; conds: FlowStep[]; tells: FlowStep[]; put: (p: { plain?: FlowStep[]; conds?: FlowStep[]; tells?: FlowStep[] }) => void }) {
  const [on, setOn] = useState({ tell: tells.length > 0, ifs: conds.length > 0, tog: plain.some((s) => !!s.with?.length), due: !!f.due });
  const flip = (k: keyof typeof on, v: boolean) => setOn((o) => ({ ...o, [k]: v }));
  const setIf = (id: string, p: Partial<FlowStep>) => put({ conds: conds.map((x) => (x.id === id ? { ...x, ...p } : x)) });
  return (
    <div className="flex flex-col gap-2">
      <Extra title="Notify someone when results are final" on={on.tell} onToggle={(v) => { flip("tell", v); if (!v) put({ tells: [] }); }}>
        <RoleMulti label="Who is notified" value={tells.map((s) => s.roleId)} onChange={(ids) => put({ tells: ids.map((roleId) => tells.find((s) => s.roleId === roleId) ?? { id: uid("fs"), roleId, inform: true }) })} />
      </Extra>
      <Extra title="Someone else signs, but only if…" on={on.ifs} onToggle={(v) => { flip("ifs", v); put({ conds: v ? (conds.length ? conds : [{ id: uid("fs"), roleId: "", when: "anyFail" }]) : [] }); }}>
        {conds.map((s) => (
          <div key={s.id} className="flex flex-wrap items-center gap-2">
            <Select className="w-56" aria-label="Only if" value={s.when ?? "anyFail"} onChange={(e) => setIf(s.id, { when: e.target.value as StepWhen, low: e.target.value === "low" ? s.low ?? 60 : undefined })}>
              <option value="anyFail">If someone fails</option><option value="allPass">If everyone passes</option><option value="low">If a score is below…</option>
            </Select>
            {s.when === "low" && <Stepper value={s.low ?? 60} min={5} max={100} step={5} suffix="%" onChange={(low) => setIf(s.id, { low })} label="Score below" />}
            <span className="font-semibold text-fg-2">signs:</span>
            <div className="min-w-[200px] flex-1"><RoleSelect label="Who signs" value={s.roleId} onChange={(roleId) => setIf(s.id, { roleId })} /></div>
            <Button size="icon-sm" variant="ghost" aria-label="Remove" onClick={() => put({ conds: conds.filter((x) => x.id !== s.id) })}><X /></Button>
          </div>
        ))}
        <Button size="sm" variant="ghost" className="w-fit" onClick={() => put({ conds: [...conds, { id: uid("fs"), roleId: "", when: "anyFail" }] })}><Plus /> Add another</Button>
      </Extra>
      <Extra title="Two roles sign at the same time" on={on.tog} disabled={!plain.length} onToggle={(v) => { flip("tog", v); if (!v) put({ plain: plain.map((s) => ({ ...s, with: undefined })) }); }}>
        <TogetherRows list={plain} onChange={(l) => put({ plain: l })} />
      </Extra>
      <Extra title="A time limit for approvers" on={on.due} onToggle={(v) => { flip("due", v); set({ due: v ? f.due ?? { days: 3, then: "remind" } : undefined }); }}>
        {f.due && <TimeLimit due={f.due} onChange={(due) => set({ due })} />}
      </Extra>
    </div>
  );
}
/** New result workflow: the questions one by one. It starts blank. */
function ResultWizard({ id, onClose }: { id: string; onClose: () => void }) {
  const t = working(useTrainings.getState().docs[id])!;
  const shopId = shopOf(id);
  const [f, setF] = useState<ResultFlow>({ conductRole: "", normal: [], secondTest: false, retest: [], onFail: { ...DEFAULT_FAIL } });
  const set = (p: Partial<ResultFlow>) => setF((x) => ({ ...x, ...p }));
  const issues = resultIssues(f, shopId);
  return (
    <Wizard title={`Workflow · ${t.name}`} qs={R_Q} issues={issues} onClose={onClose}
      open={[!f.conductRole && 0, failRuleOf({ flow: f }).after === "decide" && !failRuleOf({ flow: f }).decideRole && 1, [...f.normal.filter((s) => !s.inform && (!s.when || s.when === "always")), ...(f.secondTest ? f.retest : [])].some((s) => !s.roleId) || (f.secondTest && !f.retest.length) ? 2 : false].filter((x): x is number => x !== false)}
      onSave={() => { useTrainings.getState().setWorkflow(id, (x) => withFlow(x, f)); onClose(); navigate(`/workflows/training-${encodeURIComponent(id)}`); }}
      ask={(i) => <ResultAsk k={R_Q[i].key} f={f} set={set} shopId={shopId} />}
      check={<CheckPage strip={resultPicture(f, shopId, true)} issues={issues} />} />
  );
}
/** One training's result workflow: the strip, the four questions, Change on each. */
function ResultPage({ id }: { id: string }) {
  const d = useTrainings((s) => s.docs[id]);
  useRosterVersion();
  const canW = useCan("workflows");
  const canT = useCan("trainings");
  const central = useMe().roleIds.includes("central"); // only the central team changes corporate-locked trainings
  const [ask, setAsk] = useState<RQ | null>(null);
  const [wizard, setWizard] = useState(false);
  const [copy, setCopy] = useState(false);
  const t = d ? working(d) : null;
  if (!d || !t) return <Page crumbs={[{ label: "Workflows", to: "/workflows" }, { label: "Not found" }]}><EmptyState title="Training not found" /></Page>;
  const f = flowOf(t);
  const shopId = shopOf(id);
  const locked = !(canW || canT) || (!!t.locked && !central);
  const save = (nf: ResultFlow) => { if (!locked) useTrainings.getState().setWorkflow(id, (x) => withFlow(x, nf)); };
  const crumbs = [{ label: "Workflows", to: "/workflows" }, { label: t.name }];
  if (needsFlow(t)) return (
    <Page crumbs={crumbs}>
      <EmptyState icon={<GitBranch />} title="No workflow" body="Results are approved at once." action={!locked && <Button variant="primary" onClick={() => setWizard(true)}><Plus /> Add workflow</Button>} />
      {wizard && <ResultWizard id={id} onClose={() => setWizard(false)} />}
    </Page>
  );
  const issues = resultIssues(f, shopId);
  const q = R_Q.find((x) => x.key === ask);
  return (
    <Page crumbs={crumbs} meta={<>{t.locked && <Badge><Lock /> Corporate locked</Badge>}</>}
      actions={!locked && <>
        <Button variant="ghost" onClick={() => setCopy(true)}><GitBranch /> Use for other trainings</Button>
        {t.source !== "Enterprise" && <HoldButton variant="ghost" onDone={() => useTrainings.getState().setWorkflow(id, (x) => ({ ...x, flow: undefined }))} label="Remove this workflow"><Trash2 /> Remove</HoldButton>}
      </>}>
      <div className="flex w-full flex-col gap-3">
        {locked && <p className="flex items-center gap-2 rounded-[14px] bg-subtle px-4 py-2.5 text-fg-2"><Lock className="size-4" />View only.</p>}
        {issues.length > 0 && <ul className="flex flex-col gap-1 rounded-[14px] bg-bad-soft px-4 py-2.5 font-semibold text-bad-ink">{issues.map((x) => <li key={x}>{x}</li>)}</ul>}
        {resultPicture(f, shopId)}
        <QGrid>{R_Q.map((x, i) => <QCard key={x.key} n={i + 1} q={x.q} onChange={locked ? undefined : () => setAsk(x.key)}>{resultAnswer(x.key, f, shopId)}</QCard>)}</QGrid>
      </div>
      {q && <AskDialog title={q.q} value={f} onSave={save} onClose={() => setAsk(null)}>{(v, set) => <ResultAsk k={q.key} f={v} set={(p) => set((x) => ({ ...x, ...p }))} shopId={shopId} />}</AskDialog>}
      {copy && <CopyFlow id={id} f={f} onClose={() => setCopy(false)} />}
    </Page>
  );
}
/** Copy this training's result workflow to other trainings of the shop, picked one by one or by list section. */
function CopyFlow({ id, f, onClose }: { id: string; f: ResultFlow; onClose: () => void }) {
  const { shopId, rows } = useShopTrainings();
  const heads = useHeads(shopId);
  const [pick, setPick] = useState<string[]>([]);
  const others = rows.filter((r) => r.id !== id && !r.locked);
  const copy = () => {
    const fresh = (l: FlowStep[]) => l.map((s) => ({ ...s, id: uid("fs") }));
    others.filter((r) => pick.includes(r.id)).forEach((r) => r.edit((x) => withFlow(x, { ...structuredClone(f), normal: fresh(f.normal), retest: fresh(f.retest) })));
    onClose();
  };
  return (
    <Dialog open onClose={onClose} title="Use this workflow for other trainings" width={560} footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!pick.length} onClick={copy}><Check /> Use for {pick.length}</Button></>}>
      <div className="mb-3 flex flex-wrap gap-1.5">{heads.map((h) => { const ids = others.filter((r) => r.t.headId === h.id).map((r) => r.id); const on = ids.length > 0 && ids.every((x) => pick.includes(x)); return <Button key={h.id} size="sm" variant={on ? "soft" : "secondary"} disabled={!ids.length} onClick={() => setPick(on ? pick.filter((x) => !ids.includes(x)) : [...new Set([...pick, ...ids])])}>All of {h.name}</Button>; })}</div>
      <ul className="flex max-h-[46vh] flex-col gap-1 overflow-y-auto">{others.map((r) => <li key={r.id}><Checkbox checked={pick.includes(r.id)} onChange={(v) => setPick(v ? [...pick, r.id] : pick.filter((x) => x !== r.id))}>{r.t.name}</Checkbox></li>)}</ul>
    </Dialog>
  );
}

/* ============ Set-up approvals: changes (pathways, topics, content, tests) and actions ============ */
type SQ = "name" | "maker" | "checks" | "approvers" | "extras" | "defaults";
const setupQs = (w: MraWorkflow): { key: SQ; q: string; short: string }[] => {
  const m = flowMeta(w.use);
  const stage = w.use === "stage";
  const out: { key: SQ; q: string; short: string }[] = [];
  if (w.use === "paper") out.push({ key: "name", q: "What is this template called?", short: "Name" });
  if (!stage) out.push({ key: "maker", q: m.maker ?? "Who makes the change?", short: m.makes }, { key: "checks", q: "Who checks it first?", short: "Checks" });
  out.push({ key: "approvers", q: stage ? "Who approves the move?" : "Who gives the final approval?", short: "Approves" });
  if (!stage) out.push({ key: "extras", q: "Any extra steps?", short: "Extra steps" });
  if (w.use === "paper") out.push({ key: "defaults", q: "Which trainings use it by default?", short: "Used for" });
  return out;
};
/** A set-up workflow in its parts, always kept in this order: creator, checks, checks with an "only for", approvals, told. */
const partsOf = (w: MraWorkflow) => ({
  make: w.steps.find((s) => s.action === "Make") ?? { id: uid("ws"), action: "Make" as const, roleId: "" },
  checks: w.steps.filter((s) => s.action === "Review" && !s.onlyIf?.length),
  conds: w.steps.filter((s) => s.action === "Review" && !!s.onlyIf?.length),
  approves: w.steps.filter((s) => s.action === "Approve"),
  tells: w.steps.filter((s) => s.action === "Inform"),
});
type Parts = ReturnType<typeof partsOf>;
const joinParts = (w: MraWorkflow, p: Parts): MraStep[] => [...(w.use === "stage" ? [] : [p.make]), ...p.checks, ...p.conds, ...p.approves, ...p.tells];
const setupNodes = (w: MraWorkflow, shopId: string): FlowNode[] => {
  const m = flowMeta(w.use);
  const p = partsOf(w);
  return [
    w.use === "stage" ? { icon: <ClipboardCheck />, top: "Start", title: m.makes, tone: "start" } : { icon: <Pencil />, top: m.makes, title: rn(p.make.roleId), people: idsOf(p.make.roleId, shopId, p.make.people), tone: "start" },
    ...[...p.checks, ...p.conds, ...p.approves].map((s): FlowNode => ({ icon: s.action === "Review" ? <Eye /> : <UserCheck />, top: s.action === "Review" ? "Checks" : "Approves", title: `${rn(s.roleId)}${withNames(s.with)}`, people: idsOf(s.roleId, shopId, s.people), note: signNote(s, shopId) || (s.with?.length ? "Sign together" : undefined), tone: s.onlyIf?.length ? "if" : "step", tag: s.onlyIf?.length ? `Only for ${s.onlyIf.map(touchLabel).join(", ").toLowerCase()}` : undefined })),
    ...p.tells.map((s): FlowNode => ({ icon: <Bell />, top: "Notified", title: rn(s.roleId), people: idsOf(s.roleId, shopId), tone: "tell" })),
    { icon: <CircleCheck />, top: "Then", title: m.end, tone: "end" },
  ];
};
const setupAnswer = (k: SQ, w: MraWorkflow, shopId: string, heads: { id: string; name: string }[], used: number): ReactNode => {
  const p = partsOf(w);
  if (k === "name") return w.name ? <span className="text-[1.125em] font-bold">{w.name}</span> : <span className="text-fg-3">Not named</span>;
  if (k === "maker") return <RoleBlock roleId={p.make.roleId} people={p.make.people} shopId={shopId} />;
  if (k === "checks") return <SignerBlock list={p.checks} shopId={shopId} none="Nobody checks it" />;
  if (k === "approvers") return <SignerBlock list={p.approves} shopId={shopId} none="Not set" />;
  if (k === "defaults") {
    const names = [...(w.defaultFor?.heads ?? []).map((h) => heads.find((x) => x.id === h)?.name ?? h), ...(w.defaultFor?.methods ?? []).map((m) => EVAL_METHODS.find((x) => x.value === m)?.label ?? m)];
    return (
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap gap-1.5">{names.length ? names.map((x) => <Badge key={x} tone="primary">{x}</Badge>) : <span className="text-fg-3">Only trainings that pick it</span>}</div>
        <span className="t-meta">Used by {used} training{used === 1 ? "" : "s"}</span>
      </div>
    );
  }
  return <ExtraList items={[
    ...(p.tells.length ? [{ icon: <Bell />, text: `${p.tells.map((s) => rn(s.roleId)).join(", ")} notified` }] : []),
    ...p.conds.map((s) => ({ icon: <GitFork />, text: `${rn(s.roleId)} also checks changes to ${(s.onlyIf ?? []).map(touchLabel).join(", ").toLowerCase()}` })),
    ...[...p.checks, ...p.approves].filter((s) => s.with?.length).map((s) => ({ icon: <Users />, text: `${rn(s.roleId)} and ${s.with!.map((x) => rn(x.roleId)).join(", ")} sign together` })),
    ...(w.due ? [{ icon: <Clock />, text: dueText(w.due) }] : []),
    ...(w.skipSelf ? [{ icon: <SkipForward />, text: "A step is skipped when the sender has its role" }] : []),
    ...(w.backTo === "previous" ? [{ icon: <Undo2 />, text: "Sent back goes to the step before" }] : []),
  ]} />;
};
/** One set-up workflow question, editing a draft. */
function SetupAsk({ k, w, set, shopId }: { k: SQ; w: MraWorkflow; set: (fn: (w: MraWorkflow) => MraWorkflow) => void; shopId: string }) {
  const p = partsOf(w);
  const put = (q: Partial<Parts>) => set((x) => ({ ...x, steps: joinParts(x, { ...partsOf(x), ...q }) }));
  const heads = useHeads(shopId);
  if (k === "name") return <Input autoFocus value={w.name} placeholder="e.g. Classroom test paper" aria-label="Template name" onChange={(e) => set((x) => ({ ...x, name: e.target.value }))} />;
  if (k === "maker") return (
    <div className="flex flex-col gap-1">
      <RoleSelect label="Who makes it" value={p.make.roleId} onChange={(roleId) => put({ make: { ...p.make, roleId, people: undefined } })} />
      <PeoplePicker roleId={p.make.roleId} shopId={shopId} value={p.make.people} onChange={(people) => put({ make: { ...p.make, people } })} />
    </div>
  );
  if (k === "checks") return <SignerList list={p.checks} onChange={(checks) => put({ checks })} shopId={shopId} make={(): MraStep => ({ id: uid("ws"), action: "Review", roleId: "" })} add="Add a check" empty="Nobody checks it" />;
  if (k === "approvers") return <SignerList list={p.approves} onChange={(approves) => put({ approves })} shopId={shopId} make={(): MraStep => ({ id: uid("ws"), action: "Approve", roleId: "" })} add="Add approver" empty="Pick at least one" />;
  if (k === "defaults") {
    const df = w.defaultFor ?? {};
    const flip = (key: "heads" | "methods", v: string) => { const cur = df[key] ?? []; const next = cur.includes(v) ? cur.filter((x) => x !== v) : [...cur, v]; set((x) => ({ ...x, defaultFor: { ...df, [key]: next.length ? next : undefined } })); };
    const chip = (on: boolean) => cn("h-9 rounded-full px-3.5 font-semibold shadow-[inset_0_0_0_1.5px_var(--line)]", on && "bg-primary-soft text-primary-text shadow-[inset_0_0_0_1.5px_var(--primary)]");
    return (
      <div className="flex flex-col gap-4">
        <Q label="Trainings in these list sections"><div className="flex flex-wrap gap-1.5">{heads.map((h) => <button key={h.id} type="button" aria-pressed={!!df.heads?.includes(h.id)} onClick={() => flip("heads", h.id)} className={chip(!!df.heads?.includes(h.id))}>{h.name}</button>)}</div></Q>
        <Q label="Trainings scored this way"><div className="flex flex-wrap gap-1.5">{EVAL_METHODS.map((m) => <button key={m.value} type="button" aria-pressed={!!df.methods?.includes(m.value)} onClick={() => flip("methods", m.value)} className={chip(!!df.methods?.includes(m.value))}>{m.label}</button>)}</div></Q>
      </div>
    );
  }
  return <SetupExtras w={w} set={set} p={p} put={put} />;
}
function SetupExtras({ w, set, p, put }: { w: MraWorkflow; set: (fn: (w: MraWorkflow) => MraWorkflow) => void; p: Parts; put: (q: Partial<Parts>) => void }) {
  const change = flowMeta(w.use).group === "change";
  const signers = [...p.checks, ...p.approves];
  const [on, setOn] = useState({ tell: p.tells.length > 0, ifs: p.conds.length > 0, tog: signers.some((s) => !!s.with?.length) });
  const flip = (k: keyof typeof on, v: boolean) => setOn((o) => ({ ...o, [k]: v }));
  const setIf = (id: string, q: Partial<MraStep>) => put({ conds: p.conds.map((x) => (x.id === id ? { ...x, ...q } : x)) });
  const chip = (x: boolean) => cn("h-8 rounded-full px-3 text-[0.875em] font-semibold shadow-[inset_0_0_0_1.5px_var(--line)]", x && "bg-primary-soft text-primary-text shadow-[inset_0_0_0_1.5px_var(--primary)]");
  const newIf = (): MraStep => ({ id: uid("ws"), action: "Review", roleId: "", onlyIf: ["rules"] });
  // Signers that sign together are edited on the checks and approvals in place.
  const setSigners = (l: MraStep[]) => put({ checks: l.filter((s) => p.checks.some((x) => x.id === s.id)), approves: l.filter((s) => p.approves.some((x) => x.id === s.id)) });
  return (
    <div className="flex flex-col gap-2">
      <Extra title="Notify someone" on={on.tell} onToggle={(v) => { flip("tell", v); if (!v) put({ tells: [] }); }}>
        <RoleMulti label="Who is notified" value={p.tells.map((s) => s.roleId)} onChange={(ids) => put({ tells: ids.map((roleId) => p.tells.find((s) => s.roleId === roleId) ?? { id: uid("ws"), action: "Inform", roleId }) })} />
      </Extra>
      {change && <Extra title="An extra check, only for some changes" on={on.ifs} onToggle={(v) => { flip("ifs", v); put({ conds: v ? (p.conds.length ? p.conds : [newIf()]) : [] }); }}>
        {p.conds.map((s) => (
          <div key={s.id} className="flex flex-col gap-2 rounded-md bg-subtle p-2.5">
            <div className="flex items-center gap-2"><div className="min-w-0 flex-1"><RoleSelect label="Who checks" value={s.roleId} onChange={(roleId) => setIf(s.id, { roleId })} /></div><Button size="icon-sm" variant="ghost" aria-label="Remove" onClick={() => put({ conds: p.conds.filter((x) => x.id !== s.id) })}><X /></Button></div>
            <div className="flex flex-wrap items-center gap-1.5"><span className="font-semibold text-fg-2">only when the change touches</span>
              {TOUCHES.map((x) => { const sel = !!s.onlyIf?.includes(x.value); return <button key={x.value} type="button" aria-pressed={sel} onClick={() => { const next = sel ? (s.onlyIf ?? []).filter((v) => v !== x.value) : [...(s.onlyIf ?? []), x.value]; if (next.length) setIf(s.id, { onlyIf: next }); }} className={chip(sel)}>{x.label}</button>; })}
            </div>
          </div>
        ))}
        <Button size="sm" variant="ghost" className="w-fit" onClick={() => put({ conds: [...p.conds, newIf()] })}><Plus /> Add another</Button>
      </Extra>}
      <Extra title="Two roles sign at the same time" on={on.tog} disabled={!signers.length} onToggle={(v) => { flip("tog", v); if (!v) setSigners(signers.map((s) => ({ ...s, with: undefined }))); }}>
        <TogetherRows list={signers} onChange={setSigners} />
      </Extra>
      <Extra title="A time limit for each step" on={!!w.due} onToggle={(v) => set((x) => ({ ...x, due: v ? x.due ?? { days: 3, then: "remind" } : undefined }))}>
        {w.due && <TimeLimit due={w.due} onChange={(due) => set((x) => ({ ...x, due }))} />}
      </Extra>
      <Extra title="Skip a step when the sender has its role" on={!!w.skipSelf} onToggle={(v) => set((x) => ({ ...x, skipSelf: v || undefined }))} />
      <Extra title="Sent back goes to the step before, not the sender" on={w.backTo === "previous"} onToggle={(v) => set((x) => ({ ...x, backTo: v ? "previous" : undefined }))} />
    </div>
  );
}
const blankWorkflow = (use: FlowUse, shopId: string): MraWorkflow => {
  const m = flowMeta(use);
  return { type: "mra", name: m.single ? m.label : "", use, shopId, steps: use === "stage" ? [{ id: uid("ws"), action: "Approve", roleId: "" }] : [{ id: uid("ws"), action: "Make", roleId: "" }, { id: uid("ws"), action: "Approve", roleId: "" }] };
};
/** New set-up workflow (or test template): the questions one by one. It starts blank. */
function SetupWizard({ use, shopId, onClose, onSaved }: { use: FlowUse; shopId: string; onClose: () => void; onSaved?: (id: string) => void }) {
  const m = flowMeta(use);
  const [w, setW] = useState<MraWorkflow>(() => blankWorkflow(use, shopId));
  const set = (fn: (w: MraWorkflow) => MraWorkflow) => setW((x) => fn(x));
  const qs = setupQs(w);
  const issues = workflowIssues(w);
  const save = () => {
    const W = useWorkflows.getState();
    let id = singleId(use, shopId);
    if (m.single) W.save(id, w); else id = W.create(w);
    onClose();
    onSaved?.(id);
  };
  const p = partsOf(w);
  const open = qs.map((q, i) => ((q.key === "name" && !w.name.trim()) || (q.key === "maker" && !p.make.roleId) || (q.key === "approvers" && !p.approves.some((s) => s.roleId)) || (q.key === "checks" && p.checks.some((s) => !s.roleId)) ? i : -1)).filter((i) => i >= 0);
  return <Wizard title={use === "paper" ? "New test template" : `Workflow · ${m.label}`} qs={qs} issues={issues} open={open} onClose={onClose} onSave={save}
    ask={(i) => <SetupAsk k={qs[i].key} w={w} set={set} shopId={shopId} />} check={<CheckPage strip={<FlowPicture nodes={setupNodes(w, shopId)} compact />} issues={issues} />} />;
}
/** One set-up workflow or test template: the strip, its questions, Change on each. */
function SetupPage({ id }: { id: string }) {
  const doc = useWorkflows((s) => s.docs[id]);
  useRosterVersion();
  const can = useCan("workflows");
  const shopId = useSession((s) => s.shopId);
  const tdocs = useTrainings((s) => s.docs);
  const [ask, setAsk] = useState<SQ | null>(null);
  const w = doc ? working(doc) : null;
  const sid = w?.shopId ?? shopId;
  const heads = useHeads(sid);
  const back = "/workflows?tab=content";
  if (!doc || !w) return <Page crumbs={[{ label: "Workflows", to: back }, { label: "Not found" }]}><EmptyState title="Workflow not found" /></Page>;
  const single = id.includes("@");
  const m = flowMeta(w.use);
  // Trainings that follow this test template, picked or by default. Deleting would leave them with none.
  const inUse = w.use === "paper" ? Object.entries(tdocs).filter(([tid, d]) => { const t = working(d); return t && !t.closed && shopOf(tid) === sid && templateOf(t) === id; }).map(([, d]) => working(d)!.name) : [];
  const issues = workflowIssues(single ? { ...w, name: w.name || m.label } : w);
  const qs = setupQs(w);
  const q = qs.find((x) => x.key === ask);
  const save = (nw: MraWorkflow) => { if (can) useWorkflows.getState().save(id, nw); };
  return (
    <Page crumbs={[{ label: "Workflows", to: back }, { label: single ? m.label : w.name || "New template" }]}
      actions={can && (single
        ? <HoldButton variant="ghost" onDone={() => { useWorkflows.getState().remove(id); navigate(back); }} label="Remove this workflow"><Trash2 /> Remove</HoldButton>
        : inUse.length ? <span className="flex items-center gap-2 font-semibold text-fg-2" title={inUse.join(", ")}><Lock className="size-4" /> Used by {inUse.length} training{inUse.length > 1 ? "s" : ""}</span>
        : <HoldButton variant="ghost" onDone={() => { useWorkflows.getState().remove(id); navigate(back); }} label="Delete this template"><Trash2 /> Delete</HoldButton>)}>
      <div className="flex w-full flex-col gap-3">
        {!can && <p className="flex items-center gap-2 rounded-[14px] bg-subtle px-4 py-2.5 text-fg-2"><Lock className="size-4" />View only.</p>}
        {issues.length > 0 && <ul className="flex flex-col gap-1 rounded-[14px] bg-bad-soft px-4 py-2.5 font-semibold text-bad-ink">{issues.map((x) => <li key={x}>{x}</li>)}</ul>}
        <FlowPicture nodes={setupNodes(w, sid)} />
        <QGrid>{qs.map((x, i) => <QCard key={x.key} n={i + 1} q={x.q} wide={qs.length % 2 === 1 && i === qs.length - 1} onChange={can ? () => setAsk(x.key) : undefined}>{setupAnswer(x.key, w, sid, heads, inUse.length)}</QCard>)}</QGrid>
      </div>
      {q && <AskDialog title={q.q} value={w} onSave={save} onClose={() => setAsk(null)}>{(v, set) => <SetupAsk k={q.key} w={v} set={set} shopId={sid} />}</AskDialog>}
    </Page>
  );
}

/* ---------- Trainings of this shop ---------- */
function useShopTrainings() {
  const shopId = useSession((s) => s.shopId);
  const docs = useTrainings((s) => s.docs);
  const canW = useCan("workflows");
  const canT = useCan("trainings");
  const central = useMe().roleIds.includes("central"); // only the central team changes corporate-locked trainings
  const rows = useMemo(() => Object.entries(docs).filter(([id]) => shopOf(id) === shopId).map(([id, d]) => ({ id, d, t: working(d)! })).filter((r) => r.t && !r.t.closed), [docs, shopId]);
  return { shopId, rows: rows.map((r) => ({ ...r, locked: !(canW || canT) || (!!r.t.locked && !central), edit: (fn: (x: Training) => Training) => { if (!(canW || canT) || (r.t.locked && !central)) return; useTrainings.getState().setWorkflow(r.id, fn); } })) };
}
type Row = ReturnType<typeof useShopTrainings>["rows"][number];
function ByHead({ shopId, rows, empty, children, cols = 1, keepEmpty = false }: { shopId: string; rows: Row[]; empty: string; children: (r: Row) => React.ReactNode; cols?: 1 | 2; keepEmpty?: boolean }) {
  const heads = useHeads(shopId);
  const groups = [...heads.map((h, hi) => ({ id: h.id, name: h.name, tone: headTone(hi), rows: rows.filter((r) => r.t.headId === h.id) })), { id: "_", name: "Other", tone: "primary", rows: rows.filter((r) => !heads.some((h) => h.id === r.t.headId)) }].filter((g) => g.rows.length || (keepEmpty && g.id !== "_")); // an empty list section stays unless a search is on
  if (!groups.length) return <p className="rounded-lg bg-surface px-4 py-6 text-center text-fg-3 shadow-card">{empty}</p>;
  return (
    <div className="flex flex-col gap-3">
      {groups.map((g) => (
        <Panel key={g.id} pad={false} tone={g.tone} className="shrink-0" title={<span className="flex items-center gap-2">{g.name}<span className="num text-fg-3">{g.rows.length}</span></span>}>
          {g.rows.length ? <ul className={cn("stagger gap-x-2 px-2 pb-2", cols === 2 ? "grid grid-cols-2" : "flex flex-col")}>{g.rows.map((r) => <li key={r.id}>{children(r)}</li>)}</ul> : <p className="px-4 pb-3 text-fg-3">No trainings yet</p>}
        </Panel>
      ))}
    </div>
  );
}
function ListHead({ title, q, setQ, shown, total, extra }: { title: string; q: string; setQ: (v: string) => void; shown: number; total: number; extra?: React.ReactNode }) {
  const [draft, setDraft] = useState(q); // the search runs on Apply or Enter
  return (
    <div className="mb-3 flex items-end gap-4">
      <h2 className="t-section min-w-0 flex-1 !text-[1.5em]">{title}</h2>
      {q && <span className="t-meta shrink-0">{shown} of {total}</span>}
      <label className="relative w-[300px] shrink-0">
        <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-fg-3" />
        <Input type="search" aria-label="Search trainings" value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={onEnter(() => setQ(draft))} placeholder="Search a training" className="pl-9" />
      </label>
      <ApplyButton dirty={draft !== q} onApply={() => setQ(draft)} />
      {extra}
    </div>
  );
}
const matches = (t: Training, q: string) => !q.trim() || t.name.toLowerCase().includes(q.trim().toLowerCase());

/* ---------- Evaluator and Approver tab: trainings with a workflow; one button adds one ---------- */
function ResultsPerTraining() {
  const { shopId, rows } = useShopTrainings();
  const [q, setQ] = useState("");
  const [adding, setAdding] = useState(false);
  const [wizard, setWizard] = useState<string | null>(null);
  const heads = useHeads(shopId);
  const pending = rows.filter((r) => needsFlow(r.t));
  const list = rows.filter((r) => !needsFlow(r.t) && matches(r.t, q));
  return (
    <section className="mb-6">
      {pending.length > 0 && (
        <div className="mb-4 flex items-center gap-3 rounded-lg bg-info-soft px-4 py-3 text-info">
          <CircleCheck className="size-5 shrink-0" />
          <span className="flex-1"><b>{pending.length} training{pending.length > 1 ? "s" : ""} without a workflow</b> · results are approved at once</span>
          <Button size="sm" variant="primary" onClick={() => setAdding(true)}><Plus /> Add workflow</Button>
        </div>
      )}
      <ListHead title="Each training" q={q} setQ={setQ} shown={list.length} total={rows.length - pending.length} />
      <ByHead shopId={shopId} rows={list} cols={2} keepEmpty={!q} empty={q ? `No training matches "${q}"` : "No workflows yet"}>
        {({ id, t }) => (
          <button type="button" onClick={() => navigate(`/workflows/training-${encodeURIComponent(id)}`)} aria-label={`Open the workflow of ${t.name}`} className="group flex w-full items-center gap-3 rounded-[18px] px-3 py-2.5 text-left hover:bg-subtle">
            <FormatTile format={t.format} />
            <span className="flex min-w-0 flex-1 items-center gap-2"><span className="t-title truncate">{t.name}</span>{t.locked && <Lock className="size-3.5 shrink-0 text-fg-3" />}</span>
            <ChevronRight className="size-5 shrink-0 text-fg-3" />
          </button>
        )}
      </ByHead>
      <Dialog open={adding} onClose={() => setAdding(false)} title="Add a workflow" width={520}>
        <ul className="flex max-h-[50vh] flex-col gap-1.5 overflow-y-auto">
          {pending.map((r) => (
            <li key={r.id}><button type="button" onClick={() => { setAdding(false); setWizard(r.id); }} className="flex w-full items-center gap-3 rounded-md px-3 py-2.5 text-left shadow-[inset_0_0_0_1px_var(--line)] hover:bg-hover">
              <span className="t-title flex-1">{r.t.name}</span><span className="t-meta">{heads.find((h) => h.id === r.t.headId)?.name}</span><ArrowRight className="size-4 text-fg-3" />
            </button></li>
          ))}
        </ul>
      </Dialog>
      {wizard && <ResultWizard id={wizard} onClose={() => setWizard(null)} />}
    </section>
  );
}

/* ---------- Setup approvals tab: one card per change or action; no workflow = approved at once ---------- */
const chainLine = (w: MraWorkflow) => [w.use === "stage" ? "" : w.steps.find((s) => s.action === "Make")?.roleId ?? "", ...w.steps.filter((s) => s.action === "Review" || s.action === "Approve").map((s) => s.roleId)].filter(Boolean).map(rn).join(" → ");
function UseCard({ use, shopId, tone, can, onAdd }: { use: FlowUse; shopId: string; tone: string; can: boolean; onAdd: () => void }) {
  useWorkflows((s) => s.docs);
  const m = flowMeta(use);
  const f = singleFlow(use, shopId);
  return (
    <button type="button" disabled={!f && !can} onClick={() => (f ? navigate(`/workflows/${f.id}`) : onAdd())} className="flex min-h-[124px] flex-col items-start gap-2 rounded-lg p-pad text-left shadow-card hover:shadow-pop disabled:hover:shadow-card" style={{ background: headBg(tone) }}>
      <h3 className="t-section !text-[1.375em]">{m.label}</h3>
      {f ? <span className="text-fg-2">{chainLine(f.w)}</span> : <Badge>Approved at once</Badge>}
      {!f && can && <span className="mt-auto inline-flex items-center gap-1 font-bold text-primary-text"><Plus className="size-4" /> Add workflow</span>}
    </button>
  );
}
/* ---------- "Refresher training" action: notify, then make the refresher training / form its batch by itself ---------- */
function LeadInput({ value, onChange, label }: { value: Lead; onChange: (l: Lead) => void; label: string }) {
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <Stepper value={value.n} min={1} max={value.unit === "days" ? 365 : value.unit === "weeks" ? 52 : 24} onChange={(n) => onChange({ ...value, n })} label={label} />
      <Segmented size="sm" value={value.unit} onChange={(unit) => onChange({ ...value, unit })} options={LEAD_UNITS.map((u) => ({ value: u, label: u }))} />
    </span>
  );
}
/** The refresher workflow as a picture: who is notified, and what happens by itself. */
const refresherNodes = (f: RefresherFlow, shopId: string): FlowNode[] => [
  { icon: <Bell />, top: `Notified ${leadLabel(f.check.before)} early`, title: `${rn(f.check.roleId)} checks it for updates`, people: idsOf(f.check.roleId, shopId, f.check.people), tone: "start" },
  ...(f.check.wait ? [{ icon: <Clock />, top: "Then wait", title: `${leadLabel(f.check.wait)}, or until it is checked`, tone: "if" as const }] : []),
  { icon: <Bell />, top: "Notified after the check", title: `${rn(f.batch.roleId)} forms the batch`, people: idsOf(f.batch.roleId, shopId, f.batch.people), tone: "step" },
  ...(f.batch.wait ? [{ icon: <Clock />, top: "No batch formed", title: `Formed by itself ${leadLabel(f.batch.wait)} later`, tone: "if" as const }] : []),
  // No refresher training: nobody waits; the batch person is told whom to ask.
  { icon: <Eye />, top: "No refresher training", title: `${rn(f.batch.roleId)} is notified to ask ${rn(f.check.roleId)} to create it`, tone: "tell" },
];
function RefresherCard({ shopId, tone, can }: { shopId: string; tone: string; can: boolean }) {
  const f = useRefreshers((s) => s.flows[shopId]);
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" disabled={!f && !can} onClick={() => setOpen(true)} className="flex min-h-[124px] flex-col items-start gap-2 rounded-lg p-pad text-left shadow-card hover:shadow-pop disabled:hover:shadow-card" style={{ background: headBg(tone) }}>
        <h3 className="t-section !text-[1.375em]">Refresher training</h3>
        {f ? <span className="text-fg-2">{rn(f.check.roleId)} → {rn(f.batch.roleId)}</span> : <Badge>Nothing by itself</Badge>}
        {f && <span className="t-meta">Notified {leadLabel(f.check.before)} early</span>}
        {!f && can && <span className="mt-auto inline-flex items-center gap-1 font-bold text-primary-text"><Plus className="size-4" /> Add workflow</span>}
      </button>
      {open && <RefresherDialog shopId={shopId} can={can} onClose={() => setOpen(false)} />}
    </>
  );
}
/** Two question pages: checking the refresher training for updates, then forming its batch. */
function RefresherDialog({ shopId, can, onClose }: { shopId: string; can: boolean; onClose: () => void }) {
  const saved = useRefreshers((s) => s.flows[shopId]);
  const [v, setV] = useState<RefresherFlow>(() => structuredClone(saved ? normFlow(saved) : DEFAULT_REFRESHER_FLOW));
  const [step, setStep] = useState<0 | 1>(0);
  const mk = (p: Partial<RefresherFlow["check"]>) => setV((x) => ({ ...x, check: { ...x.check, ...p } }));
  const bt = (p: Partial<RefresherFlow["batch"]>) => setV((x) => ({ ...x, batch: { ...x.batch, ...p } }));
  const issues = flowIssues(v);
  const save = () => { useRefreshers.getState().setFlow(shopId, v); runRefreshers(shopId); onClose(); };
  const off = !can;
  return (
    <Dialog open onClose={onClose} width={1080} icon={<RotateCcw />} title="Refresher training" description={step === 0 ? "1 of 2 · Check for updates" : "2 of 2 · Form the refresher batch"}
      footer={<>
        {step === 0 && saved && can && <HoldButton variant="ghost" className="mr-auto" onDone={() => { useRefreshers.getState().setFlow(shopId, null); onClose(); }} label="Remove this workflow"><Trash2 /> Remove</HoldButton>}
        {step === 0 ? <Button variant="ghost" onClick={onClose}>Cancel</Button> : <Button variant="ghost" onClick={() => setStep(0)}><ArrowLeft /> Back</Button>}
        {step === 0 ? <Button variant="primary" onClick={() => setStep(1)}>Next <ArrowRight /></Button> : can && <Button variant="primary" disabled={!!issues.length} title={issues.join(". ")} onClick={save}><Check /> Save</Button>}
      </>}>
      <div className="flex flex-col gap-5">
        <NodeRow small nodes={refresherNodes(v, shopId)} />
        <fieldset disabled={off} className="flex flex-col gap-5 rounded-[18px] p-4 shadow-[inset_0_0_0_1.5px_var(--line)]">
          {step === 0 ? (
            <>
              <Q label="Who is notified to check it for updates?">
                <div className="w-72"><RoleSelect label="Who checks the refresher training" value={v.check.roleId} onChange={(roleId) => mk({ roleId, people: undefined })} /></div>
                <PeoplePicker roleId={v.check.roleId} shopId={shopId} value={v.check.people} onChange={(people) => mk({ people })} />
              </Q>
              <Q label="How early?">
                <span className="flex flex-wrap items-center gap-2"><LeadInput label="How early" value={v.check.before} onChange={(before) => mk({ before })} /><span className="font-semibold text-fg-2">before the refresher date</span></span>
                <span className="t-meta mt-1 block">Never before the batch starts.</span>
              </Q>
              <Q label="Wait before the batch is notified?">
                <span className="flex flex-wrap items-center gap-3">
                  <Segmented value={v.check.wait ? "wait" : "none"} onChange={(x) => mk({ wait: x === "wait" ? v.check.wait ?? { n: 7, unit: "days" } : undefined })} options={[{ value: "none", label: "No wait" }, { value: "wait", label: "Wait" }]} />
                  {v.check.wait && <LeadInput label="Wait for the check" value={v.check.wait} onChange={(wait) => mk({ wait })} />}
                </span>
              </Q>
            </>
          ) : (
            <>
              <Q label="Who is notified to form the batch?">
                <div className="w-72"><RoleSelect label="Who forms the refresher batch" value={v.batch.roleId} onChange={(roleId) => bt({ roleId, people: undefined })} /></div>
                <PeoplePicker roleId={v.batch.roleId} shopId={shopId} value={v.batch.people} onChange={(people) => bt({ people })} />
                <span className="t-meta mt-1 block">As soon as the refresher training is live.</span>
              </Q>
              <Q label="No batch formed?">
                <span className="flex flex-wrap items-center gap-3">
                  <Segmented value={v.batch.wait ? "auto" : "wait"} onChange={(x) => bt({ wait: x === "auto" ? v.batch.wait ?? { n: 7, unit: "days" } : undefined })} options={[{ value: "wait", label: "Keep waiting" }, { value: "auto", label: "Form it by itself" }]} />
                  {v.batch.wait && <><span className="font-semibold text-fg-2">after</span><LeadInput label="Wait before forming it" value={v.batch.wait} onChange={(wait) => bt({ wait })} /></>}
                </span>
                {v.batch.wait && <span className="t-meta mt-1 block">With everyone who is due, from the refresher date.</span>}
              </Q>
            </>
          )}
        </fieldset>
        {step === 1 && issues.length > 0 && <p className="font-semibold text-warn-ink">{issues[0]}</p>}
      </div>
    </Dialog>
  );
}
function SetupApprovals() {
  const { shopId, rows } = useShopTrainings();
  const docs = useWorkflows((s) => s.docs);
  const can = useCan("workflows");
  const [q, setQ] = useState("");
  const [wizard, setWizard] = useState<FlowUse | null>(null);
  const list = rows.filter((r) => matches(r.t, q));
  const tpls = useMemo(() => { void docs; return templatesOf("paper", shopId); }, [docs, shopId]);
  const usedBy = (id: string) => rows.filter((r) => templateOf(r.t) === id).length;
  return (
    <>
      {(["change", "action"] as const).map((g, gi) => (
        <section key={g} className="mb-6">
          <h2 className="t-section mb-3 !text-[1.5em]">{g === "change" ? "Changes" : "Actions"}</h2>
          <div className="grid grid-cols-4 gap-3">
            {FLOW_USES.filter((u) => u.group === g).map((u, i) => u.value === "paper" ? (
              <div key={u.value} className="flex min-h-[124px] flex-col gap-2 rounded-lg p-pad shadow-card" style={{ background: headBg(headTone(gi * 4 + i)) }}>
                <h3 className="t-section !text-[1.375em]">Tests</h3>
                {tpls.map(({ id, w }) => (
                  <Link key={id} to={`/workflows/${id}`} className="flex items-center gap-2 rounded-md bg-surface px-3 py-2 shadow-card hover:shadow-pop">
                    <span className="t-title flex-1 truncate">{w.name || "Untitled"}</span><Badge tone={usedBy(id) ? "primary" : "neutral"}>{usedBy(id)}</Badge>
                  </Link>
                ))}
                {!tpls.length && <Badge className="w-fit">Approved at once</Badge>}
                {can && <Button size="sm" variant="ghost" className="mt-auto w-fit" onClick={() => setWizard("paper")}><Plus /> New template</Button>}
              </div>
            ) : <UseCard key={u.value} use={u.value} shopId={shopId} tone={headTone(gi * 4 + i)} can={can} onAdd={() => setWizard(u.value)} />)}
            {g === "action" && <RefresherCard shopId={shopId} tone={headTone(gi * 4 + 4)} can={can} />}
          </div>
        </section>
      ))}
      {tpls.length > 0 && (
        <section className="mb-6">
          <ListHead title="Test template per training" q={q} setQ={setQ} shown={list.length} total={rows.length} />
          <ByHead shopId={shopId} rows={list} cols={2} keepEmpty={!q} empty={`No training matches "${q}"`}>
            {({ id, t, locked, edit }) => (
              <div className="flex items-center gap-3 rounded-[18px] px-3 py-2 hover:bg-subtle">
                <FormatTile format={t.format} />
                <Link to={`/trainings/${encodeURIComponent(id)}`} className="t-title min-w-0 flex-1 truncate hover:text-primary-text">{t.name}</Link>
                <Select className="w-52" aria-label={`Test template for ${t.name}`} disabled={locked} value={templateOf(t) ?? ""} onChange={(e) => edit((x) => withTemplate(x, "paper", e.target.value))}>
                  <option value="">No template</option>
                  {tpls.map((x) => <option key={x.id} value={x.id}>{x.w.name || "Untitled"}</option>)}
                </Select>
              </div>
            )}
          </ByHead>
        </section>
      )}
      {wizard && <SetupWizard use={wizard} shopId={shopId} onClose={() => setWizard(null)} onSaved={(id) => navigate(`/workflows/${id}`)} />}
    </>
  );
}

/** A shop admin's first visit: tick what needs approval, then set each new one up, one question at a time. */
function FirstVisit({ shopId, onClose }: { shopId: string; onClose: () => void }) {
  const has = (u: FlowUse) => (u === "paper" ? templatesOf("paper", shopId).length > 0 : !!singleFlow(u, shopId));
  const [pick, setPick] = useState<FlowUse[]>([]);
  const [queue, setQueue] = useState<FlowUse[] | null>(null);
  const finish = () => { useWorkflows.getState().setSetup(shopId, { ...getSetup(shopId), done: true }); onClose(); };
  useEffect(() => { if (queue && !queue.length) finish(); }, [queue]); // eslint-disable-line react-hooks/exhaustive-deps
  if (queue?.length) return <SetupWizard key={`${queue[0]}-${queue.length}`} use={queue[0]} shopId={shopId} onClose={() => setQueue(queue.slice(1))} />;
  if (queue) return null;
  return (
    <Dialog open onClose={finish} width={680} icon={<GitBranch />} title="What needs approval?" description="Not ticked: approved at once."
      footer={<><Button variant="ghost" onClick={finish}>Later</Button><Button variant="primary" onClick={() => setQueue(pick)}>Next <ArrowRight /></Button></>}>
      {(["change", "action"] as const).map((g) => (
        <div key={g} className="mb-3">
          <div className="t-label mb-1.5">{g === "change" ? "Changes" : "Actions"}</div>
          <div className="grid grid-cols-2 gap-2">
            {FLOW_USES.filter((u) => u.group === g).map((u) => { const set = has(u.value); const on = set || pick.includes(u.value); return (
              <div key={u.value} className={cn("flex items-center gap-3 rounded-md p-3 shadow-[inset_0_0_0_1.5px_var(--line)]", on && "bg-primary-soft shadow-[inset_0_0_0_2px_var(--primary)]")}>
                <span className="flex-1"><Checkbox checked={on} disabled={set} onChange={(v) => setPick(v ? [...pick, u.value] : pick.filter((x) => x !== u.value))}><span className="t-title">{u.label}</span></Checkbox></span>{set && <Badge tone="ok">Set</Badge>}
              </div>
            ); })}
          </div>
        </div>
      ))}
    </Dialog>
  );
}

function List() {
  const q = useQuery();
  const shopId = useSession((s) => s.shopId);
  const me = useMe();
  const setup = useSetup(shopId);
  const can = useCan("workflows");
  const [first, setFirst] = useState(false);
  // A shop admin's first visit opens the set-up once.
  useEffect(() => { if (!setup.done && can && rolesIn(me.id, shopId).includes("sadmin")) setFirst(true); }, [shopId]); // eslint-disable-line react-hooks/exhaustive-deps
  const cat = q.get("tab") === "content" ? "content" : "results";
  return (
    <Page title="Workflows" icon={<GitBranch />}>
      <Segmented value={cat} onChange={(v) => navigate(`/workflows?tab=${v}`, { replace: true })} className="mb-4 w-fit" options={[{ value: "results", label: "Evaluator and Approver" }, { value: "content", label: "Setup approvals" }]} />
      {cat === "results" ? <ResultsPerTraining /> : <SetupApprovals />}
      {first && <FirstVisit shopId={shopId} onClose={() => setFirst(false)} />}
    </Page>
  );
}
