# Tanesha Baxi — Demi-Couture E-Commerce & Atelier Operations

Full-stack TypeScript web application built with **React 19 + Vite** on the frontend and **Express + PostgreSQL (Neon) + Firebase Auth/Firestore + Cloudflare R2 + Razorpay** on a unified Node.js server.

## Prerequisites

- **Node.js 22+** (check with `node -v`) and **npm** (`npm -v`)
- **Optional external accounts** (the app works with Neon PostgreSQL, Cloudflare R2, Firebase, and Razorpay; if `DATABASE_URL` is omitted locally, it falls back to a seeded in-memory demo store)

## Run Locally from Downloaded ZIP

1. **Extract the ZIP** and open a terminal inside the extracted project folder (where `package.json` is located).

2. **Install dependencies:**

   ```bash
   npm install
   ```

3. **Create your `.env` file** from `.env.example`:

   - **macOS / Linux:**
     ```bash
     cp .env.example .env
     ```
   - **Windows PowerShell:**
     ```powershell
     Copy-Item .env.example .env
     ```

4. **Add your credentials inside `.env`:**

   - `JWT_SECRET` — set any long random secret string.
   - `DATABASE_URL` — your Neon / PostgreSQL connection string (leave empty to use local in-memory sample data).
   - `RAZORPAY_KEY_ID` & `RAZORPAY_KEY_SECRET` — use `rzp_test_...` for test payments or `rzp_live_...` for live payments.
   - `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_R2_ACCESS_KEY_ID`, `CLOUDFLARE_R2_SECRET_ACCESS_KEY`, `CLOUDFLARE_R2_BUCKET` — Cloudflare R2 credentials for storing & serving product WebP images.
   - `SEED_ADMIN_EMAIL` & `SEED_ADMIN_PASSWORD` — credentials for your admin login.

5. **Initialize a brand-new empty PostgreSQL database (skip if using your existing Neon database):**

   ```bash
   npx tsx backend/db/migrate.ts
   npx tsx backend/db/seed.ts
   ```

6. **Start the local server:**

   ```bash
   npm run dev
   ```

7. **Open in your browser:**
   - **Storefront:** [http://localhost:3000](http://localhost:3000)
   - **Admin Dashboard:** [http://localhost:3000/admin](http://localhost:3000/admin)
   - **Admin Inventory & Sequence:** [http://localhost:3000/inventory](http://localhost:3000/inventory)
   - **Admin Clients & Orders:** [http://localhost:3000/clients](http://localhost:3000/clients)

## Useful Scripts

- `npm run dev` — Run the Express API + Vite frontend together on port `3000`
- `npm run build` — Build the production frontend bundle into `dist/`
- `npm run start` — Start the server (set `NODE_ENV=production` after `npm run build` to serve `dist/`)
- `npm run lint` — Run TypeScript type checking (`tsc --noEmit`)

## Notes for Local Testing

- **Google Sign-In on `localhost`:** Firebase includes `localhost` as an authorized domain by default. If you see an `auth/unauthorized-domain` error, verify `localhost` is added under **Firebase Console → Authentication → Settings → Authorized domains**.
- **Razorpay Test vs. Live Mode:** Keys starting with `rzp_test_` always run in Test Mode; replace with `rzp_live_` keys (from a KYC-activated Razorpay account) to accept live payments.
