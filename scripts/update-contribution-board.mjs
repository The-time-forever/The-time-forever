
import { readFile, writeFile } from "node:fs/promises";
import opentype from "opentype.js";

const fontFile = await readFile(new URL("./fonts/BarlowSemiCondensed-SemiBold.ttf", import.meta.url));
const font = opentype.parse(fontFile.buffer.slice(fontFile.byteOffset, fontFile.byteOffset + fontFile.byteLength));

const dayMs = 86_400_000;
const utcKey = date => date.toISOString().slice(0, 10);
const [, , login, output, asOf = utcKey(new Date(Date.now() - dayMs))] = process.argv;
if (!login || !output) throw new Error("Usage: node scripts/update-contribution-board.mjs LOGIN OUTPUT [YYYY-MM-DD]");
const token = process.env.GH_TOKEN;
if (!token) throw new Error("GH_TOKEN is required to read the GitHub contribution calendar.");

const last = new Date(asOf + "T00:00:00Z");
if (Number.isNaN(last.getTime()) || utcKey(last) !== asOf) throw new Error("Invalid end date.");
const weekLength = 7;
const weeks = 12;
const daysSinceMonday = (last.getUTCDay() + 6) % weekLength;
const start = new Date(last.getTime() - (daysSinceMonday + (weeks - 1) * weekLength) * dayMs);
const dateAt = (column, row) => new Date(start.getTime() + (column * weekLength + row) * dayMs);

const response = await fetch("https://api.github.com/graphql", {
  method: "POST",
  headers: {
    Authorization: "Bearer " + token,
    "Content-Type": "application/json",
    "User-Agent": "profile-contribution-board",
  },
  body: JSON.stringify({
    query: "query($login: String!, $from: DateTime!, $to: DateTime!) { user(login: $login) { contributionsCollection(from: $from, to: $to) { contributionCalendar { weeks { contributionDays { date contributionCount contributionLevel } } } } } }",
    variables: { login, from: start.toISOString(), to: asOf + "T23:59:59Z" },
  }),
  signal: AbortSignal.timeout(30_000),
});
if (!response.ok) throw new Error("GitHub contribution request failed (HTTP " + response.status + ").");
const calendar = await response.json();
const calendarWeeks = calendar.data?.user?.contributionsCollection?.contributionCalendar?.weeks;
if (calendar.errors?.length || !Array.isArray(calendarWeeks)) {
  throw new Error("GitHub did not return a complete contribution calendar.");
}

const levels = ["NONE", "FIRST_QUARTILE", "SECOND_QUARTILE", "THIRD_QUARTILE", "FOURTH_QUARTILE"];
const days = new Map();
for (const week of calendarWeeks) {
  for (const day of week.contributionDays) {
    const level = levels.indexOf(day.contributionLevel);
    const count = day.contributionCount;
    if (level < 0 || !Number.isSafeInteger(count) || count < 0 || days.has(day.date)) {
      throw new Error("Invalid or duplicated contribution data for " + day.date);
    }
    days.set(day.date, { level, count });
  }
}

const dates = Array.from({ length: weeks * weekLength }, (_, index) =>
  dateAt(Math.floor(index / weekLength), index % weekLength));
const visible = dates.filter(date => date <= last).map(date => {
  const key = utcKey(date);
  const day = days.get(key);
  if (!day) throw new Error(`GitHub calendar omitted ${key}`);
  return { key, ...day };
});
const total = visible.reduce((count, day) => count + day.count, 0);
const active = visible.filter(day => day.count > 0).length;
const best = visible.reduce((top, day) => (day.count > 0 && day.count >= (top?.count ?? 0) ? day : top), undefined);
const periodFormatter = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const monthFormatter = new Intl.DateTimeFormat("en-US", { month: "short", timeZone: "UTC" });
const period = periodFormatter.formatRange(start, last);

// ---------- Camera ----------
// World units: one tile = 1. x to the right, y up, z away from the viewer.
// The grid spans x in [-6, 6] and z in [0, 7]; Monday is the far row.
const rows = weekLength;
const elevation = 32 * Math.PI / 180;
const distance = 30;
const sin = Math.sin(elevation);
const cos = Math.cos(elevation);
const camera = { y: distance * sin, z: rows / 2 - distance * cos };
const rim = { left: 1.45, right: .6, back: 1.4, front: .42 };
const slab = .52;
const frame = { x0: -weeks / 2 - rim.left, x1: weeks / 2 + rim.right, z0: -rim.front, z1: rows + rim.back };
const heights = [0, .1, .18, .27, .38];

const toCamera = ([x, y, z]) => {
  const dy = y - camera.y;
  const dz = z - camera.z;
  return { x, depth: -dy * sin + dz * cos, up: dy * cos + dz * sin };
};
const raw = point => {
  const c = toCamera(point);
  return [c.x / c.depth, -c.up / c.depth];
};

const width = 896;
const pad = 14;
const extents = [frame.x0, frame.x1].flatMap(x => [frame.z0, frame.z1].flatMap(z =>
  [raw([x, 0, z]), raw([x, -slab, z]), raw([x, heights[4], z])]));
const minX = Math.min(...extents.map(p => p[0]));
const maxX = Math.max(...extents.map(p => p[0]));
const minY = Math.min(...extents.map(p => p[1]));
const maxY = Math.max(...extents.map(p => p[1]));
const scale = (width - 2 * pad) / (maxX - minX);
const height = Math.ceil((maxY - minY) * scale + 2 * pad);
const project = point => {
  const [x, y] = raw(point);
  return [pad + (x - minX) * scale, pad + (y - minY) * scale];
};
const unitAt = point => scale / toCamera(point).depth; // pixels per world unit at that spot
const fmt = n => n.toFixed(1);
const poly = points => "M" + points.map(p => p.map(fmt).join(" ")).join("L") + "Z";

function roundedPolygon(points, radius) {
  const near = ([x, y], [otherX, otherY], radius) => {
    const length = Math.hypot(otherX - x, otherY - y);
    const ratio = Math.min(radius / length, .45);
    return [x + (otherX - x) * ratio, y + (otherY - y) * ratio];
  };
  const format = point => point.map(fmt).join(" ");
  return points.map((point, index) => {
    const corner = Array.isArray(radius) ? radius[index] : radius;
    const before = points[(index + points.length - 1) % points.length];
    const after = points[(index + 1) % points.length];
    if (!corner) return `${index === 0 ? "M" : "L"}${format(point)}`;
    const nearCorner = (p, o) => near(p, o, corner);
    return `${index === 0 ? "M" : "L"}${format(nearCorner(point, before))} Q${format(point)} ${format(nearCorner(point, after))}`;
  }).join(" ") + "Z";
}

// ---------- Palette (navy board, gold accents, from the SUNBRIGHTER key art) ----------
const mix = (hex, target, amount) => {
  const parse = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
  const a = parse(hex);
  const b = parse(target);
  return "#" + a.map((v, i) => Math.round(v + (b[i] - v) * amount).toString(16).padStart(2, "0")).join("");
};
const squares = ["#2a3859", "#222e4b"]; // chess squares, used only for empty days
const ramp = [null, "#3c53a8", "#5b77dc", "#a4b7ff", "#f3d494"];
const legendColors = [squares[0], ...ramp.slice(1)];
// Wall colours stay in each level's hue: [top of wall, bottom of wall, side tint].
const walls = [null,
  ["#30458f", "#212f63", "#1a2550"],
  ["#4660c2", "#2f4288", "#26366f"],
  ["#8396e0", "#56679f", "#46558a"],
  ["#d6b06a", "#9c7536", "#7f5d29"]];

function hull(points) {
  // Andrew's monotone chain; returns the convex outline clockwise in screen space.
  const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const build = list => list.reduce((out, p) => {
    while (out.length >= 2 && cross(out[out.length - 2], out[out.length - 1], p) <= 0) out.pop();
    out.push(p);
    return out;
  }, []);
  const lower = build(sorted);
  const upper = build([...sorted].reverse());
  return [...lower.slice(0, -1), ...upper.slice(0, -1)];
}

// ---------- Tiles ----------
const gap = .075;
function tile(column, row) {
  const date = dateAt(column, row);
  const key = utcKey(date);
  const day = date <= last ? days.get(key) : undefined;
  const level = day?.level ?? 0;
  const x0 = column - weeks / 2 + gap;
  const x1 = column + 1 - weeks / 2 - gap;
  const z0 = rows - 1 - row + gap;
  const z1 = rows - row - gap;
  const h = heights[level];
  const center = [(x0 + x1) / 2, h, (z0 + z1) / 2];
  const r = 3.2 * unitAt(center) / 50;
  const top = [[x0, h, z1], [x1, h, z1], [x1, h, z0], [x0, h, z0]].map(project);
  const label = day ? `${day.count} contribution${day.count === 1 ? "" : "s"}` : "Not yet reached";
  let body;
  if (!day) {
    body = `<path d="${roundedPolygon(top, r)}" fill="none" stroke="#5f709c" stroke-opacity=".45" stroke-dasharray="3 3"/>`;
  } else if (level === 0) {
    body = `<path d="${roundedPolygon(top, r)}" fill="${squares[(row + column) % 2]}"/>`;
  } else {
    const color = ramp[level];
    const base = [[x0, 0, z1], [x1, 0, z1], [x1, 0, z0], [x0, 0, z0]].map(project);
    // One silhouette for the whole block, so the top and the walls share corners.
    const silhouette = hull([...top, ...base]);
    const shadow = [[x0 - .03, 0, z1 - .05], [x1 + .03, 0, z1 - .05], [x1 + .05, 0, z0 - .09], [x0 - .05, 0, z0 - .09]].map(project);
    body = `<path d="${roundedPolygon(shadow, r * 1.3)}" fill="#05080f" opacity=".45"/>`
      + `<path d="${roundedPolygon(silhouette, r)}" fill="url(#wall${level})"/>`;
    const sideX = x1 < 0 ? x1 : x0 > 0 ? x0 : undefined;
    if (sideX !== undefined) {
      const side = [[sideX, h, z1], [sideX, h, z0], [sideX, 0, z0], [sideX, 0, z1]].map(project);
      body += `<path d="${poly(side)}" fill="${walls[level][2]}" opacity=".55"/>`;
    }
    body += `<path d="${roundedPolygon(top, r)}" fill="${color}"/>`
      + `<path d="${roundedPolygon(top, r)}" fill="url(#gloss)"/>`;
    if (best && key === best.key) body += star(center, .2, "#fffaf0");
  }
  return { order: [row, -Math.abs((x0 + x1) / 2)], svg: `    <g><title>${key} · ${label}</title>${body}</g>` };
}

function star([x, y, z], size, fill) {
  // Four-point sparkle lying on the surface at (x, y, z).
  const k = size * .28;
  const pts = [[0, size], [k, k], [size, 0], [k, -k], [0, -size], [-k, -k], [-size, 0], [-k, k]]
    .map(([dx, dz]) => project([x + dx, y + .001, z + dz]));
  return `<path d="${poly(pts)}" fill="${fill}"/>`;
}

const tiles = [];
for (let row = 0; row < rows; row++) for (let column = 0; column < weeks; column++) tiles.push(tile(column, row));
tiles.sort((a, b) => a.order[0] - b.order[0] || a.order[1] - b.order[1]);

// ---------- Frame ----------
const corners = (x0, x1, z0, z1, y = 0) => [[x0, y, z1], [x1, y, z1], [x1, y, z0], [x0, y, z0]].map(project);
const frameTop = corners(frame.x0, frame.x1, frame.z0, frame.z1);
const slabFace = [[frame.x0, 0, frame.z0], [frame.x1, 0, frame.z0], [frame.x1, -slab, frame.z0], [frame.x0, -slab, frame.z0]].map(project);
const inlay = corners(-weeks / 2 - .16, weeks / 2 + .16, -.16, rows + .16);
const well = corners(-weeks / 2, weeks / 2, 0, rows);
const rimStars = [[frame.x0 + .42, rows + .85], [frame.x1 - .3, rows + .85]]
  .map(([x, z]) => star([x, 0, z], .17, "#d9b56c")).join("");

// Text is converted to outlines so every viewer sees the same font.
const tracking = .06; // letter spacing, in em
const text = (point, content, size, { anchor = "start" } = {}) => {
  const [x, y] = project(point);
  const px = size * unitAt(point);
  const glyphs = font.stringToGlyphs(content);
  const em = px / font.unitsPerEm;
  const advance = glyphs.reduce((sum, glyph, i) =>
    sum + glyph.advanceWidth * em + (i < glyphs.length - 1 ? tracking * px : 0), 0);
  let cursor = anchor === "end" ? x - advance : x;
  const baseline = y + px * .35;
  const d = glyphs.map(glyph => {
    const path = glyph.getPath(cursor, baseline, px).toPathData(1);
    cursor += glyph.advanceWidth * em + tracking * px;
    return path;
  }).join("");
  return `    <path d="${d}"/>`;
};

const weekdayLabels = [0, 2, 4].map(row =>
  text([-weeks / 2 - .3, 0, rows - row - .5], ["MON", "TUE", "WED", "THU", "FRI"][row], .32, { anchor: "end" })).join("\n");
const monthLabels = [];
let lastLabelled = -10;
for (let column = 0; column < weeks; column++) {
  const month = dateAt(column, 0).getUTCMonth();
  const startsMonth = column === 0 || dateAt(column - 1, 0).getUTCMonth() !== month;
  if (startsMonth && column - lastLabelled >= 3) {
    monthLabels.push(text([column - weeks / 2 + .1, 0, rows + .8], monthFormatter.format(dateAt(column, 0)).toUpperCase(), .4));
    lastLabelled = column;
  }
}

// Slab text and legend, laid out along the front edge.
const slabMid = z => [z, -slab / 2, frame.z0];
const stats = text(slabMid(frame.x0 + .45), `${total} CONTRIBUTIONS · ${active} ACTIVE DAYS · LAST ${weeks} WEEKS`, .27);
const legendEnd = frame.x1 - .45;
const swatch = .3;
const legendStart = legendEnd - .9 - legendColors.length * (swatch + .08);
const legend = legendColors.map((color, index) => {
  const x = legendStart + index * (swatch + .08);
  const pts = [[x, -slab / 2 + swatch / 2, frame.z0], [x + swatch, -slab / 2 + swatch / 2, frame.z0],
    [x + swatch, -slab / 2 - swatch / 2, frame.z0], [x, -slab / 2 - swatch / 2, frame.z0]].map(project);
  return `    <path d="${roundedPolygon(pts, 2.5)}" fill="${color}"/>`;
}).join("\n");
const legendText = [
  text(slabMid(legendStart - .1), "LESS", .25, { anchor: "end" }),
  text(slabMid(legendEnd), "MORE", .25, { anchor: "end" }),
].join("\n");

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-labelledby="title summary">
  <title id="title">GitHub contribution heatmap</title>
  <desc id="summary">${period} UTC: ${total} GitHub contributions across ${active} active days. Each tile is one date. Taller, brighter blocks represent more contributions.</desc>
  <defs>
    <linearGradient id="rim" x2="0" y2="1">
      <stop stop-color="#1a2236"/>
      <stop offset="1" stop-color="#121827"/>
    </linearGradient>
    <linearGradient id="gold" x2="1" y2=".25">
      <stop stop-color="#8f6a2c"/>
      <stop offset=".38" stop-color="#d8b46a"/>
      <stop offset=".46" stop-color="#f1d79a"/>
      <stop offset=".55" stop-color="#c79f55"/>
      <stop offset="1" stop-color="#9c7533"/>
    </linearGradient>
    ${walls.slice(1).map(([a, b], i) => `<linearGradient id="wall${i + 1}" x2="0" y2="1"><stop offset=".25" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient>`).join("\n    ")}
    <linearGradient id="gloss" x1="0" y1="0" x2=".35" y2="1">
      <stop stop-color="#ffffff" stop-opacity=".22"/>
      <stop offset=".45" stop-color="#ffffff" stop-opacity=".04"/>
      <stop offset="1" stop-color="#000000" stop-opacity=".06"/>
    </linearGradient>
  </defs>

  <path d="${roundedPolygon(slabFace, [0, 0, 5, 5])}" fill="url(#gold)"/>
  <path d="${roundedPolygon(frameTop, [8, 8, 0, 0])}" fill="url(#rim)" stroke="#3a4870" stroke-width="1"/>
  <path d="${poly(inlay)}" fill="none" stroke="#c9a45c" stroke-opacity=".55" stroke-width="1"/>
  <path d="${poly(well)}" fill="#171f33"/>
  ${rimStars}

${tiles.map(t => t.svg).join("\n")}

  <g>
    <g fill="#a5b2d8">
${weekdayLabels}
    </g>
    <g fill="#e4d6b4">
${monthLabels.join("\n")}
    </g>
    <g fill="#1d2335">
${stats}
${legendText}
    </g>
${legend}
  </g>
</svg>
`;
await writeFile(output, svg, "utf8");
console.log(JSON.stringify({ from: utcKey(start), to: asOf, total, active, best: best?.key, width, height }));
