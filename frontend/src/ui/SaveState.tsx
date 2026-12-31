/* Issue 20: big editors autosave; this one line in the page header says where the save is.
   "Saving..." while writes are in flight, "Saved" after, "Not saved" with the reason and Retry when one failed. */

import { Check, CloudOff, Loader2 } from "lucide-react";
import { isApi } from "@/api/mode";
import { retryLastWrite, useRemote } from "@/api/remote";
import { Button } from "@/ui";

export function SaveState() {
  const writes = useRemote((s) => s.writes);
  const failed = useRemote((s) => s.failed);
  if (!isApi()) return null;
  if (failed) {
    return (
      <span role="alert" className="inline-flex items-center gap-1.5 text-[0.875em] font-semibold text-bad-ink" title={failed.text}>
        <CloudOff className="size-4" /> Not saved
        <Button size="sm" variant="ghost" onClick={retryLastWrite}>Retry</Button>
      </span>
    );
  }
  return writes > 0
    ? <span className="inline-flex items-center gap-1.5 text-[0.875em] text-fg-3"><Loader2 className="size-4 animate-spin" /> Saving...</span>
    : <span className="inline-flex items-center gap-1.5 text-[0.875em] text-fg-3"><Check className="size-4" /> Saved</span>;
}
