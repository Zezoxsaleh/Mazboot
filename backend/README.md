# Food Ordering Backend

TypeScript modular-monolith API for the Mazboot food ordering frontend
(`Zezoxsaleh/Food_Ordering_Frontend`). One deployable NestJS app with clear
module boundaries (auth, restaurants, orders, payments, delivery, …),
PostgreSQL via Drizzle ORM with real migrations, Redis-ready for
cache/queues/realtime in later phases.

Design decisions:
- Money is integer minor units (piastres); totals are computed server-side.
- Auth: Argon2id passwords, 15-minute JWT access tokens, rotating
  refresh tokens in httpOnly cookies with family reuse detection.
- Roles: CUSTOMER / OWNER / RIDER / ADMIN. Owner and rider registrations
  start as PENDING_APPROVAL; ADMIN can never be self-registered.
- Errors are RFC 9457 problem+json (with a `message` field the frontend reads).
- Restaurant responses match the frontend mock shape (EGP numbers,
  `deliveryTime {min,max}`, embedded items/offers), so
  `VITE_USE_MOCK_API=false` + `VITE_API_BASE_URL` switches the frontend over.

## Run locally

Prerequisites: Node 20+, PostgreSQL 16 (or Docker).

```bash
cp .env.example .env        # adjust DATABASE_URL and secrets
docker compose up -d db     # optional: Postgres (+ Redis) via Docker
npm install
npm run db:migrate
npm run db:seed             # 4 restaurants, menus, offers, promos, demo users
npm run start:dev
```

API on http://localhost:4000, OpenAPI docs at http://localhost:4000/docs.

Demo users (local only, password `password123`):
`admin@mazboot.local`, `owner@mazboot.local`, `rider@mazboot.local`,
`customer@mazboot.local`.

No Docker? Any PostgreSQL works — point `DATABASE_URL` at it. On Windows,
the `pgserver` pip package can provide an embedded Postgres.

## Scripts

```bash
npm run build        # compile to dist/
npm run typecheck
npm run db:generate  # generate a migration after schema changes
npm run db:migrate   # apply migrations
npm run db:seed
npm run test:e2e     # integration tests (needs migrated+seeded DB)
```

## Status

Phases 1–6: schema for the full domain, auth, restaurant read APIs, and
orders/checkout — server-side pricing from the database (client prices are
never trusted), promo evaluation/redemption with usage limits, offer lines,
minimum-order and open/closed checks, idempotent checkout via
`Idempotency-Key`, payment records (cash-on-delivery now; card/wallet stay
PENDING until the Stripe phase and block confirmation), delivery records,
status lifecycle with role rules (owner confirms/prepares, rider picks
up/delivers, customer cancels early), status history, and notifications.
Owner APIs: create restaurant (pending admin approval), update/open-close,
menu + offer CRUD scoped to owned restaurants, monthly report via SQL
aggregates. Admin APIs: user approval/suspension, restaurant approval,
owner assignment. Customer: reviews (delivered orders only, one per
restaurant, rating recomputed), per-order ratings, favourites, notifications.
Rider flow: available deliveries (confirmed/preparing, unassigned), atomic
accept (only one rider can win), picked_up/delivered transitions, stats
(completed, earnings from delivery fees, today, average rating), location
updates. Realtime tracking: Socket.IO namespace `/tracking` — connect with
the access-token cookie or `auth: { token }`, emit `order:subscribe`
(access-checked), receive `order.status`, `delivery.location`, and
`notification` events. Rider locations are in-memory in the monolith;
move to Redis when scaling out.
Stripe card payments: PaymentIntents created server-side from the order
total, webhook (signature-verified over the raw body) is the only path that
marks a payment PAID, failed payments notify the customer, cancelling a
paid order refunds automatically. Set STRIPE_SECRET_KEY +
STRIPE_WEBHOOK_SECRET in .env; locally forward webhooks with
`stripe listen --forward-to localhost:4000/payments/webhook`.
Without keys, card intent creation returns 503 and cash still works.
Next: deployment hardening.
