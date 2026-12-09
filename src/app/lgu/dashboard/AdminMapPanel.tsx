"use client";

import dynamic from "next/dynamic";
import { useState } from "react";
import { useRouter } from "next/navigation";
import AnimalDetailPanel, { type VaccinationHistoryRow } from "@/app/_components/animals/AnimalDetailPanel";
import type { MapAnimal, MapPurok } from "@/app/_components/maps/LeafletMap";
import type { Animal } from "@/app/_features/workspace/workspace-types";
import { getLguAnimalDetail } from "./operations-actions";
import type { ManagedVaccine } from "./vaccine-actions";

const LeafletMap = dynamic(() => import("@/app/_components/maps/LeafletMap"), { ssr: false });

export default function AdminMapPanel({ animals, puroks, vaccines }: { animals: MapAnimal[]; puroks: MapPurok[]; vaccines: ManagedVaccine[] }) {
  const router = useRouter();
  const [selected, setSelected] = useState<{ animal: Animal; history: VaccinationHistoryRow[] } | null>(null);
  const [loadingAnimal, setLoadingAnimal] = useState(false);
  const [error, setError] = useState("");

  async function openAnimal(animalId: MapAnimal["id"]) {
    const numericId = Number(animalId);
    if (!Number.isSafeInteger(numericId)) {
      setError("Could not load details for the selected animal.");
      return;
    }

    setError("");
    setLoadingAnimal(true);
    try {
      const result = await getLguAnimalDetail(numericId);
      if (result.error || !result.animal || !result.history) {
        setError(result.error ?? "Could not load animal details.");
        return;
      }
      setSelected({ animal: result.animal, history: result.history });
    } catch (detailError) {
      setError(detailError instanceof Error ? detailError.message : "Could not load animal details.");
    } finally {
      setLoadingAnimal(false);
    }
  }

  return (
    <>
      {error && <p className="form-error" role="alert">{error}</p>}
      {loadingAnimal && <p className="admin-muted" role="status">Loading animal details...</p>}
      <LeafletMap animals={animals} puroks={puroks} onAnimalSelect={(animalId) => void openAnimal(animalId)} />
      {selected && <AnimalDetailPanel
        animal={selected.animal}
        history={selected.history}
        vaccines={vaccines.filter((vaccine) => vaccine.species === "Both" || vaccine.species === selected.animal.species).map((vaccine) => vaccine.name)}
        canManage
        onClose={() => setSelected(null)}
        onRecordAdded={() => { void openAnimal(selected.animal.id); }}
        onDeleted={() => { setSelected(null); router.refresh(); }}
        onUpdated={(fields) => {
          setSelected((current) => current ? {
            ...current,
            animal: {
              ...current.animal,
              name: fields.name,
              breed: fields.breed || undefined,
              age: fields.age ? Number(fields.age) : undefined,
              sex: fields.sex || undefined,
              color: fields.color || undefined,
              owner: fields.ownerName,
              contact: fields.contactNumber,
              impoundArea: fields.impoundArea,
              notes: fields.notes || undefined,
            },
          } : current);
          router.refresh();
        }}
      />}
    </>
  );
}
