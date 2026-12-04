"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { CheckCircle2, Eye, EyeOff, PawPrint, X } from "lucide-react";
import { registerUser, resendRegistrationOtp, verifyRegistrationOtp } from "@/app/_features/auth/register-action";

export default function RegistrationForm() {
  const [form, setForm] = useState({ username: "", fullName: "", contact: "", password: "" });
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [showTerms, setShowTerms] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isVerifying, setIsVerifying] = useState(false);
  const [isResending, setIsResending] = useState(false);
  const [stage, setStage] = useState<"register" | "verify" | "complete">("register");
  const [resumingPending, setResumingPending] = useState(false);
  const [verificationCode, setVerificationCode] = useState("");
  const [otpMessage, setOtpMessage] = useState("");
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    if (!acceptedTerms) {
      setError("You must agree to the Terms and Conditions to register.");
      return;
    }

    const body = new FormData();
    body.set("password", form.password);
    body.set("fullName", form.fullName);
    body.set("username", form.username);
    body.set("contact", form.contact);

    setIsSubmitting(true);
    try {
      const result = await registerUser(body);
      if (result.error) {
        setError(result.error);
        return;
      }
      setResumingPending(Boolean(result.resumingPending));
      setOtpMessage(result.otpDeliveryError ?? `A verification code was sent to ${form.contact}.`);
      setStage("verify");
    } finally {
      setIsSubmitting(false);
    }
  }

  async function verifyCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setIsVerifying(true);
    try {
      const result = await verifyRegistrationOtp(form.username, form.contact, verificationCode.trim());
      if (result.error) {
        setError(result.error);
        return;
      }
      setStage("complete");
    } finally {
      setIsVerifying(false);
    }
  }

  async function resendCode() {
    setError("");
    setOtpMessage("");
    setIsResending(true);
    try {
      const result = await resendRegistrationOtp(form.username, form.contact);
      if (result.error) {
        setError(result.error);
        return;
      }
      setOtpMessage(`A new verification code was sent to ${form.contact}.`);
    } finally {
      setIsResending(false);
    }
  }

  if (stage === "complete") {
    return (
      <main className="auth-shell">
        <section className="auth-card">
          <div className="confirmation">
            <CheckCircle2 size={30} />
            <h1>Phone number verified</h1>
            <p>Your account is active. You can now sign in with your username and password.</p>
            <Link className="primary-button" href="/signin">Back to sign in</Link>
          </div>
        </section>
      </main>
    );
  }

  return (
    <main className="auth-shell">
      <section className="auth-card auth-card-register">
        <Link className="auth-back" href="/">Back to VacciTrack</Link>
        <div className="brand"><span className="brand-mark"><PawPrint size={20} /></span><span>VacciTrack</span></div>
        <p className="eyebrow">PET OWNER ACCOUNT REQUEST</p>
        {stage === "register" ? <>
        <h1>Create your account</h1>
        <p className="heading-sub">Verify your mobile number by SMS to activate your pet-owner account.</p>
        <form className="auth-form" onSubmit={submit}>
          <label>Username
            <input required minLength={3} maxLength={80} autoCapitalize="none" autoComplete="username" value={form.username} onChange={(event) => setForm({ ...form, username: event.target.value })} />
          </label>
          <label>Full name
            <input required maxLength={120} autoCapitalize="words" autoComplete="name" value={form.fullName} onChange={(event) => setForm({ ...form, fullName: event.target.value })} />
          </label>
          <label>Contact number
            <input required inputMode="numeric" pattern="09[0-9]{9}" autoComplete="tel" placeholder="09171234567" value={form.contact} onChange={(event) => setForm({ ...form, contact: event.target.value.replace(/\D/g, "").slice(0, 11) })} />
          </label>
          <label>Password
            <div className="password-field">
              <input required aria-label="Password" minLength={8} type={showPassword ? "text" : "password"} autoComplete="new-password" value={form.password} onChange={(event) => setForm({ ...form, password: event.target.value })} />
              <button type="button" className="password-toggle" aria-label={showPassword ? "Hide password" : "Show password"} onClick={() => setShowPassword((current) => !current)}>
                {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
              </button>
            </div>
          </label>
          <p className="terms-intro">Please review our <button type="button" className="terms-link" onClick={() => setShowTerms(true)}>Terms and Conditions</button> before registering.</p>
          <label className="terms-check">
            <input required type="checkbox" checked={acceptedTerms} onChange={(event) => setAcceptedTerms(event.target.checked)} />
            <span className="terms-check-copy">I have read and agree to <span className="terms-agreement-phrase">the <button type="button" className="terms-link" onClick={(event) => { event.stopPropagation(); setShowTerms(true); }}>Terms and Conditions</button></span>.</span>
          </label>
          {error && <p className="form-error" role="alert">{error}</p>}
          <button className="primary-button" type="submit" disabled={isSubmitting}>
            {isSubmitting ? "Creating account..." : "Create account and send code"}
          </button>
          {isSubmitting && <p className="signup-status" role="status" aria-live="polite">Creating your account and sending a verification code. Please wait.</p>}
        </form>
        <p className="auth-switch-row">Already have an account? <Link className="auth-inline-link" href="/signin">Sign in</Link></p>
        </> : <>
          <h1>Verify your mobile number</h1>
          <p className="heading-sub">{resumingPending ? "A pending account already exists for these details. " : ""}Enter the six-digit code sent to {form.contact}.</p>
          {otpMessage && <p className="signup-status" role="status" aria-live="polite">{otpMessage}</p>}
          <form className="auth-form" onSubmit={verifyCode}>
            <label>Verification code
              <input required inputMode="numeric" pattern="[0-9]{6}" maxLength={6} autoComplete="one-time-code" value={verificationCode} onChange={(event) => setVerificationCode(event.target.value.replace(/\D/g, "").slice(0, 6))} />
            </label>
            {error && <p className="form-error" role="alert">{error}</p>}
            <button className="primary-button" type="submit" disabled={isVerifying}>{isVerifying ? "Verifying..." : "Verify and activate account"}</button>
          </form>
          <button className="auth-switch" type="button" onClick={resendCode} disabled={isResending}>{isResending ? "Sending..." : "Resend verification code"}</button>
        </>}
      </section>
      {showTerms && (
        <div className="modal-backdrop" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && setShowTerms(false)}>
          <section className="modal" role="dialog" aria-modal="true" aria-labelledby="terms-title">
            <div className="modal-heading">
              <div><p className="eyebrow">PLEASE READ</p><h2 id="terms-title">Terms and Conditions</h2></div>
              <button type="button" className="icon-button" aria-label="Close Terms and Conditions" onClick={() => setShowTerms(false)}><X size={18} /></button>
            </div>
            <div className="terms-modal-body">
              <p>By registering, you confirm the information and contact number you submit are accurate and current. You are responsible for keeping your password confidential and for activity under your account.</p>
              <p>This account is for registering your own animals and tracking their vaccination records. Your account is activated after you verify your mobile number using the SMS code sent during registration. Accounts may later be suspended if needed.</p>
              <p>Data you provide, including owner, contact, animal, and location details, is used only for barangay animal health record-keeping, vaccination scheduling and outreach, and stray/pound tracking, and may be reviewed by Staff and LGU officials. Account actions may be logged for security and audit purposes.</p>
            </div>
          </section>
        </div>
      )}
    </main>
  );
}
