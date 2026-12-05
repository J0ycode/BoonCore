-- Day close push notifications: new category, on by default; existing devices that receive sales get it too.
ALTER TABLE "PushSubscription" ALTER COLUMN "categories" SET DEFAULT ARRAY['SALE', 'LOGIN', 'SECURITY', 'APPROVAL', 'DAY_CLOSE']::TEXT[];
UPDATE "PushSubscription" SET "categories" = array_append("categories", 'DAY_CLOSE') WHERE 'SALE' = ANY("categories") AND NOT ('DAY_CLOSE' = ANY("categories"));
