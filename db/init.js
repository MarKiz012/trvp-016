// Создание базы данных: таблицы, перечень самолётов, демонстрационные рейсы и брони.
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import mysql from 'mysql2/promise';
import { config } from '../server/db.js';

const readSql = (name) => readFile(new URL(name, import.meta.url), 'utf8');

export async function initDatabase({ reset = false, demo = true } = {}) {
  const { database, ...connection } = config.db;
  const db = await mysql.createConnection({ ...connection, charset: 'utf8mb4', multipleStatements: true });
  try {
    if (reset) await db.query('DROP DATABASE IF EXISTS ??', [database]);
    await db.query('CREATE DATABASE IF NOT EXISTS ?? CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci', [database]);
    await db.query('USE ??', [database]);
    await db.query(await readSql('schema.sql'));
    await db.query(await readSql('airplanes.sql'));

    const [[{ count }]] = await db.query('SELECT COUNT(*) AS count FROM flights');
    if (demo && count === 0) await addDemoData(db);
  } finally {
    await db.end();
  }
}

// Рейсы ставятся на ближайшие дни, чтобы демонстрация не устаревала.
async function addDemoData(db) {
  const at = (days, hours, minutes) => {
    const date = new Date();
    date.setDate(date.getDate() + days);
    date.setHours(hours, minutes, 0, 0);
    return date;
  };
  const flights = [
    ['Казань', at(2, 9, 30), 'C172-01', ['Орлова Мария Сергеевна', 'Белов Артём Игоревич', 'Ким Алина Викторовна']],
    ['Казань', at(2, 18, 15), 'AT72-01', ['Громов Павел Андреевич', 'Лебедева Анна Олеговна']],
    ['Сочи', at(2, 18, 15), 'SSJ1-01', ['Назаров Тимур Русланович', 'Фролова Дарья Ильинична']],
    ['Казань', at(3, 7, 45), 'A320-01', ['Соколов Иван Петрович']],
    ['Владивосток', at(5, 23, 50), 'A320-01', []],
  ];
  for (const [destination, departureAt, airplaneId, passengers] of flights) {
    const flightId = randomUUID();
    await db.query('INSERT INTO flights (id, destination, departure_at, airplane_id) VALUES (?, ?, ?, ?)', [
      flightId, destination, departureAt, airplaneId,
    ]);
    for (const name of passengers) {
      await db.query('INSERT INTO bookings (id, flight_id, passenger_name) VALUES (?, ?, ?)', [
        randomUUID(), flightId, name,
      ]);
    }
  }
}
