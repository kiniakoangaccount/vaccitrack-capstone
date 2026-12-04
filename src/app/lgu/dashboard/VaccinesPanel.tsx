"use client";

import { useState, useTransition } from "react";
import { Pencil, Save, Syringe, Trash2, X } from "lucide-react";
import type { ManagedVaccine } from "./vaccine-actions";
import { deleteLguVaccine, saveLguVaccine } from "./vaccine-actions";

export default function VaccinesPanel({ initialVaccines }: { initialVaccines: ManagedVaccine[] }) {
  const [vaccines, setVaccines] = useState(initialVaccines);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [name, setName] = useState("");
  const [species, setSpecies] = useState("Both");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [pending, startTransition] = useTransition();

  function resetForm() {
    setEditingId(null);
    setName("");
    setSpecies("Both");
  }

  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setNotice("");
    startTransition(async () => {
      const result = await saveLguVaccine({ id: editingId, name, species });
      const row = result.row;
      if (result.error || !row) { setError(result.error ?? "Could not save this vaccine."); return; }
      setVaccines((current) => editingId
        ? current.map((vaccine) => vaccine.id === row.id ? row : vaccine).sort((a, b) => a.name.localeCompare(b.name))
        : [...current, row].sort((a, b) => a.name.localeCompare(b.name)));
      setNotice(`Vaccine "${row.name}" saved.`);
      resetForm();
    });
  }

  function remove(vaccine: ManagedVaccine) {
    if (!window.confirm(`Remove "${vaccine.name}" from the vaccine list?`)) return;
    setError("");
    setNotice("");
    startTransition(async () => {
      const result = await deleteLguVaccine(vaccine.id);
      if (result.error) { setError(result.error); return; }
      setVaccines((current) => current.filter((item) => item.id !== vaccine.id));
      setNotice(`Vaccine "${vaccine.name}" removed.`);
      if (editingId === vaccine.id) resetForm();
    });
  }

  return (
    <div className="admin-puroks-panel">
      <section className="admin-info-card" style={{ marginBottom: 18 }}>
        <div className="admin-info-head"><Syringe size={16} /><span>{editingId ? "Edit vaccine" : "Add a vaccine"}</span></div>
        <p className="admin-muted">These vaccine types appear in animal registration and vaccination records.</p>
        <form className="admin-purok-form" onSubmit={submit}>
          <label>Name<input className="admin-form-select" autoCapitalize="words" maxLength={120} required value={name} onChange={(event) => setName(event.target.value)} /></label>
          <label>Species
            <select className="admin-form-select" value={species} onChange={(event) => setSpecies(event.target.value)}>
              <option value="Both">Dog &amp; Cat</option><option value="Dog">Dog only</option><option value="Cat">Cat only</option>
            </select>
          </label>
          <div className="admin-row-actions">
            <button className="admin-btn-primary" type="submit" disabled={pending || !name.trim()}><Save size={14} />{pending ? "Saving…" : editingId ? "Save changes" : "Add vaccine"}</button>
            {editingId !== null && <button className="admin-btn-secondary" type="button" onClick={resetForm} disabled={pending}><X size={14} />Cancel</button>}
          </div>
        </form>
        {error && <p className="admin-form-error" role="alert">{error}</p>}
        {notice && <p className="admin-muted" role="status" aria-live="polite">{notice}</p>}
      </section>

      <div className="admin-table-wrap">
        <table className="admin-table">
          <thead><tr><th>Vaccine</th><th>Species</th><th>Actions</th></tr></thead>
          <tbody>
            {vaccines.length === 0
              ? <tr><td colSpan={3} className="admin-table-empty">No vaccines are configured.</td></tr>
              : vaccines.map((vaccine) => (
                <tr key={vaccine.id} className="admin-table-row">
                  <td>{vaccine.name}</td><td>{vaccine.species === "Both" ? "Dog & Cat" : vaccine.species}</td>
                  <td><div className="admin-row-actions">
                    <button type="button" className="admin-action-btn" aria-label={`Edit ${vaccine.name}`} disabled={pending} onClick={() => { setEditingId(vaccine.id); setName(vaccine.name); setSpecies(vaccine.species); setError(""); setNotice(""); }}><Pencil size={14} /></button>
                    <button type="button" className="admin-action-btn admin-action-delete" aria-label={`Remove ${vaccine.name}`} disabled={pending} onClick={() => remove(vaccine)}><Trash2 size={14} /></button>
                  </div></td>
                </tr>
              ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
