import { ambilBahaya } from "../src/konteks/sumber/bmkg";

const h = await ambilBahaya({ paksaSegar: true });
console.log("sumber:", h.sumber, "| diambil:", h.diambil_pada);
console.log("butir:", h.butir.length);
console.log("per jenis:", JSON.stringify(h.butir.reduce((a: any, b: any) => { a[b.jenis] = (a[b.jenis] ?? 0) + 1; return a; }, {})));
console.log("keterbatasan:");
for (const k of h.keterbatasan) console.log("  -", k);
