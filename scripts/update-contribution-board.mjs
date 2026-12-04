
import { writeFile } from "node:fs/promises";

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
  return day;
});
const total = visible.reduce((count, day) => count + day.count, 0);
const active = visible.filter(day => day.count > 0).length;
const periodFormatter = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const weekFormatter = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const period = periodFormatter.formatRange(start, last);
const lightTiles = ["#344467", "#566da7", "#8098e6", "#b8c6ff", "#ffda9c"];
const darkTiles = ["#2a3958", "#4b6197", "#6d86d7", "#a7b7f2", "#f4c887"];
const frontFaces = ["#222e49", "#374976", "#4d63a4", "#7786c8", "#bb874a"];
const sideFaces = ["#202c44", "#3e4f81", "#596eb2", "#8797d3", "#cd9c61"];
const heights = [0, 3, 6, 9, 13];

const rowY = [231, 254, 279, 306, 335, 365, 396, 429];
const rowLeft = [142, 135, 127, 118, 109, 99, 88, 77];
const rowRight = [818, 825, 833, 842, 851, 861, 872, 883];
const squareX = (column, edge) => rowLeft[edge] + (rowRight[edge] - rowLeft[edge]) * column / weeks;
const weekdayNames = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const weekdayLabels = weekdayNames.map((label, row) =>
  `    <text x="${rowLeft[row + 1] - 11}" y="${(rowY[row] + rowY[row + 1]) / 2 + 5}" text-anchor="end">${label}</text>`).join("\n");
const weekLabels = [0, 3, 6, 9, 11].map(column =>
  `    <text x="${squareX(column + .5, 0).toFixed(1)}" y="214" text-anchor="middle">${weekFormatter.format(dateAt(column, 0))}</text>`).join("\n");

function roundedPolygon(points, radius) {
  const near = ([x, y], [otherX, otherY]) => {
    const distance = Math.hypot(otherX - x, otherY - y);
    const ratio = Math.min(radius / distance, .45);
    return [x + (otherX - x) * ratio, y + (otherY - y) * ratio];
  };
  const format = point => point.map(n => n.toFixed(1)).join(" ");
  return points.map((point, index) => {
    const before = points[(index + points.length - 1) % points.length];
    const after = points[(index + 1) % points.length];
    return `${index === 0 ? "M" : "L"}${format(near(point, before))} Q${format(point)} ${format(near(point, after))}`;
  }).join(" ") + "Z";
}

function drawTile(column, row) {
  const date = dateAt(column, row);
  const key = utcKey(date);
  const day = date <= last ? days.get(key) : undefined;
  const level = day?.level ?? 0;
  const fill = day ? ((row + column) % 2 ? darkTiles : lightTiles)[level] : "url(#pending)";
  const label = day ? `${day.count} contribution${day.count === 1 ? "" : "s"}` : "Outside the chart date range";

  const nearY = rowY[row] + 1.4;
  const farY = rowY[row + 1] - 1.5;
  const base = [[squareX(column + .03, row), nearY],
    [squareX(column + .97, row), nearY],
    [squareX(column + .97, row + 1), farY],
    [squareX(column + .03, row + 1), farY]];
  const rise = heights[level];
  const top = base.map(([x, y]) => [x - rise * .19, y - rise]);
  const front = roundedPolygon([top[3], top[2], base[2], base[3]], 2);
  const side = roundedPolygon([top[1], base[1], base[2], top[2]], 1.8);
  const faces = rise === 0 ? "" : `<path d="${side}" fill="${sideFaces[level]}"/><path d="${front}" fill="${frontFaces[level]}"/>`;
  const highlight = rise === 0 ? "" : ' stroke="#eef0ff" stroke-width=".6" stroke-opacity=".25"';
  return `    <g><title>${key} · ${label}</title>${faces}<path d="${roundedPolygon(top, 4.1)}" fill="${fill}"${highlight}/></g>`;
}

const cells = weekdayNames.flatMap((_, row) =>
  Array.from({ length: weeks }, (_, column) => drawTile(column, row))).join("\n");
const legend = lightTiles.map((color, index) =>
  `    <rect x="${737 + index * 23}" y="453" width="18" height="16" rx="4" fill="${color}"/>`).join("\n");

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="896" height="280" viewBox="32 193 896 280" role="img" aria-labelledby="title summary">
  <title id="title">GitHub contribution heatmap</title>
  <desc id="summary">${period} UTC: ${total} GitHub contributions across ${active} active days. Each tile is one date. Brighter, higher tiles represent more contributions.</desc>
  <defs>
    <linearGradient id="board" x2="0" y2="1">
      <stop stop-color="#27385d"/>
      <stop offset="1" stop-color="#202e4a"/>
    </linearGradient>
    <linearGradient id="edge" x2="0" y2="1">
      <stop stop-color="#30446f"/>
      <stop offset="1" stop-color="#192746"/>
    </linearGradient>
    <pattern id="pending" width="8" height="8" patternUnits="userSpaceOnUse">
      <path d="M0 0h8v8H0z" fill="#1c2846"/>
      <path d="m-2 2 4-4m-4 12 12-12m-4 12 4-4" fill="none" stroke="#6479a3" stroke-opacity=".32"/>
    </pattern>
  </defs>

  <ellipse cx="480" cy="439" rx="418" ry="8" fill="#3a4b76" opacity=".17"/>
  <path d="M132 233Q136 223 148 223H812Q824 223 828 233L895 423Q901 443 883 444H77Q59 443 65 423Z" fill="url(#edge)" stroke="#53668d" stroke-width="1.1"/>
  <path d="M132 233Q136 223 148 223H812Q824 223 828 233L894 420Q901 436 883 437H77Q59 436 66 420Z" fill="url(#board)" stroke="#5d7199" stroke-width="1.2"/>
  <path d="M80 437h800" stroke="#8297cc" stroke-opacity=".38" stroke-width="1.2" stroke-linecap="round"/>

${cells}

  <g fill="#737e93" font-family="Arial, Helvetica, sans-serif" font-size="15" font-weight="600">
${weekLabels}
${weekdayLabels}
    <text x="695" y="466">Less</text>
${legend}
    <text x="854" y="466">More</text>
  </g>
</svg>
`;
await writeFile(output, svg, "utf8");
console.log(JSON.stringify({ from: utcKey(start), to: asOf, total, active, slots: dates.length, datesWithData: visible.length }));
