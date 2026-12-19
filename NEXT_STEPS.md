# Vroom — Next Steps & Feature Roadmap

Generated from codebase analysis on 2026-12-19. This document covers everything needed to reach a production-ready MVP.

---

## 1. Immediate Setup (Day 0)

### 1.1 Create `.env` and run migrations
```bash
cd backend
cp .env.example .env   # Create this file first (see below)
npx prisma migrate dev --name init
npx prisma generate
```

**.env.example** (create in `backend/`):
```
DATABASE_URL="postgresql://user:pass@localhost:5432/vroom?schema=public"
JWT_SECRET="dev-secret-change-in-production"
PORT=4000
```

### 1.2 Verify backend runs
```bash
npm run dev   # Should start on http://localhost:4000
curl http://localhost:4000/health
```

---

## 2. Backend API Completion

### 2.1 Ride History & Earnings APIs
**File: `backend/src/routes/rides.js` — add new routes**

| Endpoint | Auth | Purpose |
|---|---|---|
| `GET /rides/me/history` | Rider/Driver | Paginated ride history with filters |
| `GET /rides/me/active` | Rider/Driver | Current active ride (if any) |
| `GET /drivers/me/earnings` | Driver | Today/week/month earnings summary |
| `GET /drivers/me/stats` | Driver | Total trips, rating, acceptance rate |
| `POST /rides/:id/rate` | Rider | Rate driver (1-5) + optional feedback |
| `POST /rides/:id/tip` | Driver | Optional: rider tips driver |

**Schema additions needed in `schema.prisma`:**
```prisma
model Ride {
  // ... existing fields ...
  rating      Int?        // 1-5 from rider
  feedback    String?     // Optional text feedback
  tipAmount   Int?        // Optional tip in paise
}

model EarningsSummary {
  id        String   @id @default(uuid())
  driverId  String   @unique
  driver    DriverProfile @relation(fields: [driverId], references: [id])
  today     Int      @default(0)
  week      Int      @default(0)
  month     Int      @default(0)
  total     Int      @default(0)
  updatedAt DateTime @updatedAt
}
```

### 2.2 Driver Dashboard Enhancements
**File: `backend/src/routes/drivers.js` — add routes**

| Endpoint | Purpose |
|---|---|
| `GET /drivers/me` | Full driver profile with vehicle, stats |
| `PATCH /drivers/me/vehicle` | Update vehicle details |
| `GET /drivers/me/requests/history` | Accepted/rejected request history |

### 2.3 Ride Cancellation with Reason
```prisma
// Add to Ride model:
cancellationReason String?
cancelledBy       Role?   // RIDER or DRIVER
```

**Endpoint:** `PATCH /rides/:id/status` with `status: "CANCELLED"` + body `{ reason: "..." }`

### 2.4 Fare Breakdown API
**Endpoint:** `GET /fare/breakdown?type=BIKE&distanceKm=5.2`
```json
{
  "baseFare": 22,
  "distanceFare": 33.8,
  "platformFee": 8,
  "total": 55
}
```

---

## 3. Real-time Features (Socket.io)

### 3.1 Install dependencies
```bash
cd backend
npm i socket.io
```

### 3.2 Create Socket Service
**New file: `backend/src/services/socket.js`**
```js
import { Server } from "socket.io";

let io;

export function initSocket(server) {
  io = new Server(server, {
    cors: { origin: process.env.FRONTEND_URL || "http://localhost:3000" }
  });

  io.use((socket, next) => {
    const token = socket.handshake.auth.token;
    // Verify JWT, attach socket.user = { id, role }
    next();
  });

  io.on("connection", (socket) => {
    // Join room: rider:rideId, driver:rideId, driver:location
    socket.on("join:ride", (rideId) => socket.join(`ride:${rideId}`));
    socket.on("join:driver:location", () => socket.join("drivers:location"));
    
    // Driver location updates
    socket.on("driver:location", async (data) => {
      // Update DB, broadcast to nearby riders
    });

    socket.on("disconnect", () => {});
  });
}

export function emitRideUpdate(rideId, event, payload) {
  io?.to(`ride:${rideId}`).emit(event, payload);
}

export function broadcastDriverLocation(driverId, location) {
  io?.to("drivers:location").emit("driver:location", { driverId, ...location });
}
```

### 3.3 Integrate with Express
**Modify `backend/src/index.js`:**
```js
import { createServer } from "http";
import { initSocket } from "./services/socket.js";

const server = createServer(app);
initSocket(server);

server.listen(port, ...);
```

### 3.4 Real-time Events to Emit
| Event | Triggered By | Payload |
|---|---|---|
| `ride:status` | Ride status change | `{ rideId, status, driver?, timestamp }` |
| `ride:driverAssigned` | Driver accepts | `{ rideId, driver: { id, name, vehicle, location } }` |
| `ride:location` | Driver location update | `{ rideId, lat, lng, heading, speed }` |
| `ride:cancelled` | Cancellation | `{ rideId, reason, cancelledBy }` |
| `driver:nearbyRequest` | New ride matches driver | `{ rideId, pickup, drop, fare, distanceKm }` |

### 3.5 Frontend Socket Integration
**New file: `lib/socket.ts`**
```ts
import { io, Socket } from "socket.io-client";

let socket: Socket | null = null;

export function getSocket(token: string) {
  if (!socket) {
    socket = io(process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000", {
      auth: { token },
      transports: ["websocket"],
    });
  }
  return socket;
}

export function disconnectSocket() {
  socket?.disconnect();
  socket = null;
}
```

**Usage in `/book` and `/driver` pages:**
- Listen for `ride:status`, `ride:location`, `ride:driverAssigned`
- Update UI in real-time without polling

---

## 4. Payments (Razorpay Test Mode)

### 4.1 Install
```bash
cd backend
npm i razorpay
```

### 4.2 Create Payment Service
**New file: `backend/src/services/payments.js`**
```js
import Razorpay from "razorpay";

const razorpay = new Razorpay({
  key_id: process.env.RAZORPAY_KEY_ID,
  key_secret: process.env.RAZORPAY_KEY_SECRET,
});

export async function createOrder(amountPaise, rideId) {
  return razorpay.orders.create({
    amount: amountPaise,
    currency: "INR",
    receipt: `ride_${rideId}`,
    notes: { rideId },
  });
}

export async function verifyPayment(orderId, paymentId, signature) {
  const crypto = require("crypto");
  const expected = crypto
    .createHmac("sha256", process.env.RAZORPAY_KEY_SECRET)
    .update(`${orderId}|${paymentId}`)
    .digest("hex");
  return expected === signature;
}

export async function capturePayment(paymentId, amountPaise) {
  return razorpay.payments.capture(paymentId, amountPaise);
}
```

### 4.3 Payment Flow
1. Rider creates ride → backend returns `orderId` from Razorpay
2. Frontend opens Razorpay Checkout with `orderId`
3. On success, frontend calls `POST /rides/:id/pay` with `paymentId`, `signature`
4. Backend verifies, marks ride `PAID`, releases driver payout (after 15% fee)
5. **Schema additions:**
```prisma
model Payment {
  id            String   @id @default(uuid())
  rideId        String   @unique
  ride          Ride     @relation(fields: [rideId], references: [id])
  orderId       String   @unique
  paymentId     String?
  amount        Int      // paise
  platformFee   Int      // 15% in paise
  driverPayout  Int      // amount - platformFee
  status        PaymentStatus @default(PENDING)
  method        String?  // card, upi, wallet
  createdAt     DateTime @default(now())
  completedAt   DateTime?
}

enum PaymentStatus {
  PENDING
  PAID
  FAILED
  REFUNDED
}
```

### 4.4 Driver Payouts
- Add `payoutStatus` to Ride: `PENDING` | `PROCESSING` | `PAID` | `FAILED`
- Batch payouts weekly via Razorpay Route/Transfers or manual

---

## 5. Frontend Integration & Polish

### 5.1 Replace Mock Data with Real APIs
| Page | Current | Needed |
|---|---|---|
| `/book` | Mock geocode + fare | Real `/fare/estimate`, `/rides` POST |
| `/driver` | Mock request simulation | Real `/drivers/me/requests`, WebSocket for live requests |
| `/profile` | Static info | Real ride history, earnings, stats |

### 5.2 Booking Flow Enhancements
- [ ] Add address autocomplete (Photon/Nominatim)
- [ ] Show nearby available drivers on map (Leaflet)
- [ ] Show driver ETA + real-time location after accept
- [ ] Add "Share ride" link generation
- [ ] Add ride cancellation with reason

### 5.3 Driver Dashboard Enhancements
- [ ] Real-time request notifications (WebSocket)
- [ ] Navigation to pickup/drop (deep link to Google Maps)
- [ ] Earnings breakdown (today/week/month)
- [ ] Trip history with filters
- [ ] Rating display + rider feedback

### 5.4 Profile Page
- [ ] Ride history tabs (Upcoming, Past, Cancelled)
- [ ] Earnings dashboard (drivers)
- [ ] Rating display (both)
- [ ] Settings: notification preferences, payment methods

---

## 6. Infrastructure & DevOps

### 6.1 Docker
**`backend/Dockerfile`:**
```dockerfile
FROM node:20-alpine
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY . .
RUN npx prisma generate
EXPOSE 4000
CMD ["npm", "start"]
```

**`docker-compose.yml` (project root):**
```yaml
version: "3.8"
services:
  postgres:
    image: postgres:16-alpine
    environment:
      POSTGRES_DB: vroom
      POSTGRES_USER: vroom
      POSTGRES_PASSWORD: vroom
    volumes:
      - pgdata:/var/lib/postgresql/data
    ports: ["5432:5432"]

  backend:
    build: ./backend
    environment:
      DATABASE_URL: postgresql://vroom:vroom@postgres:5432/vroom
      JWT_SECRET: ${JWT_SECRET}
      RAZORPAY_KEY_ID: ${RAZORPAY_KEY_ID}
      RAZORPAY_KEY_SECRET: ${RAZORPAY_KEY_SECRET}
      FRONTEND_URL: http://localhost:3000
    ports: ["4000:4000"]
    depends_on: [postgres]

  frontend:
    build: .
    environment:
      NEXT_PUBLIC_API_URL: http://localhost:4000
    ports: ["3000:3000"]
    depends_on: [backend]

volumes:
  pgdata:
```

### 6.2 GitHub Actions CI
**`.github/workflows/ci.yml`:**
```yaml
name: CI
on: [push, pull_request]
jobs:
  backend:
    runs-on: ubuntu-latest
    services:
      postgres:
        image: postgres:16
        env: { POSTGRES_DB: vroom, POSTGRES_USER: vroom, POSTGRES_PASSWORD: vroom }
        ports: ["5432:5432"]
        options: >-
          --health-cmd "pg_isready -U vroom"
          --health-interval 10s
          --health-timeout 5s
          --health-retries 5
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version: 20, cache: npm, cache-dependency-path: backend/package-lock.json }
      - run: cd backend && npm ci && npx prisma migrate deploy && npm run lint
      - run: cd backend && npm test

  frontend:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version: 20, cache: npm }
      - run: npm ci && npm run build && npm run lint
```

### 6.3 Deployment
| Platform | Service |
|---|---|
| Database | Neon (PostgreSQL) or Supabase |
| Backend | Railway, Render, or Fly.io |
| Frontend | Vercel (already connected) |
| WebSocket | Same as backend (Railway/Render support WS) |
| Payments | Razorpay test → live keys |

---

## 7. Testing Strategy

### 7.1 Unit Tests (Backend)
**Tools:** Vitest + Supertest
```bash
cd backend && npm i -D vitest supertest @types/supertest
```

**Test files to create:**
- `tests/routes/auth.test.js` — signup, login, me, duplicate email
- `tests/routes/rides.test.js` — create, status transitions, accept, cancel
- `tests/routes/drivers.test.js` — vehicle, availability, location, requests
- `tests/services/rideStatus.test.js` — state machine validation
- `tests/utils/distance.test.js` — haversine accuracy

### 7.2 Integration Tests
- Full ride lifecycle: create → accept → arrive → start → complete → pay
- Driver matching: multiple drivers, closest wins
- Concurrency: two drivers accept same ride (only one wins)

### 7.3 Frontend Tests
**Tools:** Vitest + React Testing Library + Playwright (e2e)
- Booking flow e2e
- Driver dashboard e2e

---

## 8. Security Hardening

### 8.1 Backend
- [ ] Rate limiting: `npm i express-rate-limit`
- [ ] Helmet: `npm i helmet`
- [ ] CORS: restrict to frontend domain
- [ ] Input validation: all routes use Zod schemas (✅ mostly done)
- [ ] JWT: short expiry (15min) + refresh token rotation
- [ ] Password: bcrypt cost 12 (✅ using 10, upgrade)
- [ ] SQL injection: Prisma prevents (✅)

### 8.2 Frontend
- [ ] CSP headers via Next.js config
- [ ] Secure cookies for token storage (HttpOnly, SameSite)
- [ ] XSS prevention: no `dangerouslySetInnerHTML`

---

## 9. Database Enhancements

### 9.1 Indexes (add to `schema.prisma`)
```prisma
model Ride {
  // ... existing ...
  @@index([status, vehicleType])     // For driver matching
  @@index([createdAt])                // For history queries
  @@index([riderId, status])          // For active ride check
  @@index([driverId, status])         // For driver active ride check
}

model DriverProfile {
  // ... existing ...
  @@index([isAvailable, lat, lng])    // For nearby queries (consider PostGIS)
}
```

### 9.2 PostGIS for Geospatial (Optional Upgrade)
```prisma
// In schema.prisma:
extension "postgis";
```

Then use `ST_DWithin` for efficient radius queries instead of haversine in JS.

---

## 10. Advanced Features (Post-MVP)

### 10.1 Scheduled Rides
- `scheduledAt` on Ride
- Cron job to create ride requests at scheduled time

### 10.2 Multi-stop Rides
- `stops` JSON array on Ride
- Fare recalculation

### 10.3 Driver Incentives
- Peak hour bonuses
- Completion streak rewards

### 10.4 Rider Loyalty
- Ride credits
- Referral program

### 10.5 Admin Dashboard
- Ride monitoring
- Driver verification
- Earnings reports
- Dispute resolution

---

## 11. Day-by-Day Implementation Plan

| Day | Focus | Deliverable |
|---|---|---|
| 1 | Setup & Auth | `.env`, migrations, working signup/login |
| 2 | Ride CRUD | Create, read, status transitions, accept |
| 3 | Driver Matching | Nearby requests, location updates |
| 4 | Real-time | Socket.io integration, live ride tracking |
| 5 | Payments | Razorpay orders, verify, capture, payouts |
| 6 | History & Earnings | Ride history, driver stats, ratings |
| 7 | Frontend Polish | Replace mocks, address autocomplete, maps |
| 8 | Docker & CI | Dockerfile, compose, GitHub Actions |
| 9 | Tests | Unit + integration coverage >80% |
| 10 | Deploy | Staging + production deploy |
| 11 | Security | Rate limit, helmet, refresh tokens, CSP |
| 12 | Docs & Polish | API docs, README updates, demo video |

---

## 12. Quick Reference: Files to Create/Modify

### Backend (New)
```
backend/src/services/socket.js
backend/src/services/payments.js
backend/src/routes/history.js
backend/src/routes/earnings.js
backend/prisma/migrations/... (generated)
backend/tests/ (entire folder)
backend/.env
backend/Dockerfile
```

### Backend (Modify)
```
backend/src/index.js           // Add Socket.io server
backend/src/routes/rides.js    // Add history, active, rate, pay
backend/src/routes/drivers.js  // Add profile, stats, earnings
backend/src/middleware/auth.js // Add refresh token support
backend/prisma/schema.prisma   // Add Payment, EarningsSummary, indexes
backend/package.json           // Add socket.io, razorpay, vitest
```

### Frontend (New)
```
lib/socket.ts
components/MapView.tsx
components/RideCard.tsx
components/EarningsChart.tsx
app/ride/[id]/page.tsx         // Live ride tracking
app/payments/page.tsx          // Razorpay checkout
```

### Frontend (Modify)
```
app/book/page.tsx              // Real API calls, WebSocket
app/driver/page.tsx            // Real API calls, WebSocket
app/profile/page.tsx           // Real history, earnings
lib/api.ts                     // Add all new endpoints
```

### Config
```
docker-compose.yml
.github/workflows/ci.yml
.env.example (root and backend)
```

---

## 13. Definition of Done (MVP)

- [ ] User can signup/login as rider or driver
- [ ] Rider can book ride with fare estimate
- [ ] Driver sees nearby requests, can accept
- [ ] Real-time ride tracking (driver location → rider)
- [ ] Ride completes → payment via Razorpay test mode
- [ ] Driver sees earnings, rider sees history
- [ ] Both can rate each other
- [ ] Docker compose runs full stack locally
- [ ] CI passes on every push
- [ ] Deployed to staging (Vercel + Railway/Render)
- [ ] Basic tests cover critical paths

---

*Update this file as tasks are completed. Check off items with `[x]` when done.*