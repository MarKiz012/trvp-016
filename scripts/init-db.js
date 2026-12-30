// Команды для работы с базой:
//   npm run db:init  — создаёт базу, если её ещё нет; существующие данные не трогает
//   npm run db:reset — удаляет базу приложения и создаёт заново с демонстрационными данными
import { initDatabase } from '../db/init.js';
import { config, explainDbError } from '../server/db.js';

try {
  await initDatabase({ reset: process.argv.includes('--reset') });
  console.log(`База данных ${config.db.database} готова. Теперь запустите приложение: npm start`);
} catch (err) {
  console.error(explainDbError(err) ?? err);
  process.exitCode = 1;
}
