import * as THREE from "https://unpkg.com/three@0.160.0/build/three.module.js";
import { OrbitControls } from "https://unpkg.com/three@0.160.0/examples/jsm/controls/OrbitControls.js";
import { GLTFLoader } from "https://unpkg.com/three@0.160.0/examples/jsm/loaders/GLTFLoader.js";

const EXCLUDED = [1304525, 1318311, 1318332, 1317793, 1318430];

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

const state = {
  selected: null,
  currentPanels: [],
  currentFileBase: null,
  needsRender: true,
  allPanels: [],
};

const scene = new THREE.Scene();
scene.background = new THREE.Color(0xf0f0f0);

let viewWidth = window.innerWidth - SIDEBAR_WIDTH;
let viewHeight = window.innerHeight;

const camera = new THREE.PerspectiveCamera(
  45,
  viewWidth / viewHeight,
  0.01,
  10000
);

camera.position.set(0, 0, 10);

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(viewWidth, viewHeight);

const viewerEl = document.getElementById("viewer");
if (viewerEl) viewerEl.appendChild(renderer.domElement);

const controls = new OrbitControls(camera, renderer.domElement);

controls.enableRotate = true;
controls.enableZoom = true;
controls.enablePan = true;
controls.enableDamping = true;
controls.screenSpacePanning = true;

controls.enableDamping = true;
controls.dampingFactor = 0.08;

// Lock vertical rotation (prevents upside-down / awkward tilts)
controls.minPolarAngle = Math.PI / 6;   // 30°
controls.maxPolarAngle = Math.PI / 2;   // 90° (flat horizon)

// Optional: slow rotation for precision
controls.rotateSpeed = 0.6;
controls.zoomSpeed = 0.8;
controls.panSpeed = 0.6;

// Keep rotation around center
controls.screenSpacePanning = false;


scene.add(new THREE.AmbientLight(0xffffff, 0.7));

const dirLight = new THREE.DirectionalLight(0xffffff, 0.6);
dirLight.position.set(10, 20, 30);
scene.add(dirLight);

const raycaster = new THREE.Raycaster();
const mouse = new THREE.Vector2();

const panelGroup = new THREE.Group();
scene.add(panelGroup);

const panelMeshes = [];
const panelById = new Map();

const baseMaterial = new THREE.MeshStandardMaterial({
  color: 0xffffff,
  roughness: 0.7,
  metalness: 0.1,
});

const statusMaterials = {
  ENGINEERING_READY: new THREE.MeshStandardMaterial({ color: 0x6b7280 }),
  FABRICATION_IN_PROGRESS: new THREE.MeshStandardMaterial({ color: 0xfacc15 }),
  FABRICATED: new THREE.MeshStandardMaterial({ color: 0xf59e0b }),
  IN_TRANSIT: new THREE.MeshStandardMaterial({ color: 0xf59e0b }),
  INSTALL_IN_PROGRESS: new THREE.MeshStandardMaterial({ color: 0xf59e0b }),
  INSTALLED: new THREE.MeshStandardMaterial({ color: 0x22c55e }),
};

const edgeMaterial = new THREE.LineBasicMaterial({
  color: 0x000000,
});

const selectedMaterialCache = new Map();
const selectedNoStatusMaterial = new THREE.MeshStandardMaterial({
  color: 0x000000,
});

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
  const color = base.color.clone().multiplyScalar(0.6);

  const mat = new THREE.MeshStandardMaterial({
    color,
    roughness: base.roughness,
    metalness: base.metalness,
  });

  selectedMaterialCache.set(status, mat);
  return mat;
}

function requestRender() {
  state.needsRender = true;
}

function initResize() {
  window.addEventListener("resize", () => {
    const w = window.innerWidth - SIDEBAR_WIDTH;
    const h = window.innerHeight;

    camera.aspect = w / h;
    camera.updateProjectionMatrix();

    renderer.setSize(w, h);
    requestRender();
  });
}

function startRenderLoop() {
  controls.addEventListener("change", requestRender);

  function animate() {
    requestAnimationFrame(animate);
    if (!state.needsRender) return;
    renderer.render(scene, camera);
    state.needsRender = false;
  }

  animate();
}

const dom = {
  searchInput: document.getElementById("panel-search"),
  searchStatus: document.getElementById("search-status"),
  searchResults: document.getElementById("search-results"),
  panelIdEl: document.getElementById("panel-id"),
  panelNameEl: document.getElementById("panel-name"),
  panelSourceEl: document.getElementById("panel-source"),
  panelStatusEl: document.getElementById("panel-status"),
  updatedByInput: document.getElementById("updated-by"),
  panelUpdatedAtEl: document.getElementById("panel-updated-at"),
  panelActivityEl: document.getElementById("panel-activity"),
  viewerLoadingEl: document.getElementById("viewer-loading"),
  viewerLoadingTextEl: document.getElementById("viewer-loading-text"),
  saveBtn: document.getElementById("save-status"),
  saveState: document.getElementById("save-state"),
  uploadBtn: document.getElementById("upload"),
  fileInput: document.getElementById("file"),
};

function initStatusOptions() {
  if (!dom.panelStatusEl) return;
  for (const status of STATUS_OPTIONS) {
    const option = document.createElement("option");
    option.value = status;
    option.textContent = status.replace(/_/g, " ");
    dom.panelStatusEl.appendChild(option);
  }
}

function setViewerLoading(show, text = "") {
  if (!dom.viewerLoadingEl) return;
  if (text && dom.viewerLoadingTextEl)
    dom.viewerLoadingTextEl.textContent = text;
  dom.viewerLoadingEl.classList.toggle("show", Boolean(show));
}

function setPanelInfo(panel) {
  if (!panel) {
    dom.panelIdEl.textContent = "--";
    dom.panelNameEl.textContent = "--";
    dom.panelSourceEl.textContent = "--";
    dom.panelStatusEl.value = STATUS_OPTIONS[0];
    dom.updatedByInput.value = "";
    dom.panelUpdatedAtEl.textContent = "--";
    dom.panelActivityEl.innerHTML = `<div class="muted">No activity yet</div>`;
    dom.saveBtn.disabled = true;
    dom.saveState.textContent = "Select a panel to edit";
    return;
  }

  dom.panelIdEl.textContent = panel.id ?? "--";
  dom.panelNameEl.textContent = panel.name ?? "--";
  dom.panelSourceEl.textContent = panel.source ?? "--";
  const status = STATUS_OPTIONS.includes(panel.status)
    ? panel.status
    : STATUS_OPTIONS[0];
  dom.panelStatusEl.value = status;
  dom.updatedByInput.value = panel.updated_by ?? "";
  dom.panelUpdatedAtEl.textContent = formatTimestamp(panel.updated_at);
  renderActivity(panel.activity || []);
  dom.saveBtn.disabled = false;
  dom.saveState.textContent = "Ready to save status";
}

function formatTimestamp(value) {
  if (!value) return "--";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "--";
  return date.toLocaleString();
}

function snapView(direction) {
  const box = new THREE.Box3().setFromObject(panelGroup);
  if (box.isEmpty()) return;

  const center = box.getCenter(new THREE.Vector3());
  const size = box.getSize(new THREE.Vector3());
  const maxDim = Math.max(size.x, size.y, size.z);
  const dist = maxDim * 1.6;

  const views = {
    front:  new THREE.Vector3(0, 0, 1),
    back:   new THREE.Vector3(0, 0, -1),
    right:  new THREE.Vector3(1, 0, 0),
    left:   new THREE.Vector3(-1, 0, 0),
    top:    new THREE.Vector3(0, 1, 0),
  };

  const dir = views[direction];
  if (!dir) return;

  camera.position.copy(center.clone().add(dir.multiplyScalar(dist)));
  controls.target.copy(center);
  controls.update();
  requestRender();
}


function renderActivity(activity) {
  dom.panelActivityEl.innerHTML = "";
  if (!Array.isArray(activity) || activity.length === 0) {
    dom.panelActivityEl.innerHTML = `<div class="muted">No activity yet</div>`;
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
    const status = entry.status
      ? entry.status.replace(/_/g, " ")
      : "Status updated";
    item.innerHTML = `
      <div class="activity-meta">${time} - ${by}</div>
      <div class="activity-status">${status}</div>
    `;
    dom.panelActivityEl.appendChild(item);
  });
}

function initElevationSwitcher() {
  const select = document.getElementById("elevation-select");
  if (!select) return;

  select.addEventListener("change", (e) => {
    switchElevation(e.target.value);
  });
}

function loadGlbPanels(glbUrl, panelMeta) {
  
  panelGroup.clear();
  panelMeshes.length = 0;
  panelById.clear();

  state.currentPanels = panelMeta || [];

  setViewerLoading(true, "Loading 3D model…");

  const loader = new GLTFLoader();

  loader.load(glbUrl, (gltf) => {
    const root = gltf.scene || gltf.scenes[0];
    if (!root) return;
  
    panelGroup.clear();
    panelMeshes.length = 0;
    panelById.clear();
  
    root.traverse((obj) => {
      if (!obj.isMesh) return;
  
      // IMPORTANT: clone so we don't mutate GLTF internals
      const mesh = obj.clone(true);
  
      const match = mesh.name.match(/^panel_(.+)$/);
      if (!match) return;
  
      const panelId = match[1];
      const panel = panelMeta.find(p => String(p.id) === panelId);
  
      mesh.userData = panel ?? { id: panelId };
      mesh.material = materialForStatus(mesh.userData.status);
  
      const edges = new THREE.LineSegments(
        new THREE.EdgesGeometry(mesh.geometry),
        edgeMaterial
      );
      mesh.add(edges);
  
      panelGroup.add(mesh);
      panelMeshes.push(mesh);
      panelById.set(String(panelId), mesh);
    });
  
    frameScene();          // ✅ now works
    setViewerLoading(false);
    requestRender();
  });
  
  
  
}


function frameScene() {
  const box = new THREE.Box3().setFromObject(panelGroup);
  if (box.isEmpty()) return;

  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());

  const maxDim = Math.max(size.x, size.y, size.z);
  const distance = maxDim * 1.6;

  camera.position.set(
    center.x + distance,
    center.y + distance * 0.6,
    center.z + distance
  );
  

  camera.near = 0.01;
  camera.far = distance * 5;
  camera.updateProjectionMatrix();

  controls.target.copy(center);
  controls.update();
}

function initSearch() {
  if (!dom.searchInput) return;

  dom.searchInput.addEventListener("input", () => {
    updateSearchResults(dom.searchInput.value.trim());
  });
}

function updateSearchResults(query) {
  dom.searchResults.innerHTML = "";

  if (!query) {
    dom.searchStatus.textContent = "Type to filter panels";
    return;
  }

  const normalized = query.toLowerCase();

  const results = state.currentPanels.filter((panel) => {
    const idMatch = String(panel.id ?? "")
      .toLowerCase()
      .includes(normalized);
    const nameMatch = String(panel.name ?? "")
      .toLowerCase()
      .includes(normalized);
    return idMatch || nameMatch;
  });

  dom.searchStatus.textContent = `${results.length} match${
    results.length === 1 ? "" : "es"
  }`;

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
    dom.searchResults.appendChild(item);
  });
}

function initSelection() {
  window.addEventListener("click", handleClick);
}

function handleClick(e) {
  const rect = renderer.domElement.getBoundingClientRect();
  mouse.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
  mouse.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;

  raycaster.setFromCamera(mouse, camera);
  const hits = raycaster.intersectObjects(panelMeshes, false);

  if (!hits.length) return;
  selectMesh(hits[0].object);
}

function selectMesh(mesh) {
  if (state.selected) {
    state.selected.material =
      materialForStatus(state.selected.userData.status);
  }

  state.selected = mesh;
  mesh.material =
    selectedMaterialForStatus(mesh.userData.status);

  setPanelInfo(mesh.userData);
  requestRender();
}

function switchElevation(elevationName) {
  // state.currentElevation = elevationName;

  // const panelsForElevation = state.allPanels.filter(
  //   (p) => p.elevation === elevationName
  // );

  // loadGlbPanels('./panels.glb', panelsForElevation);
}

function initUpload() {
  if (!dom.uploadBtn) return;
  dom.uploadBtn.addEventListener("click", handleUpload);
}

async function handleUpload() {
  const file = dom.fileInput.files[0];
  if (!file) return alert("Select a .rvt file");

  setViewerLoading(true, "Uploading RVT...");
  const form = new FormData();
  form.append("file", file);

  dom.saveState.textContent = "Uploading RVT...";

  // await fetch(`${API_BASE}/upload`, {
  //   method: "POST",
  //   body: form,
  // });

  state.currentFileBase = file.name.replace(/\.rvt$/i, "");
  waitForJson(state.currentFileBase);
}

async function waitForJson(name) {
  dom.saveState.textContent = "Processing RVT...";
  setViewerLoading(true, "Processing RVT...");

  while (true) {
    const res = await fetch(`${API_BASE}/result/${name}`);
    if (res.ok) {
      const panels = await res.json();

      const filteredPanels = panels.filter(
        (panel) => !EXCLUDED.includes(panel.id)
      );
      state.allPanels = filteredPanels;
      loadGlbPanels(
        `${API_BASE}/models/${name}.glb`,
        filteredPanels
      );
      
      break;
    }
    await new Promise((r) => setTimeout(r, 2000));
  }
}

function initSave() {
  if (!dom.saveBtn) return;
  dom.saveBtn.addEventListener("click", handleSave);
}

async function handleSave() {
  if (!state.selected || !state.currentFileBase) return;
  const newStatus = dom.panelStatusEl.value;
  const panelId = state.selected.userData.id;
  if (panelId === undefined) return;
  const updatedBy = dom.updatedByInput.value.trim();

  dom.saveBtn.disabled = true;
  dom.saveState.textContent = "Saving status...";

  try {
    const res = await fetch(`${API_BASE}/panel-status`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        fileBase: state.currentFileBase,
        id: panelId,
        status: newStatus,
        updatedBy,
      }),
    });

    if (!res.ok) {
      throw new Error(`Save failed (${res.status})`);
    }

    const payload = await res.json();
    state.selected.userData.status = newStatus;
    state.selected.material = selectedMaterialForStatus(newStatus);
    if (payload.updatedAt) state.selected.userData.updated_at = payload.updatedAt;
    if (payload.updatedBy !== undefined) state.selected.userData.updated_by = payload.updatedBy;
    if (payload.activity) state.selected.userData.activity = payload.activity;
    dom.panelUpdatedAtEl.textContent = formatTimestamp(state.selected.userData.updated_at);
    renderActivity(state.selected.userData.activity || []);
    dom.saveState.textContent = "Status saved";
    dom.saveBtn.disabled = false;
    requestRender();
  } catch (err) {
    dom.saveState.textContent = "Save failed. Check server.";
    dom.saveBtn.disabled = false;
  }
}

function initApp() {
  initStatusOptions();
  initUpload();
  initSearch();
  initSelection();
  initSave();
  initResize();
  startRenderLoop();
  initElevationSwitcher();
}

window.addEventListener("keydown", (e) => {
  if (e.key === "1") snapView("front");
  if (e.key === "2") snapView("right");
  if (e.key === "3") snapView("back");
  if (e.key === "4") snapView("left");
  if (e.key === "5") snapView("top");
});


initApp();
