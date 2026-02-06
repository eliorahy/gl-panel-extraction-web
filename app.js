import * as THREE from "https://unpkg.com/three@0.160.0/build/three.module.js";
import { OrbitControls } from "https://unpkg.com/three@0.160.0/examples/jsm/controls/OrbitControls.js";

const EXCLUDED = [1304525, 1318311, 1318332, 1317793, 1318430]

/* ===================== API ===================== */
const API_BASE = "http://localhost:8000";
const STATUS_OPTIONS = [
  "ENGINEERING_READY",
  "FABRICATION_IN_PROGRESS",
  "FABRICATED",
  "IN_TRANSIT",
  "INSTALL_IN_PROGRESS",
  "INSTALLED",
];
const SIDEBAR_WIDTH = 340;

/* ===================== Scene ===================== */
const scene = new THREE.Scene();
scene.background = new THREE.Color(0xf0f0f0);

/* ===================== Camera ===================== */
const camera = new THREE.PerspectiveCamera(
  60,
  (window.innerWidth - SIDEBAR_WIDTH) / window.innerHeight,
  0.1,
  1000
);

/* ===================== Renderer ===================== */
const renderer = new THREE.WebGLRenderer({
  antialias: true,
  powerPreference: "high-performance",
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth - SIDEBAR_WIDTH, window.innerHeight);
document.getElementById("viewer").appendChild(renderer.domElement);

/* ===================== Controls ===================== */
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;

/* ===================== Lights ===================== */
scene.add(new THREE.AmbientLight(0xffffff, 0.7));
const dirLight = new THREE.DirectionalLight(0xffffff, 0.5);
dirLight.position.set(10, 10, 10);
scene.add(dirLight);

/* ===================== Materials ===================== */
const baseMaterial = new THREE.MeshStandardMaterial({ color: 0xffffff });
const statusMaterials = {
  ENGINEERING_READY: new THREE.MeshStandardMaterial({ color: 0x6b7280 }),
  FABRICATION_IN_PROGRESS: new THREE.MeshStandardMaterial({ color: 0xfacc15 }),
  FABRICATED: new THREE.MeshStandardMaterial({ color: 0xf59e0b }),
  IN_TRANSIT: new THREE.MeshStandardMaterial({ color: 0xf59e0b }),
  INSTALL_IN_PROGRESS: new THREE.MeshStandardMaterial({ color: 0xf59e0b }),
  INSTALLED: new THREE.MeshStandardMaterial({ color: 0x22c55e }),
};

const edgeMaterial = new THREE.LineBasicMaterial({ color: 0x000000 });
const selectedMaterialCache = new Map();
const selectedNoStatusMaterial = new THREE.MeshStandardMaterial({ color: 0x000000 });

/* ===================== Raycasting ===================== */
const raycaster = new THREE.Raycaster();
const mouse = new THREE.Vector2();

/* ===================== Panel Group ===================== */
const panelGroup = new THREE.Group();
scene.add(panelGroup);
const panelMeshes = [];
const panelById = new Map();
let currentPanels = [];
let currentFileBase = null;

/* ===================== UI ===================== */
const searchInput = document.getElementById("panel-search");
const searchStatus = document.getElementById("search-status");
const searchResults = document.getElementById("search-results");
const panelIdEl = document.getElementById("panel-id");
const panelNameEl = document.getElementById("panel-name");
const panelSourceEl = document.getElementById("panel-source");
const panelStatusEl = document.getElementById("panel-status");
const updatedByInput = document.getElementById("updated-by");
const panelUpdatedAtEl = document.getElementById("panel-updated-at");
const panelActivityEl = document.getElementById("panel-activity");
const viewerLoadingEl = document.getElementById("viewer-loading");
const viewerLoadingTextEl = document.getElementById("viewer-loading-text");
const saveBtn = document.getElementById("save-status");
const saveState = document.getElementById("save-state");

for (const status of STATUS_OPTIONS) {
  const option = document.createElement("option");
  option.value = status;
  option.textContent = status.replace(/_/g, " ");
  panelStatusEl.appendChild(option);
}

/* ===================== Geometry Cache ===================== */
const geometryCache = new Map();
function getBoxGeometry(w, d, h) {
  const key = `${w}_${d}_${h}`;
  if (!geometryCache.has(key)) {
    geometryCache.set(key, new THREE.BoxGeometry(w, d, h));
  }
  return geometryCache.get(key);
}

/* ===================== Upload ===================== */
const uploadBtn = document.getElementById("upload");
const fileInput = document.getElementById("file");

uploadBtn.onclick = async () => {
  const file = fileInput.files[0];
  if (!file) return alert("Select a .rvt file");

  setViewerLoading(true, "Uploading RVT...");
  const form = new FormData();
  form.append("file", file);

  saveState.textContent = "Uploading RVT...";

  // await fetch(`${API_BASE}/upload`, {
  //   method: "POST",
  //   body: form,
  // });

  currentFileBase = file.name.replace(/\.rvt$/i, "");
  waitForJson(currentFileBase);
};

/* ===================== Polling ===================== */
async function waitForJson(name) {
  saveState.textContent = "Processing RVT...";
  setViewerLoading(true, "Processing RVT...");

  while (true) {
    const res = await fetch(`${API_BASE}/result/${name}`);
    if (res.ok) {
      const panels = await res.json();
      loadPanels(
        panels.filter(
          (panel) => !EXCLUDED.includes(panel.id) && panel.elevation === "South"
        )
      );
      break;
    }
    await new Promise((r) => setTimeout(r, 2000));
  }
}

/* ===================== Load Panels ===================== */
function loadPanels(panels) {
  panelGroup.clear();
  panelMeshes.length = 0;
  panelById.clear();
  currentPanels = panels || [];

  setViewerLoading(false);
  for (const p of panels) {
    const geometry = getBoxGeometry(p.width, p.depth, p.height);
    const mesh = new THREE.Mesh(geometry, materialForStatus(p.status));

    const edges = new THREE.LineSegments(
      new THREE.EdgesGeometry(geometry),
      edgeMaterial
    );
    mesh.add(edges);

    mesh.position.set(
      (p.min.x + p.max.x) / 2,
      (p.min.y + p.max.y) / 2,
      (p.min.z + p.max.z) / 2
    );

    mesh.userData = p;
    panelGroup.add(mesh);
    panelMeshes.push(mesh);
    if (p.id !== undefined) panelById.set(String(p.id), mesh);
  }

  applyFileRotation();
  frameScene();
  updateSearchResults(searchInput.value.trim());
  setPanelInfo(null);
  searchStatus.textContent = `${panelMeshes.length} panels loaded`;
  requestRender();
}

function applyFileRotation() {
  // Hack: rotate RT.rvt panels 90° clockwise.
  if (currentFileBase === "RT") {
    panelGroup.rotation.set(0, 0, Math.PI / 2);
  } else {
    panelGroup.rotation.set(0, 0, 0);
  }
}

function setViewerLoading(show, text = "") {
  if (!viewerLoadingEl) return;
  if (text && viewerLoadingTextEl) viewerLoadingTextEl.textContent = text;
  viewerLoadingEl.classList.toggle("show", Boolean(show));
}

function materialForStatus(status) {
  if (!status) return baseMaterial;
  return statusMaterials[status] || baseMaterial;
}

function selectedMaterialForStatus(status) {
  if (!status) return selectedNoStatusMaterial;
  if (selectedMaterialCache.has(status)) {
    return selectedMaterialCache.get(status);
  }
  const base = materialForStatus(status);
  const color = base.color.clone().multiplyScalar(0.65);
  const selectedMat = new THREE.MeshStandardMaterial({ color });
  selectedMaterialCache.set(status, selectedMat);
  return selectedMat;
}

/* ===================== Frame Scene ===================== */
function frameScene() {
  const box = new THREE.Box3().setFromObject(panelGroup);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());

  const maxDim = Math.max(size.x, size.y, size.z);
  const fov = (camera.fov * Math.PI) / 180;
  let distance = maxDim / (2 * Math.tan(fov / 2));
  distance *= 1.4;

  camera.position.set(center.x, center.y, center.z + distance);
  camera.near = maxDim / 100;
  camera.far = maxDim * 100;
  camera.updateProjectionMatrix();

  controls.target.copy(center);
  controls.update();
}

/* ===================== Selection ===================== */
let selected = null;

window.addEventListener("click", (e) => {
  const rect = renderer.domElement.getBoundingClientRect();
  mouse.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
  mouse.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;

  raycaster.setFromCamera(mouse, camera);
  const hits = raycaster.intersectObjects(panelMeshes, false);

  if (!hits.length) return;
  selectMesh(hits[0].object);
});

function selectMesh(mesh) {
  if (selected) {
    selected.material = materialForStatus(selected.userData.status);
  }
  selected = mesh;
  selected.material = selectedMaterialForStatus(selected.userData.status);
  setPanelInfo(selected.userData);
  requestRender();
}

function setPanelInfo(panel) {
  if (!panel) {
    panelIdEl.textContent = "--";
    panelNameEl.textContent = "--";
    panelSourceEl.textContent = "--";
    panelStatusEl.value = STATUS_OPTIONS[0];
    updatedByInput.value = "";
    panelUpdatedAtEl.textContent = "--";
    panelActivityEl.innerHTML = `<div class="muted">No activity yet</div>`;
    saveBtn.disabled = true;
    saveState.textContent = "Select a panel to edit";
    return;
  }

  panelIdEl.textContent = panel.id ?? "--";
  panelNameEl.textContent = panel.name ?? "--";
  panelSourceEl.textContent = panel.source ?? "--";
  const status = STATUS_OPTIONS.includes(panel.status)
    ? panel.status
    : STATUS_OPTIONS[0];
  panelStatusEl.value = status;
  updatedByInput.value = panel.updated_by ?? "";
  panelUpdatedAtEl.textContent = formatTimestamp(panel.updated_at);
  renderActivity(panel.activity || []);
  saveBtn.disabled = false;
  saveState.textContent = "Ready to save status";
}

function formatTimestamp(value) {
  if (!value) return "--";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "--";
  return date.toLocaleString();
}

function renderActivity(activity) {
  panelActivityEl.innerHTML = "";
  if (!Array.isArray(activity) || activity.length === 0) {
    panelActivityEl.innerHTML = `<div class="muted">No activity yet</div>`;
    return;
  }

  const sorted = [...activity].sort((a, b) => {
    const aTime = new Date(a.at || 0).getTime();
    const bTime = new Date(b.at || 0).getTime();
    return bTime - aTime;
  });

  sorted.slice(0, 12).forEach((entry) => {
    const item = document.createElement("div");
    item.className = "activity-item";
    const time = formatTimestamp(entry.at);
    const by = entry.by || "Unknown";
    const status = entry.status ? entry.status.replace(/_/g, " ") : "Status updated";
    item.innerHTML = `
      <div class="activity-meta">${time} · ${by}</div>
      <div class="activity-status">${status}</div>
    `;
    panelActivityEl.appendChild(item);
  });
}

/* ===================== Search ===================== */
function updateSearchResults(query) {
  searchResults.innerHTML = "";
  if (!query) {
    searchStatus.textContent = "Type to filter panels";
    return;
  }

  const normalized = query.toLowerCase();
  const results = currentPanels.filter((panel) => {
    const idMatch = String(panel.id ?? "").toLowerCase().includes(normalized);
    const nameMatch = String(panel.name ?? "").toLowerCase().includes(normalized);
    return idMatch || nameMatch;
  });

  searchStatus.textContent = `${results.length} match${results.length === 1 ? "" : "es"}`;

  results.slice(0, 20).forEach((panel) => {
    const item = document.createElement("div");
    item.className = "result-item";
    item.innerHTML = `
      <div class="result-id">ID ${panel.id ?? "--"}</div>
      <div class="result-name">${panel.name ?? "Unnamed panel"}</div>
    `;
    item.addEventListener("click", () => {
      const mesh = panelById.get(String(panel.id));
      if (mesh) selectMesh(mesh);
    });
    searchResults.appendChild(item);
  });

  if (results.length > 20) {
    const more = document.createElement("div");
    more.className = "muted";
    more.textContent = `Showing first 20 of ${results.length} results`;
    searchResults.appendChild(more);
  }
}

searchInput.addEventListener("input", () => {
  updateSearchResults(searchInput.value.trim());
});

/* ===================== Save Status ===================== */
saveBtn.addEventListener("click", async () => {
  if (!selected || !currentFileBase) return;
  const newStatus = panelStatusEl.value;
  const panelId = selected.userData.id;
  if (panelId === undefined) return;
  const updatedBy = updatedByInput.value.trim();

  saveBtn.disabled = true;
  saveState.textContent = "Saving status...";

  try {
    const res = await fetch(`${API_BASE}/panel-status`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        fileBase: currentFileBase,
        id: panelId,
        status: newStatus,
        updatedBy,
      }),
    });

    if (!res.ok) {
      throw new Error(`Save failed (${res.status})`);
    }

    const payload = await res.json();
    selected.userData.status = newStatus;
    selected.material = selectedMaterialForStatus(newStatus);
    if (payload.updatedAt) selected.userData.updated_at = payload.updatedAt;
    if (payload.updatedBy !== undefined) selected.userData.updated_by = payload.updatedBy;
    if (payload.activity) selected.userData.activity = payload.activity;
    panelUpdatedAtEl.textContent = formatTimestamp(selected.userData.updated_at);
    renderActivity(selected.userData.activity || []);
    saveState.textContent = "Status saved";
    saveBtn.disabled = false;
  } catch (err) {
    saveState.textContent = "Save failed. Check server.";
    saveBtn.disabled = false;
  }
});

/* ===================== Resize ===================== */
window.addEventListener("resize", () => {
  const w = window.innerWidth - SIDEBAR_WIDTH;
  const h = window.innerHeight;
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.setSize(w, h);
  requestRender();
});

/* ===================== Render Loop ===================== */
let needsRender = true;
controls.addEventListener("change", requestRender);

function requestRender() {
  needsRender = true;
}

function animate() {
  requestAnimationFrame(animate);
  if (!needsRender) return;
  controls.update();
  renderer.render(scene, camera);
  needsRender = false;
}
animate();
