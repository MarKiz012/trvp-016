// Рейсы: чтение, добавление, редактирование, удаление и связанные с ними правила.
import { randomUUID } from 'node:crypto';
import { badRequest, changeData, cleanString, conflict, notFound, parseId, pool } from './db.js';

const SELECT_FLIGHTS = `
  SELECT f.id, f.destination, f.departure_at,
         a.id AS airplane_id, a.name AS airplane_name, a.capacity,
         (SELECT COUNT(*) FROM bookings b WHERE b.flight_id = f.id) AS booked
  FROM flights f
  JOIN airplanes a ON a.id = f.airplane_id`;

// Строка таблицы -> объект, который получает клиент.
function toFlight(row) {
  return {
    id: row.id,
    destination: row.destination,
    departureAt: row.departure_at,
    airplane: { id: row.airplane_id, name: row.airplane_name, capacity: row.capacity },
    bookedSeats: row.booked,
    freeSeats: row.capacity - row.booked,
  };
}

export async function listFlights() {
  const [rows] = await pool.query(`${SELECT_FLIGHTS} ORDER BY f.departure_at, f.destination`);
  return rows.map(toFlight);
}

// db — пул или соединение, внутри которого открыта транзакция.
export async function getFlight(id, db = pool) {
  const [rows] = await db.query(`${SELECT_FLIGHTS} WHERE f.id = ?`, [id]);
  if (rows.length === 0) throw notFound('Рейс не найден. Возможно, его уже удалили.');
  return toFlight(rows[0]);
}

function parseDestination(value) {
  const destination = cleanString(value);
  if (!destination) throw badRequest('Укажите пункт назначения.');
  if (destination.length > 100) throw badRequest('Пункт назначения должен быть не длиннее 100 символов.');
  return destination;
}

// Дата приходит строкой ISO 8601 и дальше везде используется как объект Date.
function parseDepartureAt(value) {
  const isIso = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(value);
  const date = new Date(isIso ? value : NaN);
  if (Number.isNaN(date.getTime())) throw badRequest('Укажите дату и время вылета.');
  if (date.getFullYear() < 2000 || date.getFullYear() > 2100) {
    throw badRequest('Год вылета должен быть от 2000 до 2100.');
  }
  date.setSeconds(0, 0); // время вылета хранится с точностью до минуты
  return date;
}

function parseFlight(body) {
  return {
    destination: parseDestination(body?.destination),
    departureAt: parseDepartureAt(body?.departureAt),
    airplaneId: parseId(body?.airplaneId, 'Выберите самолёт.'),
  };
}

async function getAirplane(db, id) {
  const [rows] = await db.query('SELECT id, name, capacity FROM airplanes WHERE id = ?', [id]);
  if (rows.length === 0) throw badRequest('Такого самолёта нет в списке.');
  return rows[0];
}

// Правило: нет другого рейса с тем же пунктом назначения и временем вылета.
async function checkFlightIsUnique(db, { destination, departureAt }, exceptId = '') {
  const [rows] = await db.query(
    'SELECT id FROM flights WHERE destination = ? AND departure_at = ? AND id <> ?',
    [destination, departureAt, exceptId],
  );
  if (rows.length > 0) {
    throw conflict('FLIGHT_EXISTS', 'Рейс с таким пунктом назначения, датой и временем вылета уже есть.');
  }
}

// Правило: после смены времени вылета пассажиры рейса не должны оказаться
// одновременно на двух самолётах.
async function checkPassengersAreFree(db, flightId, departureAt) {
  const [rows] = await db.query(
    `SELECT mine.passenger_name, f.destination
     FROM bookings mine
     JOIN bookings other ON other.passenger_name = mine.passenger_name AND other.flight_id <> mine.flight_id
     JOIN flights f ON f.id = other.flight_id
     WHERE mine.flight_id = ? AND f.departure_at = ?
     LIMIT 1`,
    [flightId, departureAt],
  );
  if (rows.length > 0) {
    const { passenger_name: name, destination } = rows[0];
    throw conflict(
      'PASSENGER_BUSY',
      `Время вылета изменить нельзя: ${name} в это же время летит другим рейсом (${destination}).`,
    );
  }
}

export function createFlight(body) {
  const data = parseFlight(body);
  return changeData(async (db) => {
    await getAirplane(db, data.airplaneId);
    await checkFlightIsUnique(db, data);

    const id = randomUUID();
    await db.query(
      'INSERT INTO flights (id, destination, departure_at, airplane_id) VALUES (?, ?, ?, ?)',
      [id, data.destination, data.departureAt, data.airplaneId],
    );
    return getFlight(id, db);
  });
}

export function updateFlight(id, body) {
  const data = parseFlight(body); // id из тела запроса не читается: он не редактируется
  return changeData(async (db) => {
    const flight = await getFlight(id, db);
    const airplane = await getAirplane(db, data.airplaneId);
    await checkFlightIsUnique(db, data, id);
    await checkPassengersAreFree(db, id, data.departureAt);

    if (airplane.capacity < flight.bookedSeats) {
      throw conflict(
        'NOT_ENOUGH_SEATS',
        `Самолёт ${airplane.name} не подходит: мест в нём ${airplane.capacity}, а броней на рейсе уже ${flight.bookedSeats}.`,
      );
    }

    await db.query(
      'UPDATE flights SET destination = ?, departure_at = ?, airplane_id = ? WHERE id = ?',
      [data.destination, data.departureAt, data.airplaneId, id],
    );
    return getFlight(id, db);
  });
}

export function deleteFlight(id) {
  return changeData(async (db) => {
    await getFlight(id, db);
    await db.query('DELETE FROM flights WHERE id = ?', [id]); // брони удалит ON DELETE CASCADE
  });
}
