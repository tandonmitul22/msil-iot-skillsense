import { useMasters } from "@/store/masters";
import { Segmented } from "@/ui";
import { CatBadge } from "@/ui/b";
import { MultiSelect } from "@/ui/MultiSelect";

/** Which employee categories a training applies to (a multi-select dropdown), or "For all":
    then no category is picked and any pathway, also a new one, can add the training. */
export function CategoryPicker({ value, onChange, disabled, all, onAll }: { value: string[]; onChange: (v: string[]) => void; disabled?: boolean; all?: boolean; onAll?: (v: boolean) => void }) {
  const cats = useMasters((s) => s.categories);
  return (
    <div className="flex flex-col gap-2">
      {onAll && <Segmented disabled={disabled} value={all ? "all" : "some"} onChange={(v) => onAll(v === "all")} options={[{ value: "some", label: "Pick categories" }, { value: "all", label: "For all" }]} />}
      {all ? <span className="t-meta">Any pathway can add it, also pathways made later.</span> : (
        <MultiSelect aria-label="Applies to" disabled={disabled} value={value} onChange={onChange} placeholder="Pick categories"
          options={cats.map((c) => ({ value: c.id, label: c.name, icon: <CatBadge name={c.name} color={c.color} size={22} /> }))} />
      )}
    </div>
  );
}
