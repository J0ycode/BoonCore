-- TEST logins pick a role at sign-in and work only in the test sandbox database (lib/testSandbox.ts).
ALTER TYPE "StaffRole" ADD VALUE 'TEST';
