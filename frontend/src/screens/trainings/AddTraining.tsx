import { useMemo, useState } from "react";
import { ArrowLeft, ArrowRight, Check, FilePlus2, Lightbulb, Plus, Send, Trash2, TriangleAlert, X } from "lucide-react";
import { shopById } from "@/data/org";
import { uid } from "@/lib/util";
import { toast } from "@/store/core";
import { defaultCriterion, defaultRules, formatForHead, groupNames, headNote, makeRefresherTraining, makeTraining, nameProblems, shopOf, useHeads, useTrainings, type Material, type PaperType, type Rules, type SubTopic } from "@/store/trainings";
import { working } from "@/store/versioned";
import { Button, Checkbox, Input, Segmented, StepPane, Stepper, Textarea, WhyOff } from "@/ui";
import { StepBubble, Tile } from "@/ui/b";
import { Dialog } from "@/ui/overlay";
import { Field, focusFirstError } from "../shared/bits";
import { ExtraSettings, PassRuleLine, RulesForm, SubCrit } from "../shared/Rules";
import { approvalLine } from "@/store/approvals";
import { flowSteps } from "@/store/workflows";
import { CategoryPicker } from "./CategoryPicker";
import { MaterialCard } from "./Material";
import { useEnterpriseHolder } from "./enterprise";
import { ENTERPRISE_ON } from "@/features";

const STEPS = ["What", "Evaluation", "Topics & slides", "More settings"];
const LAST = STEPS.length - 1;

/** Four-step wizard that adds a training (an Add request). Also used from a pathway. */
export function AddTraining({ shopId, onClose, onCreated, preset, note }: { shopId: string; onClose: () => void; onCreated?: (id: string) => void; preset?: { headId?: string; name?: string; categories?: string[] }; note?: string }) {
  const shop = shopById(shopId);
  const heads = useHeads(shopId);
  const all = useTrainings((s) => s.docs);
  const [step, setStep] = useState(0);
  const [name, setName] = useState(preset?.name ?? "");
  const [categories, setCategories] = useState<string[]>(preset?.categories ?? []);
  const [forAll, setForAll] = useState(false); // "For all": no category; any pathway can add it
  const [headId, setHeadId] = useState((preset?.headId === "station" ? undefined : preset?.headId) ?? heads.find((h) => h.id === "additional")?.id ?? heads[0]?.id ?? "");
  const [hours, setHours] = useState(1);
  const [subs, setSubs] = useState<SubTopic[]>([]);
  const [newSub, setNewSub] = useState("");
  const [material, setMaterial] = useState<Material | null>(null);
  const head = heads.find((h) => h.id === headId);
  // Station specific is asked per training (stations are picked later, not here).
  const [station, setStation] = useState(preset?.headId === "station");
  const format = station ? ("On the floor" as const) : formatForHead(head);
  const [rules, setRules] = useState<Rules>(() => defaultRules(format));
  const [evaluator, setEvaluator] = useState("");
  const [approvers, setApprovers] = useState<string[]>([]);
  const [paperType, setPaperType] = useState<PaperType>(station ? "ojt" : "classroom");
  const [reason, setReason] = useState(note ?? "");
  const [enterprise, setEnterprise] = useState(false); // "Enterprise training (required for everyone)": every shop gets a copy
  // 30 Dec: only Enterprise trainings switch holders may tick it; hidden for now (features.ts ENTERPRISE_ON).
  const entHolder = useEnterpriseHolder() && ENTERPRISE_ON;
  // Errors show under their fields only after the person tried to go on (Next / Send), not while typing.
  const [tried, setTried] = useState<number[]>([]);
  const shown = (k: number) => tried.includes(k);
  const own = useMemo(() => Object.entries(all).filter(([id]) => shopOf(id) === shopId).map(([, d]) => working(d)).filter((t) => t && !t.closed).map((t) => t!.name), [all, shopId]);
  const names = useMemo(() => nameProblems(name, own, groupNames(shop, all)), [name, own, shop, all]);
  // A stand-in training so the slide reader can name the slides while the training is not created yet.
  const temp = useMemo(() => ({ ...makeTraining(shopId, "NEW", name || "New training", headId, format, hours, []), subtopics: subs }), [shopId, name, headId, format, hours, subs]);
  const pickHead = (id: string) => {
    const h = heads.find((x) => x.id === id);
    setHeadId(id);
    const f = formatForHead(h);
    setRules(defaultRules(f));
    setEvaluator("");
    setApprovers([]);
    setPaperType(h?.stationBased ? "ojt" : "classroom");
  };
  // A list section can be added right here (30 Dec: the separate "List sections" button was hard to find).
  const [newHead, setNewHead] = useState("");
  const addHead = () => {
    const n = newHead.trim();
    if (!n) return;
    const same = heads.find((h) => h.name.toLowerCase() === n.toLowerCase());
    if (same) { pickHead(same.id); setNewHead(""); return; }
    const id = uid("head");
    useTrainings.getState().setHeads(shopId, (h) => [...h, { id, name: n, stationBased: false, system: false }], true);
    setHeadId(id);
    setNewHead("");
    toast(`List section "${n}" added`);
  };
  const blocks = [
    [...names.blocking, ...(!categories.length && !forAll ? ["Pick categories, or For all"] : []), ...(!headId ? ["Pick a list section, or add one"] : [])],
    [],
    [...subs.filter((s) => !s.title.trim()).map(() => "A sub-topic has no name")],
    [],
  ];
  const create = (send: boolean) => {
    const id = useTrainings.getState().create(shopId, { name: name.trim(), headId, format, hours, subtopics: subs, stations: [], stationSpecific: station, rules, evaluatorRole: evaluator, approverRoles: approvers, paperType, categories: forAll ? [] : categories, forAll: forAll || undefined, enterprise: (entHolder && enterprise) || undefined, material }, reason.trim() || undefined);
    // A refresher is made with its standard training (when the refresher option is on) and both go together.
    const ref = rules.refresher ? makeRefresherTraining(id) : null;
    if (send) useTrainings.getState().submit(ref ? [id, ref] : [id], reason.trim());
    else toast(ref ? `${name.trim()} and its refresher added as drafts` : `${name.trim()} added as a draft`);
    onCreated?.(id);
    onClose();
  };
  const addSub = () => { const t = newSub.trim(); if (!t) return; setSubs((s) => [...s, { id: uid("sub"), title: t, criterion: defaultCriterion(format) }]); setNewSub(""); };

  return (
    <Dialog open onClose={onClose} width={860} icon={<FilePlus2 />} title="Add a training" description={`${shop.name} · goes for approval as an Add request`}
      footer={
        <>
          <span className="mr-auto flex items-center gap-3">
            {STEPS.map((s, i) => <span key={s} title={s} className="flex shrink-0 items-center gap-2"><StepBubble n={i + 1} state={i < step ? "done" : i === step ? "current" : "todo"} />{i === step && <span className="font-semibold whitespace-nowrap">{s}</span>}</span>)}
          </span>
          <WhyOff reasons={step < LAST ? blocks[step] : []} />
          {step > 0 && <Button variant="ghost" onClick={() => setStep(step - 1)}><ArrowLeft /> Back</Button>}
          {step < LAST ? <Button variant="primary" onClick={() => { if (blocks[step].length) { setTried((x) => [...x, step]); focusFirstError(); } else setStep(step + 1); }}>Next <ArrowRight /></Button> : (
            <>
              <Button onClick={() => create(false)}>Save draft</Button>
              <Button variant="primary" onClick={() => create(true)}><Send /> Send</Button>
            </>
          )}
        </>
      }>
      <StepPane step={step}>
      {step === 0 && (
        <div className="flex flex-col gap-5">
          <Field label="Name" required error={shown(0) && !name.trim() ? "Give the training a name" : null}>
            <Input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Quality Awareness" className="h-12 text-[1.125em] font-semibold" />
            {name.trim() && (
              <div className="mt-2 flex flex-col gap-1.5">
                {names.blocking.map((b) => <span key={b} className="flex items-center gap-2 font-semibold text-bad"><X className="size-4" />{b}</span>)}
                {names.warnings.map((b) => <span key={b} className="flex items-center gap-2 font-semibold text-warn"><TriangleAlert className="size-4" />{b}</span>)}
                {names.suggestion && names.suggestion.name !== name.trim() && <Button size="sm" variant="soft" className="w-fit" onClick={() => setName(names.suggestion!.name)}><Lightbulb /> Use "{names.suggestion.name}"</Button>}
                {!names.blocking.length && !names.warnings.length && <span className="flex items-center gap-2 font-semibold text-ok"><Check className="size-4" />Name is fine</span>}
              </div>
            )}
          </Field>
          <Field label="Applies to" required error={shown(0) && !categories.length && !forAll ? "Pick categories, or For all" : null} aside={<span className="t-meta">the same rules for every category you pick</span>}>
            <CategoryPicker value={categories} onChange={setCategories} all={forAll} onAll={setForAll} />
          </Field>
          <Field label="List section" required error={shown(0) && !headId ? "Pick a list section, or add one" : null} aside={<span className="t-meta">where it sits in the Trainings list</span>}>
            <div role="radiogroup" className="grid grid-cols-3 gap-2">{heads.map((h) => <Tile key={h.id} compact on={headId === h.id} onClick={() => pickHead(h.id)} label={h.name} note={headNote(h)} />)}</div>
            <span className="mt-2 flex gap-2">
              <Input value={newHead} onChange={(e) => setNewHead(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addHead(); } }} placeholder={heads.length ? "New list section" : "e.g. Safety"} />
              <Button disabled={!newHead.trim()} onClick={addHead}><Plus /> Add section</Button>
            </span>
          </Field>
          <Field label="Station specific">
            <Segmented value={station ? "yes" : "no"} onChange={(v) => { const s = v === "yes"; setStation(s); setRules(defaultRules(s ? "On the floor" : formatForHead(head))); setEvaluator(""); setApprovers([]); setPaperType(s ? "ojt" : "classroom"); }}
              options={[{ value: "no", label: "No" }, { value: "yes", label: "Yes" }]} />
          </Field>
          <Field label="Duration"><Stepper value={hours} min={0} max={200} step={0.25} suffix="h" onChange={setHours} label="Hours" /></Field>
          {entHolder && <Checkbox checked={enterprise} onChange={setEnterprise}>Enterprise training (required for everyone)</Checkbox>}
        </div>
      )}
      {step === 2 && (
        <div className="flex flex-col gap-5">
          <Field label="Sub-topics · each with its own pass rule" error={shown(2) && subs.some((s) => !s.title.trim()) ? "Give every sub-topic a name, or remove it" : null}>
            <ol className="flex flex-col gap-1.5">
              {subs.map((s, i) => (
                <li key={s.id} className="flex flex-wrap items-center gap-2 rounded-[14px] bg-subtle px-3 py-2">
                  <span className="num grid size-6 place-items-center rounded-full bg-surface text-[12px] shadow-card">{i + 1}</span>
                  <Input value={s.title} onChange={(e) => setSubs(subs.map((x) => (x.id === s.id ? { ...x, title: e.target.value } : x)))} className="min-w-[200px] flex-1" />
                  {rules.method !== "OkNg" && rules.criterion.type !== "None" && <SubCrit value={s.criterion} label={s.title || "Sub-topic"} onChange={(criterion) => setSubs(subs.map((x) => (x.id === s.id ? { ...x, criterion } : x)))} />}
                  <Button size="icon-sm" variant="ghost" aria-label="Remove" onClick={() => setSubs(subs.filter((x) => x.id !== s.id))}><Trash2 /></Button>
                </li>
              ))}
            </ol>
            <div className="mt-2"><PassRuleLine /></div>
            <form className="mt-2 flex gap-2" onSubmit={(e) => { e.preventDefault(); addSub(); }}>
              {/* The button is never off: a value that arrives on blur (typing helper, browser suggestion) would
                  otherwise turn it on only after the first press, so it needed two. An empty name is ignored. */}
              <Input value={newSub} onChange={(e) => setNewSub(e.target.value)} placeholder="Add a sub-topic" autoComplete="off" />
              <Button type="submit"><Plus /> Add</Button>
            </form>
          </Field>
          <Field label="Upload slides (PPT or PDF)" aside={<span className="t-meta">optional · trainers see them in the Training tab</span>}>
            <MaterialCard training={temp} material={material} locked={false} onChange={setMaterial} />
          </Field>
        </div>
      )}
      {step === 1 && (
        <div className="flex flex-col gap-5">
          <RulesForm value={rules} onChange={(p) => setRules((r) => ({ ...r, ...p }))} sections={["method", "pass"]} />
          
        </div>
      )}
      {step === 3 && (
        <div className="flex flex-col gap-5">
          <ExtraSettings value={rules} onChange={(p) => setRules((r) => ({ ...r, ...p }))} />
          <Field label="Reason (optional)"><Textarea value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Why this training is needed" /></Field>
          <p className="rounded-[14px] bg-subtle px-3 py-2 text-fg-2">{approvalLine(entHolder && enterprise ? null : flowSteps("configuration", shopId))}</p>
        </div>
      )}
      </StepPane>
    </Dialog>
  );
}
