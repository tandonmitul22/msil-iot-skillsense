import { useMemo, useState } from "react";
import { ArrowDown, ArrowUp, Archive, Check, Clock, History, Lightbulb, ListChecks, Lock, LockOpen, Pencil, Plus, RotateCcw, Route, ScrollText, Send, Settings2, Trash2, TriangleAlert, Undo2, Users, X } from "lucide-react";
import { Page } from "@/app/Page";
import { shopById, stepPeople } from "@/data/org";
import { useNotices } from "@/store/notices";
import { Link, navigate, useQuery } from "@/lib/router";
import { uid } from "@/lib/util";
import { useMe } from "@/store/core";
import { useCan, useMasters } from "@/store/masters";
import { occurrenceOffsets, pathwayKey, scopeFor, usePathways } from "@/store/pathways";
import { linkSubtopics, makeRefresherTraining, minDaysOf, refresherCloseWarning, refresherOverwrites, spacingLabel, trainingDays, updateRefresher, type DayGapUnit, type DaySpacing } from "@/store/trainings";
import { Segmented } from "@/ui";
import { changeKind, formatForHead, groupNames, headNote, nameProblems, shopOf, trainingBadge, trainingBundle, trainingDiff, trainingIssues, useHeads, useTrainingDoc, useTrainings, type Training } from "@/store/trainings";
import { approvalLine, chainText } from "@/store/approvals";
import { useRefreshers } from "@/store/refreshers";
import { docState, working } from "@/store/versioned";
import { Badge, Button, Checkbox, EmptyState, Input, Stepper, Textarea } from "@/ui";
import { CatBadge, Tile } from "@/ui/b";
import { Dialog, HoldButton } from "@/ui/overlay";
import { HistorySheet } from "@/ui/HistorySheet";
import { SubmitBody } from "@/ui/SubmitBody";
import { Field, FormatTile, Panel } from "../shared/bits";
import { RulesForm, SubPassList } from "../shared/Rules";
import { CategoryPicker } from "./CategoryPicker";
import { MaterialCard } from "./Material";

export default function TrainingPage({ id }: { id: string }) {
  const d = useTrainingDoc(id);
  const all = useTrainings((s) => s.docs);
  const logs = useTrainings((s) => s.logs[id]);
  const shopId = shopOf(id);
  const heads = useHeads(shopId);
  const can = useCan("trainings");
  const me = useMe();
  const cats = useMasters((s) => s.categories);
  const pathways = usePathways((s) => s.docs);
  const rTasks = useRefreshers((s) => s.tasks);
  const notices = useNotices((s) => s.list);
  const [hist, setHist] = useState(false);
  const [send, setSend] = useState(false);
  const [ask, setAsk] = useState(false); // standard training: "update the refresher too?" before the send dialog
  const [updated, setUpdated] = useState(false);
  const [closing, setClosing] = useState(useQuery().get("close") === "1");
  const [newSub, setNewSub] = useState("");
  const t0 = d ? working(d) : null;
  // One pathway per category: the training is in the pathway of every category it applies to.
  const usedIn = useMemo(() => (t0?.categories ?? []).map((c) => {
    const key = pathwayKey(scopeFor(shopById(shopId), c));
    const p = pathways[key];
    return { categoryId: c, key, exists: !!p, live: !!p?.live };
  }), [t0, pathways, shopId]);
  if (!d || !t0) return <Page crumbs={[{ label: "Trainings", to: "/trainings" }, { label: "Not found" }]}><EmptyState title="This training does not exist" action={<Button onClick={() => navigate("/trainings")}>Back to Trainings</Button>} /></Page>;
  const t = t0;
  const state = docState(d);
  const kind = changeKind(d);
  // Corporate-locked trainings: only the central team may change them (and lock or unlock any training).
  const central = me.roleIds.includes("central");
  const locked = !can || (!!t.locked && !central) || !!d.requestId || !!t.closed;
  const T = useTrainings.getState();
  const edit = (fn: (x: Training) => Training) => !locked && T.edit(id, fn);
  const own = Object.entries(all).filter(([k]) => shopOf(k) === shopId && k !== id).map(([, x]) => working(x)).filter((x) => x && !x.closed).map((x) => x!.name);
  // A refresher training is named after its main training on purpose: no "similar name" warning.
  const names = t.source === "Enterprise" || t.refresherFor ? { blocking: [], warnings: [], suggestion: undefined } : nameProblems(t.name, own, groupNames(shopById(shopId), all));
  const issues = trainingIssues(t, heads, all);
  const badge = trainingBadge(d);
  const diff = trainingDiff(d.live, d.draft, heads);
  // Refresher trainings are trainings of their own (24 Dec): the main training links to its refresher, and back.
  const mainDoc = t.refresherFor ? all[t.refresherFor] : undefined;
  const review = t.refresherFor ? rTasks.find((x) => x.step === "review" && x.status === "open" && x.trainingId === t.refresherFor && x.people.includes(me.id)) : undefined;
  const refEntry = t.refresherFor ? undefined : Object.entries(all).find(([, x]) => { const w = working(x); return w?.refresherFor === id && !w.closed; });
  const refresherLink = t.refresherFor ? undefined : refEntry ? (
    <Link to={`/trainings/${encodeURIComponent(refEntry[0])}`} className="flex items-center gap-2 rounded-[14px] bg-subtle px-3 py-2 hover:bg-hover">
      <RotateCcw className="size-4 text-lane-d" /><span className="flex-1 font-semibold">{working(refEntry[1])!.name}</span><Badge tone={trainingBadge(refEntry[1]).tone}>{trainingBadge(refEntry[1]).label}</Badge>
    </Link>
  ) : (
    <div className="flex items-center gap-2 rounded-[14px] bg-subtle px-3 py-2">
      <RotateCcw className="size-4 text-fg-3" /><span className="flex-1 text-fg-2">Refresher training not made yet</span>
      {can && d.live && !t.closed && <Button size="sm" onClick={() => { const rid = makeRefresherTraining(id); if (rid) navigate(`/trainings/${encodeURIComponent(rid)}`); }}><Plus /> Make it now</Button>}
    </div>
  );
  // Standard and refresher go together. refId = the refresher of this training (when it can still change); `both` = on the refresher page while the standard training waits to be sent.
  const refId = refEntry && !refEntry[1].requestId ? refEntry[0] : undefined;
  const both = !!t.refresherFor && !!mainDoc?.draft && !mainDoc.requestId;
  const sendIds = both ? (d.draft ? [t.refresherFor!, id] : [t.refresherFor!]) : refId && all[refId].draft ? [id, refId] : [id];
  const refName = refEntry ? working(refEntry[1])!.name : "";
  const overwrites = refId ? refresherOverwrites(id) : [];
  const sendLabel = both ? `Send both for ${changeKind(mainDoc!).toLowerCase()}` : `Send ${kind}`;
  const bundle = send ? trainingBundle(sendIds) : null;
  // When the training was made: its first version, or its first log line (a new draft).
  const created = [...d.history.map((h) => h.at), ...(logs ?? []).map((l) => l.at)].filter(Boolean).sort()[0];

  return (
    <Page crumbs={[{ label: "Trainings", to: "/trainings" }, { label: t.name || "New training" }]} icon={<FormatTile format={t.format} size={44} className="rounded-[16px]" />}
      meta={<><Badge tone={badge.tone}>{badge.label}</Badge>{t.locked && <Badge><Lock /> Corporate locked</Badge>}{created && <span className="t-meta">Created {new Date(created).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" })}</span>}</>}
      actions={<>
        <Button variant="ghost" onClick={() => setHist(true)}><History /> History</Button>
        {central && can && !d.requestId && !t.closed && <Button variant="ghost" onClick={() => edit((x) => ({ ...x, locked: !x.locked, sourceDetail: !x.locked ? x.sourceDetail ?? "Corporate L&D" : x.sourceDetail }))}>{t.locked ? <><LockOpen /> Unlock</> : <><Lock /> Corporate lock</>}</Button>}
        {can && d.live && (!t.locked || central) && !d.draft && !d.requestId && !d.live.closed && <Button variant="danger" onClick={() => setClosing(true)}><Archive /> Close</Button>}
        {can && d.draft && !d.requestId && <HoldButton variant="ghost" onDone={() => { T.discard(id); if (!d.live) navigate("/trainings"); }} label={d.live ? "Discard the draft" : "Drop this new training"}><Trash2 /> {d.live ? "Discard" : "Drop"}</HoldButton>}
        {can && !d.requestId && (d.draft || both) && <Button variant="primary" size="lg" onClick={() => { setUpdated(false); if (refId && d.draft) setAsk(true); else setSend(true); }}><Send /> {sendLabel}</Button>}
        {d.requestId && <Link to={`/approvals/${d.requestId}`} className="inline-flex h-ctl items-center gap-2 rounded-full bg-info-soft px-4 font-bold text-info"><Clock className="size-4" /> In review</Link>}
      </>}>
      {d.sentBack && <div className="mb-3 flex items-start gap-3 rounded-[18px] bg-warn-soft px-4 py-3 text-warn"><Undo2 className="mt-0.5 size-5" /><span><b>Returned by {d.sentBack.by}</b> · {d.sentBack.note}</span></div>}
      {t.closed && !d.live?.closed && <div className="mb-3 flex items-center gap-3 rounded-[18px] bg-bad-soft px-4 py-3 text-bad"><Archive className="size-5" /><span className="flex-1"><b>Close requested.</b> It leaves {usedIn.length ? `the ${usedIn.map((u) => cats.find((c) => c.id === u.categoryId)?.name ?? u.categoryId).join(", ")} pathway${usedIn.length > 1 ? "s" : ""}` : "no pathway"} after approval.</span>{!d.requestId && can && <Button size="sm" onClick={() => T.discard(id)}><Undo2 /> Keep it</Button>}</div>}
      {/* One banner for every read-only reason: why, who owns it, and the next step (28 Dec). */}
      {locked && !(t.closed && !d.live?.closed) && (() => {
        const sent = notices.find((n) => n.key === `edit:${id}` && n.by === me.name);
        const owner = t.sourceDetail ?? "Corporate L&D";
        const request = () => {
          const people = stepPeople("central", shopId).map((p) => p.id);
          useNotices.getState().push({ shopId, kind: "info", people, title: `${me.name} asks to edit ${t.name}`, sub: `Corporate locked training of ${owner}`, to: `/trainings/${encodeURIComponent(id)}`, by: me.name, key: `edit:${id}` });
        };
        const why = d.live?.closed ? { icon: <Archive className="size-5" />, head: "Closed. History is kept.", sub: "It is no longer used. Ask the central team if it should come back.", ask: true }
          : d.requestId ? { icon: <Clock className="size-5" />, head: "In review. You cannot edit it until it is approved or returned.", sub: "The approver is notified.", ask: false }
          : t.locked && !central ? { icon: <Lock className="size-5" />, head: "Corporate locked: live and shared by every shop.", sub: `Owner: ${owner} (central team). Only they can change it.`, ask: true }
          : !can ? { icon: <Lock className="size-5" />, head: "View only: your role cannot edit trainings.", sub: "Ask the training owner of your shop.", ask: false } : null;
        if (!why) return null;
        return (
          <div className="mb-3 flex flex-wrap items-center gap-3 rounded-[18px] bg-subtle px-4 py-3 text-fg-2">
            <span className="shrink-0">{why.icon}</span>
            <span className="min-w-0 flex-1"><b className="text-fg">{why.head}</b> {why.sub}</span>
            {d.requestId && <Link to={`/approvals/${d.requestId}`} className="font-bold text-primary-text">Open the request</Link>}
            {why.ask && (sent ? <Badge tone="ok"><Check /> Request sent to {owner}</Badge> : <Button size="sm" variant="primary" onClick={request}><Send /> Request edit</Button>)}
          </div>
        );
      })()}
      {t.locked && central && <div className="mb-3 flex items-center gap-2 rounded-[18px] bg-subtle px-4 py-3 text-fg-2"><Lock className="size-5" />Corporate locked. Only the central team can change it.</div>}
      {/* Refresher workflow (optional step): asked to check this refresher training before its next round. */}
      {review && (
        <div className="mb-3 flex flex-wrap items-center gap-3 rounded-[18px] bg-info-soft px-4 py-3 text-info">
          <RotateCcw className="size-5 shrink-0" />
          <span className="flex-1"><b>Check this refresher training for updates</b> (due {new Date(review.due).toLocaleDateString("en-GB", { day: "2-digit", month: "short" })}). Change anything that needs it and send it, or confirm it is fine. The batch is notified once you confirm, or after the wait.</span>
          <Button size="sm" variant="primary" onClick={() => useRefreshers.getState().reviewed(review.id)}><Check /> No changes needed</Button>
        </div>
      )}
      {state === "draft" && kind === "Add" && (
        <div className="mb-3 flex items-center gap-3 rounded-[18px] bg-ok-soft px-4 py-3 text-ok">
          <Plus className="size-5 shrink-0" />
          <span className="flex-1">
            <b>Draft{t.source !== "Shop" && t.sourceDetail ? `, copied from ${t.source === "WIS engine" ? "the WIS engine" : t.sourceDetail}` : ""}.</b>{" "}
            Change anything you need below, then press <b>Send Add</b> (top right). It joins the library after approval.
          </span>
        </div>
      )}

      <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-3">
        <div className="flex flex-col gap-3">
          <Panel title="Basics" tone="primary" icon={<Settings2 />}>
            <fieldset disabled={locked} className="flex flex-col gap-5">
              <Field label="Name">
                <Input value={t.name} onChange={(e) => edit((x) => ({ ...x, name: e.target.value }))} className="h-12 text-[1.125em] font-bold" />
                {(names.blocking.length > 0 || names.warnings.length > 0) && (
                  <div className="mt-2 flex flex-col gap-1">
                    {names.blocking.map((b) => <span key={b} className="flex items-center gap-2 font-semibold text-bad"><X className="size-4" />{b}</span>)}
                    {names.warnings.map((b) => <span key={b} className="flex items-center gap-2 font-semibold text-warn"><TriangleAlert className="size-4" />{b}</span>)}
                    {names.suggestion && !locked && <Button size="sm" variant="soft" className="w-fit" onClick={() => edit((x) => ({ ...x, name: names.suggestion!.name }))}><Lightbulb /> Use "{names.suggestion.name}"</Button>}
                  </div>
                )}
              </Field>
              {t.refresherFor ? (
                <Field label="Refresher of">
                  <Link to={`/trainings/${encodeURIComponent(t.refresherFor)}`} className="flex w-fit items-center gap-2 rounded-full bg-lane-d-soft px-4 py-2 font-bold text-lane-d-ink hover:opacity-90"><RotateCcw className="size-4" />{(mainDoc && working(mainDoc)?.name) ?? t.refresherFor}</Link>
                  <span className="t-meta mt-1.5 block">The people due for its refresher take this training.</span>
                </Field>
              ) : (
                <Field label="Applies to" aside={<span className="t-meta">same rules for every category</span>}>
                  <CategoryPicker disabled={locked} value={t.categories} onChange={(categories) => edit((x) => ({ ...x, categories }))} all={!!t.forAll} onAll={(forAll) => edit((x) => ({ ...x, forAll }))} />
                  {!t.categories.length && !t.forAll && <span className="mt-1.5 flex items-center gap-1.5 font-semibold text-bad"><X className="size-4" />Pick categories, or For all</span>}
                </Field>
              )}
              <Field label="List section" aside={<span className="t-meta">where it sits in the Trainings list</span>}>
                <div className="grid grid-cols-3 gap-2">{heads.map((h) => <Tile key={h.id} compact disabled={locked} on={t.headId === h.id} onClick={() => edit((x) => ({ ...x, headId: h.id }))} label={h.name} note={headNote(h)} />)}</div>
              </Field>
              {/* Per training, not a list section. Which stations it covers is defined later. */}
              <Field label="Station specific">
                <Segmented disabled={locked} value={t.stationSpecific ? "yes" : "no"} onChange={(v) => edit((x) => ({ ...x, stationSpecific: v === "yes", format: v === "yes" ? "On the floor" : x.format === "On the floor" ? formatForHead() : x.format }))}
                  options={[{ value: "no", label: "No" }, { value: "yes", label: "Yes" }]} />
              </Field>
              {!t.refresherFor && <Checkbox disabled={locked} checked={!!t.enterprise} onChange={(on) => edit((x) => ({ ...x, enterprise: on || undefined }))}>Enterprise training (required for everyone)</Checkbox>}
              <Field label="Duration"><Stepper disabled={locked} value={t.hours} min={0} max={200} step={0.25} suffix="h" onChange={(hours) => edit((x) => ({ ...x, hours }))} label="Hours" /></Field>
              {/* No end date: a batch runs at least this many days; the trainer sets its real days and tests. */}
              <Field label="Minimum days"><Stepper disabled={locked} value={minDaysOf(t)} min={1} max={90} suffix="d" onChange={(minDays) => edit((x) => ({ ...x, minDays }))} label="Minimum days" /></Field>
              {t.source !== "Shop" && <span className="t-meta">From {t.source}{t.sourceDetail ? ` · ${t.sourceDetail}` : ""}</span>}
            </fieldset>
          </Panel>

          <Panel title="Sub-topics" tone="ok" icon={<ListChecks />} aside={<span className="t-meta">pass rules are under Rules</span>}>
            <ol className="flex flex-col gap-1.5">
              {t.subtopics.map((s, i) => (
                <li key={s.id} className="flex flex-wrap items-center gap-2 rounded-[14px] bg-subtle px-3 py-2">
                  <span className="num grid size-6 place-items-center rounded-full bg-surface text-[12px] shadow-card">{i + 1}</span>
                  <Input disabled={locked} value={s.title} onChange={(e) => edit((x) => ({ ...x, subtopics: x.subtopics.map((y) => (y.id === s.id ? { ...y, title: e.target.value } : y)) }))} className="min-w-[180px] flex-1" />
                  {!locked && <span className="flex">
                    <Button size="icon-sm" variant="ghost" aria-label="Up" disabled={i === 0} onClick={() => edit((x) => { const n = [...x.subtopics]; [n[i - 1], n[i]] = [n[i], n[i - 1]]; return { ...x, subtopics: n }; })}><ArrowUp /></Button>
                    <Button size="icon-sm" variant="ghost" aria-label="Down" disabled={i === t.subtopics.length - 1} onClick={() => edit((x) => { const n = [...x.subtopics]; [n[i + 1], n[i]] = [n[i], n[i + 1]]; return { ...x, subtopics: n }; })}><ArrowDown /></Button>
                    <Button size="icon-sm" variant="ghost" aria-label="Remove" onClick={() => edit((x) => ({ ...x, subtopics: x.subtopics.filter((y) => y.id !== s.id) }))}><Trash2 /></Button>
                  </span>}
                </li>
              ))}
              {!t.subtopics.length && <p className="text-fg-3">No sub-topics. One pass rule for the whole training.</p>}
            </ol>
            {!locked && <form className="mt-2 flex gap-2" onSubmit={(e) => { e.preventDefault(); if (!newSub.trim()) return; edit((x) => ({ ...x, subtopics: [...x.subtopics, { id: uid("sub"), title: newSub.trim(), criterion: { ...x.rules.criterion } }] })); setNewSub(""); }}>
              <Input value={newSub} onChange={(e) => setNewSub(e.target.value)} placeholder="Add a sub-topic" autoComplete="off" /><Button type="submit"><Plus /> Add</Button>
            </form>}
          </Panel>

          <Panel title="Slides (PPT or PDF)" tone="accent" icon={<ScrollText />}><MaterialCard training={t} material={t.material} liveV={d.live?.material?.v} locked={locked} onChange={(material) => edit((x) => ({ ...x, material }))} /></Panel>
        </div>

        <div className="flex flex-col gap-3">
          <Panel title="Rules" tone="ai" icon={<Settings2 />}>
            <RulesForm trainingId={t.id} value={t.rules} disabled={locked} station={!!t.stationSpecific} refresherLink={refresherLink} sections={t.refresherFor ? ["method", "pass", "reward"] : undefined} onChange={(p) => edit((x) => ({ ...x, rules: { ...x.rules, ...p }, subtopics: p.criterion ? linkSubtopics(x.subtopics, p.criterion) : x.subtopics }))}
              subtopics={<SubPassList course={t.rules.criterion} method={t.rules.method} subs={t.subtopics} disabled={locked} onChange={(sid, c) => edit((x) => ({ ...x, subtopics: x.subtopics.map((s) => (s.id === sid ? { ...s, criterion: c } : s)) }))} />} />
          </Panel>
          {!t.refresherFor && <Panel title={`In pathways · ${usedIn.length}`} tone="primary" icon={<Route />}>
            {!usedIn.length && <p className="text-fg-3">No category picked, so it is in no pathway.</p>}
            <ul className="flex flex-col gap-1">
              {usedIn.map((u) => { const c = cats.find((x) => x.id === u.categoryId); return (
                <li key={u.categoryId}>{u.exists ? (
                  <Link to={`/pathways/${encodeURIComponent(u.key)}?step=2`} className="flex items-center gap-2.5 rounded-[14px] px-2 py-1.5 hover:bg-subtle">
                    {c && <CatBadge name={c.name} color={c.color} size={28} />}<span className="flex-1 font-semibold">{c?.name ?? u.categoryId} pathway</span>{!u.live && <Badge>Draft</Badge>}
                  </Link>
                ) : (
                  <span className="flex items-center gap-2.5 px-2 py-1.5">{c && <CatBadge name={c.name} color={c.color} size={28} />}<span className="flex-1 font-semibold">{c?.name ?? u.categoryId}</span><span className="t-meta"><Users className="mr-1 inline size-3.5" />No pathway yet</span></span>
                )}</li>
              ); })}
            </ul>
          </Panel>}
        </div>
      </div>

      <HistorySheet open={hist} onClose={() => setHist(false)} title={t.name} doc={d} diff={(a, b) => trainingDiff(a, b, heads)} onRestore={can && !t.locked ? (snap) => T.restore(id, snap) : undefined} />
      <Dialog open={ask} onClose={() => setAsk(false)} width={560} icon={<RotateCcw />} title="Update the refresher training too?" description={refName}
        footer={<><Button variant="ghost" onClick={() => setAsk(false)}>Cancel</Button><Button variant="primary" onClick={() => { setAsk(false); setSend(true); }}><Send /> Continue</Button></>}>
        <div className="flex flex-col gap-3">
          <p>{overwrites.length ? <>Update copies these from {t.name}, replacing what {refName} has: <b>{overwrites.join(", ")}</b>.</> : <>{refName} has the same settings as {t.name}.</>}</p>
          <div className="flex gap-2">
            <Button variant="primary" disabled={!overwrites.length} onClick={() => { updateRefresher(id); setUpdated(true); }}>{updated && !overwrites.length ? <><Check /> Updated</> : "Update to latest version"}</Button>
            <Button onClick={() => { setAsk(false); navigate(`/trainings/${encodeURIComponent(refId!)}`); }}><Pencil /> Edit</Button>
          </div>
        </div>
      </Dialog>
      <Dialog open={send} onClose={() => setSend(false)} width={680} icon={<Send />} title={sendLabel} description={`${t.name} · ${chainText(bundle ? bundle.chain : null)}`}>
        <p className="mb-3 rounded-[14px] bg-subtle px-3 py-2 text-fg-2">{approvalLine(bundle ? bundle.chain : null)}</p>
        {both && <p className="mb-3 font-semibold">{d.draft ? `${mainDoc && working(mainDoc)?.name} and ${t.name} will be sent together.` : `Only ${mainDoc && working(mainDoc)?.name} will be sent. ${t.name} was not changed.`}</p>}
        {!both && sendIds.length > 1 && <p className="mb-3 font-semibold">{refName} will be sent together with {t.name}.</p>}
        <SubmitBody label="Reason (optional)" diff={bundle ? bundle.diff : diff} blocking={both && mainDoc ? [...issues, ...trainingIssues(working(mainDoc)!, heads, all)] : issues} warnings={0} onCancel={() => setSend(false)} onSubmit={(note) => { T.submit(sendIds, note); setSend(false); }} placeholder={kind === "Close" ? "Why it is no longer needed" : "What changed and why"} />
      </Dialog>
      {closing && <CloseDialog id={id} name={t.name} usedIn={usedIn.length} onClose={() => setClosing(false)} />}
    </Page>
  );
}

function CloseDialog({ id, name, usedIn, onClose }: { id: string; name: string; usedIn: number; onClose: () => void }) {
  const [reason, setReason] = useState("");
  const all = useTrainings((s) => s.docs);
  const heads = useHeads(shopOf(id));
  const t = all[id].live!;
  const issues = trainingIssues({ ...t, closed: true }, heads, all);
  return (
    <Dialog open onClose={onClose} width={500} icon={<Archive />} title={`Close ${name}?`} description="Retires it from the library after approval. History is kept."
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" disabled={issues.length > 0} onClick={() => { useTrainings.getState().close(id); useTrainings.getState().submit([id], reason.trim()); onClose(); }}><Send /> Send Close</Button></>}>
      <div className="flex flex-col gap-3">
        {issues.map((i) => <div key={i} className="flex items-center gap-2 rounded-[14px] bg-bad-soft px-3 py-2 font-semibold text-bad"><X className="size-4" />{i}</div>)}
        {refresherCloseWarning(id) && <div className="flex items-center gap-2 rounded-[14px] bg-bad-soft px-3 py-2 font-semibold text-bad"><X className="size-4 shrink-0" />{refresherCloseWarning(id)}</div>}
        {usedIn > 0 && <div className="flex items-center gap-2 rounded-[14px] bg-warn-soft px-3 py-2 font-semibold text-warn"><TriangleAlert className="size-4" />In {usedIn} pathway{usedIn > 1 ? "s" : ""}</div>}
        <Field label="Reason (optional)"><Textarea autoFocus value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Covered by another training now" /></Field>
      </div>
    </Dialog>
  );
}

/** When each day of a multi-day training runs: Continuous (day after day) or Custom.
    Custom opens a pop-up: once a week, once a month, or custom gaps (how many days after the day before).
    Shown as pathway days (Day 1, Day 8 …); real dates only come when a batch is formed. */
export function DaySpacingField({ t, days, disabled, onChange }: { t: Training; days?: number; disabled: boolean; onChange: (s: DaySpacing) => void }) {
  const n = days ?? trainingDays(t);
  const sp: DaySpacing = t.spacing ?? { mode: "together" };
  const [open, setOpen] = useState(false);
  const custom = sp.mode !== "together";
  return (
    <Field label="Days run">
      <div className="flex flex-col gap-2">
        <Segmented value={custom ? "custom" : "together"} onChange={(v) => (v === "together" ? onChange({ mode: "together" }) : setOpen(true))}
          options={[{ value: "together", label: "Continuous" }, { value: "custom", label: "Custom" }]} />
        {custom && <span className="flex items-center gap-2"><Badge tone="primary">{spacingLabel(sp)}</Badge>{!disabled && <Button size="sm" variant="ghost" onClick={() => setOpen(true)}>Change</Button>}</span>}
        <span className="t-meta">Runs on {runDays(sp, n).map((d) => `Day ${d}`).join(" · ")}</span>
      </div>
      {open && <SpacingDialog n={n} sp={sp} disabled={disabled} onClose={() => setOpen(false)} onSave={(s) => { onChange(s); setOpen(false); }} />}
    </Field>
  );
}

/** A training's own days as pathway days, e.g. once a week × 3 = Day 1, Day 8, Day 15 (a month = 30 days). */
const runDays = (sp: DaySpacing, n: number) => occurrenceOffsets({ spacing: sp }, n).map((o) => o + 1);
const nth = (k: number) => `${k}${k % 100 >= 11 && k % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][k % 10] ?? "th"}`;
const UNIT_DAYS: Record<DayGapUnit, number> = { days: 1, weeks: 7, months: 30 };

type Pick = "week" | "month" | "gaps";
function SpacingDialog({ n, sp, disabled, onClose, onSave }: { n: number; sp: DaySpacing; disabled: boolean; onClose: () => void; onSave: (s: DaySpacing) => void }) {
  const first: Pick = sp.mode === "custom" ? "gaps" : sp.unit === "weeks" ? "week" : "month";
  const [pick, setPick] = useState<Pick>(first);
  // Custom gaps: one number per gap, "the 2nd day is N days after the 1st". Old gaps in weeks / months become days.
  const [gaps, setGaps] = useState<number[]>(() => Array.from({ length: Math.max(0, n - 1) }, (_, i) => {
    const g = sp.mode === "custom" ? sp.gaps?.[i] : undefined;
    return g ? Math.max(1, g.n * UNIT_DAYS[g.unit]) : 7;
  }));
  const next: DaySpacing = pick === "week" ? { mode: "every", n: 1, unit: "weeks" } : pick === "month" ? { mode: "every", n: 1, unit: "months" } : { mode: "custom", gaps: gaps.map((g) => ({ n: g, unit: "days" as DayGapUnit })) };
  const at = runDays(next, n);
  return (
    <Dialog open onClose={onClose} width={620} title="When does each day run?" description={`${n} days · counted in pathway days`}
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" disabled={disabled} onClick={() => onSave(next)}><Check /> Save</Button></>}>
      <fieldset disabled={disabled} className="flex flex-col gap-3">
        <div className="grid grid-cols-3 gap-2">
          {([["week", "Once a week"], ["month", "Once a month"], ["gaps", "Custom gaps"]] as const).map(([v, l]) => <Tile key={v} compact on={pick === v} onClick={() => setPick(v)} label={l} />)}
        </div>
        {pick === "gaps" ? (
          <ol className="flex max-h-[46vh] flex-col gap-1.5 overflow-y-auto">
            <li className="flex items-center gap-3 rounded-[14px] bg-subtle px-3 py-2">
              <span className="w-[4.5em] font-bold">1st day</span><span className="flex-1 text-fg-3">starts the training</span>
              <span className="num rounded-full bg-primary-soft px-2.5 py-0.5 font-bold text-primary-text">Day 1</span>
            </li>
            {gaps.map((g, i) => (
              <li key={i} className="flex items-center gap-3 rounded-[14px] bg-subtle px-3 py-2">
                <span className="w-[4.5em] font-bold">{nth(i + 2)} day</span>
                <Stepper value={g} min={1} max={365} onChange={(v) => setGaps((l) => l.map((x, k) => (k === i ? v : x)))} label={`Days between the ${nth(i + 1)} and ${nth(i + 2)} day`} />
                <span className="flex-1 font-semibold text-fg-2">days after the {nth(i + 1)}</span>
                <span className="num rounded-full bg-primary-soft px-2.5 py-0.5 font-bold text-primary-text">Day {at[i + 1]}</span>
              </li>
            ))}
          </ol>
        ) : (
          <div className="flex flex-wrap gap-1">{at.map((d, i) => <span key={i} className="rounded-full bg-subtle px-2 py-0.5 text-[0.875em]"><b>{nth(i + 1)}</b> Day {d}</span>)}</div>
        )}
      </fieldset>
    </Dialog>
  );
}
