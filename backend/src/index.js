import "dotenv/config";
import express from "express";
import { createServer } from "http";
import { initSocket } from "./services/socket.js";
import cors from "cors";
import helmet from "helmet";
import { rateLimit } from "express-rate-limit";
import authRoutes from "./routes/auth.js";
import driversRoutes from "./routes/drivers.js";
import fareRoutes from "./routes/fare.js";
import ridesRoutes from "./routes/rides.js";
import paymentsRoutes from "./routes/payments.js";
import usersRoutes from "./routes/users.js";
import postedRidesRoutes from "./routes/postedRides.js";
import rideRequestsRoutes from "./routes/rideRequests.js";
import bookingsRoutes from "./routes/bookings.js";
import notificationsRoutes from "./routes/notifications.js";
import chatRoutes from "./routes/chat.js";
import { razorpayWebhook } from "./routes/webhooks.js";

const app = express();
app.use(helmet());
app.use(cors({ origin: process.env.FRONTEND_URL || "http://localhost:3000" }));
// The webhook needs the raw body to check its signature, so it comes before express.json()
app.post("/webhooks/razorpay", express.raw({ type: "application/json" }), razorpayWebhook);
app.use(express.json());

// Slow down brute-force attempts on login/signup
app.use(
  "/auth",
  rateLimit({ windowMs: 15 * 60 * 1000, limit: 50, standardHeaders: "draft-7", legacyHeaders: false })
);

app.get("/health", (_, res) => res.json({ ok: true }));
app.use("/auth", authRoutes);
app.use("/drivers", driversRoutes);
app.use("/fare", fareRoutes);
app.use("/rides", ridesRoutes);
app.use("/rides", paymentsRoutes);
app.use("/users", usersRoutes);
app.use("/posted-rides", postedRidesRoutes);
app.use("/ride-requests", rideRequestsRoutes);
app.use("/bookings", bookingsRoutes);
app.use("/notifications", notificationsRoutes);
app.use("/chat", chatRoutes);

// Last resort: any error ends up here instead of crashing the server
app.use((err, req, res, next) => {
  if (err.type === "entity.parse.failed") {
    return res.status(400).json({ error: "Invalid JSON" });
  }
  console.error(err);
  res.status(500).json({ error: "Internal server error" });
});

const port = process.env.PORT || 4000;

const server = createServer(app);
initSocket(server);

server.listen(port, "0.0.0.0", () => {
  console.log(`API running on port ${port}`);
});