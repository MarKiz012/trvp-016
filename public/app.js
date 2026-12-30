// Клиентская часть: обращается к API, хранит состояние, рисует страницу, обрабатывает действия.

// ---------- Обращения к REST API ----------

async function request(method, path, body) {
  let response;
  try {
    response = await fetch(`/api${path}`, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new Error('Сервер не отвечает. Проверьте, что он запущен.');
  }
  if (response.status === 204) return null;

  const data = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(data?.error?.message ?? `Сервер вернул ошибку ${response.status}.`);
  }
  return data;
}

const api = {
  getAirplanes: () => request('GET', '/airplanes'),

  getFlights: () => request('GET', '/flights'),
  createFlight: (flight) => request('POST', '/flights', flight),
  updateFlight: (id, flight) => request('PUT', `/flights/${id}`, flight),
  deleteFlight: (id) => request('DELETE', `/flights/${id}`),

  getBookings: (flightId) => request('GET', `/flights/${flightId}/bookings`),
  createBooking: (flightId, passengerName) => request('POST', `/flights/${flightId}/bookings`, { passengerName }),
  renameBooking: (id, passengerName) => request('PATCH', `/bookings/${id}`, { passengerName }),
  transferBooking: (id, flightId) => request('PATCH', `/bookings/${id}`, { flightId }),
  deleteBooking: (id) => request('DELETE', `/bookings/${id}`),
};

// ---------- Создание элементов и форматирование ----------

// h('button', { className: 'btn', onclick: fn }, 'Текст') -> HTML-элемент.
// Текст вставляется как текст, а не как разметка, поэтому ввод пользователя безопасен.
function h(tag, props = {}, ...children) {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) {
    if (name in element) element[name] = value;
    else element.setAttribute(name, value);
  }
  element.append(...children.filter((child) => child !== null));
  return element;
}

const dayFormat = new Intl.DateTimeFormat('ru-RU', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const timeFormat = new Intl.DateTimeFormat('ru-RU', { hour: '2-digit', minute: '2-digit' });
const shortFormat = new Intl.DateTimeFormat('ru-RU', {
  day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
});

const formatDay = (date) => dayFormat.format(date);
const formatTime = (date) => timeFormat.format(date);
const formatShort = (date) => shortFormat.format(date);

// Date -> строка для поля datetime-local (местное время, без часового пояса).
function toInputValue(date) {
  const pad = (number) => String(number).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
    + `T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

// plural(3, 'бронь', 'брони', 'броней') -> «3 брони»
function plural(count, one, few, many) {
  const form = { one, few }[new Intl.PluralRules('ru').select(count)] ?? many;
  return `${count} ${form}`;
}

const seats = (count) => plural(count, 'место', 'места', 'мест');
const bookingsCount = (count) => plural(count, 'бронь', 'брони', 'броней');

// ---------- Окна и уведомления ----------

const $ = (selector) => document.querySelector(selector);

let toastTimer;
function showToast(message, isWarning = false) {
  const toast = $('#toast');
  toast.textContent = message;
  toast.classList.toggle('toast-warning', isWarning);
  toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toast.hidden = true; }, isWarning ? 8000 : 4000);
}

function setWarning(form, message) {
  const warning = form.querySelector('.warning');
  warning.textContent = message ?? '';
  warning.hidden = !message;
}

// Отправляет форму: на время запроса блокирует кнопку, при отказе показывает предупреждение.
async function submitForm(form, action) {
  const button = form.querySelector('[type=submit]');
  setWarning(form, null);
  button.disabled = true;
  try {
    await action();
  } catch (err) {
    setWarning(form, err.message);
  } finally {
    button.disabled = false;
  }
}

// Открывает окно с формой. onSubmit получает поля формы; окно закрывается,
// только если onSubmit выполнился без ошибки и не вернул false.
function openFormDialog(selector, values, onSubmit) {
  const dialog = $(selector);
  const form = dialog.querySelector('form');
  form.reset();
  for (const [name, value] of Object.entries(values)) form.elements[name].value = value;
  setWarning(form, null);

  form.oninput = () => setWarning(form, null);
  form.querySelector('[data-close]').onclick = () => dialog.close();
  form.onsubmit = (event) => {
    event.preventDefault();
    submitForm(form, async () => {
      const result = await onSubmit(Object.fromEntries(new FormData(form)));
      if (result !== false) dialog.close();
    });
  };
  dialog.showModal();
}

// Спрашивает подтверждение. Возвращает true, если пользователь согласился.
function confirmAction(title, text, buttonText) {
  const dialog = $('#confirm-dialog');
  $('#confirm-title').textContent = title;
  $('#confirm-text').textContent = text;
  $('#confirm-ok').textContent = buttonText;
  dialog.returnValue = '';
  dialog.showModal();
  return new Promise((resolve) => {
    dialog.onclose = () => resolve(dialog.returnValue === 'ok');
  });
}

function fillSelect(select, placeholder, items) {
  select.replaceChildren(h('option', { value: '' }, placeholder), ...items);
}

// ---------- Состояние ----------

const state = {
  airplanes: [],
  flights: [],
  selectedId: null, // ID выбранного рейса
  bookings: [], // брони выбранного рейса
};

const flightList = document.querySelector('#flight-list');
const details = document.querySelector('#details');

const selectedFlight = () => state.flights.find((flight) => flight.id === state.selectedId);

// ---------- Загрузка данных ----------

// Дата вылета приходит строкой ISO, на клиенте это объект Date.
const parseFlight = (flight) => ({ ...flight, departureAt: new Date(flight.departureAt) });

// Перечитывает рейсы и брони выбранного рейса и перерисовывает страницу.
async function refresh(selectId = state.selectedId) {
  const flights = (await api.getFlights()).map(parseFlight);
  const selected = flights.find((flight) => flight.id === selectId) ?? flights[0];
  const bookings = selected ? await api.getBookings(selected.id) : [];
  Object.assign(state, { flights, bookings, selectedId: selected?.id ?? null });
  renderFlights();
  renderDetails();
}

async function selectFlight(id) {
  try {
    await refresh(id);
    // На узком экране сведения о рейсе ниже списка — прокручиваем к ним.
    if (matchMedia('(max-width: 860px)').matches) details.scrollIntoView();
  } catch (err) {
    showToast(err.message, true);
  }
}

// ---------- Список рейсов ----------

function renderFlights() {
  if (state.flights.length === 0) {
    flightList.replaceChildren(h('p', { className: 'empty' }, 'Рейсов пока нет. Добавьте первый рейс.'));
    return;
  }
  flightList.replaceChildren(
    ...[...groupByDay(state.flights)].map(([day, flights]) =>
      h('div', { className: 'day' }, h('h3', {}, day), h('ul', {}, ...flights.map(renderFlightRow)))),
  );
}

function groupByDay(flights) {
  const days = new Map();
  for (const flight of flights) {
    const day = formatDay(flight.departureAt);
    days.set(day, [...(days.get(day) ?? []), flight]);
  }
  return days;
}

function renderFlightRow(flight) {
  const isFull = flight.freeSeats === 0;
  return h('li', {},
    h('button', {
      type: 'button',
      className: 'flight-row',
      'aria-current': String(flight.id === state.selectedId),
      onclick: () => selectFlight(flight.id),
    },
      h('span', { className: 'flight-time' }, formatTime(flight.departureAt)),
      h('span', { className: 'flight-main' },
        h('span', { className: 'flight-destination' }, flight.destination),
        h('span', { className: 'flight-plane' }, flight.airplane.name)),
      h('span', { className: isFull ? 'flight-seats is-full' : 'flight-seats' },
        isFull ? 'мест нет' : `свободно ${flight.freeSeats}`)));
}

// ---------- Выбранный рейс ----------

function renderDetails() {
  const flight = selectedFlight();
  if (!flight) {
    details.replaceChildren(h('p', { className: 'empty' }, 'Когда появится рейс, здесь будут его брони.'));
    return;
  }

  const fact = (name, value) => h('div', {}, h('dt', {}, name), h('dd', {}, value));

  details.replaceChildren(
    h('div', { className: 'details-head' },
      h('div', {},
        h('h2', {}, flight.destination),
        h('p', { className: 'departure' }, `${formatDay(flight.departureAt)}, ${formatTime(flight.departureAt)}`)),
      h('div', { className: 'actions' },
        h('button', { type: 'button', className: 'btn', onclick: () => editFlight(flight) }, 'Изменить рейс'),
        h('button', { type: 'button', className: 'btn btn-danger', onclick: () => removeFlight(flight) }, 'Удалить рейс'))),
    h('dl', { className: 'facts' },
      fact('Самолёт', `${flight.airplane.name}, ${seats(flight.airplane.capacity)}`),
      fact('ID рейса', flight.id)),
    renderCabin(flight),
    h('h3', { className: 'bookings-title' }, 'Брони билетов'),
    renderBookingForm(flight),
    renderBookings());
}

// Схема салона: сколько мест занято. Конкретные места за людьми не закрепляются.
function renderCabin({ airplane, bookedSeats, freeSeats }) {
  const rows = airplane.capacity > 80 ? 6 : airplane.capacity > 10 ? 4 : 1;
  const cabin = h('div', { className: `cabin cabin-${rows}`, 'aria-hidden': 'true' });
  for (let seat = 0; seat < airplane.capacity; seat += 1) {
    cabin.append(h('i', { className: seat < bookedSeats ? 'taken' : '' }));
  }
  return h('div', { className: 'occupancy' },
    cabin,
    h('p', {}, `Занято ${bookedSeats}, свободно ${freeSeats}`));
}

function renderBookingForm(flight) {
  const form = h('form', { className: 'booking-form', noValidate: true },
    h('label', { className: 'field' },
      h('span', {}, 'ФИО'),
      h('input', { name: 'passengerName', maxLength: 150, autocomplete: 'off', placeholder: 'Фамилия Имя Отчество' })),
    h('button', { type: 'submit', className: 'btn btn-primary' }, 'Добавить бронь'),
    h('p', { className: 'warning', role: 'alert', hidden: true }));

  form.oninput = () => setWarning(form, null);
  form.onsubmit = (event) => {
    event.preventDefault();
    submitForm(form, async () => {
      const booking = await api.createBooking(flight.id, form.elements.passengerName.value);
      await refresh();
      details.querySelector('.booking-form input').focus();
      showToast(`Бронь добавлена: ${booking.passengerName}`);
    });
  };
  return form;
}

function renderBookings() {
  if (state.bookings.length === 0) {
    return h('p', { className: 'empty' }, 'На этот рейс ещё никто не записан.');
  }
  return h('ul', { className: 'bookings' }, ...state.bookings.map((booking) =>
    h('li', {},
      h('div', { className: 'booking-main' },
        h('span', { className: 'booking-name' }, booking.passengerName),
        h('span', { className: 'booking-id' }, `ID ${booking.id}`)),
      h('div', { className: 'actions' },
        h('button', { type: 'button', className: 'btn btn-small', onclick: () => editBooking(booking) }, 'Изменить'),
        h('button', { type: 'button', className: 'btn btn-small', onclick: () => transferBooking(booking) }, 'Перенести'),
        h('button', { type: 'button', className: 'btn btn-small btn-danger', onclick: () => removeBooking(booking) }, 'Удалить')))));
}

// ---------- Действия с рейсами ----------

// flight = null — добавление нового рейса, иначе редактирование.
function openFlightDialog(flight, onSave) {
  const dialog = document.querySelector('#flight-dialog');
  dialog.querySelector('h2').textContent = flight ? 'Изменить рейс' : 'Добавить рейс';
  dialog.querySelector('[type=submit]').textContent = flight ? 'Сохранить' : 'Добавить';
  dialog.querySelector('[data-only-edit]').hidden = !flight;
  fillSelect(dialog.querySelector('select'), 'Выберите самолёт', state.airplanes.map((airplane) =>
    h('option', { value: airplane.id }, `${airplane.name}, ${seats(airplane.capacity)}`)));

  const values = flight
    ? { id: flight.id, destination: flight.destination, departureAt: toInputValue(flight.departureAt), airplaneId: flight.airplane.id }
    : {};
  openFormDialog('#flight-dialog', values, ({ destination, departureAt, airplaneId }) => {
    const date = departureAt ? new Date(departureAt) : null;
    return onSave({ destination, departureAt: date, airplaneId });
  });
}

function addFlight() {
  openFlightDialog(null, async (data) => {
    const flight = await api.createFlight(data);
    await refresh(flight.id);
    showToast(`Рейс добавлен: ${flight.destination}`);
  });
}

function editFlight(flight) {
  openFlightDialog(flight, async (data) => {
    if (flight.bookedSeats > 0 && data.destination.trim() !== flight.destination) {
      const agreed = await confirmAction(
        'Изменить пункт назначения?',
        `На рейсе ${bookingsCount(flight.bookedSeats)}. Вместо «${flight.destination}» пассажиры полетят в «${data.destination.trim()}».`,
        'Изменить');
      if (!agreed) return false;
    }
    await api.updateFlight(flight.id, data);
    await refresh();
    showToast('Рейс изменён');
    return true;
  });
}

async function removeFlight(flight) {
  const agreed = await confirmAction(
    'Удалить рейс?',
    `${flight.destination}, ${formatShort(flight.departureAt)}. `
      + (flight.bookedSeats > 0 ? `Вместе с рейсом будут удалены его брони: ${flight.bookedSeats}.` : 'Броней на нём нет.'),
    'Удалить');
  if (agreed) await run(() => api.deleteFlight(flight.id), 'Рейс удалён');
}

// ---------- Действия с бронями ----------

function editBooking(booking) {
  openFormDialog('#booking-dialog', { id: booking.id, passengerName: booking.passengerName }, async ({ passengerName }) => {
    await api.renameBooking(booking.id, passengerName);
    await refresh();
    showToast('Бронь изменена');
  });
}

function transferBooking(booking) {
  const current = selectedFlight();
  const others = state.flights.filter((flight) => flight.id !== current.id);
  const option = (flight) => h('option', { value: flight.id },
    `${flight.destination}, ${formatShort(flight.departureAt)}, ${flight.freeSeats ? `свободно ${flight.freeSeats}` : 'мест нет'}`);
  const group = (label, flights) => (flights.length ? h('optgroup', { label }, ...flights.map(option)) : null);

  document.querySelector('#transfer-from').textContent =
    `${booking.passengerName}. Сейчас: ${current.destination}, ${formatShort(current.departureAt)}.`;
  // Показываем все рейсы: если выбран неподходящий, сервер объяснит, почему перенос невозможен.
  fillSelect(document.querySelector('#transfer-dialog select'), 'Выберите рейс', [
    group('Тот же пункт назначения', others.filter((flight) => flight.destination === current.destination)),
    group('Другие пункты назначения', others.filter((flight) => flight.destination !== current.destination)),
  ].filter(Boolean));

  openFormDialog('#transfer-dialog', {}, async ({ flightId }) => {
    await api.transferBooking(booking.id, flightId);
    await refresh();
    const target = state.flights.find((flight) => flight.id === flightId);
    showToast(`Бронь перенесена на ${formatShort(target.departureAt)}`);
  });
}

async function removeBooking(booking) {
  const agreed = await confirmAction('Удалить бронь?', `${booking.passengerName}. Место на рейсе освободится.`, 'Удалить');
  if (agreed) await run(() => api.deleteBooking(booking.id), 'Бронь удалена');
}

// Выполняет действие без формы и сообщает о результате.
async function run(action, successMessage) {
  try {
    await action();
    showToast(successMessage);
  } catch (err) {
    showToast(err.message, true);
  }
  await refresh().catch((err) => showToast(err.message, true));
}

// ---------- Запуск ----------

document.querySelector('#add-flight').onclick = addFlight;

try {
  state.airplanes = await api.getAirplanes();
  await refresh();
} catch (err) {
  flightList.replaceChildren(h('p', { className: 'warning' }, err.message));
}
