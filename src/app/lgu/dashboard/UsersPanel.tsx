"use client";

import { useState, useTransition } from "react";
import { createPortal } from "react-dom";
import { Pencil, Archive, RotateCcw, X, Check, Loader2, KeyRound, Copy, Eye, EyeOff } from "lucide-react";
import { updateUserRole, updateUserStatus, updateUserReminderPreferences, archiveUser, restoreUser, resetUserPassword, setUserPassword } from "./crud-actions";
import AdminConfirmDialog from "./AdminConfirmDialog";
import { copyTextToClipboard } from "./clipboard";

interface Profile {
  id: string;
  full_name: string;
  username: string | null;
  role: string;
  status: string;
  contact_number: string | null;
  preferred_language: "en" | "tl" | "hil";
  notify_sms: boolean;
  created_at: string;
  archived_at: string | null;
  archived_status: string | null;
}

const ROLES = ["staff", "client", "viewer"] as const;
const STATUSES = ["active", "disabled", "pending"] as const;

const ROLE_COLORS: Record<string, string> = {
  staff: "admin-badge-blue",
  client: "admin-badge-green",
  viewer: "admin-badge-gray",
};
const STATUS_COLORS: Record<string, string> = {
  active: "admin-badge-green",
  pending: "admin-badge-amber",
  disabled: "admin-badge-gray",
};

export default function UsersPanel({ profiles, archivedProfiles }: { profiles: Profile[]; archivedProfiles: Profile[] }) {
  const [portalRoot] = useState<HTMLElement | null>(() =>
    typeof document === "undefined" ? null : document.body
  );
  const [editTarget, setEditTarget] = useState<Profile | null>(null);
  const [archiveTarget, setArchiveTarget] = useState<Profile | null>(null);
  const [restoreTarget, setRestoreTarget] = useState<Profile | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const [resetTarget, setResetTarget] = useState<Profile | null>(null);
  const [resetPassword, setResetPassword] = useState("");
  const [passwordMode, setPasswordMode] = useState<"set" | "generate">("set");
  const [customPassword, setCustomPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showCustomPassword, setShowCustomPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [passwordSuccess, setPasswordSuccess] = useState(false);
  const [copyStatus, setCopyStatus] = useState("");
  const [editRole, setEditRole] = useState("");
  const [editStatus, setEditStatus] = useState("");
  const [editLanguage, setEditLanguage] = useState<"en" | "tl" | "hil">("en");
  const [editNotifySms, setEditNotifySms] = useState(true);
  const [confirmSaveEdit, setConfirmSaveEdit] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [accountActionError, setAccountActionError] = useState("");
  const [isPending, startTransition] = useTransition();
  const visibleProfiles = showArchived ? archivedProfiles : profiles;

  function openReset(p: Profile) {
    setResetTarget(p);
    setResetPassword("");
    setCustomPassword("");
    setConfirmPassword("");
    setShowCustomPassword(false);
    setShowConfirmPassword(false);
    setPasswordSuccess(false);
    setCopyStatus("");
    setPasswordMode("set");
    setErrorMsg("");
  }

  async function copyResetPassword() {
    try {
      await copyTextToClipboard(resetPassword);
      setCopyStatus("Password copied.");
    } catch {
      setCopyStatus("Could not copy the password. Select and copy it manually.");
    }
  }

  function confirmGenerate() {
    if (!resetTarget) return;
    startTransition(async () => {
      const { password, error } = await resetUserPassword(resetTarget.id);
      if (error) { setErrorMsg(error); return; }
      setResetPassword(password ?? "");
    });
  }

  function confirmSetPassword() {
    if (!resetTarget) return;
    if (customPassword.length < 8) { setErrorMsg("Password must be at least 8 characters long."); return; }
    if (customPassword !== confirmPassword) { setErrorMsg("Passwords do not match."); return; }
    setErrorMsg("");
    startTransition(async () => {
      const { error } = await setUserPassword(resetTarget.id, customPassword);
      if (error) { setErrorMsg(error); return; }
      setPasswordSuccess(true);
    });
  }

  function closeReset() {
    setResetTarget(null);
    setResetPassword("");
    setCustomPassword("");
    setConfirmPassword("");
    setShowCustomPassword(false);
    setShowConfirmPassword(false);
    setPasswordSuccess(false);
    setPasswordMode("set");
    setErrorMsg("");
  }

  function openEdit(p: Profile) {
    setEditTarget(p);
    setEditRole(p.role);
    setEditStatus(p.status);
    setEditLanguage(p.preferred_language ?? "en");
    setEditNotifySms(p.notify_sms ?? true);
    setErrorMsg("");
  }

  function closeEdit() {
    setEditTarget(null);
    setConfirmSaveEdit(false);
    setErrorMsg("");
  }

  function saveEdit() {
    if (!editTarget) return;
    setConfirmSaveEdit(true);
  }

  function performSaveEdit() {
    if (!editTarget) return;
    setConfirmSaveEdit(false);
    setErrorMsg("");
    startTransition(async () => {
      const updates: Array<() => Promise<{ error?: string }>> = [
        () => editRole !== editTarget.role ? updateUserRole(editTarget.id, editRole) : Promise.resolve({}),
        () => editStatus !== editTarget.status ? updateUserStatus(editTarget.id, editStatus) : Promise.resolve({}),
        () => editLanguage !== editTarget.preferred_language
          || editNotifySms !== editTarget.notify_sms
          ? updateUserReminderPreferences(editTarget.id, {
            preferredLanguage: editLanguage,
            notifySms: editNotifySms,
          })
          : Promise.resolve({}),
      ];
      for (const update of updates) {
        const { error } = await update();
        if (error) { setErrorMsg(error); return; }
      }
      closeEdit();
    });
  }

  function confirmArchive() {
    if (!archiveTarget) return;
    startTransition(async () => {
      const { error } = await archiveUser(archiveTarget.id);
      if (error) { setAccountActionError(error); return; }
      setArchiveTarget(null);
    });
  }

  function confirmRestore() {
    if (!restoreTarget) return;
    startTransition(async () => {
      const { error } = await restoreUser(restoreTarget.id);
      if (error) { setAccountActionError(error); return; }
      setRestoreTarget(null);
    });
  }

  return (
    <>
      <div className="admin-row-actions" role="group" aria-label="Filter user accounts">
        <button
          type="button"
          className={showArchived ? "admin-btn-secondary" : "admin-btn-primary"}
          aria-pressed={!showArchived}
          onClick={() => setShowArchived(false)}
        >
          Current accounts
        </button>
        <button
          type="button"
          className={showArchived ? "admin-btn-primary" : "admin-btn-secondary"}
          aria-pressed={showArchived}
          onClick={() => setShowArchived(true)}
        >
          Archived accounts
        </button>
      </div>
      <div className="admin-table-wrap">
        <table className="admin-table">
          <thead>
            <tr>
              <th>Full name</th>
              <th>Username</th>
              <th>Role</th>
              <th>Status</th>
              <th>Contact</th>
              <th>Registered</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {visibleProfiles.length === 0 && (
              <tr><td colSpan={7} className="admin-table-empty">{showArchived ? "No archived user accounts found." : "No user accounts found."}</td></tr>
            )}
            {visibleProfiles.map((p) => (
              <tr key={p.id} className="admin-table-row">
                <td><strong>{p.full_name}</strong></td>
                <td className="admin-muted">@{p.username ?? "—"}</td>
                <td><span className={`admin-badge ${ROLE_COLORS[p.role] ?? "admin-badge-gray"}`}>{p.role}</span></td>
                <td>
                  {showArchived ? (
                    <>
                      <span className="admin-badge admin-badge-gray">Archived</span>
                      {p.archived_at && <div className="admin-muted">{new Date(p.archived_at).toLocaleDateString("en-US", { month: "short", day: "2-digit", year: "numeric" })}</div>}
                    </>
                  ) : (
                    <span className={`admin-badge ${STATUS_COLORS[p.status] ?? "admin-badge-gray"}`}>{p.status}</span>
                  )}
                </td>
                <td className="admin-muted">{p.contact_number ?? "—"}</td>
                <td className="admin-muted admin-nowrap">
                  {new Date(p.created_at).toLocaleDateString("en-US", { month: "short", day: "2-digit", year: "numeric" })}
                </td>
                <td>
                  <div className="admin-row-actions">
                    {showArchived ? (
                      <button
                        type="button"
                        className="admin-action-btn admin-action-edit"
                        onClick={() => { setRestoreTarget(p); setAccountActionError(""); }}
                        title="Restore account"
                        aria-label={`Restore ${p.full_name}`}
                      >
                        <RotateCcw size={13} />
                      </button>
                    ) : (
                      <>
                        <button className="admin-action-btn admin-action-edit" onClick={() => openEdit(p)} title="Edit account and reminder preferences">
                          <Pencil size={13} />
                        </button>
                        <button className="admin-action-btn admin-action-edit" onClick={() => openReset(p)} title="Change password">
                          <KeyRound size={13} />
                        </button>
                        <button
                          type="button"
                          className="admin-action-btn admin-action-edit"
                          onClick={() => { setArchiveTarget(p); setAccountActionError(""); }}
                          title="Archive account"
                          aria-label={`Archive ${p.full_name}`}
                        >
                          <Archive size={13} />
                        </button>
                      </>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* ── Edit modal ── */}
      {editTarget && portalRoot && createPortal(
        <div className="admin-modal-backdrop" onClick={(e) => e.target === e.currentTarget && closeEdit()}>
          <div className="admin-modal">
            <div className="admin-modal-head">
              <div>
                <p className="eyebrow">EDIT ACCOUNT</p>
                <h2>{editTarget.full_name}</h2>
              </div>
              <button className="admin-modal-close" onClick={closeEdit}><X size={18} /></button>
            </div>

            <div className="admin-modal-body">
              <label className="admin-form-label">
                Role
                <select className="admin-form-select" value={editRole} onChange={(e) => setEditRole(e.target.value)}>
                  {ROLES.map((r) => <option key={r} value={r}>{r}</option>)}
                </select>
              </label>
              <label className="admin-form-label">
                Status
                <select className="admin-form-select" value={editStatus} onChange={(e) => setEditStatus(e.target.value)}>
                  {STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
                </select>
              </label>
              <label className="admin-form-label">
                Reminder language
                <select className="admin-form-select" value={editLanguage} onChange={(e) => setEditLanguage(e.target.value as "en" | "tl" | "hil")}>
                  <option value="en">English</option>
                  <option value="tl">Tagalog</option>
                  <option value="hil">Hiligaynon</option>
                </select>
              </label>
              <label className="admin-form-label admin-check-label">
                Automatic SMS reminders
                <input type="checkbox" checked={editNotifySms} onChange={(e) => setEditNotifySms(e.target.checked)} />
              </label>
              {errorMsg && <p className="admin-form-error">{errorMsg}</p>}
            </div>

            <div className="admin-modal-foot">
              <button className="admin-btn-secondary" onClick={closeEdit} disabled={isPending}>Cancel</button>
              <button className="admin-btn-primary" onClick={saveEdit} disabled={isPending}>
                {isPending ? <Loader2 size={14} className="admin-spin" /> : <Check size={14} />}
                Save changes
              </button>
            </div>
          </div>
        </div>,
        portalRoot,
      )}

      <AdminConfirmDialog
        open={confirmSaveEdit && editTarget !== null}
        title="Save account changes"
        message={editTarget ? `Save changes to ${editTarget.full_name}'s account, including reminder preferences? Role: ${editRole}, status: ${editStatus}.` : ""}
        confirmLabel="Save changes"
        busy={isPending}
        onConfirm={performSaveEdit}
        onCancel={() => setConfirmSaveEdit(false)}
      />

      <AdminConfirmDialog
        open={archiveTarget !== null}
        title="Archive account?"
        message={archiveTarget
          ? `Archive ${archiveTarget.full_name}? They will no longer be able to sign in, but their records will be retained. You can restore this account later.`
          : ""}
        confirmLabel="Archive account"
        busy={isPending}
        error={accountActionError}
        onConfirm={confirmArchive}
        onCancel={() => setArchiveTarget(null)}
      />
      <AdminConfirmDialog
        open={restoreTarget !== null}
        title="Restore account?"
        message={restoreTarget
          ? `Restore ${restoreTarget.full_name} to its previous account status? If it was active before archiving, the user will be able to sign in again.`
          : ""}
        confirmLabel="Restore account"
        busy={isPending}
        error={accountActionError}
        onConfirm={confirmRestore}
        onCancel={() => setRestoreTarget(null)}
      />
      {/* ── Change password ── */}
      {resetTarget && portalRoot && createPortal(
        <div className="admin-modal-backdrop" onClick={(e) => e.target === e.currentTarget && closeReset()}>
          <div className="admin-modal admin-modal-sm">
            <div className="admin-modal-head">
              <h2>Change password</h2>
              <button className="admin-modal-close" onClick={closeReset}><X size={18} /></button>
            </div>
            <div className="admin-modal-body">
              {!resetPassword && !passwordSuccess && (
                <div className="admin-row-actions">
                  <button type="button" className={passwordMode === "set" ? "admin-btn-primary" : "admin-btn-secondary"} onClick={() => { setPasswordMode("set"); setErrorMsg(""); }}>Set password</button>
                  <button type="button" className={passwordMode === "generate" ? "admin-btn-primary" : "admin-btn-secondary"} onClick={() => { setPasswordMode("generate"); setErrorMsg(""); }}>Generate random</button>
                </div>
              )}

              {passwordSuccess ? (
                <p className="admin-confirm-text">Password updated for <strong>{resetTarget.full_name}</strong>. Share it with them directly — it will not be shown again here.</p>
              ) : resetPassword ? (
                <>
                  <p className="admin-confirm-text">Share this password with <strong>{resetTarget.full_name}</strong> now — it will not be shown again.</p>
                  <div className="admin-generated-password">
                    <code>{resetPassword}</code>
                    <button type="button" className="admin-action-btn" title="Copy password" aria-label="Copy password" onClick={() => void copyResetPassword()}><Copy size={13} /></button>
                  </div>
                  {copyStatus && <p className="admin-muted" role="status" aria-live="polite">{copyStatus}</p>}
                </>
              ) : passwordMode === "set" ? (
                <>
                  <p className="admin-confirm-text">Set a specific new password for <strong>{resetTarget.full_name}</strong>. Their current password stops working immediately.</p>
                  <label className="admin-form-label">New password
                    <div className="password-field">
                      <input className="admin-form-select" aria-label="New password" type={showCustomPassword ? "text" : "password"} minLength={8} autoComplete="new-password" value={customPassword} onChange={(e) => setCustomPassword(e.target.value)} placeholder="At least 8 characters" />
                      <button type="button" className="password-toggle" aria-label={showCustomPassword ? "Hide password" : "Show password"} aria-pressed={showCustomPassword} onClick={() => setShowCustomPassword((current) => !current)}>{showCustomPassword ? <EyeOff size={18} /> : <Eye size={18} />}</button>
                    </div>
                  </label>
                  <label className="admin-form-label">Confirm password
                    <div className="password-field">
                      <input className="admin-form-select" aria-label="Confirm password" type={showConfirmPassword ? "text" : "password"} minLength={8} autoComplete="new-password" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} placeholder="Re-type the password" />
                      <button type="button" className="password-toggle" aria-label={showConfirmPassword ? "Hide password" : "Show password"} aria-pressed={showConfirmPassword} onClick={() => setShowConfirmPassword((current) => !current)}>{showConfirmPassword ? <EyeOff size={18} /> : <Eye size={18} />}</button>
                    </div>
                  </label>
                </>
              ) : (
                <p className="admin-confirm-text">
                  Generate a new random password for <strong>{resetTarget.full_name}</strong>. Their current password stops working immediately — share the new one with them directly, then have them change it from their account settings.
                </p>
              )}
              {errorMsg && <p className="admin-form-error">{errorMsg}</p>}
            </div>
            <div className="admin-modal-foot">
              <button className="admin-btn-secondary" onClick={closeReset} disabled={isPending}>{resetPassword || passwordSuccess ? "Done" : "Cancel"}</button>
              {!resetPassword && !passwordSuccess && passwordMode === "set" && (
                <button className="admin-btn-primary" onClick={confirmSetPassword} disabled={isPending || !customPassword || !confirmPassword}>
                  {isPending ? <Loader2 size={14} className="admin-spin" /> : <KeyRound size={14} />}
                  Set password
                </button>
              )}
              {!resetPassword && !passwordSuccess && passwordMode === "generate" && (
                <button className="admin-btn-primary" onClick={confirmGenerate} disabled={isPending}>
                  {isPending ? <Loader2 size={14} className="admin-spin" /> : <KeyRound size={14} />}
                  Generate new password
                </button>
              )}
            </div>
          </div>
        </div>,
        portalRoot,
      )}
    </>
  );
}
