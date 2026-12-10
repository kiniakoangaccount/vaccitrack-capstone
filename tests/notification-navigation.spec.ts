import { expect, test } from "@playwright/test";
import { getNotificationTab } from "../src/app/_features/notifications/notification-navigation";

test("owner appointment notifications open the appointments workspace", () => {
  expect(getNotificationTab({
    title: "Confirm a vaccination visit",
    message: "The BHW reported Luna's appointment as completed. Please confirm the visit in your Appointments page.",
    type: "info",
  }, "client")).toBe("Appointments");
});

test("vaccination notifications continue to open the animal registry", () => {
  expect(getNotificationTab({
    title: "Expired vaccination",
    message: "Luna's vaccination expired. Please schedule a follow-up.",
    type: "danger",
  }, "client")).toBe("Registry");
});
