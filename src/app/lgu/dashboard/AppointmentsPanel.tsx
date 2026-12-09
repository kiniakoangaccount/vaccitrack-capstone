"use client";

import { useState } from "react";
import { CalendarClock, Pencil, Save, Trash2, X } from "lucide-react";
import AutomaticSchedulePanel from "@/app/_components/workspace/AutomaticSchedulePanel";
import {
  createAppointment,
  deleteAppointment,
  getAppointments,
  updateAppointment,
  type AppointmentItem,
  type AppointmentStatus,
} from "@/app/_features/appointments/appointment-actions";

type AnimalOption = { id: number; name: string; ownerName: string };
type StaffOption = { id: string; fullName: string };

function formatVerificationDate(date: string) {
  return new Intl.DateTimeFormat("en-PH", {
    timeZone: "Asia/Manila",
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(date));
}

export default function AppointmentsPanel({
  initialAppointments,
  animals,
  staff,
}: {
  initialAppointments: AppointmentItem[];
  animals: AnimalOption[];
  staff: StaffOption[];
}) {
  const [appointments, setAppointments] = useState(initialAppointments);
  const [editing, setEditing] = useState<AppointmentItem | null>(null);
  const [form, setForm] = useState({ animalId: "", assignedTo: "", scheduledDate: "", status: "Scheduled" as AppointmentStatus, notes: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function reloadAppointments() {
    const result = await getAppointments();
    if (result.error) { setError(result.error); return; }
    setAppointments(result.items ?? []);
  }

  function resetForm() {
    setEditing(null);
    setForm({ animalId: "", assignedTo: "", scheduledDate: "", status: "Scheduled", notes: "" });
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setBusy(true);
    try {
      const result = editing
        ? await updateAppointment(editing.id, {
            assignedTo: form.assignedTo,
            scheduledDate: form.scheduledDate,
            status: form.status,
            notes: form.notes,
          })
        : await createAppointment({
            animalId: Number(form.animalId),
            assignedTo: form.assignedTo,
            scheduledDate: form.scheduledDate,
            notes: form.notes,
          });
      if (result.error) { setError(result.error); return; }
      resetForm();
      await reloadAppointments();
    } catch (actionError) {
      setError(actionError instanceof Error ? actionError.message : "Could not save this appointment.");
    } finally {
      setBusy(false);
    }
  }

  function startEditing(appointment: AppointmentItem) {
    setEditing(appointment);
    setForm({
      animalId: String(appointment.animalId),
      assignedTo: appointment.assignedTo,
      scheduledDate: appointment.scheduledDate.slice(0, 10),
      status: appointment.status,
      notes: appointment.notes ?? "",
    });
    setError("");
  }

  async function remove(appointment: AppointmentItem) {
    if (!window.confirm(`Delete the appointment for ${appointment.animalName} on ${appointment.scheduledDate}?`)) return;
    setError("");
    setBusy(true);
    try {
      const result = await deleteAppointment(appointment.id);
      if (result.error) { setError(result.error); return; }
      if (editing?.id === appointment.id) resetForm();
      await reloadAppointments();
    } catch (actionError) {
      setError(actionError instanceof Error ? actionError.message : "Could not delete this appointment.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="admin-appointments-panel">
      <AutomaticSchedulePanel onCreated={reloadAppointments} />

      <section className="admin-info-card admin-appointment-form-card">
        <div className="admin-info-head"><CalendarClock size={16} /><span>{editing ? "Edit appointment" : "Schedule an appointment"}</span></div>
        <p className="admin-muted">The LGU account manages appointment schedules. The assigned BHW submits a visit after its scheduled date, and the linked owner must confirm it before it is marked Completed.</p>
        <form className="admin-purok-form" onSubmit={submit}>
          <label>Animal
            <select className="admin-form-select" required disabled={Boolean(editing)} value={form.animalId} onChange={(event) => setForm((current) => ({ ...current, animalId: event.target.value }))}>
              <option value="">Select an animal</option>
              {animals.map((animal) => <option key={animal.id} value={animal.id}>{animal.name} — {animal.ownerName}</option>)}
            </select>
          </label>
          <label>Assign to Staff
            <select className="admin-form-select" required value={form.assignedTo} onChange={(event) => setForm((current) => ({ ...current, assignedTo: event.target.value }))}>
              <option value="">Select active Staff</option>
              {staff.map((member) => <option key={member.id} value={member.id}>{member.fullName}</option>)}
            </select>
          </label>
          <label>Scheduled date
            <input className="admin-form-select" type="date" required value={form.scheduledDate} onChange={(event) => setForm((current) => ({ ...current, scheduledDate: event.target.value }))} />
          </label>
          {editing && <label>Status
            <select className="admin-form-select" value={form.status} onChange={(event) => setForm((current) => ({ ...current, status: event.target.value as AppointmentStatus }))}>
              <option>Scheduled</option><option disabled={form.status !== "Completed"}>Completed</option><option>Missed</option><option>Cancelled</option>
              {form.status === "Awaiting owner confirmation" && <option disabled>Awaiting owner confirmation</option>}
            </select>
          </label>}
          <label>Notes <small>(optional)</small>
            <textarea className="admin-form-select" autoCapitalize="sentences" maxLength={1000} rows={3} value={form.notes} onChange={(event) => setForm((current) => ({ ...current, notes: event.target.value }))} />
          </label>
          <div className="admin-row-actions">
            <button className="admin-btn-primary" type="submit" disabled={busy || !animals.length || !staff.length || !form.assignedTo || !form.scheduledDate}>
              <Save size={14} />{busy ? "Saving…" : editing ? "Save changes" : "Schedule appointment"}
            </button>
            {editing && <button className="admin-btn-secondary" type="button" onClick={resetForm} disabled={busy}><X size={14} />Cancel</button>}
          </div>
        </form>
        {error && <p className="admin-form-error" role="alert">{error}</p>}
      </section>

      <div className="admin-table-wrap">
        <table className="admin-table">
          <thead><tr><th>Animal</th><th>Owner</th><th>Assigned Staff</th><th>Scheduled date</th><th>Status</th><th>Owner verification</th><th>Actions</th></tr></thead>
          <tbody>
            {appointments.length === 0
              ? <tr><td colSpan={7} className="admin-table-empty">No appointments are scheduled.</td></tr>
              : appointments.map((appointment) => (
                <tr key={appointment.id} className="admin-table-row">
                  <td>{appointment.animalName}</td>
                  <td>{appointment.ownerName}</td>
                  <td>{appointment.assignedName}</td>
                  <td>{appointment.scheduledDate}</td>
                  <td><span className={`status ${appointment.status === "Completed" ? "status-good" : appointment.status === "Missed" || appointment.status === "Cancelled" ? "status-danger" : "status-info"}`}><i />{appointment.status}</span></td>
                  <td>{appointment.ownerConfirmedAt
                    ? `Owner confirmed ${formatVerificationDate(appointment.ownerConfirmedAt)}`
                    : appointment.status === "Awaiting owner confirmation"
                    ? `Waiting${appointment.completionSubmittedAt ? ` since ${formatVerificationDate(appointment.completionSubmittedAt)}` : " for owner"}`
                    : appointment.status === "Completed" ? "LGU-marked; not owner-confirmed" : "—"}</td>
                  <td><div className="admin-row-actions">
                    <button type="button" className="admin-action-btn" aria-label={`Edit appointment for ${appointment.animalName}`} disabled={busy} onClick={() => startEditing(appointment)}><Pencil size={14} /></button>
                    <button type="button" className="admin-action-btn admin-action-delete" aria-label={`Delete appointment for ${appointment.animalName}`} disabled={busy} onClick={() => void remove(appointment)}><Trash2 size={14} /></button>
                  </div></td>
                </tr>
              ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
