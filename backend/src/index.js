import "dotenv/config";
import express from "express";
import cors from "cors";
import authRoutes from "./routes/auth.js";
import driversRoutes from "./routes/drivers.js";
import fareRoutes from "./routes/fare.js";
import ridesRoutes from "./routes/rides.js";

const app = express();
app.use(cors());
app.use(express.json());

app.get("/health", (_, res) => res.json({ ok: true }));
app.use("/auth", authRoutes);
app.use("/drivers", driversRoutes);
app.use("/fare", fareRoutes);
app.use("/rides", ridesRoutes);

// Last resort: any error ends up here instead of crashing the server
app.use((err, req, res, next) => {
  if (err.type === "entity.parse.failed") {
    return res.status(400).json({ error: "Invalid JSON" });
  }
  console.error(err);
  res.status(500).json({ error: "Internal server error" });
});

const port = process.env.PORT || 4000;

app.listen(port, "0.0.0.0", () => {
  console.log(`API running on port ${port}`);
});