-- Generated size barcodes: GS1 in-store EAN-13 = '20' + 10-digit nextval + check digit (see src/lib/barcode.ts).
-- A sequence, not a counter row, so concurrent creates never wait on or collide with each other.
CREATE SEQUENCE IF NOT EXISTS "variant_barcode_seq" AS BIGINT START WITH 1 MINVALUE 1 MAXVALUE 9999999999 NO CYCLE;

-- Backfill: every size without a barcode gets one. Existing (supplier or typed) barcodes are never changed.
DO $$
DECLARE
  v RECORD;
  first12 TEXT;
  s INT;
  i INT;
  code TEXT;
BEGIN
  FOR v IN SELECT "id" FROM "ProductVariant" WHERE "barcode" IS NULL OR "barcode" = '' ORDER BY "id" LOOP
    LOOP
      first12 := '20' || lpad(nextval('variant_barcode_seq')::TEXT, 10, '0');
      s := 0;
      FOR i IN 1..12 LOOP
        s := s + substr(first12, i, 1)::INT * (CASE WHEN i % 2 = 1 THEN 1 ELSE 3 END);
      END LOOP;
      code := first12 || ((10 - s % 10) % 10)::TEXT;
      EXIT WHEN NOT EXISTS (SELECT 1 FROM "ProductVariant" WHERE "barcode" = code);
    END LOOP;
    UPDATE "ProductVariant" SET "barcode" = code WHERE "id" = v."id";
  END LOOP;
END $$;
