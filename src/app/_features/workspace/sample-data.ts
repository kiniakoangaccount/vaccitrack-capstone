import { formatDueDate } from "@/app/_features/animals/animal-analytics";
import type { AppointmentItem } from "@/app/_features/appointments/appointment-actions";
import type { FeedbackItem } from "@/app/_features/feedback/feedback-actions";
import type { TeamMember } from "@/app/_features/team/team-actions";
import type { Animal } from "@/app/_features/workspace/workspace-types";
import { addMonthsToDateIso, todayLocalIso } from "@/lib/dates";
import { getAnimalStatus, getVaccinationDueDate, purokOptions } from "@/lib/map-data";

// Fictional records shown only in local development when Supabase is not
// configured (see page.tsx). Nothing here is written to a database. Dates are
// relative to today so every vaccination status stays represented.

type PurokPlan = {
  purok: string;
  dogs: number;
  cats: number;
  current: number;
  dueSoon: number;
  expired: number;
  // Any remaining animals have never been vaccinated.
};

// Mixes dog-heavy and cat-heavy puroks across every risk level.
const PUROK_PLANS: PurokPlan[] = [
  { purok: "Villa Estefania", dogs: 9, cats: 3, current: 9, dueSoon: 1, expired: 1 }, // low
  { purok: "Bagong Silang", dogs: 8, cats: 2, current: 2, dueSoon: 1, expired: 4 }, // high
  { purok: "Camelot Village", dogs: 2, cats: 6, current: 4, dueSoon: 1, expired: 1 }, // moderate
  { purok: "Country Homes Subdivision Phase 1", dogs: 5, cats: 2, current: 5, dueSoon: 1, expired: 0 }, // low
  { purok: "Paho 1", dogs: 5, cats: 1, current: 1, dueSoon: 0, expired: 2 }, // high
  { purok: "East Homes 1", dogs: 1, cats: 4, current: 3, dueSoon: 0, expired: 1 }, // moderate
  { purok: "La Herencia", dogs: 3, cats: 2, current: 3, dueSoon: 1, expired: 1 }, // low
  { purok: "Elsa", dogs: 4, cats: 0, current: 1, dueSoon: 0, expired: 1 }, // high
  { purok: "Villamar", dogs: 0, cats: 3, current: 1, dueSoon: 1, expired: 0 }, // moderate
];

const DOG_NAMES = ["Bantay", "Brownie", "Choco", "Max", "Kulas", "Luna", "Blackie", "Rocky", "Bruno", "Datu", "Coco", "Tagpi"];
const CAT_NAMES = ["Mingming", "Muning", "Whitey", "Oreo", "Ginger", "Simba", "Snow", "Garfield", "Kitty", "Tiger"];
const DOG_BREEDS = ["Aspin", "Aspin", "Shih Tzu", "Aspin", "Labrador Retriever", "Beagle", "Pomeranian"];
const CAT_BREEDS = ["Puspin", "Puspin", "Persian", "Puspin", "Siamese"];
const COLORS = ["Brown", "Black", "White", "Brown and white", "Orange", "Gray"];
const AGES_IN_MONTHS = [6, 14, 24, 40, 60, 9, 90, 30];
const VACCINES = ["Anti-Rabies Vaccine (Generic)", "Nobivac Rabies", "Rabisin (Anti-Rabies)", "Defensor 3 (Anti-Rabies)"];
const OWNERS = [
  "Ana Sample", "Ben Sample", "Carla Sample", "Dino Sample", "Ella Sample", "Felix Sample", "Grace Sample", "Henry Sample",
  "Iris Sample", "Jomar Sample", "Kate Sample", "Leo Sample", "Mina Sample", "Noel Sample", "Olive Sample", "Paolo Sample",
];
const POUND_STATUSES = ["Under Observation", "Up for Adoption", "Reclaimed"] as const;

function addDays(dateIso: string, days: number): string {
  const date = new Date(`${dateIso}T00:00:00`);
  date.setDate(date.getDate() + days);
  return todayLocalIso(date);
}

function buildAnimals(today: string): Animal[] {
  const animals: Animal[] = [];

  for (const plan of PUROK_PLANS) {
    const center = purokOptions.find((purok) => purok.name === plan.purok);
    if (!center) throw new Error(`Sample data uses an unknown purok: ${plan.purok}`);
    const total = plan.dogs + plan.cats;

    for (let index = 0; index < total; index += 1) {
      const n = animals.length;
      const species: Animal["species"] = index < plan.dogs ? "Dog" : "Cat";
      // Spread each status across both species instead of filling dogs first.
      const slot = (index * 7) % total;
      const statusSlot = total % 7 === 0 ? index : slot;

      let vaccineDate: string | null = null;
      if (statusSlot < plan.current) vaccineDate = addMonthsToDateIso(today, -(1 + (n % 10)));
      else if (statusSlot < plan.current + plan.dueSoon) vaccineDate = addDays(addMonthsToDateIso(today, -12), 3 + (n % 24));
      else if (statusSlot < plan.current + plan.dueSoon + plan.expired) vaccineDate = addMonthsToDateIso(today, -(13 + (n % 8)));

      const nextDueDate = getVaccinationDueDate(vaccineDate, null);
      const isStray = n % 8 === 5;
      const hasPin = n % 3 !== 0;
      const ownerIndex = n % OWNERS.length;
      const names = species === "Dog" ? DOG_NAMES : CAT_NAMES;
      const breeds = species === "Dog" ? DOG_BREEDS : CAT_BREEDS;

      animals.push({
        id: n + 1,
        name: names[n % names.length],
        species,
        classification: isStray ? "Stray" : "Pet",
        neutered: n % 4 === 0,
        breed: isStray ? (species === "Dog" ? "Aspin" : "Puspin") : breeds[n % breeds.length],
        age: AGES_IN_MONTHS[n % AGES_IN_MONTHS.length],
        sex: n % 2 === 0 ? "Male" : "Female",
        color: COLORS[n % COLORS.length],
        owner: isStray ? "No known owner" : OWNERS[ownerIndex],
        contact: isStray ? "" : `0900000${String(ownerIndex + 1).padStart(4, "0")}`,
        purok: plan.purok,
        impoundArea: isStray ? "Barangay holding area" : "",
        vaccinated: vaccineDate !== null,
        vaccineDate,
        nextDueDate,
        nextDue: formatDueDate(nextDueDate),
        status: getAnimalStatus(vaccineDate !== null, nextDueDate, new Date(), vaccineDate),
        vaccineType: vaccineDate ? VACCINES[n % VACCINES.length] : undefined,
        latitude: hasPin ? center.latitude + ((n % 5) - 2) * 0.0004 : undefined,
        longitude: hasPin ? center.longitude + ((n % 7) - 3) * 0.0004 : undefined,
        notes: "Sample record",
        imageReferences: [],
        poundStatus: isStray ? POUND_STATUSES[Math.floor(n / 8) % POUND_STATUSES.length] : null,
      });
    }
  }

  return animals;
}

export function buildSampleWorkspace(): {
  animals: Animal[];
  appointments: AppointmentItem[];
  feedback: FeedbackItem[];
  team: TeamMember[];
} {
  const today = todayLocalIso();
  const createdAt = new Date().toISOString();
  const animals = buildAnimals(today);

  const team: TeamMember[] = [
    { id: "sample-staff-1", fullName: "Sample Staff One", role: "staff", username: "sample.staff1", status: "active" },
    { id: "sample-staff-2", fullName: "Sample Staff Two", role: "staff", username: "sample.staff2", status: "active" },
  ];

  const appointments = animals
    .filter((animal) => animal.classification === "Pet" && (animal.status === "Expired" || animal.status === "Due soon"))
    .slice(0, 6)
    .map((animal, index): AppointmentItem => ({
      id: index + 1,
      animalId: Number(animal.id),
      animalName: animal.name,
      ownerName: animal.owner,
      assignedTo: team[index % team.length].id,
      assignedName: team[index % team.length].fullName,
      scheduledDate: addDays(today, index === 5 ? -4 : 1 + index * 2),
      status: index === 5 ? "Missed" : "Scheduled",
      notes: "Anti-rabies vaccination (sample)",
      createdAt,
      completionSubmittedAt: null,
      ownerConfirmedAt: null,
      ownerCanConfirm: false,
    }));

  const feedback: FeedbackItem[] = [
    { id: 1, senderName: OWNERS[0], category: "Suggestion", message: "Please hold a weekend vaccination drive. (Sample)", status: "New", createdAt },
    { id: 2, senderName: OWNERS[4], category: "Suggestion", message: "The vaccination reminder was helpful. (Sample)", status: "New", createdAt },
  ];

  return { animals, appointments, feedback, team };
}
