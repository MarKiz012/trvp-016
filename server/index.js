// Точка входа: сервер Express. Раздаёт страницу, описывает REST API и запускается.
import { fileURLToPath } from 'node:url';
import express from 'express';
import * as bookings from './bookings.js';
import { AppError, config, explainDbError, pool } from './db.js';
import * as flights from './flights.js';

const app = express();

app.use(express.json());
app.use(express.static(fileURLToPath(new URL('../public', import.meta.url))));

// ---------- Самолёты: перечень задан изначально, поэтому только чтение ----------

app.get('/api/airplanes', async (req, res) => {
  const [rows] = await pool.query('SELECT id, name, capacity FROM airplanes ORDER BY capacity');
  res.json(rows);
});

// ---------- Рейсы ----------

app.get('/api/flights', async (req, res) => {
  res.json(await flights.listFlights());
});

app.post('/api/flights', async (req, res) => {
  const flight = await flights.createFlight(req.body);
  res.status(201).location(`/api/flights/${flight.id}`).json(flight);
});

app.get('/api/flights/:id', async (req, res) => {
  res.json(await flights.getFlight(req.params.id));
});

app.put('/api/flights/:id', async (req, res) => {
  res.json(await flights.updateFlight(req.params.id, req.body));
});

app.delete('/api/flights/:id', async (req, res) => {
  await flights.deleteFlight(req.params.id);
  res.status(204).end();
});

// ---------- Брони ----------

app.get('/api/flights/:id/bookings', async (req, res) => {
  res.json(await bookings.listBookings(req.params.id));
});

app.post('/api/flights/:id/bookings', async (req, res) => {
  res.status(201).json(await bookings.createBooking(req.params.id, req.body));
});

// { passengerName } — изменить ФИО, { flightId } — перенести на другой рейс
app.patch('/api/bookings/:id', async (req, res) => {
  res.json(await bookings.updateBooking(req.params.id, req.body));
});

app.delete('/api/bookings/:id', async (req, res) => {
  await bookings.deleteBooking(req.params.id);
  res.status(204).end();
});

// ---------- Ошибки ----------

app.use('/api', () => {
  throw new AppError(404, 'NOT_FOUND', 'Такого адреса в API нет.');
});

// Все ошибки приходят сюда и уходят клиенту в одном формате.
// Четыре параметра обязательны: по ним Express узнаёт обработчик ошибок.
app.use((err, req, res, next) => {
  let error = err;
  if (err.type === 'entity.parse.failed') {
    error = new AppError(400, 'BAD_JSON', 'Тело запроса должно быть в формате JSON.');
  } else if (!(err instanceof AppError)) {
    console.error(err);
    error = new AppError(500, 'INTERNAL', explainDbError(err) ?? 'На сервере произошла ошибка. Подробности — в консоли сервера.');
  }
  res.status(error.status).json({ error: { code: error.code, message: error.message } });
});

// ---------- Запуск ----------

try {
  await pool.query('SELECT 1 FROM bookings LIMIT 1');
} catch (err) {
  console.error(explainDbError(err) ?? err);
  process.exit(1);
}

export const server = app.listen(config.port, (err) => {
  if (err) {
    console.error(
      err.code === 'EADDRINUSE'
        ? `Порт ${config.port} занят. Укажите другой в строке PORT файла .env.`
        : err,
    );
    process.exit(1);
  }
  console.log(`Приложение запущено: http://localhost:${config.port}`);
  console.log('Остановить: Ctrl+C');
});
