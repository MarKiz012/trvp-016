// Брони: чтение, добавление, редактирование, перенос, удаление и связанные с ними правила.
import { randomUUID } from 'node:crypto';
import { badRequest, changeData, cleanString, conflict, notFound, parseId, pool } from './db.js';
import { getFlight } from './flights.js';

const toBooking = (row) => ({
  id: row.id,
  flightId: row.flight_id,
  passengerName: row.passenger_name,
});

function parsePassengerName(value) {
  const name = cleanString(value);
  if (!name) throw badRequest('Укажите ФИО.');
  if (name.length > 150) throw badRequest('ФИО должно быть не длиннее 150 символов.');
  if (!/^[\p{L}\p{M}.'’ -]+$/u.test(name)) {
    throw badRequest('ФИО может содержать только буквы, пробелы, дефис, точку и апостроф.');
  }
  if (name.split(' ').length < 2) throw badRequest('Укажите как минимум фамилию и имя.');
  return name;
}

export async function listBookings(flightId) {
  await getFlight(flightId);
  const [rows] = await pool.query(
    'SELECT id, flight_id, passenger_name FROM bookings WHERE flight_id = ? ORDER BY passenger_name',
    [flightId],
  );
  return rows.map(toBooking);
}

async function getBooking(db, id) {
  const [rows] = await db.query('SELECT id, flight_id, passenger_name FROM bookings WHERE id = ?', [id]);
  if (rows.length === 0) throw notFound('Бронь не найдена. Возможно, её уже удалили.');
  return toBooking(rows[0]);
}

// Правило: на рейсе есть свободное место.
function checkFreeSeats(flight) {
  if (flight.freeSeats <= 0) {
    throw conflict(
      'NO_FREE_SEATS',
      `На рейсе нет свободных мест: занято ${flight.bookedSeats} из ${flight.airplane.capacity}.`,
    );
  }
}

// Правило: человек занимает одно место на рейсе и не летит одновременно на нескольких
// самолётах. Полётного времени в задании нет, поэтому «одновременно» = то же время вылета.
// exceptId — бронь, которую сейчас меняют: с самой собой она не сравнивается.
async function checkPassengerIsFree(db, passengerName, flight, exceptId = '') {
  const [rows] = await db.query(
    `SELECT f.id AS flight_id, f.destination
     FROM bookings b
     JOIN flights f ON f.id = b.flight_id
     WHERE b.passenger_name = ? AND b.id <> ? AND (f.id = ? OR f.departure_at = ?)
     ORDER BY f.id = ? DESC
     LIMIT 1`,
    [passengerName, exceptId, flight.id, flight.departureAt, flight.id],
  );
  if (rows.length === 0) return;
  if (rows[0].flight_id === flight.id) {
    throw conflict('ALREADY_BOOKED', `${passengerName}: место на этом рейсе уже забронировано.`);
  }
  throw conflict(
    'PASSENGER_BUSY',
    `${passengerName} в это же время летит другим рейсом (${rows[0].destination}).`,
  );
}

// Правило: перенос возможен только на рейс с тем же пунктом назначения.
// Сравнивает база, чтобы правило было тем же, что и при проверке рейсов на совпадение.
async function checkSameDestination(db, fromFlight, toFlight) {
  const [rows] = await db.query('SELECT id FROM flights WHERE id = ? AND destination = ?', [
    toFlight.id,
    fromFlight.destination,
  ]);
  if (rows.length === 0) {
    throw conflict(
      'OTHER_DESTINATION',
      `Перенести бронь нельзя: пункты назначения разные (${fromFlight.destination} и ${toFlight.destination}).`,
    );
  }
}

export function createBooking(flightId, body) {
  const passengerName = parsePassengerName(body?.passengerName);
  return changeData(async (db) => {
    const flight = await getFlight(flightId, db);
    await checkPassengerIsFree(db, passengerName, flight);
    checkFreeSeats(flight);

    const id = randomUUID();
    await db.query('INSERT INTO bookings (id, flight_id, passenger_name) VALUES (?, ?, ?)', [
      id,
      flightId,
      passengerName,
    ]);
    return getBooking(db, id);
  });
}

// Меняет ФИО (passengerName), переносит на другой рейс (flightId) или делает и то и другое.
export function updateBooking(id, body) {
  const newName = body?.passengerName === undefined ? null : parsePassengerName(body.passengerName);
  const newFlightId = body?.flightId === undefined ? null : parseId(body.flightId, 'Выберите рейс.');
  if (newName === null && newFlightId === null) {
    throw badRequest('Передайте новое ФИО (passengerName) или рейс (flightId).');
  }

  return changeData(async (db) => {
    const booking = await getBooking(db, id);
    const passengerName = newName ?? booking.passengerName;
    const flight = await getFlight(newFlightId ?? booking.flightId, db);

    if (flight.id !== booking.flightId) {
      const currentFlight = await getFlight(booking.flightId, db);
      await checkSameDestination(db, currentFlight, flight);
      checkFreeSeats(flight);
    }
    await checkPassengerIsFree(db, passengerName, flight, id);

    await db.query('UPDATE bookings SET passenger_name = ?, flight_id = ? WHERE id = ?', [
      passengerName,
      flight.id,
      id,
    ]);
    return getBooking(db, id);
  });
}

export function deleteBooking(id) {
  return changeData(async (db) => {
    await getBooking(db, id);
    await db.query('DELETE FROM bookings WHERE id = ?', [id]);
  });
}
