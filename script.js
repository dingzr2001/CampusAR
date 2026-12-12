const journeys = {
  rider: [
    {
      view: "MAP DEMO",
      icon: "↑",
      title: "Continue straight",
      art: "map",
    },
    {
      view: "AR DEMO · NO LIVE DATA",
      icon: "●",
      title: "Red light ahead",
      art: "riderWait",
    },
    {
      view: "AR DEMO · NO LIVE DATA",
      icon: "↑",
      title: "Continue straight",
      art: "riderGo",
    },
    {
      view: "AR DEMO · NO LIVE DATA",
      icon: "↑",
      title: "Intersection crossed",
      art: "riderGo",
    },
  ],
  driver: [
    {
      view: "AR DEMO · NO LIVE DATA",
      icon: "↱",
      title: "Use right-turn lane",
      art: "driverLane",
    },
    {
      view: "AR DEMO · NO LIVE DATA",
      icon: "●",
      title: "Red light ahead",
      art: "driverRed",
    },
    {
      view: "AR DEMO · NO LIVE DATA",
      icon: "↱",
      title: "Make right turn",
      art: "driverGo",
    },
    {
      view: "AR DEMO · NO LIVE DATA",
      icon: "↱",
      title: "Intersection crossed",
      art: "driverGo",
    },
  ],
};

function createJourneyState(persona) {
  return {
    persona,
    step: 0,
    distance: persona === "driver" ? 40 : 30,
    stopped: true,
    lowAccuracy: false,
    arEnabled: false,
    lane: null,
    yielded: false,
    redCrossed: false,
    conflictCrossed: false,
    wrongLaneCrossed: false,
    errors: 0,
    feedback: null,
    sheetExpanded: false,
    sheetAutoOpened: false,
    reportOpen: false,
    reportSelected: null,
    reportDraft: "",
    reportConfirming: false,
    reportSubmitted: false,
    reportPrevious: null,
    reportUndoNotice: false,
    legendOpen: false,
  };
}
const initialPersona = new URLSearchParams(location.search).get("journey") === "driver" ? "driver" : "rider";
const state = createJourneyState(initialPersona);
let feedbackTimeout = null;
const $ = (id) => document.getElementById(id);
const setText = (id, value) => {
  $(id).textContent = value;
};
const STOP_WARNING_METERS = { rider: 10, driver: 10 };
const NEAR_JUNCTION_METERS = 20;
const REPORT_STORAGE_KEY = "campus-ar-conflict-reports-v1";
// Each named junction area has a map footprint and one world rectangle. Both AR
// cameras project that same world rectangle, so reports remain at the same place.
const reportRegions = [
  { id: "approach", label: "Near crosswalk", map: [155, 310, 70, 36], world: [-1, 1.5, 5.5, 3.5] },
  { id: "crossing", label: "Bike crossing", map: [130, 175, 120, 125], world: [-3.2, 4, 4.2, 16] },
  { id: "exit", label: "Exit crosswalk", map: [274, 158, 43, 145], world: [11.4, 12, 18.5, 21.8] },
];
function loadReports() {
  try {
    const value = JSON.parse(localStorage.getItem(REPORT_STORAGE_KEY) || "{}");
    return value && typeof value === "object" ? value : {};
  } catch (_) {
    return {};
  }
}
let reports = loadReports();
const hasReport = (id) => Boolean(reports[id]?.description);
const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
function mapRegion(region, report = false) {
  const [x, y, width, height] = region.map;
  const selected = state.reportSelected === region.id;
  if (!report && !hasReport(region.id)) return "";
  const attrs = report ? `class="report-map-region ${selected ? "selected" : ""} ${hasReport(region.id) ? "submitted" : ""}" data-report-region="${region.id}" role="button" tabindex="0" aria-label="${region.label}${hasReport(region.id) ? ", previously reported" : ""}"` : 'class="reported-map-region"';
  return `<g ${attrs}><rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${width.toFixed(1)}" height="${height.toFixed(1)}" rx="6"/><text x="${(x + width / 2).toFixed(1)}" y="${(y + height / 2 + 4).toFixed(1)}" text-anchor="middle">${region.label}</text>${report ? `<rect class="report-hit" x="${x - 10}" y="${y - 10}" width="${width + 20}" height="${height + 20}"/>` : ""}</g>`;
}
const reportedArRegions = (draw) =>
  reportRegions
    .filter((region) => hasReport(region.id))
    .map((region) => draw(...region.world, "#ffcf43", 'class="reported-ar-region" stroke="#ffe78e" stroke-width="2" opacity=".42"'))
    .join("");
function reportedNotice() {
  if (state.distance > (state.persona === "driver" ? -10 : -4) || state.distance < -25 || nearStopLine() || state.step === 2) return "";
  const relevant = reportRegions.find((region) => {
    if (!hasReport(region.id)) return false;
    if (state.persona === "rider" && state.step === 0) return true;
    const [x1, z1, x2, z2] = region.world;
    const centerX = (x1 + x2) / 2, centerZ = (z1 + z2) / 2;
    if (state.persona === "driver") {
      const local = driverLocal(centerX, centerZ);
      if (local.depth < 0) return false;
      const [x, y] = driverPoint(local);
      return x >= 0 && x <= 520 && y >= 80 && y <= 350;
    }
    const [x, y] = riderProject(centerX, centerZ);
    return x >= 0 && x <= 360 && y >= 80 && y <= 430;
  });
  return relevant ? `<span class="reported-notice">Reported conflict area<small>Steady yellow zone · ${escapeHtml(relevant.label)}</small></span>` : "";
}
const nearStopLine = () =>
  state.step === 1 || (state.step === 0 && state.distance <= STOP_WARNING_METERS[state.persona]);
const CONFLICT_DISTANCE = {
  rider: { warning: -4, end: -21, crossed: -10 },
  driver: { warning: -12, end: -30, crossed: -20 },
};
const nearConflict = () => state.step === 2;
const approachLaneFocus = () => state.distance <= 30 && state.distance >= 0;
function riskMessage() {
  if (nearStopLine())
    return state.distance < 0
      ? "Red light: you have crossed the stop line. Check traffic and the signal now."
      : `Red light · ${state.distance} m to the stop line. Slow down and check the signal.`;
  if (nearConflict())
    return state.persona === "driver"
      ? "Possible crossing conflict. Slow and yield if needed."
      : "Possible turning-vehicle conflict. Slow and yield if needed.";
  return "";
}

const defs = `<defs><pattern id="grass" width="24" height="24" patternUnits="userSpaceOnUse"><rect width="24" height="24" fill="#e7ebf0"/></pattern><filter id="shadow"><feDropShadow dx="0" dy="4" stdDeviation="5" flood-color="#101318" flood-opacity=".23"/></filter></defs>`;
const bike = (x, y, scale = 1) =>
  `<g transform="translate(${x} ${y}) scale(${scale})" fill="none" stroke="#151a23" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><circle cx="-18" cy="8" r="10" fill="#f7f9fc"/><circle cx="18" cy="8" r="10" fill="#f7f9fc"/><path d="M-18 8L-5-11L7 8H-18M7 8L18 8L7-9H-3M-5-11H-12M7-9H15"/></g>`;
function mapArt(report = false) {
  const markerY = 396 - (30 - state.distance) * 1.5;
  const laneFocus = approachLaneFocus();
  const crossingTop = Array.from(
    { length: 6 },
    (_, i) =>
      `<rect x="${94 + i * 30}" y="122" width="17" height="20" rx="1"/>`,
  ).join("");
  const crossingNear = Array.from(
    { length: 6 },
    (_, i) =>
      `<rect x="${94 + i * 30}" y="318" width="17" height="20" rx="1"/>`,
  ).join("");
  const crossingLeft = Array.from(
    { length: 5 },
    (_, i) =>
      `<rect x="64" y="${154 + i * 30}" width="20" height="17" rx="1"/>`,
  ).join("");
  const crossingRight = Array.from(
    { length: 5 },
    (_, i) =>
      `<rect x="276" y="${154 + i * 30}" width="20" height="17" rx="1"/>`,
  ).join("");
  return `<svg viewBox="-25 -10 410 500" preserveAspectRatio="xMidYMid meet" aria-label="Top down junction map showing the bike lane on the near right, crossing diagonally to the far left">${defs}
    <rect x="-25" y="-10" width="410" height="500" fill="url(#grass)"/>
    <path d="M-25 150H385V310H-25Z M90 -10H270V490H90Z" fill="#717b88"/>
    <path d="M-25 146H385M-25 314H385M86 -10V490M274 -10V490" stroke="#f8fafc" stroke-width="5"/>
    <path d="M199.5 -10V122M205.5 -10V122M154.5 338V490M160.5 338V490M-25 227H64M-25 233H64M296 227H385M296 233H385" stroke="#f4d77a" stroke-width="2.5" opacity=".95"/>
    <path d="M168.75 -10V70M236.25 -10V122M123.75 338V490M191.25 400V490M-25 190H64M-25 270H10M350 190H385M296 270H385" stroke="#e6ebf1" stroke-width="2" stroke-dasharray="11 12" opacity=".8"/>
    <path d="M168.75 70V122M191.25 338V400M10 270H64M296 190H350" stroke="#f8fafc" stroke-width="2.5"/>
    <g fill="#f7f9fc">${crossingTop}${crossingNear}${crossingLeft}${crossingRight}</g>
    <path d="M225 490V310H270V490Z M90 150V-10H135V150Z" fill="#438beb45"/>
    <path d="M225 490V310M270 490V310M90 150V-10M135 150V-10" stroke="#3d86e9" stroke-width="${laneFocus ? 5 : 3}" opacity=".95"/>
    <path d="M247.5 490V310M112.5 150V-10" stroke="#bedaff" stroke-width="2" stroke-dasharray="9 8"/>
    ${laneFocus ? '<path d="M225 490V310M270 490V310M90 150V-10M135 150V-10" stroke="#a6ddff" stroke-width="2" opacity=".95"/>' : ""}
    <path d="M225 310L90 150M270 310L135 150" fill="none" stroke="#6aa7f1" stroke-width="3" stroke-dasharray="10 8"/>
    <path d="M258.75 478V310M258.75 310L123.75 150M123.75 150V58" fill="none" stroke="#397fe6" stroke-width="11" stroke-linecap="round" stroke-dasharray="15 11"/>
    <path d="M123.75 50l-14 22h28z" fill="#397fe6" stroke="#1c3f72" stroke-width="2"/>
    <path d="M90 112H112.5M135 112H202.5M157.5 350H225M247.5 350H270M54 234V310M306 150V226" fill="none" stroke="#fff" stroke-width="5"/>
    ${reportRegions.map((region) => mapRegion(region, report)).join("")}
    ${report && state.persona === "driver" ? '<path d="M180 460V350Q180 230 300 230H355" fill="none" stroke="#65b9ff" stroke-width="10" stroke-dasharray="17 11" opacity=".9"/>' : ""}
    ${nearStopLine() ? '<path d="M247.5 350H270" stroke="#f44560" stroke-width="8" filter="url(#shadow)"/><path d="M247.5 350H270" stroke="#fff" stroke-width="3"/>' : ""}
    ${report ? "" : `<circle cx="258.75" cy="${markerY}" r="24" fill="#ffffff" filter="url(#shadow)"/><circle cx="258.75" cy="${markerY}" r="15" fill="#397fe6"/>${bike(258.75, markerY - 3, 0.44)}`}
    </svg>`;
}

// Project a lane-level world into the rider's camera. World z=0 is the near stop
// line; the crossing ends at z=22. The camera follows the bike route across it.
function riderCamera() {
  const travelled = -state.distance;
  const t = Math.max(0, Math.min(1, travelled / 22));
  const eased = t * t * (3 - 2 * t);
  return { z: travelled - 5, x: 4.8125 - 8.25 * eased };
}
function riderProject(x, z) {
  const camera = riderCamera(),
    depth = Math.max(0, z - camera.z);
  return [180 + ((x - camera.x) * 175) / (depth + 4), 72 + 1250 / (depth + 4)];
}
function riderSceneArt(green = false) {
  const camera = riderCamera(),
    near = camera.z,
    far = camera.z + 100;
  const laneWidth = approachLaneFocus() ? 0.28 : 0.13;
  const point = (x, z) =>
    riderProject(x, z)
      .map((v) => v.toFixed(1))
      .join(",");
  const quad = (left, right, start, end, fill, extra = "") => {
    const a = Math.max(start, near),
      b = Math.min(end, far);
    return b <= a
      ? ""
      : `<polygon points="${point(left, a)} ${point(right, a)} ${point(right, b)} ${point(left, b)}" fill="${fill}" ${extra}/>`;
  };
  const band = (left, right, z, fill, extra = "") =>
    quad(left, right, z, z + 0.22, fill, extra);
  const stripe = (x, start, end, width, fill) =>
    quad(x - width / 2, x + width / 2, start, end, fill);
  let markings = "";
  for (let z = Math.floor(near / 8) * 8; z < far; z += 8) {
    if (z < -15) for (const x of [-3.4375, 0.6875]) markings += stripe(x, z, z + 3, 0.11, "#ecf6ff");
    if (z > 37) markings += stripe(-0.6875, z, z + 3, 0.11, "#ecf6ff");
    if (z > 22) markings += stripe(3.4375, z, z + 3, 0.11, "#ecf6ff");
  }
  markings += stripe(0.6875, -15, 0, 0.16, "#f8fafc");
  markings += stripe(-0.6875, 22, 37, 0.16, "#f8fafc");
  for (const x of [-1.47, -1.28]) markings += stripe(x, -100, 0, 0.08, "#f4d77a");
  for (const x of [1.28, 1.47]) markings += stripe(x, 22, 120, 0.08, "#f4d77a");
  for (const z of [10.82, 11.18]) {
    markings += band(-100, -5.5, z, "#f4d77a");
    markings += band(5.5, 100, z, "#f4d77a");
  }
  for (let x = -100; x < 100; x += 8) {
    if (x < -20) markings += band(x, Math.min(x + 3, -20), 16.5, "#eef3f8");
    if (x > 20) markings += band(x, x + 3, 5.5, "#eef3f8");
    if (x < -5.5) markings += band(x, Math.min(x + 3, -5.5), 5.5, "#eef3f8");
    if (x > 5.5) markings += band(x, x + 3, 16.5, "#eef3f8");
  }
  markings += band(-20, -5.5, 16.5, "#f8fafc");
  markings += band(5.5, 20, 5.5, "#f8fafc");
  let crosswalk = "";
  for (let x = -7; x < 8; x += 1.7) {
    crosswalk += quad(x, x + 1.05, 1.5, 2.4, "#f9fbff");
    crosswalk += quad(x, x + 1.05, 22.8, 23.8, "#f9fbff");
  }
  const routeX = (z) => (z <= 0 ? 4.8125 : z >= 22 ? -3.4375 : 4.8125 - 8.25 * (z / 22));
  const routeStart = Math.max(near, -40);
  const routePoints = [];
  for (let z = routeStart; z <= Math.min(far, 90); z += 1.5)
    routePoints.push(point(routeX(z), z));
  let crossingFill = "";
  const crossingLeft = [],
    crossingRight = [];
  for (let z = Math.max(near, 0); z <= 22; z += 2) {
    const next = Math.min(22, z + 2);
    crossingFill += `<polygon points="${point(routeX(z) - 1.05, z)} ${point(routeX(z) + 1.05, z)} ${point(routeX(next) + 1.05, next)} ${point(routeX(next) - 1.05, next)}" fill="#4b9ff0" opacity=".22"/>`;
    crossingLeft.push(point(routeX(z) - 1.05, z));
    crossingRight.push(point(routeX(z) + 1.05, z));
    if (next === 22) {
      crossingLeft.push(point(routeX(22) - 1.05, 22));
      crossingRight.push(point(routeX(22) + 1.05, 22));
    }
  }
  const crossingEdges = `<polyline points="${crossingLeft.join(" ")}" fill="none" stroke="#75c8ff" stroke-width="3.5"/><polyline points="${crossingRight.join(" ")}" fill="none" stroke="#75c8ff" stroke-width="3.5"/>`;
  const route = `<polyline points="${routePoints.join(" ")}" fill="none" stroke="#338bf7" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" stroke-dasharray="8 6" opacity=".95"/>`;
  const stop =
    near < 0.8
      ? `${band(-1.375, 2.75, 0, "#fff")}${quad(4.125, 5.65, -0.25, 0.9, nearStopLine() ? "#ff3854" : "#3d9bff", 'opacity=".75" filter="url(#lane-glow)"')}${quad(4.125, 5.55, -0.12, 0.52, nearStopLine() ? "#ff5872" : "#6ebaff", 'opacity=".9"')}${quad(4.125, 5.5, 0, 0.4, "#fff", `stroke="${nearStopLine() ? "#e92746" : "#1687ed"}" stroke-width="${nearStopLine() ? 2.6 : 1.6}"`)}`
      : "";
  const oppositeStop = near < 25 ? `${band(-5.5, -4.125, 25, "#fff")}${band(-2.75, 1.375, 25, "#fff")}` : "";
  const conflict =
    green
      ? quad(
          -3.2,
          4.2,
          4,
          16,
          "url(#hatch)",
          'data-conflict="true" stroke="#e44357" stroke-width="2.5"',
        )
      : "";
  const signalLight = green ? "#59ad69" : "#eb3c53";
  const signalHud = `<g filter="url(#shadow)"><rect x="303" y="78" width="7" height="79" rx="3" fill="#65707d"/><rect x="289" y="82" width="34" height="62" rx="9" fill="#171c25" stroke="#fff" stroke-width="3"/>${nearStopLine() && !green ? '<circle cx="306" cy="98" r="14" fill="#f43e59" opacity=".42"/>' : ""}<circle cx="306" cy="98" r="${nearStopLine() && !green ? 9 : 7}" fill="${green ? "#4b5563" : signalLight}"/><circle cx="306" cy="117" r="7" fill="${green ? signalLight : "#4b5563"}"/></g>${!green ? `<g class="signal-countdown" role="img" aria-label="Red signal, 20 seconds"><rect x="284" y="159" width="44" height="29" rx="10" fill="#fff" stroke="#d5deeb" stroke-width="2"/><text x="306" y="180" text-anchor="middle" font-size="18" font-weight="800" fill="#1c2634">20</text></g>` : ""}`;
  return `<svg viewBox="0 0 360 430" preserveAspectRatio="xMidYMid slice" role="img" aria-label="Bike-lane camera moving across the highlighted junction markings"><defs><pattern id="hatch" width="9" height="9" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="9" height="9" fill="#ffe1e6" opacity=".55"/><path d="M0 0V9" stroke="#e44357" stroke-width="3" opacity=".8"/></pattern><filter id="lane-glow" x="-60%" y="-100%" width="220%" height="300%"><feGaussianBlur stdDeviation="5"/></filter><filter id="shadow"><feDropShadow dx="0" dy="3" stdDeviation="3" flood-color="#111318" flood-opacity=".3"/></filter></defs>
    <rect width="360" height="430" fill="#dce3eb"/>
    ${quad(-7.4, 7.4, near, far, "#c8d0da")}
    ${quad(-5.5, 5.5, -100, 0, "#626f7e")}
    ${quad(-100, 100, 0, 22, "#737f8d")}
    ${quad(-5.5, 5.5, 22, 120, "#626f7e")}
    ${quad(2.75, 5.5, -100, 0, "#3f617e")}
    ${quad(-5.5, -2.75, 22, 120, "#3f617e")}
    ${markings}${crosswalk}
    ${stripe(2.75, -100, 0, laneWidth, "#9bdbff")}${stripe(4.125, -100, 0, 0.1, "#bedaff")}${stripe(5.5, -100, 0, laneWidth, "#9bdbff")}
    ${stripe(-5.5, 22, 120, 0.13, "#77c6ff")}${stripe(-4.125, 22, 120, 0.1, "#bedaff")}${stripe(-2.75, 22, 120, 0.13, "#77c6ff")}
    ${crossingFill}${crossingEdges}${route}${reportedArRegions((x1, z1, x2, z2, ...style) => quad(x1, x2, z1, z2, ...style))}${conflict}${oppositeStop}${stop}${signalHud}
    <path d="M180 391l-11 18h22z" fill="#2783f2" stroke="#fff" stroke-width="2" filter="url(#shadow)"/>
  </svg>`;
}
const DRIVER_TURN_RADIUS = 16.5;
const DRIVER_TURN_LENGTH = (Math.PI * DRIVER_TURN_RADIUS) / 2;
function driverPath(progress) {
  if (progress <= 0) return { x: 2.8125, z: progress, heading: 0 };
  if (progress < DRIVER_TURN_LENGTH) {
    const heading = progress / DRIVER_TURN_RADIUS;
    return {
      x: 19.3125 - 16.5 * Math.cos(heading),
      z: 16.5 * Math.sin(heading),
      heading,
    };
  }
  return {
    x: 19.3125 + progress - DRIVER_TURN_LENGTH,
    z: 16.5,
    heading: Math.PI / 2,
  };
}
function driverCamera() {
  const progress = -state.distance;
  const position = driverPath(progress - 5);
  return { ...position, heading: driverPath(progress).heading };
}
function driverLocal(x, z, camera = driverCamera()) {
  const dx = x - camera.x,
    dz = z - camera.z;
  return {
    side: dx * Math.cos(camera.heading) - dz * Math.sin(camera.heading),
    depth: dx * Math.sin(camera.heading) + dz * Math.cos(camera.heading),
  };
}
function driverPoint(local) {
  const depth = Math.max(0.01, local.depth);
  return [260 + (local.side * 175) / (depth + 4), 52 + 1000 / (depth + 4)];
}
function driverPolygon(world, fill, extra = "", camera = driverCamera()) {
  let points = world.map(([x, z]) => driverLocal(x, z, camera));
  const clipped = [];
  for (let i = 0; i < points.length; i++) {
    const a = points[i],
      b = points[(i + 1) % points.length],
      aIn = a.depth >= 0,
      bIn = b.depth >= 0;
    if (aIn) clipped.push(a);
    if (aIn !== bIn) {
      const t = (0 - a.depth) / (b.depth - a.depth);
      clipped.push({ side: a.side + (b.side - a.side) * t, depth: 0 });
    }
  }
  if (clipped.length < 3) return "";
  return `<polygon points="${clipped
    .map((p) =>
      driverPoint(p)
        .map((v) => v.toFixed(1))
        .join(","),
    )
    .join(" ")}" fill="${fill}" ${extra}/>`;
}
function driverSceneArt() {
  const camera = driverCamera(),
    green = state.step === 2;
  const laneWidth = approachLaneFocus() ? 0.28 : 0.15;
  const rect = (x1, z1, x2, z2, fill, extra = "") =>
    driverPolygon(
      [
        [x1, z1],
        [x2, z1],
        [x2, z2],
        [x1, z2],
      ],
      fill,
      extra,
      camera,
    );
  const routePoint = (progress, offset = 0) => {
    const p = driverPath(progress);
    return [
      p.x + Math.cos(p.heading) * offset,
      p.z - Math.sin(p.heading) * offset,
    ];
  };
  const begin = -state.distance - 2;
  const routeA = [],
    routeB = [],
    routeMiddle = [];
  let ribbon = "";
  for (let progress = begin; progress < 110; progress += 1.5) {
    const next = Math.min(110, progress + 1.5);
    const corners = [
      routePoint(progress, -1.65),
      routePoint(progress, 1.65),
      routePoint(next, 1.65),
      routePoint(next, -1.65),
    ];
    ribbon += driverPolygon(corners, "#3b95f1", 'opacity=".26"', camera);
    for (const [offset, list] of [
      [-1.65, routeA],
      [1.65, routeB],
      [0, routeMiddle],
    ]) {
      const [x, z] = routePoint(progress, offset),
        local = driverLocal(x, z, camera);
      if (local.depth >= 0)
        list.push(
          driverPoint(local)
            .map((v) => v.toFixed(1))
            .join(","),
        );
    }
  }
  const routeLines = `<polyline points="${routeA.join(" ")}" fill="none" stroke="#77c8ff" stroke-width="3.5"/><polyline points="${routeB.join(" ")}" fill="none" stroke="#77c8ff" stroke-width="3.5"/><polyline points="${routeMiddle.join(" ")}" fill="none" stroke="#328cf1" stroke-width="2.5" stroke-dasharray="8 6"/>`;
  let roadMarks = "", crosswalk = "";
  for (let z = Math.floor(camera.z / 8) * 8; z < 120; z += 8) {
    if (z < -15) for (const x of [-5.625, 1.125]) roadMarks += rect(x - 0.05, z, x + 0.05, z + 3, "#eef3f8");
    if (z > 37) roadMarks += rect(-1.175, z, -1.075, z + 3, "#eef3f8");
    if (z > 22) roadMarks += rect(5.575, z, 5.675, z + 3, "#eef3f8");
  }
  roadMarks += rect(1.045, -15, 1.205, 0, "#f8fafc");
  roadMarks += rect(-1.205, 22, -1.045, 37, "#f8fafc");
  for (const x of [-2.34, -2.16]) roadMarks += rect(x - 0.04, -110, x + 0.04, 0, "#f4d77a");
  for (const x of [2.16, 2.34]) roadMarks += rect(x - 0.04, 22, x + 0.04, 130, "#f4d77a");
  for (const z of [10.82, 11.18]) {
    roadMarks += rect(-100, z, -9, z + 0.12, "#f4d77a");
    roadMarks += rect(9, z, 170, z + 0.12, "#f4d77a");
  }
  for (let x = -100; x < 170; x += 8) {
    if (x < -20) roadMarks += rect(x, 16.5, Math.min(x + 3, -20), 16.62, "#eef3f8");
    if (x > 20) roadMarks += rect(x, 5.5, x + 3, 5.62, "#eef3f8");
    if (x < -9) roadMarks += rect(x, 5.5, Math.min(x + 3, -9), 5.62, "#eef3f8");
    if (x > 9) roadMarks += rect(x, 16.5, x + 3, 16.62, "#eef3f8");
  }
  roadMarks += rect(-20, 16.5, -9, 16.62, "#f8fafc");
  roadMarks += rect(9, 5.5, 20, 5.62, "#f8fafc");
  for (let x = -9; x < 10; x += 1.65) {
    crosswalk += rect(x, 1.5, x + 1, 2.4, "#f9fcff");
    crosswalk += rect(x, 23, x + 1, 23.9, "#f9fcff");
  }
  for (let z = 0; z < 22; z += 1.7)
    crosswalk += rect(12.5, z, 14, z + 1, "#f9fcff");
  const stop =
    rect(
      -2.35,
      -0.25,
      4.5,
      0.9,
      nearStopLine() ? "#ff3854" : "#378ff1",
      'opacity=".7" filter="url(#driver-glow)"',
    ) +
    rect(
      -2.25,
      0,
      4.5,
      0.55,
      "#fff",
      `stroke="${nearStopLine() ? "#e92746" : "#1784e7"}" stroke-width="${nearStopLine() ? 2.6 : 1.6}"`,
    );
  const conflict =
    green
      ? rect(
          11.4,
          12,
          18.5,
          21.8,
          "url(#driver-hatch)",
          'data-conflict="true" stroke="#e44357" stroke-width="2"',
        )
      : "";
  const signal = `<g filter="url(#driver-shadow)"><rect x="473" y="46" width="7" height="91" rx="3" fill="#5b6571"/><rect x="457" y="49" width="36" height="68" rx="9" fill="#171c25" stroke="#fff" stroke-width="3"/>${nearStopLine() && !green ? '<circle cx="475" cy="67" r="14" fill="#f43e59" opacity=".45"/>' : ""}<circle cx="475" cy="67" r="${nearStopLine() && !green ? 9 : 7}" fill="${green ? "#48515b" : "#e93950"}"/><circle cx="475" cy="90" r="7" fill="${green ? "#56b36b" : "#48515b"}"/></g>${!green ? `<g class="signal-countdown" role="img" aria-label="Red signal, 20 seconds"><rect x="452" y="140" width="46" height="27" rx="9" fill="#fff" stroke="#d5deeb" stroke-width="2"/><text x="475" y="160" text-anchor="middle" font-size="17" font-weight="800" fill="#1c2634">20</text></g>` : ""}`;
  return `<svg viewBox="0 0 520 350" preserveAspectRatio="xMidYMid slice" role="img" aria-label="Car lane camera following the highlighted right turn and exit lane"><defs><filter id="driver-glow" x="-60%" y="-100%" width="220%" height="300%"><feGaussianBlur stdDeviation="5"/></filter><filter id="driver-shadow"><feDropShadow dx="0" dy="3" stdDeviation="3" flood-color="#111318" flood-opacity=".3"/></filter><pattern id="driver-hatch" width="9" height="9" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="9" height="9" fill="#ffe2e7" opacity=".55"/><path d="M0 0V9" stroke="#e44357" stroke-width="3" opacity=".8"/></pattern></defs>
    <rect width="520" height="350" fill="#dce3eb"/>
    ${rect(-100, -110, 170, 150, "#c8d0da")}
    ${rect(-9, -110, 9, 0, "#64717f")}
    ${rect(-100, 0, 170, 22, "#737f8d")}
    ${rect(-9, 22, 9, 130, "#64717f")}
    ${rect(4.5, -110, 9, 0, "#3e607e")}
    ${rect(1.125, -110, 4.5, 0, "#3d78b5", 'opacity=".23"')}
    ${rect(10, 11, 170, 22, "#3d78b5", 'opacity=".2"')}
    ${roadMarks}${crosswalk}
    ${rect(4.5 - laneWidth / 2, -110, 4.5 + laneWidth / 2, 0, "#9bdbff")}${rect(6.75 - laneWidth / 2, -110, 6.75 + laneWidth / 2, 0, "#bedaff")}${rect(9 - laneWidth / 2, -110, 9 + laneWidth / 2, 0, "#9bdbff")}
    ${rect(10, 11, 170, 11.15, "#75c6ff")}${rect(10, 21.85, 170, 22, "#75c6ff")}
    ${ribbon}${routeLines}${reportedArRegions(rect)}${conflict}${stop}${signal}
    <path d="M260 315l-12 19h24z" fill="#2783f2" stroke="#fff" stroke-width="2"/>
  </svg>`;
}
const art = {
  map: mapArt,
  riderWait: photoArt,
  riderGo: photoArt,
  driverLane: photoArt,
  driverRed: photoArt,
  driverGo: photoArt,
};

// The photos are ordered along each real approach. Distance changes swap frames
// while keeping the existing presenter controls and junction map intact.
function currentPhoto() {
  if (state.persona === "rider") {
    if (state.step === 0) return state.distance > 20 ? "1087" : "1088";
    if (state.step === 1) return "1088";
    return state.step === 2 ? "1089" : "1093";
  }
  if (state.step === 0) return state.distance > NEAR_JUNCTION_METERS ? "1102" : "1103";
  if (state.step === 1) return "1100";
  return state.step === 3 ? "1098" : "1096";
}
// Coordinates are measured on the whole 600 × 800 photo, read off the Figma frames
// after registering each frame against its source photo. Keeping the image and the
// markings in one SVG makes them share the same crop at every viewport size.
// Shapes: lane/lead = translucent route fill, edges = solid lane borders that widen
// toward the viewer, stop = [red outer, white inner], conflict = red zone.
const photoMarkings = {
  "1088": {
    lead: { d: "M223.5 477 237.5 477 290 498.2 261 498.6Z", outline: "#b9b1ad", opacity: 0.42 },
    lane: { d: "M327.5 537.5 370 537.5 494.6 800 255.1 800Z", outline: "#b9b1ad" },
    edges: [
      "M216 474.5 219 474.5 250 490.5 280 507 313 525.5 310 529 280 511 250 494Z",
      "M237 475.5 241 475.5 290 494.5 328 509 360 521.2 356 521.6 328 511.3 290 496.8Z",
      "M316.8 537 326 537 254.5 800 236.6 800Z",
      "M376 538 383.5 538 532.2 800 495.7 800Z",
    ],
    stop: ["M314.5 523 361.5 523 374.5 534.7 310.5 534.7Z", "M316 526.2 359.5 526.2 365 531.3 314.2 531.3Z"],
    reports: { approach: "M256 570 404 570 382 522 287 522Z" },
  },
  "1089": {
    lead: { d: "M308 574 504 533.8 533 533.8 432 554.5 359 571.5 343 574.5Z", outline: "#5db4ff" },
    lane: { d: "M222.5 594.8 290.5 594.8 275.6 800 82 800Z", outline: "#5db4ff" },
    edges: [
      "M216 589.6 273 577 341 562.6 409 549 484 534.2 497 533 484 537.2 409 553 341 566.8 273 581.2 218 593Z",
      "M293 590 314 586.3 350 578.9 386 569 409 563.4 488 544 533 533.5 531 535.5 488 546.2 409 566 386 571.8 350 582 314 589.6 291 592.6Z",
      "M213.5 595 217.5 595 82 800 61 800Z",
      "M292 596 302 596 297 800 279.2 800Z",
    ],
    edgeOutline: "#c2b4ac",
    conflict: "M152.5 603 499 552 520 622 120.5 674.5Z",
    reports: { approach: "M124 718 466 677 568 593 157 625Z" },
  },
  "1093": {
    // Follows the painted lane: orange centerline on the left, white line on the right.
    lane: { d: "M303 446 321 446 341 480 360 500 380 540 402 580 450 660 471 700 521 780 533 800 201 800 240 667 261 600 281 540 289 497Z", outline: "#b9b1ad" },
    edges: [
      "M301.5 446 303 446 289 497 281 540 261 600 240 667 201 800 172 800 221 667 250 600 273 540 283 497Z",
      "M320 444 322 444 345 484 365 500 390 540 415 580 464 660 486 700 543 780 558 800 533 800 521 780 471 700 450 660 402 580 380 540 360 500 341 484Z",
    ],
    reports: { crossing: "M287 730 490 730 396 474 350 474Z" },
  },
  "1102": {
    // This frame is cropped lower than the others so the stop line stays in view.
    viewBox: "0 230 600 570",
    lane: { d: "M288 495 356 492.8 427.6 800 -4 800 -4 712Z", outline: "#b9b1ad" },
    edges: ["M285 491.8 291 491.8 236.5 531.6 229 531.6Z", "M356.5 487.5 360 487.5 477.9 800 431.3 800Z"],
    edgeOpacity: 0.8,
    stop: ["M297 488 352.5 486.6 356.5 492.6 285.5 494.6Z", "M296 490.7 351.8 489.1 351.8 490 296 491.8Z"],
  },
  "1100": {
    lane: {
      d: "M142.8 557.5 155.6 548 200 515.5 219.6 506.8 253 497 322 483.8 404.6 479 455 476.9 477 480.4 448.6 482.5 420.8 486.6 390 492.5 368 500 338.6 513.7 343.5 555.8Z",
      outline: "#5db4ff",
    },
    edges: [
      "M-4 653 59 608 130 558 139.6 550 152.4 542.8 190.8 516.4 217 504.4 251.6 494 320.4 480 370 478 404.6 476.5 466 473.8 475 475 450 476.2 370 480.2 320.4 482.4 253 496.6 219.6 506.6 200 516 155.6 548.4 130 566 75 608 -4 670Z",
      "M338.6 513.7 360 501.3 368 498.6 390 491.5 420.8 485.6 448.6 481.4 477 480.2 477 481.6 448.6 484 420.8 489.2 391.4 495.2 368 501.6 346 512.7 356.2 555.6 345.2 555.6 340.4 514Z",
    ],
    edgeOpacity: 0.88,
    stop: ["M140 559.3 358 555.6 364.7 577.2 111 581.8Z", "M141.2 561.5 356.9 557.7 362 575.1 117.7 578.8Z"],
    reports: { approach: "M110 594 380 594 365 505 200 505Z" },
  },
  "1096": {
    lane: {
      d: "M536.8 377 460 400.6 340 444.6 240 483 160 520.5 129 537.5 99 554 58 581 -4 625 -4 804 269 804 520.6 462.4Z",
      outline: "#b9b1ad",
    },
    edges: [
      "M536 375.4 460 396 340 436.2 240 469.5 160 505.2 129 519.8 96 537 58 561.8 -4 608.3 -4 624.5 26 603.3 58 580.5 99 553.5 129 537 160 520 240 482.5 340 444.2 460 400.2 537 376.8Z",
    ],
    conflict: "M51.4 507.7 335.2 420.1 490.6 493 355.9 598 76.9 598Z",
    reports: {
      crossing: "M51.4 507.7 335.2 420.1 490.6 493 355.9 598 76.9 598Z",
      exit: "M340 453 530 370 543 412 390 489Z",
    },
  },
  // The Figma frames for 1103 and 1098 carry labels only. These lanes follow the
  // painted lines in the photo, in the same style as the other scenes.
  "1103": {
    lane: { d: "M249 546.5 377 544.5 388 578 402.5 620 413 650 422.5 680 462 800 -4 800 -4 720.5Z", outline: "#b9b1ad" },
    edges: [
      "M242 546 248 546 137 622.5 124 622.5Z",
      "M377 543.5 381 543.5 395 578 411.6 620 423.6 650 436.5 680 485 800 463 800 423.6 680 414 650 403.5 620 389 578Z",
    ],
    edgeOpacity: 0.8,
  },
  "1098": {
    lane: {
      d: "M298 410 321 411 334.5 427 339.5 469 344 520 348.5 562 356 629.5 375 800 -4 800 -4 597 110 525 198.5 469 258.5 437 283 418.5Z",
      outline: "#b9b1ad",
    },
    edges: [
      "M294 410 297 409.6 282 418 258 436.6 198 468.4 109.5 524.5 85.5 524.5 192 466.6 255 434.5 277.5 419.5Z",
      "M322 411.5 324.6 411.5 339 424 345.6 451 355 490 364.5 529 373.5 568 385.5 629.5 419 800 376 800 357 629.5 349.5 562 345 520 340.5 469 335.4 427Z",
    ],
    edgeOpacity: 0.8,
    reports: { exit: "M68 644 380 645 346 405 277 403Z" },
  },
};
const photoViewBox = (photo) => (photoMarkings[photo]?.viewBox || "0 0 600 800").split(" ").map(Number);
function photoGuidanceSvg(photo) {
  const marks = photoMarkings[photo] || {};
  const reported = Object.entries(marks.reports || {})
    .filter(([id]) => hasReport(id))
    .map(([id, d]) => `<path class="reported-photo-zone" d="${d}" role="img" aria-label="Reported ${escapeHtml(reportRegions.find((region) => region.id === id).label)}"/>`)
    .join("");
  const route = (shape) =>
    shape
      ? `<path d="${shape.d}" fill="#2778dd" fill-opacity="${shape.opacity || 0.31}"${shape.outline ? ` stroke="${shape.outline}" stroke-width="1.2"` : ""}/>`
      : "";
  const frame = `class="photo-guidance" viewBox="${photoViewBox(photo).join(" ")}" preserveAspectRatio="xMidYMid slice"`;
  // The shade darkens only the photo; markings above it keep their Figma colors.
  return `<svg ${frame} role="img" aria-label="Real junction view with route guidance"><image href="./img/web/IMG_${photo}.jpg" width="600" height="800" preserveAspectRatio="none"/></svg>
  <div class="scene-shade"></div>
  <svg ${frame}>
    ${reported}
    ${route(marks.lead)}${route(marks.lane)}
    ${(marks.edges || []).map((d) => `<path d="${d}" fill="#318cff" fill-opacity="${marks.edgeOpacity || 1}"${marks.edgeOutline ? ` stroke="${marks.edgeOutline}" stroke-width="1"` : ""}/>`).join("")}
    ${marks.stop ? `<path d="${marks.stop[0]}" fill="#ff6b6b"/><path d="${marks.stop[1]}" fill="#fff8f8"/>` : ""}
    ${marks.conflict ? `<path data-conflict="true" d="${marks.conflict}" fill="#e92746" fill-opacity=".38" stroke="#f0344f" stroke-width="1.15" vector-effect="non-scaling-stroke" stroke-linejoin="round"/>` : ""}
  </svg>`;
}
function photoArt() {
  const photo = currentPhoto();
  return `<div class="photo-scene">${photoGuidanceSvg(photo)}</div>`;
}
// Overlays are anchored by their center in photo coordinates, so they stay on the
// marking they name when the scene is cropped or resized.
const anchor = (x, y) => `data-anchor="${x},${y}"`;
function photoLabel(text, x, y, hint, className = "") {
  return `<button type="button" class="overlay photo-label ${className}" data-hint="${hint}" ${anchor(x, y)}>${text}</button>`;
}
function placeOverlays() {
  const scene = $("scene");
  const driver = state.persona === "driver";
  const { clientWidth: width, clientHeight: height } = scene;
  const [boxX, boxY, boxWidth, boxHeight] = photoViewBox(currentPhoto());
  const scale = Math.max(width / boxWidth, height / boxHeight);
  // Overlays are sized for the Figma frames. When the photo is drawn smaller than
  // there, shrink them a little so neighbors do not collide.
  const size = Math.max(0.85, Math.min(1, scale / (driver ? 0.83 : 0.57)));
  // Stay clear of the red risk frame and of the sheet's overlap with the photo.
  const inset = scene.offsetLeft === 0 ? 8 : 0;
  const bottom = height - (driver ? 8 : 20);
  scene.style.setProperty("--overlay-size", size);
  scene.querySelectorAll("[data-anchor]").forEach((element) => {
    const [x, y] = element.dataset.anchor.split(",").map(Number);
    // The signal shares the badge's width so the pair stays stacked at an edge.
    const halfWidth = (Math.max(element.offsetWidth, 47) * size) / 2 + inset;
    const halfHeight = (element.offsetHeight * size) / 2;
    const left = width / 2 + (x - boxX - boxWidth / 2) * scale;
    const top = height / 2 + (y - boxY - boxHeight / 2) * scale;
    element.style.left = `${Math.max(halfWidth, Math.min(width - halfWidth, left))}px`;
    // On short, wide screens the crop would push the signal under the scene pill.
    const minTop = element.matches(".signal-badge") ? 48 : element.matches(".signal-icon") ? 88 : 0;
    element.style.top = `${Math.max(minTop, Math.min(bottom - halfHeight, top))}px`;
  });
}
const SIM_SEGMENTS =
  "M1.5 1.1H8.5M1.1 2.2V8.2M2 9.1H7.6M8.3 10.2V16.2M.8 17.1H7.6M19 1.5V8.2M19 10.2V17M28.8 2V8.2M28.8 10.2V17M38.2 2V8.2M38.2 10.2V17M30.4 2.4 32.8 7.8M36.6 2.4 34.2 7.8";
function signalIndicator(signal, badge, light) {
  return `<span class="signal-icon signal-${signal}" ${anchor(...light)} role="img" aria-label="Simulated ${signal} signal"><i></i><i></i></span><span class="signal-badge signal-${signal}" ${anchor(...badge)} role="img" aria-label="Simulated"><svg viewBox="0 0 40 18.5" aria-hidden="true"><path d="${SIM_SEGMENTS}" fill="none" stroke="currentColor" stroke-width="1.9"/></svg></span>`;
}
function driverFallbackMap() {
  return `<svg class="fallback-map" viewBox="0 0 520 350" role="img" aria-label="Map of the right-turn route and exit crosswalk">
    <rect width="520" height="350" fill="#eef1f5"/><path d="M198 350V0h132v350M0 126h520v120H0" fill="#6f7b89"/>
    <path d="M194 0v350M334 0v350M0 122h520M0 250h520" stroke="#fff" stroke-width="5"/>
    <path d="M259 350V214Q259 181 295 181H520" fill="none" stroke="#2778dd" stroke-width="31" opacity=".34"/>
    <path d="M259 350V214Q259 181 295 181H520" fill="none" stroke="#2778dd" stroke-width="6" stroke-dasharray="15 10"/>
    <path d="M205 260h120M205 270h120" stroke="#fff" stroke-width="6" stroke-dasharray="16 8"/>
    <rect x="357" y="166" width="80" height="31" rx="10" fill="#fff"/><text x="397" y="186" text-anchor="middle" font-size="12" font-weight="700" fill="#1b5db6">Exit lane</text>
    <path d="M259 303l-13 21h26Z" fill="#2778dd" stroke="#fff" stroke-width="3"/>
  </svg>`;
}

function showFeedback(message, type = "info") {
  state.feedback = { message, type };
  renderFeedback();
  clearTimeout(feedbackTimeout);
  feedbackTimeout = setTimeout(() => {
    state.feedback = null;
    renderFeedback();
  }, 3800);
}
function renderFeedback() {
  const toast = $("feedback-toast");
  toast.hidden = !state.feedback;
  if (state.feedback) {
    toast.className = `feedback-toast ${state.feedback.type}`;
    toast.textContent = state.feedback.message;
  }
}
function riskMarker(kind, x, y, width, height) {
  if (y < 55 || y > height - 8) return "";
  const left = Math.max(6, Math.min(94, (x / width) * 100)),
    top = Math.max(15, Math.min(81, (y / height) * 100 - 9));
  return `<span class="risk-marker ${kind}" style="left:${left}%;top:${top}%" aria-hidden="true">!</span>`;
}
function driverRiskMarker(kind, x, z, offsetX = 0, offsetY = 0) {
  const local = driverLocal(x, z);
  if (local.depth < 0) return "";
  const [screenX, screenY] = driverPoint(local);
  return riskMarker(kind, screenX + offsetX, screenY + offsetY, 520, 350);
}
function photoRiskMarker(kind, x, y) {
  return `<span class="risk-marker ${kind}" ${anchor(x, y)} aria-hidden="true"><svg viewBox="0 0 31 31"><path d="M13.5 7.6h4l-.5 10.6h-3z"/><circle cx="15.5" cy="22" r="2.2"/></svg></span>`;
}
function riderOverlays() {
  if (state.step === 1) return (
    photoLabel("Motor lane", 84.3, 518.3, 3, "compact") +
    photoLabel("Motor lane", 525.5, 633.2, 3, "compact") +
    photoLabel("Bike lane", 367, 694.3, 2, "lane-label rider-lane") +
    photoLabel("Stop line", 348.6, 484.9, 1, "stop-urgent") +
    photoRiskMarker("stop", 447, 484) +
    signalIndicator("red", [169.8, 341], [169.8, 424.6])
  );
  if (state.step === 2) return (
    photoLabel("Bike crossing", 217, 706.5, 2, "lane-label rider-lane compact") +
    photoLabel("Conflict zone<small>Yield to turning traffic</small>", 482, 610.8, 1, "danger") +
    photoRiskMarker("conflict", 338, 609.9) +
    signalIndicator("green", [65.6, 323.7], [65, 417.6])
  );
  return "";
}
function driverOverlays() {
  if (state.step === 0)
    return currentPhoto() === "1102"
      ? photoLabel("Left-turn lane", 63.7, 599.6, 0) +
          photoLabel("Right-turn lane", 300.1, 657.2, 1, "lane-label") +
          photoLabel("Bike lane", 488.9, 657.2, 2) +
          photoLabel("Stop line", 364.7, 454.3, 3, "stop-urgent")
      : photoLabel("Through lane", 108.3, 575.7, 0) +
          photoLabel("Right-turn lane", 314.7, 580.2, 1, "lane-label") +
          photoLabel("Bike lane", 517.7, 575.7, 2);
  if (state.step === 1) return (
    photoLabel("Stop line", 241.5, 535.3, 1, "stop-urgent") +
    photoRiskMarker("stop", 173.5, 535) +
    photoLabel("Exit crosswalk", 516.5, 497.2, 2, "compact") +
    signalIndicator("red", [290.5, 324.3], [293.9, 377.5])
  );
  if (state.step === 2) return (
    photoLabel("Conflict zone<small>Yield at crosswalk</small>", 213.7, 436, 1, "danger") +
    photoRiskMarker("conflict", 126.7, 435.1) +
    photoLabel("Bike crossing", 98.8, 534.3, 2, "lane-label") +
    signalIndicator("green", [29.5, 243.6], [28.3, 291.2])
  );
  return `<span class="post-lane-label" ${anchor(252.9, 495)}>Exit lane</span>`;
}
function resetJourney(persona = state.persona) {
  clearTimeout(feedbackTimeout);
  Object.assign(state, createJourneyState(persona));
  const url = new URL(location.href);
  url.searchParams.set("journey", persona);
  history.replaceState(null, "", url);
  render();
}
function enterStep(step) {
  clearTimeout(feedbackTimeout);
  state.feedback = null;
  state.step = Math.max(0, Math.min(3, step));
  if (step === 0) state.distance = state.persona === "driver" ? NEAR_JUNCTION_METERS : 30;
  if (step === 1) state.distance = 10;
  if (step === 2) state.distance = -10;
  if (step === 3) state.distance = -30;
  if (step > 0) state.arEnabled = true;
  state.yielded = false;
  state.stopped = true;
  state.sheetExpanded = true;
  state.sheetAutoOpened = true;
  render();
}
function actionPrimary() {
  if (!state.stopped) {
    showFeedback("Stop the simulation before using an on-screen control.", "danger");
    return;
  }
  if (state.step === 0 && state.persona === "driver" && state.distance > NEAR_JUNCTION_METERS) {
    state.distance = NEAR_JUNCTION_METERS;
    return render();
  }
  if (state.step === 0) return enterStep(1);
  if (state.step === 1) return enterStep(2);
  if (state.step === 2) {
    if (!state.yielded) {
      state.yielded = true;
      render();
      showFeedback("Yielding — wait for the crossing to clear and check real traffic.", "success");
      return;
    }
    return enterStep(3);
  }
  if (state.step === 3) openReport();
}
function actionSecondary() {
  if (state.step !== 2 || !state.stopped) return;
  enterStep(3);
}
function demoMove() {
  if (state.step === 1) {
    showFeedback("Red signal in this simulation. Wait for green before advancing.", "danger");
    return;
  }
  if (state.step === 3) {
    showFeedback("Journey endpoint reached. Stop to report a conflict.", "info");
    return;
  }
  state.distance = Math.max(-50, state.distance - 10);
  state.stopped = false;
  if (state.step === 0 && state.distance <= 10) return enterStep(1);
  if (state.step === 2 && state.distance <= -30) return enterStep(3);
  render();
  showFeedback(state.step === 2 ? riskMessage() : `${state.distance} m to the stop line.`, state.step === 2 ? "danger" : "info");
}
function demoStop() {
  state.stopped = !state.stopped;
  render();
  showFeedback(state.stopped ? "Simulation stopped. Check the scene before continuing." : "Movement simulation resumed.", "info");
}
function renderDemoControls() {
  const stage = ["Approach", "Red signal", "Conflict zone", "Post crossing"][state.step];
  const location = state.step === 3 ? "Past the junction" : state.distance >= 0 ? `${state.distance} m to stop line` : `${Math.abs(state.distance)} m beyond stop line`;
  const html = `<div class="demo-head"><span>SIMULATION CONTROLS</span><span class="demo-stage">${stage}</span></div><div class="demo-location">${location} <span>· ${state.stopped ? "Stopped" : "Moving"}</span></div><div class="demo-actions"><button type="button" class="demo-move" data-demo-action="move" ${state.step === 1 || state.step === 3 ? "disabled" : ""}>Advance 10 m <span>→</span></button><button type="button" data-demo-action="stop">${state.stopped ? "Resume" : "Stop"}</button><button type="button" data-demo-action="signal" ${state.step !== 1 ? "disabled" : ""}>Show green (demo)</button><button type="button" data-demo-action="accuracy" aria-pressed="${state.lowAccuracy}">${state.lowAccuracy ? "Restore AR" : "Low accuracy"}</button><button type="button" data-demo-action="reset">Reset journey</button></div><p class="demo-note">Scenes and signals are simulated. No live road data.</p>`;
  $("desktop-demo-console").innerHTML = html;
  $("mobile-demo-console").innerHTML = html;
}
function saveReportsStorage() {
  try { localStorage.setItem(REPORT_STORAGE_KEY, JSON.stringify(reports)); } catch (_) {}
}
function renderReportPage() {
  $("report-entry-action").hidden = true;
  const page = $("report-page");
  page.hidden = !state.reportOpen;
  if (!state.reportOpen) return;
  const region = reportRegions.find((candidate) => candidate.id === state.reportSelected);
  const draft = page.querySelector("#report-description")?.value;
  if (typeof draft === "string") state.reportDraft = draft;
  let cardHtml = `<div class="report-prompt">Select one of the highlighted areas above to describe what happened.</div>`;
  if (state.reportSubmitted && region) {
    cardHtml = `<div class="report-form report-success" role="status"><strong>Report saved</strong><p>${escapeHtml(region.label)} will appear as a steady yellow warning in the map and AR views on the next run.</p><button type="button" id="report-replay">Run this journey again</button><div class="report-recovery-actions"><button type="button" class="report-secondary-btn" id="report-edit">Edit report</button><button type="button" class="report-secondary-btn report-undo-btn" id="report-undo">Undo submission</button></div></div>`;
  } else if (state.reportConfirming && region) {
    cardHtml = `<div class="report-form report-confirm" role="region" aria-label="Confirm conflict zone report"><span class="report-form-kicker">CONFIRM REPORT</span><h3>${escapeHtml(region.label)}</h3><p class="report-confirm-quote">“${escapeHtml(state.reportDraft)}”</p><p class="report-confirm-hint">Verify the highlighted zone on the map before saving.</p><div class="report-confirm-actions"><button type="button" class="report-secondary-btn" id="report-back-edit">Edit / Re-select</button><button type="button" id="report-confirm-save">Confirm &amp; save</button></div></div>`;
  } else if (region) {
    cardHtml = `<form id="report-form" class="report-form">${state.reportUndoNotice ? `<div class="report-undo-notice" role="status">Submission undone. You can edit this zone or choose another area.</div>` : ""}<span class="report-form-kicker">SELECTED AREA</span><h3>${escapeHtml(region.label)}</h3><label for="report-description">Briefly describe what happened</label><textarea id="report-description" name="description" maxlength="240" rows="3" placeholder="For example: a turning car passed close to the bike crossing" required>${escapeHtml(state.reportDraft || "")}</textarea><button type="submit">Review report</button></form>`;
  }
  page.innerHTML = `<div class="report-header"><button type="button" id="report-close" aria-label="Back to journey">←</button><div><span>JUNCTION REVIEW</span><h2>Report a conflict zone</h2></div></div>
    <p class="report-intro">Tap an area below to recall and report a conflict.</p>
    <div class="report-map" id="report-map">${mapArt(true)}</div>
    <div class="report-legend"><span><i class="report-legend-dot"></i> Possible conflict area</span><span><i class="report-legend-dot submitted"></i> Reported</span></div>
    ${cardHtml}`;
}
function openReport() {
  if (state.step !== 3 || !state.stopped) return;
  state.reportOpen = true;
  state.reportSelected = state.persona === "rider" ? "crossing" : "exit";
  state.reportDraft = reports[state.reportSelected]?.description || "";
  state.reportConfirming = false;
  state.reportSubmitted = false;
  state.reportPrevious = null;
  state.reportUndoNotice = false;
  render();
  $("report-close")?.focus();
}
function setLegendOpen(open) {
  state.legendOpen = open;
  renderLegend();
  if (open) $("legend-close")?.focus();
  else $("legend-button")?.focus();
}
function renderLegend() {
  const panel = $("legend-panel");
  const button = $("legend-button");
  if (!panel || !button) return;
  panel.hidden = !state.legendOpen;
  button.setAttribute("aria-expanded", String(state.legendOpen));
}
function render() {
  const item = journeys[state.persona][state.step];
  const driver = state.persona === "driver";
  document.body.classList.toggle("driver-mode", driver);
  document.body.classList.toggle("post-crossing", state.step === 3);
  document.body.classList.toggle("near-junction", driver && state.step === 0 && state.distance <= NEAR_JUNCTION_METERS);
  setText("flow-description", driver
    ? "Demo storyboard — no live location, camera, or signal data. Stop before using Next scene (demo); never tap while driving. In the intended product, scenes advance automatically. If tracking is uncertain, rely on the road and use map guidance when safe. Obey the real traffic signal and yield as required."
    : "Demo storyboard — no live location, camera, or signal data. Use Next scene (demo) only while stationary. In the intended product, scenes advance automatically; if tracking is uncertain, stop and use map guidance. Obey the real traffic signal and yield to people and vehicles.");
  if (!driver && !state.sheetAutoOpened && (state.step > 0 || state.distance <= 10)) {
    state.sheetExpanded = true;
    state.sheetAutoOpened = true;
  }
  renderSheet();
  document.querySelectorAll(".persona").forEach((btn) => {
    const active = btn.dataset.persona === state.persona;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-pressed", String(active));
  });
  setText(
    "desktop-title",
    driver ? "Driver junction simulator" : "Scooter junction simulator",
  );
  setText("view-label", state.lowAccuracy && state.step < 3 ? "MAP GUIDANCE · AR UNAVAILABLE" : item.view);
  const status = $("scene-status");
  status.hidden = !state.lowAccuracy || state.step === 3;
  status.textContent = state.lowAccuracy ? "Alignment uncertain. Follow real signs and road markings." : "";
  $("maneuver-icon").innerHTML = maneuverIcons[item.icon];
  setText("maneuver-title", item.title);
  renderGuidance(item, driver);
  renderScene(item, driver);
  renderDemoControls();
  renderReportPage();
  renderLegend();
  renderFeedback();
}
function formatApproachDistance() {
  if (state.distance > 0) return `${state.distance} m ahead`;
  if (state.distance === 0) return "At stop line";
  return `${Math.abs(state.distance)} m beyond`;
}
const maneuverIcons = {
  "↑": '<svg viewBox="0 0 42 42" aria-hidden="true"><path d="M21 31.4V12.5M10.9 22.2 21 12.4 31.1 22.2" fill="none" stroke="currentColor" stroke-width="3.7"/></svg>',
  "●": '<svg viewBox="0 0 42 42" aria-hidden="true"><circle cx="21" cy="21" r="11.5" fill="currentColor"/></svg>',
  "↱": '<svg viewBox="0 0 42 42" aria-hidden="true"><path d="M15 36V15.4H24" fill="none" stroke="currentColor" stroke-width="2.2"/><path d="M28.4 15.4 21.6 9.5H20.2L23 15.4 20.2 21.2H21.6Z" fill="currentColor"/></svg>',
};
const actionArrows = {
  next: '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M1.5 1.5H10.5V10.5M10.5 1.5 1.5 10.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  forward: '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M.2 6H11M6 .8 11.2 6 6 11.2" fill="none" stroke="currentColor" stroke-width="1.2"/></svg>',
};
function renderGuidance(item, driver) {
  let title, distance, advisory, advisoryType = "", primary, secondary = "";
  if (state.step === 0) {
    title = driver ? "Use right-turn lane" : "Continue straight";
    distance = `${state.distance} m ahead`;
    advisory = driver
      ? state.distance > NEAR_JUNCTION_METERS
        ? "Stay in your current lane.\nWatch the stop line."
        : "Right-turn lane selected. The solid line separates you from the bike lane."
      : "Use AR to help you understand the space and markings better.";
    primary = driver ? "Next scene (demo)" : "Open AR";
  } else if (state.step === 1) {
    title = "Red light ahead";
    distance = "10 m to line";
    advisory = "Red light · 10 m to the stop line. Slow down and check the signal.";
    advisoryType = "danger";
    primary = "Wait for green signal";
  } else if (state.step === 2) {
    if (state.yielded) {
      title = "Check & proceed";
      distance = "Yielding";
      advisory = "Yielding acknowledged. Confirm the crossing is clear before moving.";
      advisoryType = "";
      primary = "Continue (demo)";
      secondary = "";
    } else {
      title = "Slow and yield";
      distance = "Conflict ahead";
      advisory = driver
        ? "Possible crossing conflict. Slow; yield if needed."
        : "Possible turning-vehicle conflict. Slow and yield if needed.";
      advisoryType = "danger";
      primary = "Slow & yield";
      secondary = "Next (demo)";
    }
  } else {
    title = "Intersection crossed";
    distance = driver ? "Next: Right turn 50m" : "Next: Keep straight 150 m";
    advisory = "Intersection behind you. Report once safely stopped.";
    primary = "Report a conflict zone";
  }
  if (state.lowAccuracy && state.step < 3) {
    advisory = "AR alignment is uncertain. Use the map and follow physical signs and road markings.";
    advisoryType = "danger";
  }
  setText("maneuver-title", title);
  setText("distance", distance);
  setText("advisory-text", advisory);
  $("advisory").className = `advisory ${advisoryType}`;
  const yieldPrimary = state.step === 2 && !state.yielded;
  const primaryButton = $("primary-button");
  primaryButton.className = `primary-button${state.step === 1 ? " signal-action" : ""}${state.step === 3 ? " report-action" : ""}${yieldPrimary ? " yield-action" : ""}`;
  primaryButton.innerHTML = yieldPrimary
    ? `${primary}<span class="yield-badge" aria-hidden="true">!</span>`
    : `${primary}<span>${state.step === 1 || (state.step === 3 && driver) ? actionArrows.forward : actionArrows.next}</span>`;
  primaryButton.disabled = !state.stopped;
  const secondaryButton = $("secondary-button");
  secondaryButton.hidden = !secondary;
  secondaryButton.className = `next-button${yieldPrimary ? " demo-skip-button" : ""}`;
  secondaryButton.textContent = secondary;
  secondaryButton.disabled = !state.stopped;
  $("sheet-actions").hidden = false;
  $("choice-row").hidden = true;
}
function renderScene(item, driver) {
  const mapFallback = state.lowAccuracy && state.step < 3;
  $("scene-art").innerHTML = mapFallback
    ? driver ? driverFallbackMap() : mapArt()
    : art[item.art]();
  const stopRisk = nearStopLine();
  const conflictRisk = nearConflict();
  $("scene").classList.toggle("stop-risk", stopRisk);
  $("scene").classList.toggle("conflict-risk", conflictRisk);
  $("scene").classList.toggle("low-accuracy", mapFallback);
  $("scene")
    .closest(".phone")
    .classList.toggle("risk-active", stopRisk || conflictRisk);
  $("scene-overlays").innerHTML = mapFallback
    ? '<span class="fallback-callout">Map guidance only · check the road</span>'
    : (driver
    ? driverOverlays()
    : state.step > 0
      ? riderOverlays()
      : "") + reportedNotice();
  placeOverlays();
  $("back-button").disabled = state.step === 0 || !state.stopped;
  $("back-button").style.opacity = state.step === 0 || !state.stopped ? ".35" : "1";
}
function renderSheet() {
  const rider = state.persona === "rider";
  const expanded = !rider || state.sheetExpanded;
  $("bottom-sheet").classList.toggle("is-collapsed", rider && !expanded);
  $("sheet-drag-area").setAttribute("aria-expanded", String(expanded));
  $("sheet-drag-area").setAttribute("aria-label", expanded ? "Collapse guidance" : "Expand guidance");
  $("sheet-drag-area").tabIndex = rider ? 0 : -1;
  $("sheet-details").inert = rider && !expanded;
}
const sheetDragArea = $("sheet-drag-area");
const bottomSheet = $("bottom-sheet");
let sheetDrag = null;
let suppressSheetClick = false;
sheetDragArea.addEventListener("pointerdown", (event) => {
  if (state.persona !== "rider" || event.button !== 0) return;
  sheetDrag = { pointerId: event.pointerId, startY: event.clientY, startHeight: bottomSheet.getBoundingClientRect().height, moved: false };
  sheetDragArea.setPointerCapture(event.pointerId);
});
sheetDragArea.addEventListener("pointermove", (event) => {
  if (!sheetDrag || event.pointerId !== sheetDrag.pointerId) return;
  const delta = sheetDrag.startY - event.clientY;
  if (Math.abs(delta) > 5) sheetDrag.moved = true;
  if (!sheetDrag.moved) return;
  bottomSheet.classList.add("is-dragging");
  bottomSheet.style.height = `${Math.max(110, Math.min(252, sheetDrag.startHeight + delta))}px`;
});
function endSheetDrag(event, cancelled = false) {
  if (!sheetDrag || event.pointerId !== sheetDrag.pointerId) return;
  const moved = sheetDrag.moved;
  const height = bottomSheet.getBoundingClientRect().height;
  sheetDrag = null;
  bottomSheet.classList.remove("is-dragging");
  bottomSheet.style.height = "";
  if (moved && !cancelled) {
    state.sheetExpanded = height >= 181;
    suppressSheetClick = true;
    renderSheet();
  }
}
sheetDragArea.addEventListener("pointerup", (event) => endSheetDrag(event));
sheetDragArea.addEventListener("pointercancel", (event) => endSheetDrag(event, true));
sheetDragArea.addEventListener("click", () => {
  if (suppressSheetClick) {
    suppressSheetClick = false;
    return;
  }
  if (state.persona !== "rider") return;
  state.sheetExpanded = !state.sheetExpanded;
  renderSheet();
});
sheetDragArea.addEventListener("keydown", (event) => {
  if (event.key !== "Enter" && event.key !== " ") return;
  event.preventDefault();
  state.sheetExpanded = !state.sheetExpanded;
  renderSheet();
});
$("primary-button").addEventListener("click", actionPrimary);
$("secondary-button").addEventListener("click", actionSecondary);
document.addEventListener("click", (e) => {
  const button = e.target.closest("[data-demo-action]");
  if (!button) return;
  const action = button.dataset.demoAction;
  if (action === "move") demoMove();
  if (action === "stop") demoStop();
  if (action === "signal" && state.step === 1) {
    if (state.stopped) enterStep(2);
    else showFeedback("Stop the simulation before changing the signal.", "danger");
  }
  if (action === "accuracy") {
    state.lowAccuracy = !state.lowAccuracy;
    render();
    showFeedback(state.lowAccuracy ? "AR alignment uncertain. Map guidance is shown." : "AR demo view restored.", state.lowAccuracy ? "danger" : "success");
  }
  if (action === "reset") resetJourney();
});
$("back-button").addEventListener("click", () => {
  if (state.step > 0) enterStep(state.step - 1);
});
$("choice-row").addEventListener("click", (e) => {
  const b = e.target.closest("[data-lane]");
  if (!b) return;
  state.lane = b.dataset.lane;
  render();
  if (state.lane === "right")
    showFeedback(
      "Right-turn lane selected. Continue toward the signal.",
      "success",
    );
  else
    showFeedback(
      state.lane === "bike"
        ? "The bike lane is for riders. Choose the right-turn lane."
        : "The left lane does not serve this right turn.",
      "danger",
    );
});
$("scene-overlays").addEventListener("click", (e) => {
  const b = e.target.closest("[data-hint]");
  if (!b) return;
  const index = Number(b.dataset.hint);
  if (state.step === 0 && state.persona === "driver" && index < 3) {
    state.lane = ["left", "right", "bike"][index];
    render();
    showFeedback(
      state.lane === "right"
        ? "Right-turn lane selected."
        : "Choose the right-turn lane. ",
      state.lane === "right" ? "success" : "danger",
    );
    return;
  }
  if (state.step === 2 && index === 1) {
    showFeedback("This red zone overlaps your route. Yield and check before moving.", "danger");
    return;
  }
  showFeedback(
    state.step === 1
      ? index === 0
        ? "Red signal: remain stopped."
        : "This marking shows where to wait or cross."
      : "This label identifies the road area in the AR view.",
  );
});
document
  .querySelectorAll(".persona")
  .forEach((b) =>
    b.addEventListener("click", () => resetJourney(b.dataset.persona)),
  );
$("report-entry-action").addEventListener("click", openReport);
$("legend-button").addEventListener("click", () => setLegendOpen(!state.legendOpen));
$("legend-close").addEventListener("click", () => setLegendOpen(false));
$("legend-panel").addEventListener("click", (event) => {
  if (event.target === $("legend-panel")) setLegendOpen(false);
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && state.legendOpen) setLegendOpen(false);
});
$("report-page").addEventListener("click", (event) => {
  if (event.target.closest("#report-close")) {
    state.reportOpen = false;
    state.reportConfirming = false;
    render();
    return;
  }
  if (event.target.closest("#report-replay")) {
    resetJourney();
    return;
  }
  if (event.target.closest("#report-back-edit")) {
    state.reportConfirming = false;
    renderReportPage();
    $("report-description")?.focus();
    return;
  }
  if (event.target.closest("#report-confirm-save")) {
    const description = state.reportDraft.trim();
    if (!description || !state.reportSelected) return;
    const prev = reports[state.reportSelected];
    state.reportPrevious = { id: state.reportSelected, entry: prev ? { ...prev } : null };
    reports[state.reportSelected] = { description, reportedAt: new Date().toISOString() };
    saveReportsStorage();
    state.reportConfirming = false;
    state.reportSubmitted = true;
    renderReportPage();
    return;
  }
  if (event.target.closest("#report-edit")) {
    state.reportSubmitted = false;
    state.reportConfirming = false;
    state.reportUndoNotice = false;
    state.reportDraft = reports[state.reportSelected]?.description || state.reportDraft;
    renderReportPage();
    $("report-description")?.focus();
    return;
  }
  if (event.target.closest("#report-undo")) {
    const prev = state.reportPrevious;
    if (prev && prev.id === state.reportSelected) {
      if (prev.entry) reports[prev.id] = prev.entry;
      else delete reports[prev.id];
      saveReportsStorage();
    } else if (state.reportSelected) {
      delete reports[state.reportSelected];
      saveReportsStorage();
    }
    state.reportSubmitted = false;
    state.reportConfirming = false;
    state.reportPrevious = null;
    state.reportUndoNotice = true;
    renderReportPage();
    return;
  }
  const target = event.target.closest("[data-report-region]");
  if (!target) return;
  state.reportSelected = target.dataset.reportRegion;
  state.reportDraft = reports[state.reportSelected]?.description || "";
  state.reportConfirming = false;
  state.reportSubmitted = false;
  state.reportUndoNotice = false;
  renderReportPage();
  $("report-description")?.focus();
});
$("report-page").addEventListener("keydown", (event) => {
  if (event.key !== "Enter" && event.key !== " ") return;
  const target = event.target.closest("[data-report-region]");
  if (!target) return;
  event.preventDefault();
  target.dispatchEvent(new MouseEvent("click", { bubbles: true }));
});
$("report-page").addEventListener("submit", (event) => {
  if (event.target.id !== "report-form") return;
  event.preventDefault();
  const description = $("report-description").value.trim();
  if (!description || !state.reportSelected) return;
  state.reportDraft = description;
  state.reportConfirming = true;
  state.reportSubmitted = false;
  state.reportUndoNotice = false;
  renderReportPage();
  $("report-confirm-save")?.focus();
});
render();
new ResizeObserver(placeOverlays).observe($("scene"));
document.fonts?.ready.then(placeOverlays);
