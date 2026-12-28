import { useState, type FormEvent } from "react";
import { devicePlantId, requestOtp, signIn, signInEmployee } from "@/api/auth";
import { errorText, isApiError } from "@/api/client";
import { Button, Input, Label, Segmented } from "@/ui";
import { Logo } from "@/ui/Logo";

type Who = "staff" | "trainee";

/** Why sign in failed, in words a person can act on. */
const failText = (e: unknown, who: Who) => {
  if (isApiError(e) && e.status === 401) return who === "staff" ? "Wrong login or password." : "Wrong employee number or code.";
  if (isApiError(e) && e.status === 429) {
    const wait = e.problem.detail?.match(/\d+/)?.[0];
    return `Too many tries. Wait ${wait ? `${wait} seconds` : "a minute"} and try again.`;
  }
  return errorText(e);
};

/** Sign in (api mode). Staff: login and password. Trainee tablet: employee number and a one-time code, or the
    exam QR code (`qrToken`, from the /test/<code> address). */
export function Login({ qrToken }: { qrToken?: string }) {
  const [who, setWho] = useState<Who>(qrToken ? "trainee" : "staff");
  const [login, setLogin] = useState("");
  const [password, setPassword] = useState("");
  const [empNo, setEmpNo] = useState("");
  const [otp, setOtp] = useState("");
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const plant = devicePlantId();

  const go = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try {
      await fn();
    } catch (e) {
      setError(failText(e, who));
    } finally {
      setBusy(false);
    }
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (who === "staff") return void go(() => signIn(login.trim(), password));
    if (!plant) return setError("This tablet does not know its plant yet. Ask the trainer to sign in on it once.");
    void go(() => signInEmployee(plant, empNo.trim(), qrToken ? { qr_token: qrToken } : { otp: otp.trim() }));
  };
  const sendCode = () => {
    if (!plant) return setError("This tablet does not know its plant yet. Ask the trainer to sign in on it once.");
    void go(async () => { await requestOtp(plant, empNo.trim()); setSent(true); });
  };
  const ready = who === "staff" ? !!login.trim() && password.length >= 8 : !!empNo.trim() && (!!qrToken || /^\d{6}$/.test(otp.trim()));

  return (
    <main id="main" className="app-wash grid min-h-screen place-items-center p-6 text-fg">
      <form onSubmit={submit} className="card-b flex w-full max-w-[420px] flex-col gap-5 p-8" aria-labelledby="login-title">
        <div className="flex items-center gap-3">
          <Logo />
          <h1 id="login-title" className="font-display text-[1.6em] leading-tight">Sign in to Skill<span className="text-primary-text">sense</span></h1>
        </div>
        {!qrToken && (
          <Segmented<Who> value={who} onChange={(v) => { setWho(v); setError(""); }} options={[{ value: "staff", label: "Staff" }, { value: "trainee", label: "Trainee" }]} />
        )}
        {who === "staff" ? (
          <>
            <label className="flex flex-col"><Label>Login</Label><Input autoComplete="username" value={login} onChange={(e) => setLogin(e.target.value)} autoFocus required /></label>
            <label className="flex flex-col"><Label>Password</Label><Input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required minLength={8} /></label>
          </>
        ) : (
          <>
            <label className="flex flex-col"><Label>Employee number</Label><Input autoComplete="username" value={empNo} onChange={(e) => setEmpNo(e.target.value)} autoFocus required /></label>
            {!qrToken && (
              <div className="flex flex-col">
                <Label hint={sent ? "A code was sent if the number is known." : undefined}><label htmlFor="login-otp">One-time code</label></Label>
                <span className="flex gap-2">
                  <Input id="login-otp" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} value={otp} onChange={(e) => setOtp(e.target.value)} />
                  <Button disabled={busy || !empNo.trim()} onClick={sendCode}>{sent ? "Send again" : "Send code"}</Button>
                </span>
              </div>
            )}
          </>
        )}
        <p role="alert" aria-live="polite" className="min-h-[1.5em] text-bad-ink">{error}</p>
        <Button type="submit" variant="primary" size="lg" disabled={busy || !ready}>{busy ? "Signing in…" : "Sign in"}</Button>
      </form>
    </main>
  );
}
