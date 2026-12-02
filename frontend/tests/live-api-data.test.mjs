import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const apiData = require('../js/lib/ridehub-api-data.js');

test('maps public vehicle search fields into the card model without inventing user data', () => {
  const vehicle = apiData.mapSearchVehicle({
    id: 42,
    store: { id: 7, name: 'Cửa hàng A', city: 'Hà Nội' },
    vehicle_type: 'CAR',
    brand: 'Toyota',
    model: 'Vios',
    seats: 5,
    transmission_type: 'AUTOMATIC',
    fuel_type: 'GASOLINE',
    price_per_day: 500000,
    primary_image_url: 'https://cdn.example.com/car.jpg',
    is_available: true,
  });

  assert.equal(vehicle.id, '42');
  assert.equal(vehicle.name, 'Toyota Vios');
  assert.equal(vehicle.type, 'car');
  assert.equal(vehicle.address, 'Hà Nội');
  assert.equal(vehicle.price, 500000);
  assert.equal(vehicle.photos[0], 'https://cdn.example.com/car.jpg');
  assert.equal(vehicle.rating, '—');
  assert.equal(vehicle.trips, '');
  assert.equal('plate_number' in vehicle, false);
});

test('maps booking API rows to trips using server booking ids and status', () => {
  const now = new Date('2026-12-01T10:00:00').getTime();
  const trip = apiData.mapBookingToTrip({
    id: 27,
    order_code: 'RH-27',
    vehicle_id: 42,
    vehicle_name: 'Toyota Vios',
    start_time: '2026-12-02T10:00:00',
    end_time: '2026-12-03T10:00:00',
    status: 'CONFIRMED',
    rental_amount: 500000,
    deposit_amount: 150000,
    total_amount: 500000,
  }, now);

  assert.equal(trip.id, 'RH-27');
  assert.equal(trip.bookingId, 27);
  assert.equal(trip.phase, 'upcoming');
  assert.equal(trip.remainingSec, 86400);
  assert.equal(trip.totalNum, 500000);
  assert.equal(trip.depositNum, 150000);
});

test('demo mode requires an explicit query flag', () => {
  assert.equal(apiData.isDemoMode('?demo=1'), true);
  assert.equal(apiData.isDemoMode(''), false);
  assert.equal(apiData.isDemoMode('?demographic=1'), false);
});

test('maps a past cross-year rental range into the next calendar year without skipping a year', () => {
  const range = apiData.scheduleRangeToIso(
    '10/12 09:00 → 12/12 18:00',
    new Date(2026, 11, 20, 12, 0),
  );

  assert.deepEqual(range, {
    start_time: '2027-12-10T09:00:00',
    end_time: '2027-12-12T18:00:00',
  });
});

test('moves the return date into the next year for a range crossing December', () => {
  const range = apiData.scheduleRangeToIso(
    '31/12 10:00 → 02/01 10:00',
    new Date(2026, 11, 1, 8, 0),
  );

  assert.deepEqual(range, {
    start_time: '2026-12-31T10:00:00',
    end_time: '2027-01-02T10:00:00',
  });
});

test('rejects invalid calendar dates and a return time before pickup', () => {
  assert.throws(
    () => apiData.scheduleRangeToIso('31/02 09:00 → 02/03 10:00', new Date(2026, 0, 1)),
    /không hợp lệ/,
  );
  assert.throws(
    () => apiData.scheduleRangeToIso('10/12 18:00 → 10/12 09:00', new Date(2026, 0, 1)),
    /phải sau/,
  );
});

test('rejects executable image URLs and escapes API-provided text for HTML contexts', () => {
  const vehicle = apiData.mapSearchVehicle({
    id: 1,
    brand: '<img src=x onerror=alert(1)>',
    model: 'Demo',
    primary_image_url: 'javascript:alert(1)',
  });

  assert.equal(vehicle.photos.length, 0);
  assert.equal(apiData.escapeHtml(vehicle.name), '&lt;img src=x onerror=alert(1)&gt; Demo');
});
