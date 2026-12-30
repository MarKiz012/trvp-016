-- Структура базы данных. Выполняется командой npm run db:init.

-- Самолёты: перечень задаётся изначально (db/airplanes.sql), из интерфейса не меняется.
CREATE TABLE IF NOT EXISTS airplanes (
    id       VARCHAR(20)  NOT NULL,
    name     VARCHAR(100) NOT NULL,
    capacity INT          NOT NULL,
    PRIMARY KEY (id)
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;

-- Рейсы. Двух рейсов с одинаковым пунктом назначения и временем вылета быть не может.
CREATE TABLE IF NOT EXISTS flights (
    id           CHAR(36)     NOT NULL,
    destination  VARCHAR(100) NOT NULL,
    departure_at DATETIME     NOT NULL,
    airplane_id  VARCHAR(20)  NOT NULL,
    PRIMARY KEY (id),
    UNIQUE KEY uq_flight (destination, departure_at),
    KEY ix_departure (departure_at),
    CONSTRAINT fk_flight_airplane FOREIGN KEY (airplane_id) REFERENCES airplanes (id)
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;

-- Брони. Один человек занимает на рейсе не больше одного места.
-- При удалении рейса его брони удаляются вместе с ним.
CREATE TABLE IF NOT EXISTS bookings (
    id             CHAR(36)     NOT NULL,
    flight_id      CHAR(36)     NOT NULL,
    passenger_name VARCHAR(150) NOT NULL,
    PRIMARY KEY (id),
    UNIQUE KEY uq_passenger_on_flight (flight_id, passenger_name),
    CONSTRAINT fk_booking_flight FOREIGN KEY (flight_id) REFERENCES flights (id) ON DELETE CASCADE
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;
