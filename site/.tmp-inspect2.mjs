import fs from "node:fs";
const buf = fs.readFileSync("/home/team/shared/site/public/models/base_body.glb");
const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
const jsonLen = dv.getUint32(12, true);
const json = JSON.parse(buf.subarray(20, 20 + jsonLen).toString("utf8"));
const bin = buf.subarray(20 + jsonLen + 8);
const CT = { 5120: Int8Array, 5121: Uint8Array, 5122: Int16Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array };
const NC = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };
function read(i) {
  const acc = json.accessors[i], bv = json.bufferViews[acc.bufferView], TA = CT[acc.componentType], n = NC[acc.type];
  const offset = (bv.byteOffset ?? 0) + (acc.byteOffset ?? 0);
  return new TA(bin.buffer, bin.byteOffset + offset, acc.count * n);
}
const joints = json.skins[0].joints.map((j) => json.nodes[j].name);
const prim = json.meshes[0].primitives[0];
const pos = read(prim.attributes.POSITION), ji = read(prim.attributes.JOINTS_0), wt = read(prim.attributes.WEIGHTS_0);
const count = json.accessors[prim.attributes.POSITION].count;
const h = joints.indexOf("head");
// bucket by y for head-influenced verts
const buckets = new Map();
for (let v = 0; v < count; v++) {
  let hw = 0;
  for (let c = 0; c < 4; c++) if (ji[v * 4 + c] === h) hw += wt[v * 4 + c];
  if (hw < 0.01) continue;
  const y = pos[v * 3 + 1];
  const key = (Math.round(y * 100) / 100).toFixed(2);
  const b = buckets.get(key) ?? { n: 0, sum: 0, min: 1, max: 0, minY: 9, maxY: 0, minZ: 9 };
  b.n++; b.sum += hw; b.min = Math.min(b.min, hw); b.max = Math.max(b.max, hw);
  b.minZ = Math.min(b.minZ, pos[v * 3 + 2]);
  buckets.set(key, b);
}
for (const k of [...buckets.keys()].sort()) {
  const b = buckets.get(k);
  if (k < "1.40" || k > "1.52") continue;
  console.log(k, "n=" + b.n, "avgHw=" + (b.sum / b.n).toFixed(2), "min=" + b.min.toFixed(2), "max=" + b.max.toFixed(2), "minZ=" + b.minZ.toFixed(3));
}
