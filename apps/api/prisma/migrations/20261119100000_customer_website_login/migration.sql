-- Last website sign-in, so a customer who logged in on the website but has not ordered yet is a website customer.
ALTER TABLE "Customer" ADD COLUMN "websiteLoginAt" TIMESTAMP(3);
