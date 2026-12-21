# Vroom 🏍️

Two-wheeler ride booking for the city. Riders book a bike or scooter in minutes; drivers go online, accept rides and earn after a 15% platform fee.

**Live frontend:** https://vroom-lemon.vercel.app/



## Tech stack

- **Frontend:** Next.js 14 (App Router), TypeScript, Tailwind CSS
- **Backend:** Node.js, Express, Prisma, PostgreSQL (Neon)
- **Auth:** JWT + bcrypt
- **Realtime:** Socket.io 
- **Maps:** Leaflet + OpenStreetMap 
- **Payments:** Razorpay test mode 

## Architecture

```mermaid
flowchart LR
  R[Rider app /book] -->|REST| API[Express API]
  D[Driver app /driver] -->|REST| API
  R <-->|WebSocket| API
  D <-->|WebSocket| API
  API --> DB[(PostgreSQL)]
```



## Run locally

**Frontend**
```bash
npm install
npm run dev          # http://localhost:3000
```

**Backend**
```bash
cd backend
npm install
cp .env.example .env   # fill DATABASE_URL and JWT_SECRET
npx prisma migrate dev
npm run dev            # http://localhost:4000
```

## Environment variables

| Where | Name | Purpose |
|---|---|---|
| backend | `DATABASE_URL` | Postgres connection string |
| backend | `JWT_SECRET` | signing key for tokens |
| backend | `PORT` | API port (default 4000) |
| frontend | `NEXT_PUBLIC_API_URL` | backend base URL |

