import { useState, type FormEvent, type InputHTMLAttributes, type ReactNode } from "react";
import { MenuButton, Panel, type ScreenProps } from "./parts.tsx";
import type { AuthProblem } from "../game/account.ts";

/** The pop-up that asks for a sign-in, then the steps of the sign-in window. */
type Mode = "welcome" | "signin" | "register" | "verify" | "forgot" | "sent";

const TITLES: Record<Mode, string> = {
  welcome: "Driver profile",
  signin: "Sign in",
  register: "Create account",
  verify: "Confirm your email",
  forgot: "Reset password",
  sent: "Check your email",
};

const SUBMIT: Partial<Record<Mode, string>> = {
  signin: "Sign in",
  register: "Create account",
  verify: "Confirm",
  forgot: "Send reset link",
};

/** A text box that leans with the window; what is typed stays upright. */
function Field({ first, placeholder, ...props }: InputHTMLAttributes<HTMLInputElement> & { first?: boolean }) {
  return (
    <label className="sm-input">
      <input data-first={first || undefined} spellCheck={false} required placeholder={placeholder} aria-label={placeholder} {...props} />
    </label>
  );
}

/** The Google "G" in one colour, as tall as the label's capitals. */
function GoogleMark() {
  return (
    <svg className="sm-gmark" viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="12" r="12" />
      <path transform="translate(5.4 5.4) scale(0.55)" d="M12.48 10.92v3.28h7.84c-.24 1.84-.853 3.187-1.787 4.133-1.147 1.147-2.933 2.4-6.053 2.4-4.827 0-8.6-3.893-8.6-8.72s3.773-8.72 8.6-8.72c2.6 0 4.507 1.027 5.907 2.347l2.307-2.307C18.747 1.44 16.133 0 12.48 0 5.867 0 .307 5.387.307 12s5.56 12 12.173 12c3.573 0 6.267-1.173 8.373-3.36 2.16-2.16 2.84-5.213 2.84-7.667 0-.76-.053-1.467-.173-2.053H12.48z" />
    </svg>
  );
}

/** Not signed in, outside a race: nobody drives until they sign in. A pop-up asks for it, then a window over the menu takes the sign-in. */
export default function SignInGate({ actions }: ScreenProps) {
  const [mode, setMode] = useState<Mode>("welcome");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [code, setCode] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  /** Opens a step with its password and code boxes empty; the email stays. */
  const show = (next: Mode) => {
    setMode(next);
    setProblem(null);
    setNotice(null);
    setPassword("");
    setConfirm("");
    setCode("");
  };

  /** Runs one request with the buttons held; what the server refuses shows in red. */
  const run = async (task: () => Promise<AuthProblem | null>) => {
    setBusy(true);
    setProblem(null);
    setNotice(null);
    const refused = await task();
    setBusy(false);
    if (refused) setProblem(refused.message);
    return refused;
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    if (mode === "signin") {
      const refused = await run(() => actions.signIn(email, password));
      // An account whose email still waits for its code: a fresh code goes out and the window asks for it.
      if (refused?.unverified) {
        show("verify");
        void actions.resendCode(email);
      }
    } else if (mode === "register") {
      if (password !== confirm) return setProblem("Passwords do not match.");
      if (!(await run(() => actions.register(email, password)))) show("verify");
    } else if (mode === "verify") await run(() => actions.verifyEmail(email, code));
    else if (mode === "forgot") {
      await run(() => actions.requestPasswordReset(email));
      show("sent");
    }
  };

  const resend = async () => {
    if (!(await run(() => actions.resendCode(email)))) setNotice("A new code is on its way.");
  };

  if (mode === "welcome") {
    return (
      <Panel key={mode} className="sm-overlay sm-blur">
        <div className="sm-card sm-result-card sm-pause-card">
          <div className="sm-card-preview">
            <h3>
              <span>{TITLES.welcome}</span>
            </h3>
          </div>
          <p className="sm-card-note sm-card-text">
            <span>Sign in to race. Your username and best times go on the leaderboards.</span>
          </p>
          <MenuButton first onClick={() => show("signin")}>
            Sign in
          </MenuButton>
          <MenuButton ghost onClick={() => show("register")}>
            Create account
          </MenuButton>
        </div>
      </Panel>
    );
  }

  const entry = mode === "signin" || mode === "register";
  const address = <b className="sm-name">{email}</b>;
  const hints: Partial<Record<Mode, ReactNode>> = {
    register: "We email you a 6-digit code to confirm the address.",
    verify: <>Enter the 6-digit code we sent to {address}.</>,
    forgot: "We email you a link to set a new password.",
    sent: <>If an account uses {address}, a link to set a new password is on its way.</>,
  };
  const note = problem ?? notice ?? hints[mode];

  return (
    // Each step is a panel of its own, so its first box takes the keyboard as it opens.
    <Panel key={mode} className="sm-overlay sm-blur" onBack={busy ? undefined : () => show(entry ? "welcome" : "signin")}>
      <div className="sm-card sm-result-card sm-pause-card sm-signin">
        <div className="sm-card-preview">
          <h3>
            <span>{TITLES[mode]}</span>
          </h3>
        </div>
        {entry && (
          <>
            <MenuButton ghost onClick={actions.signInWithGoogle}>
              <GoogleMark />
              Continue with Google
            </MenuButton>
            <p className="sm-signin-or">
              <span>or</span>
            </p>
          </>
        )}
        <form onSubmit={(event) => void submit(event)}>
          {(entry || mode === "forgot") && (
            <Field first type="email" autoComplete="email" placeholder="Email" value={email} onChange={(event) => setEmail(event.target.value)} />
          )}
          {entry && (
            <Field
              type="password"
              autoComplete={mode === "signin" ? "current-password" : "new-password"}
              placeholder="Password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
          )}
          {mode === "signin" && (
            <p className="sm-signin-forgot">
              <button type="button" onClick={() => show("forgot")}>
                Forgot Password?
              </button>
            </p>
          )}
          {mode === "register" && (
            <Field
              type="password"
              autoComplete="new-password"
              placeholder="Confirm password"
              value={confirm}
              onChange={(event) => setConfirm(event.target.value)}
            />
          )}
          {mode === "verify" && (
            <Field
              first
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              placeholder="6-digit code"
              value={code}
              onChange={(event) => setCode(event.target.value.replace(/\D/g, ""))}
            />
          )}
          {note && (
            <p className="sm-card-note sm-card-text" data-problem={problem ? true : undefined} role="status">
              <span>{note}</span>
            </p>
          )}
          {SUBMIT[mode] && <MenuButton submit={!busy}>{busy ? "Please wait" : SUBMIT[mode]}</MenuButton>}
        </form>
        {mode === "signin" && (
          <MenuButton ghost onClick={() => show("register")}>
            Create account
          </MenuButton>
        )}
        {mode === "register" && (
          <MenuButton ghost onClick={() => show("signin")}>
            I have an account
          </MenuButton>
        )}
        {mode === "verify" && (
          <MenuButton ghost onClick={busy ? undefined : () => void resend()}>
            Resend code
          </MenuButton>
        )}
        {!entry && (
          <MenuButton first={mode === "sent"} ghost={mode !== "sent"} onClick={() => show("signin")}>
            Back to sign in
          </MenuButton>
        )}
      </div>
    </Panel>
  );
}