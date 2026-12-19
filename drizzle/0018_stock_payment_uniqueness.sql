-- The two historical PayPal staging fixtures used an identical dummy string.
-- Only normalize AVAILABLE synthetic rows belonging to those exact fixture slugs,
-- and only if every duplicate is one of those hidden/unlisted dummy products.
-- Real keys, reserved rows, and historic delivered rows are never rewritten.
UPDATE stock_items AS s
SET content = 'TEST-ONLY-NOT-A-REAL-LICENSE-' || s.id
FROM products AS p
WHERE s.product_id = p.id
  AND p.slug IN ('hexor-paypal-smoke-20261218-v1', 'paypal-wallet-test-7e925b444091')
  AND p.visibility IN ('hidden', 'unlisted')
  AND s.status = 'available'
  AND s.content = 'TEST-ONLY-NOT-A-REAL-LICENSE'
  AND EXISTS (
    SELECT 1 FROM stock_items AS d
    WHERE d.shop_id = s.shop_id AND d.id <> s.id AND d.content = s.content
  )
  AND NOT EXISTS (
    SELECT 1 FROM stock_items AS d JOIN products AS dp ON dp.id = d.product_id
    WHERE d.shop_id = s.shop_id AND md5(btrim(d.content)) = md5(btrim(s.content))
      AND (d.content <> s.content OR dp.slug NOT IN ('hexor-paypal-smoke-20261218-v1', 'paypal-wallet-test-7e925b444091')
           OR dp.visibility NOT IN ('hidden', 'unlisted'))
  );
--> statement-breakpoint
-- No automatic deduplication: conflicts must be reconciled by an owner without
-- changing historical deliveries. Fingerprint index avoids btree length limits.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM stock_items GROUP BY shop_id, md5(btrim(content)) HAVING count(*) > 1) THEN
    RAISE EXCEPTION 'Stock identity conflict: reconcile duplicates before migration';
  END IF;
  IF EXISTS (SELECT 1 FROM payments GROUP BY provider, external_id HAVING count(*) > 1) THEN
    RAISE EXCEPTION 'Payment identity conflict: reconcile duplicates before migration';
  END IF;
END $$;
--> statement-breakpoint
CREATE UNIQUE INDEX "stock_items_shop_serial_unique" ON "stock_items" ("shop_id", md5(btrim("content")));
--> statement-breakpoint
CREATE UNIQUE INDEX "payments_provider_external_unique" ON "payments" ("provider", "external_id");
--> statement-breakpoint
DROP INDEX "payments_external_idx";
--> statement-breakpoint
CREATE FUNCTION protect_stock_history() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status <> 'available' THEN RAISE EXCEPTION 'Reserved or delivered stock cannot be deleted'; END IF;
    RETURN OLD;
  END IF;
  IF NEW.shop_id <> OLD.shop_id OR NEW.content <> OLD.content OR
      (OLD.status = 'delivered' AND NEW.status <> 'delivered') THEN
    RAISE EXCEPTION 'Stock identity or delivered status cannot be changed';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER "stock_history_guard" BEFORE DELETE OR UPDATE ON "stock_items"
FOR EACH ROW EXECUTE FUNCTION protect_stock_history();
