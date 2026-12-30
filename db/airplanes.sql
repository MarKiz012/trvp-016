-- Перечень самолётов авиакомпании. Повторный запуск не создаёт дублей.
INSERT IGNORE INTO airplanes (id, name, capacity) VALUES
    ('C172-01', 'Cessna 172 Skyhawk', 3),
    ('L410-01', 'L-410 Turbolet', 19),
    ('AT72-01', 'ATR 72-500', 70),
    ('SSJ1-01', 'Sukhoi Superjet 100', 98),
    ('A320-01', 'Airbus A320', 158);
