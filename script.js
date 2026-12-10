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
    reportSubmitted: false,
  };
}
const initialPersona = new URLSearchParams(location.search).get("journey") === "driver" ? "driver" : "rider";
const state = createJourneyState(initialPersona);
let feedbackTimeout = null;
const $ = (id) => document.getElementById(id);
const setText = (id, value) => {
  $(id).textContent = value;
};
const STOP_WARNING_METERS = { rider: 10, driver: 20 };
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
  driverLane: driverLaneArt,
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
  if (state.step === 0) return state.distance > 20 ? "1102" : "1103";
  if (state.step === 1) return "1100";
  return state.step === 3 ? "1098" : "1096";
}
function photoGuidanceSvg() {
  if (state.step === 3) return state.persona === "rider"
    ? '<svg class="photo-guidance" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path d="M27 100 69 100 55 57 44 57Z" fill="#328cf1" fill-opacity=".29" stroke="#55b8ff" stroke-width="1"/><path d="M48 100 49 58" fill="none" stroke="#348cf1" stroke-width="1.3" stroke-dasharray="2 1.5"/><path d="M47 99 50 95 53 99Z" fill="#2778dd" stroke="#fff" stroke-width=".35"/></svg>'
    : "";
  const driver = state.persona === "driver";
  const lane = driver
    ? state.step === 2
      ? '<path d="M0 100 67 100 82 75 95 48 87 44 48 72Z" fill="#328cf1" fill-opacity=".26" stroke="#55b8ff" stroke-width="1"/><path d="M5 100 49 74 92 46" fill="none" stroke="#348cf1" stroke-width="1.4" stroke-dasharray="2 1.5"/>'
      : '<path d="M23 100 76 100 63 59 55 59Z" fill="#328cf1" fill-opacity=".26" stroke="#55b8ff" stroke-width=".9"/><path d="M49 100 59 59" fill="none" stroke="#348cf1" stroke-width="1.3" stroke-dasharray="2 1.5"/>'
    : state.step === 2
      ? '<path d="M17 100 46 100 55 80 99 70 99 76 59 86 49 100Z" fill="#328cf1" fill-opacity=".27" stroke="#55b8ff" stroke-width="1"/><path d="M31 100 57 82 98 73" fill="none" stroke="#348cf1" stroke-width="1.3" stroke-dasharray="2 1.5"/>'
      : '<path d="M21 100 62 100 57 61 48 61Z" fill="#328cf1" fill-opacity=".27" stroke="#55b8ff" stroke-width="1"/><path d="M42 100 52 61" fill="none" stroke="#348cf1" stroke-width="1.3" stroke-dasharray="2 1.5"/>';
  const stop = state.step === 1
    ? driver
      ? '<path d="M21 87 72 87 70 90 18 90Z" fill="#fff" stroke="#e92746" stroke-width=".9"/>'
      : '<path d="M37 72 64 72 64 74 36 74Z" fill="#fff" stroke="#e92746" stroke-width=".9"/>'
    : "";
  const conflict = state.step === 2
    ? driver
      ? '<path d="M7 100 78 100 83 78 61 61 33 72Z" fill="#e92746" fill-opacity=".34" stroke="#ec4660" stroke-width="1.1"/>'
      : '<path d="M16 100 81 100 98 74 61 76 34 84Z" fill="#e92746" fill-opacity=".32" stroke="#ec4660" stroke-width="1.1"/>'
    : "";
  return `<svg class="photo-guidance" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">${lane}${stop}${conflict}</svg>`;
}
function photoArt() {
  const photo = currentPhoto();
  return `<div class="photo-scene"><img class="ar-photo ar-photo-${photo}" src="./img/web/IMG_${photo}.jpg" alt="Real junction view at this journey stage" />${photoGuidanceSvg()}</div>`;
}
function driverLaneArt() {
  return `<svg class="driver-lane-art" viewBox="0 0 500 360" preserveAspectRatio="none" role="img" aria-label="Right-turn lane AR guidance on a dark simulated view">
    <rect width="500" height="360" fill="#111318"/>
    <path d="M0 360 340 360 293 159 243 159Z" fill="#1b355b" fill-opacity=".82" stroke="#81919d" stroke-width="1.3"/>
    <path d="M340 360 372 360 306 159 293 159Z" fill="#2778dd" fill-opacity=".82"/>
    <path d="M243 159h50" stroke="#fff" stroke-width="4"/><path d="M243 156h50" stroke="#e92746" stroke-width="2"/>
  </svg>`;
}
function signalIndicator(persona, signal) {
  return `<span class="signal-badge ${persona}-signal-${signal}">SIM</span><span class="signal-icon ${persona}-light-${signal}" aria-label="Simulated ${signal} signal"><i></i><i></i></span>`;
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
function photoRiskMarker(kind, left, top) {
  return `<span class="risk-marker ${kind}" style="left:${left}%;top:${top}%" aria-hidden="true">!</span>`;
}
function photoReportOverlays(photo) {
  const zones = {
    "1088": { approach: [37, 54, 31, 9] },
    "1089": { approach: [35, 55, 37, 12] },
    "1093": { crossing: [18, 57, 56, 19] },
    "1100": { approach: [31, 59, 44, 12] },
    "1096": { crossing: [17, 51, 49, 25], exit: [46, 50, 34, 18] },
    "1098": { exit: [27, 58, 49, 20] },
  };
  return Object.entries(zones[photo] || {})
    .filter(([id]) => hasReport(id))
    .map(([id, [left, top, width, height]]) => `<span class="reported-photo-zone" role="img" aria-label="Reported ${escapeHtml(reportRegions.find((region) => region.id === id).label)}" style="left:${left}%;top:${top}%;width:${width}%;height:${height}%"></span>`)
    .join("");
}
function riderOverlays() {
  const photo = currentPhoto();
  if (state.step === 0) return (
    `<button type="button" class="overlay lane-label photo-label center" data-hint="2" style="top:76%;left:47%">Bike lane</button>` +
    photoReportOverlays(photo)
  );
  if (state.step === 1) return (
    `<button type="button" class="overlay photo-label" data-hint="3" style="top:66%;left:2%">Motor lane</button>` +
    `<button type="button" class="overlay photo-label center" data-hint="3" style="top:81%;left:90%">Motor lane</button>` +
    `<button type="button" class="overlay lane-label photo-label center" data-hint="2" style="top:89%;left:57%">Bike lane</button>` +
    (photo === "1088" ? `<button type="button" class="overlay marking-label photo-label stop-urgent" data-hint="1" style="top:60%;left:58%">Stop line</button>` : "") +
    (nearStopLine() ? photoRiskMarker("stop", 73, 63) : "") +
    signalIndicator("rider", "red") + photoReportOverlays(photo)
  );
  if (state.step === 3) return photoReportOverlays(photo);
  return (
    `<button type="button" class="overlay lane-label photo-label center" data-hint="2" style="top:91%;left:31%">Bike crossing</button>` +
    (nearConflict() ? `<button type="button" class="overlay danger photo-label" data-hint="1" style="top:75%;left:63%">Conflict zone<small>Yield to turning traffic</small></button>${photoRiskMarker("conflict", 55, 81)}` : "") +
    signalIndicator("rider", "green") + photoReportOverlays(photo)
  );
}
function driverOverlays() {
  const photo = currentPhoto();
  if (state.step === 3) return '<span class="post-lane-label">Exit lane</span>' + photoReportOverlays(photo);
  if (state.step === 0)
    return (
      `<button type="button" class="overlay initial-overlay center" data-hint="0" style="top:65%;left:10%">Left-turn lane</button><button type="button" class="overlay initial-overlay lane-label center" data-hint="1" style="top:79%;left:49%">Right-turn lane</button><button type="button" class="overlay initial-overlay center" data-hint="2" style="top:79%;left:82%">Bike lane</button><button type="button" class="overlay initial-overlay stop-urgent center" data-hint="1" style="top:31%;left:61%">Stop line</button>`
    );
  if (state.step === 1) {
    return (
      (state.distance >= 0
        ? `<button type="button" class="overlay marking-label photo-label stop-urgent" data-hint="1" style="top:77%;left:40%">Stop line</button>`
        : "") +
      (nearStopLine() ? photoRiskMarker("stop", 29, 80) : "") +
      `<button type="button" class="overlay photo-label center" data-hint="2" style="top:70%;left:85%">Exit crosswalk</button>` +
      signalIndicator("driver", "red") + photoReportOverlays(photo)
    );
  }
  return (
    (nearConflict()
      ? `<button type="button" class="overlay danger photo-label" data-hint="1" style="top:53%;left:26%">Conflict zone<small>Yield at crosswalk</small></button>`
      : "") +
    (nearConflict() ? photoRiskMarker("conflict", 21, 59) : "") +
    `<button type="button" class="overlay lane-label photo-label center" data-hint="2" style="top:77%;left:16%">Bike crossing</button>` +
    signalIndicator("driver", "green") + photoReportOverlays(photo)
  );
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
  if (step === 1) state.distance = 10;
  if (step === 2) state.distance = -10;
  if (step === 3) state.distance = -30;
  if (step > 0) state.arEnabled = true;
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
  if (state.step === 0) return enterStep(1);
  if (state.step === 1) return enterStep(2);
  if (state.step === 2) return enterStep(3);
  if (state.step === 3) openReport();
}
function actionSecondary() {
  if (state.step !== 2 || !state.stopped) return;
  state.yielded = true;
  showFeedback("Wait for the crossing to clear. Follow the real road conditions.", "success");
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
function renderReportPage() {
  $("report-entry-action").hidden = true;
  const page = $("report-page");
  page.hidden = !state.reportOpen;
  if (!state.reportOpen) return;
  const region = reportRegions.find((candidate) => candidate.id === state.reportSelected);
  const draft = page.querySelector("#report-description")?.value || "";
  if (draft) state.reportDraft = draft;
  page.innerHTML = `<div class="report-header"><button type="button" id="report-close" aria-label="Back to journey">←</button><div><span>JUNCTION REVIEW</span><h2>Report a conflict zone</h2></div></div>
    <p class="report-intro">Tap an area below to recall and report a conflict.</p>
    <div class="report-map" id="report-map">${mapArt(true)}</div>
    <div class="report-legend"><span><i class="report-legend-dot"></i> Possible conflict area</span><span><i class="report-legend-dot submitted"></i> Reported</span></div>
    ${state.reportSubmitted ? `<div class="report-form report-success" role="status"><strong>Report saved</strong><p>${escapeHtml(region?.label || "Conflict zone")} will appear as a steady yellow warning in the map and AR views on the next run.</p><button type="button" id="report-replay">Run this journey again</button></div>` : region ? `<form id="report-form" class="report-form"><span class="report-form-kicker">SELECTED AREA</span><h3>${escapeHtml(region.label)}</h3><label for="report-description">Briefly describe what happened</label><textarea id="report-description" name="description" maxlength="240" rows="3" placeholder="For example: a turning car passed close to the bike crossing" required>${escapeHtml(state.reportDraft || "")}</textarea><button type="submit">Submit report</button></form>` : `<div class="report-prompt">Select one of the highlighted areas above to describe what happened.</div>`}`;
}
function openReport() {
  if (state.step !== 3 || !state.stopped) return;
  state.reportOpen = true;
  state.reportSelected = state.persona === "rider" ? "crossing" : "exit";
  state.reportDraft = "";
  state.reportSubmitted = false;
  render();
  $("report-close")?.focus();
}
function render() {
  const item = journeys[state.persona][state.step];
  const driver = state.persona === "driver";
  document.body.classList.toggle("driver-mode", driver);
  document.body.classList.toggle("post-crossing", state.step === 3);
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
  setText("maneuver-icon", item.icon);
  setText("maneuver-title", item.title);
  renderGuidance(item, driver);
  renderScene(item, driver);
  renderDemoControls();
  renderReportPage();
  renderFeedback();
}
function formatApproachDistance() {
  if (state.distance > 0) return `${state.distance} m ahead`;
  if (state.distance === 0) return "At stop line";
  return `${Math.abs(state.distance)} m beyond`;
}
function renderGuidance(item, driver) {
  let title, distance, advisory, advisoryType = "", primary, secondary = "";
  if (state.step === 0) {
    title = driver ? "Use right-turn lane" : "Continue straight";
    distance = `${state.distance} m ahead`;
    advisory = driver
      ? "Stay in your current lane. Watch the stop line."
      : "Use AR to help you understand the space and markings better.";
    primary = driver ? "Next scene (demo)" : "Open AR";
  } else if (state.step === 1) {
    title = "Red light ahead";
    distance = "10 m to line";
    advisory = "Red light · 10 m to the stop line. Slow down and check the signal.";
    advisoryType = "danger";
    primary = "Wait for green signal";
  } else if (state.step === 2) {
    title = "Slow and yield";
    distance = "Conflict ahead";
    advisory = driver
      ? "Possible crossing conflict. Slow; yield if needed."
      : "Possible turning-vehicle conflict. Slow and yield if needed.";
    advisoryType = "danger";
    primary = "Next scene (demo)";
    secondary = "Yield";
  } else {
    title = "Intersection crossed";
    distance = driver ? "Next: Right turn 50 m" : "Next: Keep straight 150 m";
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
  const primaryButton = $("primary-button");
  primaryButton.className = `primary-button${state.step === 1 ? " signal-action" : ""}${state.step === 3 ? " report-action" : ""}`;
  primaryButton.innerHTML = `${primary}<span>${state.step === 1 || (state.step === 3 && driver) ? "→" : "↗"}</span>`;
  primaryButton.disabled = !state.stopped;
  const secondaryButton = $("secondary-button");
  secondaryButton.hidden = !secondary;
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
$("report-page").addEventListener("click", (event) => {
  if (event.target.closest("#report-close")) {
    state.reportOpen = false;
    render();
    return;
  }
  if (event.target.closest("#report-replay")) {
    resetJourney();
    return;
  }
  const target = event.target.closest("[data-report-region]");
  if (!target) return;
  state.reportSelected = target.dataset.reportRegion;
  state.reportDraft = "";
  state.reportSubmitted = false;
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
  reports[state.reportSelected] = { description, reportedAt: new Date().toISOString() };
  try { localStorage.setItem(REPORT_STORAGE_KEY, JSON.stringify(reports)); } catch (_) {}
  state.reportSubmitted = true;
  state.reportDraft = description;
  renderReportPage();
});
render();
