import { useState } from "react";
import { Check } from "lucide-react";
import { Button } from "@/ui";

/** Filters that only take effect on "Apply" (or Enter), so a list is not re-loaded on every key press or pick.
    `draft` is what the controls show, `value` is what the list uses. */
export function useApplied<T>(initial: T) {
  const [draft, setDraft] = useState<T>(initial);
  const [value, setValue] = useState<T>(initial);
  const dirty = JSON.stringify(draft) !== JSON.stringify(value);
  return { draft, setDraft, value, dirty, apply: () => setValue(draft) };
}

/** The Apply button that goes with useApplied: blue while there are changes to apply. */
export const ApplyButton = ({ dirty, onApply }: { dirty: boolean; onApply: () => void }) => (
  <Button type="button" variant={dirty ? "primary" : "ghost"} disabled={!dirty} onClick={onApply}><Check /> Apply</Button>
);

/** Enter in a filter box applies the filters. */
export const onEnter = (fn: () => void) => (e: React.KeyboardEvent) => { if (e.key === "Enter") { e.preventDefault(); fn(); } };
