import { expect, test } from "@playwright/test";
import { buildDensityRanges } from "../src/lib/map-density";

test("builds count ranges from observed purok totals", () => {
  expect(buildDensityRanges([0, 2, 2, 5, 9, 13, 20], ["light", "medium", "dark"])).toEqual([
    { min: 2, max: 2, color: "light" },
    { min: 5, max: 9, color: "medium" },
    { min: 13, max: 20, color: "dark" },
  ]);
});

test("omits density ranges when every purok has no animals", () => {
  expect(buildDensityRanges([0, 0, -1], ["light", "dark"])).toEqual([]);
});
