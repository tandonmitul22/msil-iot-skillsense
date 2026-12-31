import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Award, BadgeCheck, Briefcase, Camera, Check, CircleSlash, ClipboardCheck, GraduationCap, HeartPulse, History, Home, Languages, MapPin, Phone, RotateCcw, ShieldCheck, Sparkles, ThumbsDown, ThumbsUp, TrendingUp, Undo2, UserRound, Wrench } from "lucide-react";
import { shopById } from "@/data/org";
import { cn } from "@/lib/cn";
import { navigate } from "@/lib/router";
import { fmtDate, plural } from "@/lib/util";
import { getMe, toast } from "@/store/core";
import { batchPath, isDone, missLabel, missText, missesOf, passMark, requiredFor, rewardsHeld, stateOf, useEvaluation, type Result, type TrainingState } from "@/store/evaluation";
import { useCan, useMasters } from "@/store/masters";
import { usePathways } from "@/store/pathways";
import { profileOf, usePhotos } from "@/store/profile";
import { isApi } from "@/api/mode";
import { readHrDetails } from "@/api/slices/profile";
import type { EmployeeDetails } from "@/api/schema";
import { usePeople, type Employee } from "@/store/people";
import { seatLabel, useStations } from "@/store/stations";
import { StationLevels } from "../stations/StationLevels";
import { rewardsOf, trainingById, useTrainings } from "@/store/trainings";
import { Badge, Button, Segmented, Select } from "@/ui";
import { CatBadge, HeadBar, Ring } from "@/ui/b";
import { Donut, HBars, HeatLegend, LineChart, heat } from "@/ui/charts";
import { ProfileAssessments } from "../assessments/Strips";

/* Digital employee profile: photo and basics, evaluations and analysis, trainings attended,
   strengths and weaknesses, personal and education details, and their MSIL history. */

const STATE: Record<TrainingState, { label: string; tone: "ok" | "bad" | "info" | "warn" | "d" | "neutral"; color: string }> = {
  passed: { label: "Passed", tone: "ok", color: "var(--ok)" }, failed: { label: "Not yet passed", tone: "bad", color: "var(--bad)" }, "in batch": { label: "In a batch", tone: "info", color: "var(--primary)" },
  pending: { label: "Not started", tone: "warn", color: "var(--line-strong)" }, "refresher due": { label: "Refresher due", tone: "d", color: "var(--lane-d)" }, skipped: { label: "Skipped", tone: "neutral", color: "var(--lane-a)" },
  "done elsewhere": { label: "Done elsewhere", tone: "neutral", color: "var(--lane-c)" }, "at station": { label: "OJT at the station", tone: "neutral", color: "var(--lane-a)" },
  "in series": { label: "Repeat tests running", tone: "info", color: "var(--info)" }, "de-skilled": { label: "De-skilled", tone: "bad", color: "var(--bad-ink)" }, retrain: { label: "Re-train", tone: "warn", color: "var(--warn)" },
};
const fmtD = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
const tenure = (iso: string) => { const m = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / (30.4 * 86_400_000))); return m < 1 ? "new joiner" : m < 12 ? `${m} months` : `${Math.floor(m / 12)} yr${m >= 24 ? "s" : ""}${m % 12 ? ` ${m % 12} mo` : ""}`; };

/** The person's photo, or their initials on their category colour until one is uploaded. */
export function Photo({ e, size = 40, editable }: { e: Employee; size?: number; editable?: boolean }) {
  const url = usePhotos((s) => s.photos[e.id]);
  const color = useMasters((s) => s.categories).find((c) => c.id === e.categoryId)?.color ?? "var(--primary)";
  const input = useRef<HTMLInputElement>(null);
  const initials = e.name.split(" ").map((w) => w[0]).join("").slice(0, 2);
  return (
    <span className="relative block shrink-0" style={{ width: size, height: size }}>
      {url ? <img src={url} alt={e.name} className="size-full rounded-full object-cover" />
        : (
          <svg viewBox="0 0 100 100" className="size-full rounded-full" role="img" aria-label={e.name}>
            <rect width="100" height="100" fill={`color-mix(in srgb, ${color} 22%, white)`} />
            <circle cx="50" cy="40" r="19" fill={`color-mix(in srgb, ${color} 45%, white)`} />
            <path d="M14 100c2-22 18-34 36-34s34 12 36 34z" fill={`color-mix(in srgb, ${color} 45%, white)`} />
            {size >= 56 && <text x="50" y="47" textAnchor="middle" fontSize="16" fontWeight="800" fill={color}>{initials}</text>}
            {size < 56 && <text x="50" y="58" textAnchor="middle" fontSize="34" fontWeight="800" fill={color}>{initials}</text>}
          </svg>
        )}
      {editable && (
        <>
          <button type="button" aria-label="Change photo" onClick={() => input.current?.click()} className="absolute right-0 bottom-0 grid size-9 place-items-center rounded-full bg-primary text-white shadow-card ring-3 ring-white hover:bg-primary-hover"><Camera className="size-4" /></button>
          <input ref={input} type="file" accept="image/*" className="hidden" onChange={(ev) => { const f = ev.target.files?.[0]; if (f) { usePhotos.getState().set(e.id, URL.createObjectURL(f)); toast("Photo updated", { tone: "ok" }); } ev.target.value = ""; }} />
        </>
      )}
    </span>
  );
}

const Card = ({ title, icon, tone, aside, children, className }: { title: ReactNode; icon: ReactNode; tone: string; aside?: ReactNode; children: ReactNode; className?: string }) => (
  <section className={cn("card-b flex min-w-0 flex-col", className)}>
    <HeadBar tone={tone}><span className="[&_svg]:size-5" style={{ color: `var(--${tone === "primary" ? "primary-text" : tone})` }}>{icon}</span><h2 className="t-section flex-1 truncate">{title}</h2>{aside}</HeadBar>
    <div className="flex flex-1 flex-col gap-3 p-4">{children}</div>
  </section>
);
const Fact = ({ icon, label, value }: { icon: ReactNode; label: string; value: ReactNode }) => (
  <div className="flex items-start gap-2.5 rounded-[14px] bg-subtle px-3 py-2.5">
    <span className="mt-0.5 text-fg-3 [&_svg]:size-4">{icon}</span>
    <span className="min-w-0"><span className="t-label block">{label}</span><span className="block font-semibold">{value === "" || value === null || value === undefined || value === false ? <span className="text-fg-3">Not recorded</span> : value}</span></span>
  </div>
);

type Tab = "summary" | "evaluations" | "trainings" | "details" | "history";

export function EmployeeProfile({ e }: { e: Employee }) {
  const cats = useMasters((s) => s.categories);
  const batches = useEvaluation((s) => s.batches);
  const results = useEvaluation((s) => s.results);
  const pw = usePathways((s) => s.docs);
  const tr = useTrainings((s) => s.docs);
  const can = useCan("people");
  const [tab, setTab] = useState<Tab>("summary");
  const levelEvents = useStations((s) => s.levels);
  // api build: the HR fields come from the server (GET .../profile); until it answers they read "Not recorded".
  const [hr, setHr] = useState<EmployeeDetails | null>(null);
  useEffect(() => {
    if (!isApi()) return;
    let live = true;
    setHr(null);
    readHrDetails(e.id).then((x) => { if (live) setHr(x); }, () => { if (live) setHr(null); });
    return () => { live = false; };
  }, [e.id]);
  const d = useMemo(() => profileOf(e, levelEvents.filter((l) => l.empId === e.id), hr), [e, levelEvents, hr]);
  const cat = cats.find((c) => c.id === e.categoryId);
  const rows = useMemo(() => { void pw; void tr; return requiredFor(e).map((t) => ({ t, ...stateOf(e, t, batches, results) })); }, [e, batches, results, pw, tr]);
  // Oldest first; on the same day a later re-training round comes after the earlier one.
  const mine = useMemo(() => results.filter((r) => r.empId === e.id).sort((a, b) => a.date.localeCompare(b.date) || (a.retrain?.round ?? 0) - (b.retrain?.round ?? 0)), [results, e.id]);
  const batchAvg = (r: Result) => { if (!r.batchId) return null; const xs = results.filter((x) => x.batchId === r.batchId); return xs.length ? Math.round(xs.reduce((a, x) => a + x.pct, 0) / xs.length) : null; };
  const latest = useMemo(() => { const m = new Map<string, Result>(); mine.forEach((r) => m.set(r.trainingId, r)); return [...m.values()]; }, [mine]);
  const subs = useMemo(() => latest.flatMap((r) => Object.entries(r.subs).map(([s, v]) => ({ s, t: trainingById(r.trainingId)?.name ?? "", v }))).sort((a, b) => b.v - a.v), [latest]);
  const doneN = rows.filter((r) => isDone(r.state)).length;
  const pct = rows.length ? Math.round((doneN / rows.length) * 100) : 0;
  // One number per training: its latest result (re-training rounds replace the earlier try, they are not extra trainings).
  const avg = latest.length ? Math.round(latest.reduce((a, r) => a + r.pct, 0) / latest.length) : null;
  const firstTry = mine.length ? Math.round((mine.filter((r) => r.pass && r.attempts === 1).length / mine.length) * 100) : null;
  const shop = shopById(e.shopId);
  const outcomes = useMasters((s) => s.outcomes);
  // Levels / badges / certificates held now: the training's reward, while it still counts as passed.
  // Rewards taken away by a deskilling (a qualification that expired and was not retested, or a failed retest) are shown apart.
  const lost = useMemo(() => { void tr; return rewardsHeld(e, results).lost.map((x) => ({ ...x, name: outcomes.find((o) => o.id === x.id)?.name ?? x.id })); }, [e, results, tr, outcomes]);
  const rewards = rows.filter((r) => r.state === "passed" || r.state === "refresher due").flatMap((r) => rewardsOf(r.t.rules).map((id) => ({ id, t: r.t.name, name: outcomes.find((o) => o.id === id)?.name ?? id }))).filter((x) => !lost.some((l) => l.id === x.id));

  return (
    <div className="flex flex-col gap-3">
      <section className="card-b overflow-hidden">
        <div className="h-16" style={{ background: `linear-gradient(90deg, color-mix(in srgb, ${cat?.color ?? "var(--primary)"} 26%, white), color-mix(in srgb, ${cat?.color ?? "var(--primary)"} 8%, white))` }} />
        <div className="-mt-10 flex flex-wrap items-end gap-5 px-5 pb-4">
          <span className="block shrink-0 rounded-full ring-4 ring-white"><Photo e={e} size={104} editable={can} /></span>
          <div className="min-w-0 flex-1 pb-1">
            <h1 className="t-page truncate">{e.name}</h1>
            <div className="mt-1.5 flex flex-wrap items-center gap-2 text-fg-2">
              <span className="num rounded-full bg-subtle px-2.5 py-0.5">{e.empId}</span>
              {cat && <span className="flex items-center gap-1.5 font-semibold"><CatBadge name={cat.name} color={cat.color} size={22} />{cat.name}</span>}
              {d.skillLevel && <Badge tone="ai">Skill {d.skillLevel}</Badge>}
              <span className="t-meta">Shift {e.shift || "not set"} · {shop.name}{d.line && ` · ${d.line}`} · joined {fmtD(e.joined)} ({tenure(e.joined)})</span>
            </div>
            {(rewards.length > 0 || lost.length > 0) && (
              <div className="mt-2 flex flex-wrap items-center gap-2">
                {rewards.map((x) => <Badge key={x.id + x.t} tone="award" title={`From ${x.t}`}><Award />{x.name}</Badge>)}
                {lost.map((x) => <Badge key={x.id} tone="bad" title={`Taken away: ${x.by} was not renewed`}><Award />{x.name} · deskilled</Badge>)}
              </div>
            )}
          </div>
          <div className="flex items-center gap-5 pb-1">
            <div className="flex items-center gap-2.5"><Ring pct={pct} size={64} stroke={7} color="var(--ok)"><span className="num text-[15px]">{pct}%</span></Ring><span><span className="t-label block">Must-do done</span><span className="font-semibold">{doneN} of {rows.length}</span></span></div>
            <div><span className="t-label block">Average score</span><span className="num text-[1.875em]" style={{ color: avg === null ? undefined : avg >= 80 ? "var(--ok)" : avg >= 65 ? "var(--accent-ink)" : "var(--bad)" }}>{avg === null ? "–" : `${avg}%`}</span></div>
            <div><span className="t-label block">Trainings attended</span><span className="num text-[1.875em]">{latest.length}</span></div>
          </div>
        </div>
      </section>

      <Segmented value={tab} onChange={setTab} className="self-start" options={[
        { value: "summary", label: "Summary" }, { value: "evaluations", label: <>Evaluations <span className="num text-fg-3">{mine.length}</span></> },
        { value: "trainings", label: "Trainings" }, { value: "details", label: "Personal & education" }, { value: "history", label: "MSIL history" },
      ]} />

      {tab === "summary" && (
        <div className="grid grid-cols-2 gap-3">
          <Card tone="ok" icon={<ThumbsUp />} title="Strong in">
            <HBars labelWidth={200} empty="No results yet" data={subs.filter((s) => s.v >= 80).slice(0, 5).map((s) => ({ key: s.t + s.s, label: s.s, note: s.t, value: s.v, color: "var(--ok)" }))} />
          </Card>
          <Card tone="bad" icon={<ThumbsDown />} title="Needs work on">
            <HBars labelWidth={200} empty={subs.length ? "Nothing below 75%" : "No results yet"} data={[...subs].reverse().filter((s) => s.v < 75).slice(0, 5).map((s) => ({ key: s.t + s.s, label: s.s, note: s.t, value: s.v, color: s.v < 60 ? "var(--bad)" : "var(--accent)" }))} />
          </Card>
          <Card tone="primary" icon={<TrendingUp />} title="Scores over time" className="col-span-2">
            {mine.length ? <LineChart labels={mine.slice(-10).map((r) => (trainingById(r.trainingId)?.name ?? "").split(" ")[0])} series={[
              { name: "Their score", color: "var(--primary)", points: mine.slice(-10).map((r) => r.pct) },
              { name: "Batch average", color: "var(--lane-c)", points: mine.slice(-10).map(batchAvg) },
              { name: "Pre-test", color: "var(--accent)", points: mine.slice(-10).map((r) => r.pre ?? null) },
            ]} /> : <p className="text-fg-3">No results yet.</p>}
          </Card>
          <Card tone="ai" icon={<ClipboardCheck />} title="Pathway progress">
            <Donut sub="must-do" center={rows.length} parts={(Object.keys(STATE) as TrainingState[]).map((s) => ({ label: STATE[s].label, value: rows.filter((r) => r.state === s).length, color: STATE[s].color })).filter((p) => p.value)} />
          </Card>
          <Card tone="lane-c" icon={<Sparkles />} title="At a glance">
            <div className="grid grid-cols-2 gap-2">
              <Fact icon={<BadgeCheck />} label="Passed first time" value={firstTry === null ? "–" : `${firstTry}%`} />
              <Fact icon={<ShieldCheck />} label="Days without incident" value={d.safetyDays} />
              <Fact icon={<Briefcase />} label="Attendance (12 months)" value={d.attendance === null ? "" : `${d.attendance}%`} />
              <Fact icon={<Wrench />} label="Kaizens given" value={d.kaizens} />
            </div>
            {rows.filter((r) => ["in batch", "refresher due", "de-skilled", "retrain", "in series"].includes(r.state)).map((r) => (
              <button key={r.t.id} type="button" disabled={!r.batch} onClick={() => r.batch && navigate(batchPath(r.batch))} className="flex items-center gap-2 rounded-[14px] bg-subtle px-3 py-2 text-left enabled:hover:bg-hover">
                {r.state === "in batch" ? <ClipboardCheck className="size-4 text-primary-text" /> : <RotateCcw className="size-4 text-lane-d" />}
                <span className="min-w-0 flex-1"><span className="block truncate font-semibold">{r.t.name}</span>{r.note && <span className="t-meta block truncate">{r.note}</span>}</span>
                <Badge tone={STATE[r.state].tone}>{r.state === "refresher due" && r.due ? `Refresher ${fmtD(r.due)}` : r.state === "in series" && r.due ? `Next test ${fmtD(r.due)}` : STATE[r.state].label}</Badge>
              </button>
            ))}
          </Card>
        </div>
      )}

      {tab === "summary" && <div className="grid grid-cols-2 gap-3 empty:hidden"><ProfileAssessments empId={e.id} /><StationLevels e={e} can={can} /></div>}
      {tab === "evaluations" && <Evaluations mine={mine} batchAvg={batchAvg} />}
      {tab === "trainings" && <Trainings e={e} rows={rows} mine={mine} can={can} />}
      {tab === "details" && <Details e={e} d={d} can={can} />}
      {tab === "history" && <Timeline d={d} mine={mine} />}
    </div>
  );
}

/** Every result: score against the batch, pre-test, attempts; and the sub-topic matrix. */
function Evaluations({ mine, batchAvg }: { mine: Result[]; batchAvg: (r: Result) => number | null }) {
  if (!mine.length) return <section className="card-b p-6 text-center text-fg-3">No evaluations yet.</section>;
  const list = [...mine].reverse();
  const passOf = (r: Result) => { const t = trainingById(r.trainingId); return t ? passMark(t) : 70; };
  return (
    <div className="flex flex-col gap-3">
      <Card tone="primary" icon={<ClipboardCheck />} title="Results">
        <table className="w-full">
          <thead className="border-b border-line"><tr>{["Training", "Date", "Pre-test", "Score", "Batch average", "Attempts", "Result"].map((h, i) => <th key={h} className={cn("t-label px-2 pb-2 font-bold", i === 0 ? "text-left" : "text-center")}>{h}</th>)}</tr></thead>
          <tbody>
            {list.map((r) => {
              const a = batchAvg(r);
              const diff = a === null ? null : r.pct - a;
              const ms = r.pass ? [] : missesOf(trainingById(r.trainingId), r.subs);
              // Not yet with a good total: red, and the sub-topic that missed its own mark is named.
              const h = ms.length ? { bg: "var(--bad)", fg: "#fff" } : heat(r.pct, passOf(r));
              return (
                <tr key={r.id} className="border-b border-line last:border-0">
                  <td className="px-2 py-2"><span className="block font-semibold">{trainingById(r.trainingId)?.name}</span>{r.kind === "refresher" && <Badge tone="d"><RotateCcw />Refresher</Badge>}</td>
                  <td className="t-meta px-2 text-center">{fmtD(r.date)}</td>
                  <td className="num px-2 text-center text-fg-3">{r.pre !== undefined ? `${r.pre}%` : "–"}</td>
                  <td className="px-2 text-center"><span className="num inline-grid h-8 min-w-14 place-items-center rounded-[8px] px-2" style={{ background: h.bg, color: h.fg }}>{r.pct}%</span></td>
                  <td className="px-2 text-center">{a === null ? <span className="t-meta">–</span> : <span className="num">{a}% <span className={cn("text-[0.875em]", diff! >= 0 ? "text-ok" : "text-bad")}>{diff! >= 0 ? "+" : ""}{diff}</span></span>}</td>
                  <td className="num px-2 text-center">{r.attempts}</td>
                  <td className="px-2 text-center"><Badge tone={r.pass ? "ok" : "bad"} title={ms.length ? missText(ms) : undefined}>{r.pass ? "Pass" : "Not yet"}</Badge>{ms.length > 0 && <span className="t-meta mt-0.5 block text-bad">{missLabel(ms)}</span>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </Card>
      <Card tone="accent" icon={<Sparkles />} title="Training × sub-topic" aside={<HeatLegend />}>
        <div className="flex flex-col gap-2">
          {list.filter((r) => Object.keys(r.subs).length).map((r) => (
            <div key={r.id} className="grid grid-cols-[200px_minmax(0,1fr)] items-center gap-3">
              <span className="min-w-0"><span className="block truncate font-semibold">{trainingById(r.trainingId)?.name}</span><span className="t-meta">{fmtD(r.date)}</span></span>
              <span className="flex flex-wrap gap-1.5">{Object.entries(r.subs).map(([s, v]) => { const h = heat(v, passOf(r)); return <span key={s} title={s} className="flex items-center gap-2 rounded-[10px] px-2.5 py-1.5" style={{ background: h.bg, color: h.fg }}><span className="max-w-[160px] truncate text-[0.875em] font-semibold">{s}</span><span className="num">{v}</span></span>; })}</span>
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}

/** Pathway trainings with where they stand (mark done elsewhere / skip, as before), and batches attended. */
function Trainings({ e, rows, mine, can }: { e: Employee; rows: { t: NonNullable<ReturnType<typeof trainingById>>; state: TrainingState; result?: Result; batch?: { id: string }; due?: string; note?: string }[]; mine: Result[]; can: boolean }) {
  const batches = useEvaluation((s) => s.batches);
  const P = usePeople.getState();
  const me = getMe().name;
  return (
    <div className="grid grid-cols-[minmax(0,3fr)_minmax(0,2fr)] gap-3">
      <Card tone="primary" icon={<ClipboardCheck />} title="Pathway trainings" aside={<span className="t-meta">{plural(rows.length, "must-do")}</span>}>
        <ul className="flex flex-col gap-1.5">
          {rows.map((r) => {
            const o = e.overrides[r.t.id];
            return (
              <li key={r.t.id} className="flex items-center gap-3 rounded-[14px] bg-subtle px-3 py-2">
                <span className="h-8 w-1.5 shrink-0 rounded-full" style={{ background: STATE[r.state].color }} />
                <span className="min-w-0 flex-1"><span className={cn("block truncate font-semibold", o?.status === "skip" && "text-fg-3 line-through")}>{r.t.name}</span><span className="t-meta block truncate">{o ? `${o.reason} · ${o.by}` : [r.result && fmtD(r.result.date), r.note, r.due && (r.state === "in series" ? `next test ${fmtD(r.due)}` : `refresher ${fmtD(r.due)}`)].filter(Boolean).join(" · ") || " "}</span></span>
                {r.result && <span className="num">{r.result.pct}%</span>}
                <Badge tone={STATE[r.state].tone}>{STATE[r.state].label}</Badge>
                {r.batch && <Button size="sm" variant="ghost" onClick={() => navigate(batchPath(r.batch!))}>Batch</Button>}
                {can && (o ? <Button size="icon-sm" variant="ghost" aria-label="Undo" onClick={() => P.override([e.id], [r.t.id], null)}><Undo2 /></Button>
                  : r.state === "pending" && <><Button size="sm" variant="ghost" onClick={() => P.override([e.id], [r.t.id], { status: "done", reason: "Marked completed", by: me, at: new Date().toISOString() })}><Check /> Done</Button><Button size="sm" variant="ghost" onClick={() => P.override([e.id], [r.t.id], { status: "skip", reason: "Not needed", by: me, at: new Date().toISOString() })}><CircleSlash /> Skip</Button></>)}
              </li>
            );
          })}
          {!rows.length && <p className="text-fg-3">No live pathway for this category yet.</p>}
        </ul>
      </Card>
      <Card tone="lane-c" icon={<History />} title="Batches attended" aside={<span className="t-meta">{mine.length}</span>}>
        <ol className="relative flex flex-col gap-3 border-l-2 border-line pl-4">
          {[...mine].reverse().map((r) => { const b = batches.find((x) => x.id === r.batchId); return (
            <li key={r.id} className="relative">
              <span className="absolute top-1.5 -left-[23px] size-3 rounded-full ring-3 ring-white" style={{ background: r.pass ? "var(--ok)" : "var(--bad)" }} />
              <button type="button" disabled={!b} onClick={() => b && navigate(batchPath(b))} className="w-full text-left enabled:hover:text-primary-text">
                <span className="flex items-center gap-2"><span className="truncate font-semibold">{trainingById(r.trainingId)?.name}</span><span className="num ml-auto">{r.pct}%</span></span>
                <span className="t-meta">{fmtD(r.date)}{b ? ` · ${b.venue}` : " · uploaded by HR"}</span>
              </button>
            </li>
          ); })}
          {!mine.length && <p className="text-fg-3">None yet.</p>}
        </ol>
      </Card>
    </div>
  );
}

function Details({ e, d, can }: { e: Employee; d: ReturnType<typeof profileOf>; can: boolean }) {
  const seat = useStations((s) => s.seats.find((x) => x.empId === e.id));
  const cats = useMasters((s) => s.categories);
  const P = usePeople.getState();
  return (
    <div className="grid grid-cols-2 gap-3">
      <Card tone="primary" icon={<UserRound />} title="Personal">
        <div className="grid grid-cols-2 gap-2">
          <Fact icon={<UserRound />} label="Date of birth" value={d.dob && `${fmtD(d.dob)} · ${d.age} yrs`} />
          <Fact icon={<UserRound />} label="Gender" value={d.gender} />
          <Fact icon={<HeartPulse />} label="Blood group" value={d.blood} />
          <Fact icon={<Phone />} label="Mobile" value={d.mobile} />
          <Fact icon={<Phone />} label="Emergency contact" value={d.emergency} />
          <Fact icon={<Home />} label="Home town" value={d.home} />
          <Fact icon={<Languages />} label="Languages" value={d.languages.join(", ")} />
          <Fact icon={<Briefcase />} label="Record from" value={e.source === "HR" ? "HR system" : e.source === "Upload" ? "File upload" : "Added by hand"} />
        </div>
      </Card>
      <Card tone="lane-c" icon={<Briefcase />} title="Work">
        <div className="grid grid-cols-2 gap-2">
          <Fact icon={<MapPin />} label="Line" value={d.line} />
          <Fact icon={<Wrench />} label="Station" value={seat ? `${seatLabel(seat)}, group ${seat.group}` : d.station} />
          <Fact icon={<Briefcase />} label="Designation" value={d.designation} />
          <Fact icon={<Briefcase />} label="Contract" value={d.contract} />
        </div>
        {can && (
          <div className="flex flex-wrap items-center gap-3 rounded-[14px] bg-subtle px-3 py-2.5">
            <span className="t-label">Category</span><Select className="w-48" value={e.categoryId} onChange={(ev) => P.update(e.id, { categoryId: ev.target.value })}>{cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select>
            <span className="t-label">Shift</span><Select className="w-24" value={e.shift} onChange={(ev) => P.update(e.id, { shift: ev.target.value as Employee["shift"] })}>{!e.shift && <option value="">Not set</option>}{["A", "B", "C"].map((s) => <option key={s}>{s}</option>)}</Select>
          </div>
        )}
      </Card>
      <Card tone="accent" icon={<GraduationCap />} title="Education" className="col-span-2">
        <div className="grid grid-cols-3 gap-3">
          {!d.education.length && <p className="text-fg-3">Not recorded</p>}
          {d.education.map((x) => (
            <div key={`${x.level}|${x.subject}|${x.year}`} className="flex items-start gap-3 rounded-[16px] bg-subtle p-3">
              <span className="grid size-11 shrink-0 place-items-center rounded-[14px] bg-accent-soft text-accent-ink"><GraduationCap className="size-5" /></span>
              <span className="min-w-0"><span className="block font-bold">{[x.level, x.subject].filter(Boolean).join(" · ")}</span>{x.place && <span className="t-meta block truncate">{x.place}</span>}{(x.year || x.score) && <span className="mt-1 flex gap-2">{x.year && <Badge>{x.year}</Badge>}{x.score && <Badge tone="ok">{x.score}</Badge>}</span>}</span>
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}

/** MSIL history: joining, moves, levels, certificates, awards and trainings passed, newest first. */
function Timeline({ d, mine }: { d: ReturnType<typeof profileOf>; mine: Result[] }) {
  const ICON = { join: <Briefcase />, move: <MapPin />, role: <BadgeCheck />, cert: <Award />, award: <Award />, level: <TrendingUp />, training: <ClipboardCheck /> } as const;
  const TONE = { join: "primary", move: "lane-c", role: "ai", cert: "accent", award: "accent", level: "ok", training: "lane-a" } as const;
  const items = [...d.history.map((h) => ({ ...h, sub: h.place })), ...mine.filter((r) => r.pass).map((r) => ({ date: r.date, kind: "training" as const, title: `Passed ${trainingById(r.trainingId)?.name}${r.kind === "refresher" ? " (refresher)" : ""}`, sub: `${r.pct}%` }))].sort((a, b) => b.date.localeCompare(a.date));
  return (
    <Card tone="ai" icon={<History />} title="MSIL history">
      <ol className="flex flex-col">
        {items.map((h, i) => (
          <li key={i} className="grid grid-cols-[110px_40px_minmax(0,1fr)] items-start gap-2">
            <span className="t-meta pt-2.5 text-right">{fmtDate(h.date)}</span>
            <span className="flex h-full flex-col items-center">
              <span className="grid size-9 shrink-0 place-items-center rounded-full [&_svg]:size-4" style={{ background: `var(--${TONE[h.kind]}-soft)`, color: `var(--${TONE[h.kind] === "primary" ? "primary-text" : TONE[h.kind]})` }}>{ICON[h.kind]}</span>
              {i < items.length - 1 && <span className="w-0.5 flex-1 bg-line" />}
            </span>
            <span className="pt-1.5 pb-4"><span className="block font-semibold">{h.title}</span>{h.sub && <span className="t-meta">{h.sub}</span>}</span>
          </li>
        ))}
      </ol>
    </Card>
  );
}
