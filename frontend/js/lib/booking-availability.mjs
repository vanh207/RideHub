export function filterVehiclesAvailableForWindow(vehicles) {
  if (!Array.isArray(vehicles)) return [];
  return vehicles.filter((vehicle) => vehicle && vehicle.is_available === true);
}
