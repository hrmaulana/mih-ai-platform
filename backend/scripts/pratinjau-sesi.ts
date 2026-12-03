import { writeFileSync, mkdirSync } from "node:fs";
import { encodeSession } from "../src/lib/session";
import { pool } from "../src/db";

const u = (await pool.query("SELECT id, role FROM users ORDER BY id LIMIT 1")).rows[0];
if (!u) throw new Error("tidak ada user");
const cookie = encodeSession({ userId: u.id, isAdmin: u.role === "admin" });
mkdirSync("/repo/.pratinjau", { recursive: true });
writeFileSync("/repo/.pratinjau/cookie.txt", cookie);
console.log("cookie ditulis untuk userId", u.id, "role", u.role, "panjang", cookie.length);
process.exit(0);
