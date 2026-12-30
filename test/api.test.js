// Проверка API на отдельной тестовой базе (основная не затрагивается). Запуск: npm test
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { after, before, beforeEach, test } from 'node:test';

process.env.DB_NAME = 'airline_bookings_test'; // до загрузки настроек
process.env.PORT = '3999';
const { initDatabase } = await import('../db/init.js');
const { config, pool } = await import('../server/db.js');

const MORNING = '2027-03-01T06:30:00.000Z';
const EVENING = '2027-03-01T15:15:00.000Z';
const SMALL = 'C172-01'; // 3 места
const BIG = 'A320-01'; // 158 мест

let server;
const baseUrl = `http://127.0.0.1:${config.port}/api`;

before(async () => {
  await initDatabase({ reset: true, demo: false });
  ({ server } = await import('../server/index.js')); // сервер запускается при загрузке
  if (!server.listening) await once(server, 'listening');
});

after(async () => {
  await pool.query('DROP DATABASE airline_bookings_test');
  await pool.end();
  server.closeAllConnections();
  server.close();
});

beforeEach(() => pool.query('DELETE FROM flights'));

async function call(method, path, body) {
  const response = await fetch(baseUrl + path, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body && JSON.stringify(body),
  });
  const data = response.status === 204 ? null : await response.json();
  return { status: response.status, data, code: data?.error?.code };
}

async function addFlight(destination, departureAt, airplaneId = BIG) {
  const { status, data } = await call('POST', '/flights', { destination, departureAt, airplaneId });
  assert.equal(status, 201);
  return data;
}

async function addBooking(flight, passengerName) {
  const { status, data } = await call('POST', `/flights/${flight.id}/bookings`, { passengerName });
  assert.equal(status, 201);
  return data;
}

function assertRefused(response, code, status = 409) {
  assert.equal(response.code, code);
  assert.equal(response.status, status);
}

test('перечень самолётов задан изначально', async () => {
  const { data } = await call('GET', '/airplanes');
  assert.equal(data.length, 5);
  assert.deepEqual(Object.keys(data[0]), ['id', 'name', 'capacity']);
});

test('рейс можно добавить, прочитать, изменить и удалить', async () => {
  const flight = await addFlight('  Казань ', MORNING, SMALL);
  assert.equal(typeof flight.id, 'string');
  assert.equal(flight.destination, 'Казань');
  assert.equal(flight.departureAt, MORNING);

  const changed = await call('PUT', `/flights/${flight.id}`, {
    id: 'другой', destination: 'Сочи', departureAt: EVENING, airplaneId: BIG,
  });
  assert.equal(changed.data.id, flight.id, 'ID не редактируется');
  assert.equal(changed.data.destination, 'Сочи');
  assert.equal(changed.data.departureAt, EVENING);
  assert.equal(changed.data.airplane.id, BIG);

  assert.equal((await call('DELETE', `/flights/${flight.id}`)).status, 204);
  assertRefused(await call('GET', `/flights/${flight.id}`), 'NOT_FOUND', 404);
});

test('неверно заполненные данные отклоняются', async () => {
  const good = { destination: 'Казань', departureAt: MORNING, airplaneId: BIG };
  for (const wrong of [{ destination: ' ' }, { departureAt: null }, { departureAt: 'завтра' }, { airplaneId: 'НЕТ' }]) {
    assertRefused(await call('POST', '/flights', { ...good, ...wrong }), 'VALIDATION', 400);
  }
  const flight = await addFlight('Казань', MORNING);
  for (const passengerName of ['', 'Иванов', 'Иванов <b>', undefined]) {
    assertRefused(await call('POST', `/flights/${flight.id}/bookings`, { passengerName }), 'VALIDATION', 400);
  }
});

test('второй рейс в тот же пункт и в то же время запрещён', async () => {
  await addFlight('Казань', MORNING);
  const other = await addFlight('Казань', EVENING);
  await addFlight('Сочи', MORNING); // другой пункт — можно

  const same = { destination: 'казань', departureAt: MORNING, airplaneId: BIG };
  assertRefused(await call('POST', '/flights', same), 'FLIGHT_EXISTS');
  assertRefused(await call('PUT', `/flights/${other.id}`, same), 'FLIGHT_EXISTS');
});

test('бронь нельзя добавить, если мест нет', async () => {
  const flight = await addFlight('Казань', MORNING, SMALL);
  for (const name of ['Первый Иван', 'Второй Иван', 'Третий Иван']) await addBooking(flight, name);
  assertRefused(await call('POST', `/flights/${flight.id}/bookings`, { passengerName: 'Лишний Иван' }), 'NO_FREE_SEATS');
});

test('последнее место не продаётся дважды при одновременных запросах', async () => {
  const flight = await addFlight('Казань', MORNING, SMALL);
  const names = ['А', 'Б', 'В', 'Г', 'Д', 'Е', 'Ж', 'З'].map((letter) => `Пассажир ${letter}`);
  const responses = await Promise.all(
    names.map((passengerName) => call('POST', `/flights/${flight.id}/bookings`, { passengerName })));
  assert.equal(responses.filter((response) => response.status === 201).length, 3);
  assert.equal(responses.filter((response) => response.code === 'NO_FREE_SEATS').length, 5);
});

test('человек занимает одно место и не летит двумя рейсами одновременно', async () => {
  const kazan = await addFlight('Казань', MORNING);
  const sochi = await addFlight('Сочи', MORNING);
  const later = await addFlight('Сочи', EVENING);
  await addBooking(kazan, 'Иванов Иван');

  const again = { passengerName: 'иванов  ИВАН' };
  assertRefused(await call('POST', `/flights/${kazan.id}/bookings`, again), 'ALREADY_BOOKED');
  assertRefused(await call('POST', `/flights/${sochi.id}/bookings`, again), 'PASSENGER_BUSY');
  await addBooking(later, 'Иванов Иван'); // другое время — можно

  const petrov = await addBooking(sochi, 'Петров Пётр');
  assertRefused(await call('PATCH', `/bookings/${petrov.id}`, { passengerName: 'Иванов Иван' }), 'PASSENGER_BUSY');
});

test('ФИО в брони можно изменить, ID остаётся прежним', async () => {
  const flight = await addFlight('Казань', MORNING);
  const booking = await addBooking(flight, 'Иванов Иван');
  await addBooking(flight, 'Петров Пётр');

  const renamed = await call('PATCH', `/bookings/${booking.id}`, { id: 'другой', passengerName: 'Иванова Инна' });
  assert.deepEqual(renamed.data, { id: booking.id, flightId: flight.id, passengerName: 'Иванова Инна' });
  assertRefused(await call('PATCH', `/bookings/${booking.id}`, { passengerName: 'Петров Пётр' }), 'ALREADY_BOOKED');
});

test('бронь переносится только на подходящий рейс', async () => {
  const from = await addFlight('Казань', MORNING);
  const sameCity = await addFlight('Казань', EVENING, SMALL);
  const otherCity = await addFlight('Сочи', EVENING);
  const booking = await addBooking(from, 'Иванов Иван');
  const moveTo = (flight) => call('PATCH', `/bookings/${booking.id}`, { flightId: flight.id });

  assertRefused(await moveTo(otherCity), 'OTHER_DESTINATION');

  const occupant = await addBooking(sameCity, 'Первый Иван');
  await addBooking(sameCity, 'Второй Иван');
  await addBooking(sameCity, 'Третий Иван');
  assertRefused(await moveTo(sameCity), 'NO_FREE_SEATS');

  await call('DELETE', `/bookings/${occupant.id}`);
  const parallel = await addBooking(otherCity, 'Иванов Иван');
  assertRefused(await moveTo(sameCity), 'PASSENGER_BUSY');

  await call('DELETE', `/bookings/${parallel.id}`);
  const moved = await moveTo(sameCity);
  assert.deepEqual(moved.data, { id: booking.id, flightId: sameCity.id, passengerName: 'Иванов Иван' });
  assert.equal((await call('GET', `/flights/${from.id}`)).data.bookedSeats, 0);
});

test('изменение рейса не нарушает уже сделанные брони', async () => {
  const flight = await addFlight('Казань', MORNING);
  for (const name of ['Первый Иван', 'Второй Иван', 'Третий Иван', 'Четвёртый Иван']) await addBooking(flight, name);
  const evening = await addFlight('Сочи', EVENING);
  await addBooking(evening, 'Первый Иван');

  const url = `/flights/${flight.id}`;
  assertRefused(await call('PUT', url, { destination: 'Казань', departureAt: MORNING, airplaneId: SMALL }), 'NOT_ENOUGH_SEATS');
  assertRefused(await call('PUT', url, { destination: 'Казань', departureAt: EVENING, airplaneId: BIG }), 'PASSENGER_BUSY');
});

test('вместе с рейсом удаляются его брони', async () => {
  const flight = await addFlight('Казань', MORNING);
  const booking = await addBooking(flight, 'Иванов Иван');
  await call('DELETE', `/flights/${flight.id}`);
  assertRefused(await call('PATCH', `/bookings/${booking.id}`, { passengerName: 'Петров Пётр' }), 'NOT_FOUND', 404);
});
