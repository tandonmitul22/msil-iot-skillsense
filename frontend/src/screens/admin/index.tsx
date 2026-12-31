import { useEffect, useState, type FormEvent } from "react";
import { LogOut } from "lucide-react";
import * as A from "@/api/admin";
import { errorText, isApiError } from "@/api/client";
import { Badge, Button, Input, Label, Select } from "@/ui";
import { Confirm, Tabs } from "@/ui/overlay";
import { Logo } from "@/ui/Logo";
import { CrudList, fromValues, opts, type Field, type Values } from "./Crud";
import { RolesTab } from "./Roles";
import { EmployeesTab, StationsTab } from "./Uploads";

/* Developer admin page (#/admin, api mode only). Its own sign-in (platform admin, not a staff account) and not linked
   from the app. Master data that has no write path in the app: plants, shops, staff accounts, the HR load,
   stations from the area master, and the training catalogue. */

type Status = "checking" | "signed-out" | "signed-in";
type Tab = "plants" | "shops" | "roles" | "rewards" | "users" | "employees" | "stations" | "catalogue";
const TABS: { value: Tab; label: string }[] = [
  { value: "plants", label: "Plants" }, { value: "shops", label: "Shops" }, { value: "roles", label: "Roles" }, { value: "rewards", label: "Rewards" }, { value: "users", label: "Users" },
  { value: "employees", label: "Employees" }, { value: "stations", label: "Stations" }, { value: "catalogue", label: "Catalogue" },
];
const PLANT_KEY = "skillsense.admin.plant";

export default function AdminApp() {
  const [status, setStatus] = useState<Status>("checking");
  const [me, setMe] = useState<A.AdminMe | null>(null);
  useEffect(() => {
    A.onAdminSessionLost(() => { setMe(null); setStatus("signed-out"); });
    void A.adminResume().then((m) => { setMe(m); setStatus(m ? "signed-in" : "signed-out"); });
  }, []);
  useEffect(() => { document.title = "Skillsense admin"; }, []);
  if (status === "checking") return <main className="app-wash grid min-h-screen place-items-center text-fg-3">Loading</main>;
  if (status === "signed-out" || !me) return <AdminLogin onIn={(m) => { setMe(m); setStatus("signed-in"); }} />;
  return <AdminFrame me={me} onOut={() => { setMe(null); setStatus("signed-out"); }} />;
}

function AdminLogin({ onIn }: { onIn: (me: A.AdminMe) => void }) {
  const [login, setLogin] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      onIn(await A.adminLogin(login.trim(), password));
    } catch (x) {
      setError(isApiError(x) && x.status === 401 ? "Wrong login or password." : isApiError(x) && x.status === 429 ? "Too many tries. Wait a minute and try again." : errorText(x));
      setBusy(false);
    }
  };
  return (
    <main id="main" className="app-wash grid min-h-screen place-items-center p-6 text-fg">
      <form onSubmit={(e) => void submit(e)} className="card-b flex w-full max-w-[420px] flex-col gap-5 p-8" aria-labelledby="admin-login-title">
        <div className="flex items-center gap-3">
          <Logo />
          <h1 id="admin-login-title" className="font-display text-[1.6em] leading-tight">Skillsense admin</h1>
        </div>
        <label className="flex flex-col"><Label>Login</Label><Input autoComplete="username" value={login} onChange={(e) => setLogin(e.target.value)} autoFocus required /></label>
        <label className="flex flex-col"><Label>Password</Label><Input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required /></label>
        <p role="alert" aria-live="polite" className="min-h-[1.5em] text-bad-ink">{error}</p>
        <Button type="submit" variant="primary" size="lg" disabled={busy || !login.trim() || !password}>{busy ? "Signing in" : "Sign in"}</Button>
      </form>
    </main>
  );
}

function AdminFrame({ me, onOut }: { me: A.AdminMe; onOut: () => void }) {
  const [tab, setTab] = useState<Tab>("plants");
  const [plants, setPlants] = useState<A.AdminPlant[] | null>(null);
  const [plantId, setPlantId] = useState<string>(""); // no plant until the user picks one
  useEffect(() => { A.listPlants().then(setPlants).catch(() => setPlants([])); }, []);
  // Keep the chosen plant while it exists; otherwise the first one.
  useEffect(() => {
    if (!plants) return;
    if (plantId && !plants.some((p) => p.id === plantId)) setPlantId("");
  }, [plants, plantId]);
  useEffect(() => { try { if (plantId) sessionStorage.setItem(PLANT_KEY, plantId); } catch { /* storage blocked */ } }, [plantId]);
  const out = async () => { await A.adminLogout(); onOut(); };
  const plantTab = tab !== "plants";

  return (
    <div className="app-wash flex min-h-[calc(100vh/var(--zoom,1))] flex-col text-fg">
      <header className="glass sticky top-0 z-(--z-bar) flex h-16 shrink-0 items-center gap-4 border-b border-line px-5">
        <Logo />
        <span className="font-display text-[1.15em]">Skillsense admin</span>
        <Tabs value={tab} onChange={setTab} tabs={TABS} className="ml-4" />
        <span className="flex-1" />
        {plantTab && plants && plants.length > 0 && (
          <label className="flex h-10 items-center gap-1.5 rounded-full bg-white/75 pl-3 shadow-[inset_0_0_0_1px_var(--line)]">
            <span className="text-[max(12px,0.75em)] font-bold text-fg-3">Plant</span>
            <Select bare aria-label="Plant" className="w-auto pr-2" value={plantId} onChange={(e) => setPlantId(e.target.value)}>
              <option value="">Pick a plant</option>
              {plants.map((p) => <option key={p.id} value={p.id}>{p.code} · {p.name}</option>)}
            </Select>
          </label>
        )}
        <span className="font-semibold text-fg-2">{me.name || me.login}</span>
        <Button variant="ghost" onClick={() => void out()}><LogOut /> Sign out</Button>
      </header>
      <main id="main" className="mx-auto flex w-full max-w-[1300px] flex-col gap-4 p-5">
        {tab === "plants" ? <PlantsTab onList={setPlants} />
          : !plants ? <p className="t-meta py-6 text-center">Loading</p>
          : !plants.length ? <section className="card-b p-5 text-fg-3">Add a plant first.</section>
          : !plantId ? <section className="card-b p-5 text-fg-3">Pick a plant at the top to see its {TABS.find((x) => x.value === tab)?.label.toLowerCase()}.</section>
          : tab === "shops" ? <ShopsTab plantId={plantId} />
          : tab === "roles" ? <RolesTab plantId={plantId} />
          : tab === "rewards" ? <RewardsTab plantId={plantId} />
          : tab === "users" ? <UsersTab plantId={plantId} />
          : tab === "employees" ? <EmployeesTab plantId={plantId} />
          : tab === "stations" ? <><StationCodes plantId={plantId} /><StationsTab plantId={plantId} /></>
          : <CatalogueTab plantId={plantId} />}
      </main>
    </div>
  );
}

/* ---------- Plants ---------- */

const PLANT_FIELDS: Field[] = [
  { key: "code", label: "Code", required: true },
  { key: "name", label: "Name", required: true },
  { key: "location", label: "Location", required: true },
  { key: "hr_id", label: "HR number", kind: "number", placeholder: "plant_id in the HR table" },
];

function PlantsTab({ onList }: { onList: (l: A.AdminPlant[]) => void }) {
  return (
    <CrudList<A.AdminPlant>
      noun="plant"
      load={async () => { const l = await A.listPlants(); onList(l); return l; }}
      columns={[{ label: "Code", cell: (p) => <b>{p.code}</b> }, { label: "Name", cell: (p) => p.name }, { label: "Location", cell: (p) => p.location }, { label: "HR number", cell: (p) => p.hr_id ?? "" }]}
      fields={PLANT_FIELDS}
      create={(b) => A.createPlant(b as A.AdminPlantInput)}
      update={(p, b) => A.updatePlant(p.id, b as A.AdminPlantInput)}
      remove={(p) => A.deletePlant(p.id)}
      rowLabel={(p) => p.name || p.code}
    />
  );
}

/* ---------- Shops ---------- */

const SHOP_FIELDS: Field[] = [
  { key: "code", label: "Code", required: true, placeholder: "e.g. AS1" },
  { key: "name", label: "Name", required: true },
  { key: "short_name", label: "Short name", placeholder: "e.g. AS1" },
  { key: "group_name", label: "Group", required: true },
  { key: "vertical", label: "Vertical", kind: "select", options: opts(A.VERTICALS), required: true },
  { key: "hr_id", label: "HR number", kind: "number", placeholder: "shop_id in the HR table" },
];

function ShopsTab({ plantId }: { plantId: string }) {
  return (
    <CrudList<A.AdminShop>
      noun="shop"
      reloadKey={plantId}
      load={() => A.listShops(plantId)}
      columns={[
        { label: "Code", cell: (s) => <b>{s.code}</b> }, { label: "Name", cell: (s) => s.name }, { label: "Short", cell: (s) => s.short_name },
        { label: "Group", cell: (s) => s.group_name }, { label: "Vertical", cell: (s) => s.vertical }, { label: "HR number", cell: (s) => s.hr_id ?? "" },
      ]}
      fields={SHOP_FIELDS}
      fromForm={(v) => ({ ...fromValues(SHOP_FIELDS, v), short_name: String(v.short_name ?? "").trim() })}
      create={(b) => A.createShop(plantId, b as A.AdminShopInput)}
      update={(s, b) => A.updateShop(plantId, s.id, b as A.AdminShopInput)}
      remove={(s) => A.deleteShop(plantId, s.id)}
      rowLabel={(s) => s.code}
    />
  );
}

/* ---------- Rewards (levels, badges, certificates; moved here from the Configurator) ---------- */

const REWARD_FIELDS: Field[] = [
  { key: "name", label: "Name", required: true },
  { key: "kind", label: "Kind", kind: "select", required: true, options: opts(["Badge", "Certificate"]) },
];

function RewardsTab({ plantId }: { plantId: string }) {
  return (
    <CrudList<A.AdminReward>
      noun="reward"
      reloadKey={plantId}
      load={() => A.listRewards(plantId)}
      columns={[{ label: "Name", cell: (r) => <b>{r.name}</b> }, { label: "Kind", cell: (r) => r.kind }]}
      fields={REWARD_FIELDS}
      fromForm={(v) => fromValues(REWARD_FIELDS, v)}
      create={(b) => A.createReward(plantId, b as Partial<A.AdminReward>)}
      update={(r, b) => A.updateReward(plantId, r.id, b as Partial<A.AdminReward>)}
      remove={(r) => A.deleteReward(plantId, r.id)}
      rowLabel={(r) => r.name}
    />
  );
}

/* ---------- Users (staff sign-in accounts) ---------- */

function UsersTab({ plantId }: { plantId: string }) {
  const [roles, setRoles] = useState<A.AdminRole[]>([]);
  const [shops, setShops] = useState<A.AdminShop[]>([]);
  useEffect(() => {
    A.listRoles(plantId).then(setRoles).catch(() => setRoles([]));
    A.listShops(plantId).then(setShops).catch(() => setShops([]));
  }, [plantId]);
  const [gone, setGone] = useState<string[]>([]);
  const [roleErr, setRoleErr] = useState("");
  const [asking, setAsking] = useState<{ u: A.AdminUser; r: A.AdminUserRole } | null>(null);
  const dropRole = (u: A.AdminUser, r: A.AdminUserRole) => { if (r.id) setAsking({ u, r }); };
  const doDrop = (u: A.AdminUser, r: A.AdminUserRole) => {
    if (!r.id) return;
    setRoleErr("");
    A.removeUserRole(plantId, u.id, r.id).then(() => setGone((g) => [...g, r.id!])).catch((err) => setRoleErr(errorText(err)));
  };
  const roleName = (r: A.AdminUserRole) => r.role_name ?? roles.find((x) => x.id === r.role_id)?.name ?? r.role_code ?? "Role";
  const shopCode = (r: A.AdminUserRole) => (r.shop_id ? r.shop_code ?? shops.find((s) => s.id === r.shop_id)?.code ?? "" : "");
  const create: Field[] = [
    { key: "login", label: "Login", required: true },
    { key: "name", label: "Name", required: true },
    { key: "title", label: "Title", placeholder: "e.g. Shop admin" },
    { key: "employee_no", label: "Employee number" },
    { key: "password", label: "Password", kind: "password", required: true, placeholder: "At least 8 characters" },
    { key: "role_id", label: "Role", kind: "select", required: roles.length > 0, options: roles.length ? roles.map((r) => ({ value: r.id, label: r.name })) : [{ value: "", label: "No roles in this plant" }] },
    { key: "shop_id", label: "Shop", kind: "select", options: [{ value: "", label: "Whole plant" }, ...shops.map((s) => ({ value: s.id, label: `${s.code} · ${s.name}` }))] },
  ];
  const edit: Field[] = [
    { key: "name", label: "Name", required: true },
    { key: "title", label: "Title" },
    { key: "is_active", label: "Can sign in", kind: "switch" },
    { key: "password", label: "New password", kind: "password", placeholder: "Leave empty to keep it" },
  ];
  const s = (v: Values, k: string) => String(v[k] ?? "").trim();
  return (
    <>
    {roleErr && <div role="alert" className="rounded-[14px] bg-bad-soft px-4 py-3 text-bad-ink">{roleErr}</div>}
    <Confirm open={!!asking} onClose={() => setAsking(null)} onConfirm={() => asking && doDrop(asking.u, asking.r)} danger confirm="Remove"
      title={asking ? `Remove ${roleName(asking.r)} from ${asking.u.login}?` : ""} body="They lose what this role lets them do." />
    <CrudList<A.AdminUser>
      noun="user"
      reloadKey={plantId}
      load={() => A.listUsers(plantId)}
      columns={[
        { label: "Login", cell: (u) => <b>{u.login}</b> },
        { label: "Name", cell: (u) => <span className="flex flex-col leading-tight"><span>{u.name}</span>{u.title && <span className="t-meta">{u.title}</span>}</span> },
        { label: "Employee", cell: (u) => u.employee_no ?? "" },
        { label: "Roles", cell: (u) => <span className="flex flex-wrap gap-1">{(u.roles ?? []).filter((r) => !r.id || !gone.includes(r.id)).map((r, i) => <Badge key={i}>{roleName(r)}{shopCode(r) ? ` · ${shopCode(r)}` : ""}{r.id && <button type="button" aria-label="Remove role" title="Remove role" className="ml-1 font-bold" onClick={(ev) => { ev.stopPropagation(); dropRole(u, r); }}>×</button>}</Badge>)}</span> },
        { label: "Status", cell: (u) => (u.is_active ? <Badge tone="ok">Active</Badge> : <Badge>Off</Badge>) },
      ]}
      fields={create}
      editFields={edit}
      toForm={(u) => ({ name: u.name, title: u.title ?? "", is_active: u.is_active, password: "" })}
      fromForm={(v, row) => row
        ? { name: s(v, "name"), title: s(v, "title"), is_active: !!v.is_active, ...(v.password ? { password: String(v.password) } : {}) }
        : {
          login: s(v, "login"), name: s(v, "name"), title: s(v, "title"), password: String(v.password ?? ""),
          ...(s(v, "employee_no") ? { employee_no: s(v, "employee_no") } : {}),
          roles: s(v, "role_id") ? [{ role_id: s(v, "role_id"), ...(s(v, "shop_id") ? { shop_id: s(v, "shop_id") } : {}) }] : [],
        }}
      create={(b) => A.createUser(plantId, b as A.AdminUserInput)}
      update={(u, b) => A.updateUser(plantId, u.id, b as A.AdminUserPatch)}
      remove={(u) => A.deleteUser(plantId, u.id)}
      rowLabel={(u) => u.login}
    />
    </>
  );
}

/* ---------- Training catalogue ---------- */

const CATALOGUE_FIELDS: Field[] = [
  { key: "code", label: "Code", required: true },
  { key: "name", label: "Name", required: true },
  { key: "format", label: "Format", kind: "select", options: opts(A.FORMATS), required: true },
  { key: "hours", label: "Hours", kind: "number", required: true },
  { key: "subtopics", label: "Sub-topics", kind: "lines" },
];

function CatalogueTab({ plantId }: { plantId: string }) {
  return (
    <CrudList<A.AdminCatalogue>
      noun="training"
      reloadKey={plantId}
      load={() => A.listCatalogue(plantId)}
      columns={[
        { label: "Code", cell: (c) => <b>{c.code}</b> }, { label: "Name", cell: (c) => c.name }, { label: "Format", cell: (c) => c.format },
        { label: "Hours", cell: (c) => <span className="num">{Number(c.hours)}</span> }, { label: "Sub-topics", cell: (c) => <span className="num">{c.subtopics?.length ?? 0}</span> },
      ]}
      fields={CATALOGUE_FIELDS}
      create={(b) => A.createCatalogue(plantId, b as A.AdminCatalogueInput)}
      update={(c, b) => A.updateCatalogue(plantId, c.id, b as A.AdminCatalogueInput)}
      remove={(c) => A.deleteCatalogue(plantId, c.id)}
      rowLabel={(c) => c.code}
      empty="No catalogue trainings yet."
    />
  );
}

/* ---------- Stations training codes (per plant) ---------- */

/** The only place the Stations training codes are set. Empty = the backend settings default. Saved on the server
    (one activity line per change); the app reads them at sign-in (GET /me). */
function StationCodes({ plantId }: { plantId: string }) {
  const [cur, setCur] = useState<A.StationSettings | null>(null);
  const [maru, setMaru] = useState("");
  const [ojt, setOjt] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const take = (x: A.StationSettings) => { setCur(x); setMaru(x.maru_code_stored ?? ""); setOjt(x.ojt_code_stored ?? ""); };
  useEffect(() => {
    setCur(null); setMsg(null);
    A.getStationSettings(plantId).then(take).catch((x) => setMsg({ ok: false, text: errorText(x) }));
  }, [plantId]);
  const changed = !!cur && (maru.trim() !== (cur.maru_code_stored ?? "") || ojt.trim() !== (cur.ojt_code_stored ?? ""));
  const save = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true); setMsg(null);
    try {
      take(await A.setStationSettings(plantId, { maru_code: maru.trim() || null, ojt_code: ojt.trim() || null }));
      setMsg({ ok: true, text: "Saved. People see the new codes when they next sign in." });
    } catch (x) {
      setMsg({ ok: false, text: errorText(x) });
    }
    setBusy(false);
  };
  return (
    <form onSubmit={(e) => void save(e)} className="card-b flex flex-col gap-4 p-5" aria-labelledby="station-codes-title">
      <div>
        <h2 id="station-codes-title" className="t-section">Station training codes</h2>
        <p className="t-meta">The trainings the Stations screens look for in this plant. Leave a box empty to use the default.</p>
      </div>
      {!cur ? <p className="t-meta">{msg?.text ?? "Loading"}</p> : (
        <div className="grid grid-cols-2 gap-4">
          <label className="flex flex-col"><Label>Maru A / AR operator test</Label><Input value={maru} onChange={(e) => setMaru(e.target.value)} placeholder={`Default ${cur.maru_code_default}`} /><span className="t-meta mt-1">In use: <b>{cur.maru_code}</b></span></label>
          <label className="flex flex-col"><Label>Station OJT training</Label><Input value={ojt} onChange={(e) => setOjt(e.target.value)} placeholder={`Default ${cur.ojt_code_default}`} /><span className="t-meta mt-1">In use: <b>{cur.ojt_code}</b></span></label>
        </div>
      )}
      {cur && (
        <div className="flex items-center gap-3">
          <Button type="submit" variant="primary" disabled={busy || !changed}>{busy ? "Saving" : "Save codes"}</Button>
          {msg && <p role="status" className={msg.ok ? "text-ok-ink" : "text-bad-ink"}>{msg.text}</p>}
        </div>
      )}
    </form>
  );
}