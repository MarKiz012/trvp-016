// Общее для всего сервера: настройки, ошибки, подключение к MySQL.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import mysql from 'mysql2/promise';

// ---------- Настройки (из файла .env в корне проекта) ----------

const envPath = fileURLToPath(new URL('../.env', import.meta.url));
if (existsSync(envPath)) {
  process.loadEnvFile(envPath);
}

const host = process.env.DB_HOST || '127.0.0.1';

export const config = {
  port: Number(process.env.PORT) || 3000,
  db: {
    host,
    port: Number(process.env.DB_PORT) || 3306,
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
    database: process.env.DB_NAME || 'airline_bookings',
    // MySQL 8 шифрует пароль при входе своим ключом. Запрашивать ключ без TLS безопасно,
    // только если сервер MySQL на этом же компьютере, поэтому для других адресов это выключено.
    allowPublicKeyRetrieval: ['127.0.0.1', 'localhost', '::1'].includes(host),
  },
};

// ---------- Ошибки ----------

// Ошибка, текст которой можно показать пользователю.
export class AppError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status; // HTTP-статус ответа
    this.code = code; // машинный код ошибки
  }
}

// 400 — неверно заполнены данные
export const badRequest = (message) => new AppError(400, 'VALIDATION', message);
// 404 — такой записи нет
export const notFound = (message) => new AppError(404, 'NOT_FOUND', message);
// 409 — данные верны, но нарушают правила предметной области
export const conflict = (code, message) => new AppError(409, code, message);

// Понятное объяснение типичных проблем с подключением к MySQL.
export function explainDbError(err) {
  switch (err.code) {
    case 'ECONNREFUSED':
      return 'MySQL не отвечает. Проверьте, что служба MySQL запущена, а DB_HOST и DB_PORT в файле .env указаны верно.';
    case 'ER_ACCESS_DENIED_ERROR':
      return 'MySQL не принял логин или пароль. Проверьте DB_USER и DB_PASSWORD в файле .env.';
    case 'ER_BAD_DB_ERROR':
    case 'ER_NO_SUCH_TABLE':
      return 'База данных ещё не создана. Выполните команду: npm run db:init';
    default:
      return null;
  }
}

// ---------- Подключение к MySQL ----------

// Столбец DATETIME драйвер сам превращает в объект Date и обратно.
export const pool = mysql.createPool({ ...config.db, charset: 'utf8mb4' });

// Выполняет изменение данных в транзакции: либо проходят все шаги, либо ни один.
// GET_LOCK выстраивает изменения в очередь, поэтому два сотрудника не могут
// одновременно пройти проверку и занять одно и то же последнее место.
export async function changeData(action) {
  const lockName = `${config.db.database}_write`;
  const conn = await pool.getConnection();
  try {
    const [[lock]] = await conn.query('SELECT GET_LOCK(?, 10) AS acquired', [lockName]);
    if (lock.acquired !== 1) {
      throw conflict('BUSY', 'Данные сейчас меняет другой сотрудник. Повторите попытку.');
    }
    try {
      await conn.beginTransaction();
      const result = await action(conn);
      await conn.commit();
      return result;
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      await conn.query('SELECT RELEASE_LOCK(?)', [lockName]);
    }
  } finally {
    conn.release();
  }
}

// ---------- Проверка строк, пришедших от клиента ----------

// Убирает пробелы по краям и повторные пробелы внутри строки.
export function cleanString(value) {
  return typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '';
}

export function parseId(value, message) {
  const id = cleanString(value);
  if (!id) throw badRequest(message);
  return id;
}
