import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Pencil, Plus } from "lucide-react";
import { errorText } from "@/api/client";
import { cn } from "@/lib/cn";
import { Button, Input, Label, Select, Switch, Textarea } from "@/ui";
import { Dialog, HoldButton } from "@/ui/overlay";

/* A plain admin list: a table, one Add button, Edit and Delete on each row, a form in a dialog. */

export type Values = Record<string, string | boolean>;
export type Option = { value: string; label: string };
export type Field = {
  key: string;
  label: string;
  kind?: "text" | "number" | "select" | "lines" | "password" | "switch";
  options?: Option[];
  required?: boolean;
  /** Placeholder text inside the box. */
  placeholder?: string;
};
export type Column<T> = { label: string; cell: (row: T) => ReactNode; className?: string };

const opts = (list: readonly string[]): Option[] => list.map((v) => ({ value: v, label: v }));
export { opts };

/** Form values from a row: numbers as text, lists one per line. */
const defaultToForm = (fields: Field[], row: Record<string, unknown> | undefined): Values =>
  Object.fromEntries(fields.map((f) => {
    const v = row?.[f.key];
    if (f.kind === "switch") return [f.key, v === undefined ? true : !!v];
    if (f.kind === "lines") return [f.key, Array.isArray(v) ? v.join("\n") : ""];
    if (f.kind === "select" && (v === undefined || v === null || v === "")) return [f.key, f.options?.[0]?.value ?? ""];
    return [f.key, v === undefined || v === null ? "" : String(v)];
  }));

/** Body from form values: text trimmed, numbers as numbers, lists split by line; an empty optional box is left out. */
export const fromValues = (fields: Field[], v: Values): Record<string, unknown> => {
  const out: Record<string, unknown> = {};
  for (const f of fields) {
    const raw = v[f.key];
    if (f.kind === "switch") { out[f.key] = !!raw; continue; }
    const s = typeof raw === "string" ? (f.kind === "password" ? raw : raw.trim()) : "";
    if (f.kind === "lines") { out[f.key] = s.split(/\r?\n/).map((x) => x.trim()).filter(Boolean); continue; }
    if (!s && !f.required) continue;
    out[f.key] = f.kind === "number" ? Number(s) : s;
  }
  return out;
};

const missing = (fields: Field[], v: Values) => fields.some((f) => f.required && f.kind !== "switch" && !String(v[f.key] ?? "").trim());

/** Admin table with add, edit and delete. `load` runs again when `reloadKey` changes (another plant). */
export function CrudList<T extends { id: string }>({ noun, reloadKey, load, columns, fields, editFields, toForm, fromForm, create, update, remove, rowLabel, empty }: {
  /** Singular name for buttons and titles, e.g. "plant". */
  noun: string;
  reloadKey?: string;
  load: () => Promise<T[]>;
  columns: Column<T>[];
  fields: Field[];
  /** Fields of the edit form, when they differ from the add form. */
  editFields?: Field[];
  toForm?: (row: T) => Values;
  fromForm?: (v: Values, row: T | undefined) => unknown;
  create: (body: unknown) => Promise<unknown>;
  update: (row: T, body: unknown) => Promise<unknown>;
  remove?: (row: T) => Promise<void>;
  rowLabel: (row: T) => string;
  empty?: ReactNode;
}) {
  const [list, setList] = useState<T[] | null>(null);
  const [loadError, setLoadError] = useState("");
  const [notice, setNotice] = useState("");
  const [editing, setEditing] = useState<{ row?: T } | null>(null);

  const refresh = useCallback(async () => {
    setLoadError("");
    try {
      setList(await load());
    } catch (e) {
      setLoadError(errorText(e));
    }
    // load changes identity with the plant; reloadKey says when.
  }, [reloadKey]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setList(null); void refresh(); }, [refresh]);

  const del = async (row: T) => {
    setNotice("");
    try {
      await remove!(row);
      await refresh();
    } catch (e) {
      setNotice(`${rowLabel(row)} was not deleted: ${errorText(e)}`);
    }
  };

  const cap = noun[0].toUpperCase() + noun.slice(1);
  return (
    <section className="card-b flex flex-col gap-3 p-5">
      <div className="flex items-center gap-3">
        <h2 className="t-section flex-1">{cap}s{list ? <span className="ml-2 text-fg-3">{list.length}</span> : null}</h2>
        <Button variant="primary" onClick={() => { setNotice(""); setEditing({}); }}><Plus /> Add {noun}</Button>
      </div>
      {notice && <p role="alert" className="rounded-[14px] bg-bad-soft px-4 py-2.5 font-semibold text-bad-ink">{notice}</p>}
      {loadError ? (
        <div role="alert" className="flex items-center gap-3 rounded-[14px] bg-bad-soft px-4 py-3 text-bad-ink"><span className="flex-1">{loadError}</span><Button size="sm" onClick={() => void refresh()}>Try again</Button></div>
      ) : !list ? (
        <p className="t-meta py-6 text-center">Loading</p>
      ) : !list.length ? (
        <p className="py-6 text-center text-fg-3">{empty ?? `No ${noun}s yet.`}</p>
      ) : (
        <div className="overflow-x-auto rounded-[14px] shadow-[inset_0_0_0_1px_var(--line)]">
          <table className="w-full text-left">
            <thead className="text-[0.875em] text-fg-3"><tr className="border-b border-line">{columns.map((c) => <th key={c.label} className="px-4 py-2 font-semibold">{c.label}</th>)}<th className="w-px" /></tr></thead>
            <tbody>
              {list.map((row) => (
                <tr key={row.id} className="border-b border-line last:border-0">
                  {columns.map((c) => <td key={c.label} className={cn("px-4 py-2.5", c.className)}>{c.cell(row)}</td>)}
                  <td className="px-2 py-1.5">
                    <span className="flex items-center justify-end gap-1">
                      <Button size="sm" variant="ghost" onClick={() => { setNotice(""); setEditing({ row }); }}><Pencil /> Edit</Button>
                      {remove && <HoldButton size="sm" variant="ghost" onDone={() => void del(row)}>Delete</HoldButton>}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {editing && (
        <FormDialog
          title={editing.row ? `Edit ${rowLabel(editing.row)}` : `Add ${noun}`}
          fields={editing.row ? editFields ?? fields : fields}
          initial={editing.row ? toForm?.(editing.row) ?? defaultToForm(editFields ?? fields, editing.row as Record<string, unknown>) : defaultToForm(fields, undefined)}
          onClose={() => setEditing(null)}
          onSave={async (v) => {
            const f = editing.row ? editFields ?? fields : fields;
            const body = fromForm ? fromForm(v, editing.row) : fromValues(f, v);
            if (editing.row) await update(editing.row, body); else await create(body);
            setEditing(null);
            await refresh();
          }}
        />
      )}
    </section>
  );
}

/** The add / edit form. A failed save keeps the dialog open with the server's reason. */
export function FormDialog({ title, fields, initial, onClose, onSave }: { title: string; fields: Field[]; initial: Values; onClose: () => void; onSave: (v: Values) => Promise<void> }) {
  const [v, setV] = useState<Values>(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const set = (k: string, x: string | boolean) => setV((o) => ({ ...o, [k]: x }));
  const submit = async (e?: FormEvent) => {
    e?.preventDefault();
    setBusy(true);
    setError("");
    try {
      await onSave(v);
    } catch (x) {
      setError(errorText(x));
      setBusy(false);
    }
  };
  const id = "admin-form";
  return (
    <Dialog open onClose={onClose} title={title} width={560}
      footer={<><span className="flex-1" /><Button variant="ghost" onClick={onClose}>Cancel</Button><Button type="submit" form={id} variant="primary" disabled={busy || missing(fields, v)}>{busy ? "Saving" : "Save"}</Button></>}>
      <form id={id} onSubmit={(e) => void submit(e)} className="flex flex-col gap-4">
        {fields.map((f, i) => (
          <label key={f.key} className={cn("flex", f.kind === "switch" ? "items-center justify-between gap-3" : "flex-col")}>
            {f.kind === "switch" ? <span className="font-bold text-fg-2">{f.label}</span> : <Label>{f.label}{!f.required && <span className="font-normal text-fg-3"> (optional)</span>}</Label>}
            {f.kind === "switch" ? <Switch checked={!!v[f.key]} onChange={(x) => set(f.key, x)} label={f.label} />
              : f.kind === "select" ? <Select value={String(v[f.key] ?? "")} onChange={(e) => set(f.key, e.target.value)} aria-label={f.label}>{(f.options ?? []).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</Select>
              : f.kind === "lines" ? <Textarea value={String(v[f.key] ?? "")} onChange={(e) => set(f.key, e.target.value)} placeholder={f.placeholder ?? "One per line"} className="min-h-28" />
              : <Input autoFocus={i === 0} type={f.kind === "password" ? "password" : f.kind === "number" ? "number" : "text"} step={f.kind === "number" ? "any" : undefined} min={f.kind === "number" ? 0 : undefined}
                  autoComplete={f.kind === "password" ? "new-password" : "off"} placeholder={f.placeholder} value={String(v[f.key] ?? "")} onChange={(e) => set(f.key, e.target.value)} />}
          </label>
        ))}
        <p role="alert" aria-live="polite" className={cn("text-bad-ink", !error && "hidden")}>{error}</p>
      </form>
    </Dialog>
  );
}
