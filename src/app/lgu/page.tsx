"use client";

import { useActionState, useState } from "react";
import Link from "next/link";
import { lguLogin } from "./actions";
import { Eye, EyeOff, PawPrint, ShieldCheck } from "lucide-react";

type ActionState = { error: string } | null;

export default function LguLoginPage() {
  const [showPassword, setShowPassword] = useState(false);
  const [state, formAction, pending] = useActionState<ActionState, FormData>(
    async (_prev: ActionState, formData: FormData) => {
      const result = await lguLogin(formData);
      return result ?? null;
    },
    null
  );

  return (
    <main className="admin-login-shell">
      <div className="admin-login-card">
        <div className="admin-login-header">
          <span className="admin-login-icon">
            <ShieldCheck size={22} />
          </span>
          <div>
            <p className="admin-login-eyebrow">LGU ACCOUNT ACCESS</p>
            <h1 className="admin-login-title">LGU Portal</h1>
          </div>
        </div>

        <div className="admin-login-brand">
          <span className="brand-mark"><PawPrint size={16} /></span>
          <span>VacciTrack</span>
        </div>

        <form action={formAction} className="admin-login-form">
          <label>
            Username
            <input
              name="username"
              type="text"
              required
              autoCapitalize="none"
              autoComplete="username"
              autoFocus
              placeholder="Enter LGU username"
            />
          </label>
          <label>
            Password
            <div className="password-field">
              <input
                name="password"
                aria-label="Password"
                type={showPassword ? "text" : "password"}
                required
                autoComplete="current-password"
                placeholder="Enter LGU password"
              />
              <button
                type="button"
                className="password-toggle"
                aria-label={showPassword ? "Hide password" : "Show password"}
                aria-pressed={showPassword}
                onClick={() => setShowPassword((current) => !current)}
              >
                {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
              </button>
            </div>
          </label>

          {state?.error && (
            <p className="admin-login-error" role="alert">
              {state.error}
            </p>
          )}

          <button className="admin-login-submit" type="submit" disabled={pending}>
            {pending ? "Signing in…" : "Sign in to LGU account"}
          </button>
        </form>

        <Link href="/" className="admin-login-back">
          ← Back to VacciTrack
        </Link>
      </div>
    </main>
  );
}
