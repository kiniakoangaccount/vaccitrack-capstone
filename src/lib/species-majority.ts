export type SpeciesMajority = "dogs" | "cats" | "equal" | "none";

export function getSpeciesMajority(dogs: number, cats: number): SpeciesMajority {
  if (dogs + cats <= 0) return "none";
  if (dogs === cats) return "equal";
  return dogs > cats ? "dogs" : "cats";
}
