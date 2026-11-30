// Builds public/map-data.js: simple outline maps of the US states and of Europe,
// drawn from Natural Earth (public domain, naturalearthdata.com). Only needed
// when the map shapes should be rebuilt:
//   node scripts/build-map.js <folder with countries.json and states.json>
// The map is drawn by the app itself, so no outside map service is involved.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const dir = process.argv[2];
const OUT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "public", "map-data.js");
const W = 1000;

function build(features, box, idOf, nameOf) {
  const [lon0, lon1, lat0, lat1] = box;
  const k = Math.cos((((lat0 + lat1) / 2) * Math.PI) / 180); // squeeze east-west so shapes look right
  const sx = W / ((lon1 - lon0) * k);
  const H = Math.round((lat1 - lat0) * sx);
  const pt = ([lon, lat]) => [(lon - lon0) * k * sx, (lat1 - lat) * sx];
  const shapes = [];
  for (const f of features) {
    const polys = f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.coordinates;
    let d = "", best = null;
    for (const poly of polys) {
      const ring = poly[0];
      const cx = ring.reduce((a, p) => a + p[0], 0) / ring.length, cy = ring.reduce((a, p) => a + p[1], 0) / ring.length;
      if (cx < lon0 - 3 || cx > lon1 + 3 || cy < lat0 - 3 || cy > lat1 + 3) continue; // far-off territories
      const pts = ring.map(pt);
      d += "M" + pts.map((p) => p[0].toFixed(1) + " " + p[1].toFixed(1)).join("L") + "Z";
      let area = 0;
      for (let i = 0; i < pts.length - 1; i++) area += pts[i][0] * pts[i + 1][1] - pts[i + 1][0] * pts[i][1];
      area = Math.abs(area);
      if (!best || area > best.area) best = { area, x: pts.reduce((a, p) => a + p[0], 0) / pts.length, y: pts.reduce((a, p) => a + p[1], 0) / pts.length };
    }
    if (!d) continue;
    const x = Math.max(20, Math.min(W - 20, best.x)), y = Math.max(14, Math.min(H - 14, best.y));
    shapes.push({ id: idOf(f), name: nameOf(f), d, x: Math.round(x), y: Math.round(y) });
  }
  return { w: W, h: H, shapes };
}

const countries = JSON.parse(readFileSync(resolve(dir, "countries.json"), "utf8")).features;
const states = JSON.parse(readFileSync(resolve(dir, "states.json"), "utf8")).features;
const NAMES = { "Bosnia and Herz.": "Bosnia and Herzegovina" };
const maps = {
  us: build(states.filter((f) => !["AK", "HI"].includes(f.properties.postal)), [-125, -66.5, 24, 49.6], (f) => "US-" + f.properties.postal, (f) => f.properties.name),
  europe: build(
    countries.filter((f) => f.properties.CONTINENT === "Europe" || ["Turkey", "Cyprus"].includes(f.properties.NAME)),
    [-25, 36, 34, 71.5], (f) => f.properties.ISO_A2_EH, (f) => NAMES[f.properties.NAME] || f.properties.NAME
  ),
};
// Small places that are hard to hit on the map still need a name in lists.
maps.names = Object.fromEntries([...maps.us.shapes, ...maps.europe.shapes].map((s) => [s.id, s.name]));
Object.assign(maps.names, { "US-AK": "Alaska", "US-HI": "Hawaii", US: "United States, remote or not stated", EU: "Europe, remote or not stated", MT: "Malta", CY: "Cyprus", LI: "Liechtenstein", MC: "Monaco" });
writeFileSync(OUT, "// Map outlines from Natural Earth (public domain). Built by scripts/build-map.js.\nwindow.MAPS = " + JSON.stringify(maps) + ";\n");
console.log("wrote", OUT, "us shapes", maps.us.shapes.length, "h", maps.us.h, "| europe shapes", maps.europe.shapes.length, "h", maps.europe.h);
