import { useState, type FormEvent } from "react";
import { Navigate, useNavigate } from "react-router";
import { authClient, formatAuthError } from "../lib/auth-client.ts";
import { LoadingDots } from "../components/loading-dots.tsx";
import { ThemeToggle } from "../components/theme-toggle.tsx";

type AuthMode = "signIn" | "signUp";

const fieldClassName =
  "w-full rounded-xl bg-panel px-4 py-3 text-[15px] text-ink placeholder:text-muted/60 focus:outline-none focus:ring-2 focus:ring-accent/30";

export function LoginPage() {
  const navigate = useNavigate();
  const session = authClient.useSession();
  const [mode, setMode] = useState<AuthMode>("signIn");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitting) return;
    if (mode === "signUp" && name.trim().length === 0) {
      setError("请填写昵称");
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      if (mode === "signUp") {
        const result = await authClient.signUp.email({
          name: name.trim(),
          email: email.trim(),
          password,
        });
        if (result.error) {
          setError(formatAuthError(result.error));
          return;
        }
      } else {
        const result = await authClient.signIn.email({ email: email.trim(), password });
        if (result.error) {
          setError(formatAuthError(result.error));
          return;
        }
      }
      await navigate("/", { replace: true });
    } finally {
      setSubmitting(false);
    }
  };

  if (session.isPending) {
    return (
      <main className="flex min-h-dvh items-center justify-center text-muted">
        <LoadingDots />
      </main>
    );
  }

  if (session.data) return <Navigate to="/" replace />;

  const toggle = () => {
    setMode(mode === "signIn" ? "signUp" : "signIn");
    setError(null);
  };

  return (
    <main className="relative flex min-h-dvh items-center justify-center px-6">
      <div className="absolute right-4 top-4">
        <ThemeToggle />
      </div>
      <div className="w-full max-w-sm">
        <div className="mb-8 flex items-center gap-2">
          <span className="size-2.5 rounded-full bg-accent" />
          <span className="text-xs font-semibold tracking-[0.3em] text-ink/70">SECHO</span>
        </div>
        <form
          onSubmit={(event) => {
            void submit(event);
          }}
          className="flex flex-col gap-2"
        >
          {mode === "signUp" && (
            <input
              aria-label="昵称"
              autoComplete="nickname"
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="昵称"
              className={fieldClassName}
            />
          )}
          <input
            aria-label="邮箱"
            type="email"
            required
            autoComplete="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            placeholder="邮箱"
            className={fieldClassName}
          />
          <input
            aria-label="密码"
            type="password"
            required
            minLength={mode === "signUp" ? 8 : undefined}
            autoComplete={mode === "signUp" ? "new-password" : "current-password"}
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            placeholder="密码"
            className={fieldClassName}
          />
          {error !== null && <p className="px-1 pt-1 text-sm text-danger">{error}</p>}
          <button
            type="submit"
            disabled={submitting}
            className="mt-2 rounded-xl bg-accent py-3 text-sm font-medium text-canvas transition-opacity hover:opacity-90 disabled:opacity-40"
          >
            {mode === "signUp" ? "注册" : "登录"}
          </button>
        </form>
        <button
          type="button"
          onClick={toggle}
          className="mt-6 w-full text-center text-sm text-muted transition-colors hover:text-ink"
        >
          {mode === "signUp" ? "已有账号，登录" : "没有账号，注册"}
        </button>
      </div>
    </main>
  );
}
