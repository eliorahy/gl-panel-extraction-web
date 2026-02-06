import express from "express";
import multer from "multer";
import fs from "fs";
import path from "path";
import cors from "cors";

const app = express();
app.use(cors());
app.use(express.json());

const INBOX = "C:/revit-worker/inbox";
// const OUTBOX = "C:/revit-worker/outbox";
const OUTBOX = "C:/opt/panel-viewer/outbox";

// Ensure folders exist
fs.mkdirSync(INBOX, { recursive: true });
fs.mkdirSync(OUTBOX, { recursive: true });

/* -------- Upload RVT -------- */
const storage = multer.diskStorage({
  destination: (_, __, cb) => cb(null, INBOX),
  filename: (_, file, cb) => cb(null, file.originalname),
});
const upload = multer({ storage });

app.post("/upload", upload.single("file"), (req, res) => {
  res.json({ ok: true, file: req.file.originalname });
});

/* -------- Check JSON -------- */
app.get("/result/:name", (req, res) => {
  const jsonPath = path.join(OUTBOX, `${req.params.name}.json`);
  if (!fs.existsSync(jsonPath)) {
    return res.status(404).json({ ready: false });
  }
  res.sendFile(jsonPath);
});

/* -------- Update Panel Status -------- */
const STATUS_OPTIONS = new Set([
  "ENGINEERING_READY",
  "FABRICATION_IN_PROGRESS",
  "FABRICATED",
  "IN_TRANSIT",
  "INSTALL_IN_PROGRESS",
  "INSTALLED",
]);

app.post("/panel-status", (req, res) => {
  const { fileBase, id, status, updatedBy } = req.body || {};
  if (!fileBase || id === undefined || !STATUS_OPTIONS.has(status)) {
    return res.status(400).json({ ok: false, error: "Invalid payload" });
  }

  const jsonPath = path.join(OUTBOX, `${fileBase}.json`);
  if (!fs.existsSync(jsonPath)) {
    return res.status(404).json({ ok: false, error: "File not found" });
  }

  try {
    const data = JSON.parse(fs.readFileSync(jsonPath, "utf8"));
    const index = data.findIndex((panel) => panel.id === id);
    if (index === -1) {
      return res.status(404).json({ ok: false, error: "Panel not found" });
    }

    const now = new Date().toISOString();
    const actor = String(updatedBy || "").trim();
    data[index].status = status;
    data[index].updated_at = now;
    data[index].updated_by = actor || data[index].updated_by || "";
    const activity = Array.isArray(data[index].activity)
      ? data[index].activity
      : [];
    activity.push({
      at: now,
      by: actor || "Unknown",
      status,
    });
    data[index].activity = activity;
    fs.writeFileSync(jsonPath, JSON.stringify(data, null, 2), "utf8");
    return res.json({
      ok: true,
      updatedAt: now,
      updatedBy: actor,
      activity,
    });
  } catch (err) {
    return res.status(500).json({ ok: false, error: "Failed to update file" });
  }
});

app.listen(8000, () => {
  console.log("API running on http://localhost:8000");
});
