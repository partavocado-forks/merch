-- +goose Up
-- The multiple an item's request lines come in (a flyer in 25s), set on the
-- admin Items tab as "Comes in multiples of". It applies on top of packs.
-- 1 = any amount, which every item starts at.
ALTER TABLE items ADD COLUMN step INT NOT NULL DEFAULT 1 CHECK (step >= 1);

-- +goose Down
ALTER TABLE items DROP COLUMN step;
