"use client";

import { useEffect, useState } from "react";
import { CalendarCheck, CheckCircle2 } from "lucide-react";
import {
  confirmAppointmentCompletion,
  getOwnerAppointments,
  type OwnerAppointmentItem,
} from "@/app/_features/appointments/appointment-actions";

function formatAppointmentDate(date: string) {
  return new Date(`${date.slice(0, 10)}T00:00:00Z`).toLocaleDateString("en-PH", {
    timeZone: "UTC",
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

function formatConfirmationDate(date: string) {
  return new Intl.DateTimeFormat("en-PH", {
    timeZone: "Asia/Manila",
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(date));
}

export default function OwnerAppointmentConfirmations() {
  const [appointments, setAppointments] = useState<OwnerAppointmentItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    void getOwnerAppointments()
      .then((result) => {
        if (!active) return;
        if (result.error) setError(result.error);
        else setAppointments(result.items ?? []);
      })
      .catch((cause: unknown) => {
        if (active) setError(cause instanceof Error ? cause.message : "Could not load your appointments.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, []);

  async function confirmCompletion(appointment: OwnerAppointmentItem) {
    setBusyId(appointment.id);
    setError("");
    try {
      const result = await confirmAppointmentCompletion(appointment.id);
      if (result.error) {
        setError(result.error);
        return;
      }
      if (!result.confirmedAt) {
        setError("The confirmation was not recorded. Refresh and try again.");
        return;
      }
      setAppointments((current) => current.map((item) => item.id === appointment.id
        ? { ...item, status: "Completed", ownerConfirmedAt: result.confirmedAt ?? null }
        : item));
    } catch (cause: unknown) {
      setError(cause instanceof Error ? cause.message : "Could not confirm the appointment.");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="owner-appointments">
      {error && <p className="form-error" role="alert">{error}</p>}
      {loading ? <p className="module-muted">Loading your appointments…</p> : appointments.length === 0
        ? <p className="module-muted"><CalendarCheck size={16} /> No appointments are linked to your animals yet.</p>
        : appointments.map((appointment) => {
          const awaitingConfirmation = appointment.status === "Awaiting owner confirmation";
          return (
            <article className="owner-appointment-card" key={appointment.id}>
              <div className="owner-appointment-heading">
                <div>
                  <strong>{appointment.animalName}</strong>
                  <small>Assigned BHW: {appointment.assignedName}</small>
                </div>
                <span className={`status ${appointment.status === "Completed" ? "status-good" : appointment.status === "Missed" || appointment.status === "Cancelled" ? "status-danger" : "status-info"}`}>
                  <i />{appointment.status}
                </span>
              </div>
              <p>Scheduled for {formatAppointmentDate(appointment.scheduledDate)}.</p>
              {awaitingConfirmation && (
                <>
                  <p>The BHW reported this visit as completed on {appointment.completionSubmittedAt ? formatConfirmationDate(appointment.completionSubmittedAt) : "a recent date"}. Confirm only if the visit took place.</p>
                  <button
                    className="primary-button"
                    type="button"
                    disabled={busyId !== null}
                    aria-busy={busyId === appointment.id}
                    onClick={() => void confirmCompletion(appointment)}
                  >
                    <CheckCircle2 size={16} />{busyId === appointment.id ? "Recording confirmation…" : "Confirm I received this visit"}
                  </button>
                </>
              )}
              {appointment.ownerConfirmedAt && <p className="owner-appointment-confirmed">You confirmed this visit on {formatConfirmationDate(appointment.ownerConfirmedAt)}.</p>}
              {appointment.status === "Completed" && !appointment.ownerConfirmedAt && <p>This appointment was marked complete by the LGU; no owner confirmation was recorded.</p>}
            </article>
          );
        })}
    </div>
  );
}
