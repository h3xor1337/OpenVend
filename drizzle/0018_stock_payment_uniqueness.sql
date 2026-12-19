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
