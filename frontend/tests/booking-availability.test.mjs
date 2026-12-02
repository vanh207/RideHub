import assert from "node:assert/strict";
import test from "node:test";

import { filterVehiclesAvailableForWindow } from "../js/lib/booking-availability.mjs";

test("booking availability follows the requested time window, not current status", () => {
  const rentedButFreeForWindow = {
    id: 1,
    current_status: "RENTED",
    is_available: true,
  };
  const availableButScheduledForMaintenance = {
    id: 2,
    current_status: "AVAILABLE",
    is_available: false,
  };

  assert.deepEqual(
    filterVehiclesAvailableForWindow([
      rentedButFreeForWindow,
      availableButScheduledForMaintenance,
    ]),
    [rentedButFreeForWindow],
  );
});

test("vehicles without confirmed window availability are not bookable", () => {
  assert.deepEqual(
    filterVehiclesAvailableForWindow([
      { id: 1, is_available: null },
      { id: 2 },
      null,
    ]),
    [],
  );
  assert.deepEqual(filterVehiclesAvailableForWindow(null), []);
});
