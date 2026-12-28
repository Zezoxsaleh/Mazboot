# Mazboot 🍽️

Full-stack food ordering platform for Cairo: browse restaurants, order with
promo codes and offers, pay cash or by card (Stripe), and track your rider
live. Owners manage menus/offers and see monthly reports; riders accept and
deliver orders; admins approve accounts and restaurants.

## Stack

| Part | Tech |
| --- | --- |
| `frontend/` | React 19 + Vite, React Router, Socket.IO client, Stripe Elements |
| `backend/` | TypeScript, NestJS 11 + Fastify modular monolith, Drizzle ORM |
| Database | PostgreSQL 16 (migrations in `backend/drizzle/`) |
| Realtime | Socket.IO `/tracking` (order status + rider location) |
| Payments | Stripe PaymentIntents + signed webhooks, cash on delivery |

Money is stored as integer minor units (piastres) and every price/total is
computed server-side. Auth uses Argon2id passwords, short JWT access
tokens, and rotating refresh-token cookies with reuse detection.

## Run everything with Docker

```bash
docker compose up --build
```

- Frontend: http://localhost:5173
- API + OpenAPI docs: http://localhost:4000/docs

The backend container runs migrations and seeds demo data on first start
(4 restaurants, menus, offers, promo codes, one demo user per role —
password `password123`, local only):
`admin@mazboot.local`, `owner@mazboot.local`, `rider@mazboot.local`,
`customer@mazboot.local`.

## Run locally without Docker (one terminal)

```bash
pip install pgserver   # once — embedded PostgreSQL, no Docker needed
python run_mazboot_local.py
```

The launcher starts Postgres, writes the env files, installs dependencies
on first run, migrates + seeds, and starts backend (:4000) and frontend
(:5173). Ctrl+C stops everything.

## Run locally without Docker (manual)

Prerequisites: Node 20+, PostgreSQL 16.

```bash
# Backend
cd backend
cp .env.example .env        # set DATABASE_URL + JWT secrets
npm install
npm run db:migrate
npm run db:seed
npm run start:dev           # http://localhost:4000

# Frontend (second terminal)
cd frontend
cp .env.example .env.local  # points at http://localhost:4000
npm install
npm run dev                 # http://localhost:5173
```

Without `frontend/.env.local` the frontend runs in mock/demo mode with
local data — no backend needed.

## Card payments (optional)

Create a free Stripe account and put **test** keys in the env files
(never commit them):

- `backend/.env`: `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`
- `frontend/.env.local`: `VITE_STRIPE_PUBLISHABLE_KEY`

Forward webhooks locally:
`stripe listen --forward-to localhost:4000/payments/webhook`
Test card: `4242 4242 4242 4242`, any future expiry, any CVC.

## Tests

```bash
cd backend && npm run test:e2e   # needs a migrated + seeded database
cd frontend && npm test
```

## Layout

```
frontend/   React app (pages: Home, Menu, Cart, Checkout, Orders,
            Tracking, Favorites, Auth, Admin, Owner, Rider)
backend/    NestJS modules: auth, restaurants, orders, payments,
            management (owner/admin), rider, realtime
```
