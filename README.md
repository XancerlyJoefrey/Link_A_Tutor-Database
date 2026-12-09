# Link-A-Tutor
Node.js + Express + MySQL 8. Run `npm install`, copy `.env.example` to `.env` (set DB_PASSWORD), run `npm run db:setup`, then `npm start` and open http://localhost:3000.
Demo logins (from your sample data): admin cyfred.odarve@linkatutor.com / Admin@123, tutor alter.catanus@linkatutor.com / Tutor@123, student clark.kent@linkatutor.com / Student@123.
Set ENFORCE_FUTURE=true in .env to block booking past-dated sessions (off by default because the sample sessions are dated Nov 2026).
