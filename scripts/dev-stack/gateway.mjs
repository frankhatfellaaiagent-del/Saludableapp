// Test-only stand-in for the Supabase API gateway (auth + storage) in front
// of a real PostgREST. It lets the app run end-to-end against the real
// migrations and RLS policies without Docker or a Supabase project.
// NOT a security boundary and NOT for production use.
import http from "node:http";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const PORT = Number(process.env.GATEWAY_PORT ?? 54321);
const POSTGREST = process.env.POSTGREST_URL ?? "http://127.0.0.1:54330";
const JWT_SECRET = process.env.JWT_SECRET;
const ANON_KEY = process.env.ANON_KEY ?? "sb_publishable_test";
const SECRET_KEY = process.env.SECRET_KEY ?? "sb_secret_test";
const STORAGE_DIR = process.env.STORAGE_DIR;
const USERS = JSON.parse(fs.readFileSync(new URL("./users.json", import.meta.url), "utf8"));

const b64 = (v) => Buffer.from(typeof v === "string" ? v : JSON.stringify(v)).toString("base64url");
const sign = (claims) => {
  const body = `${b64({ alg: "HS256", typ: "JWT" })}.${b64(claims)}`;
  return `${body}.${crypto.createHmac("sha256", JWT_SECRET).update(body).digest("base64url")}`;
};
const verify = (token) => {
  const [h, p, s] = (token ?? "").split(".");
  if (!s) return null;
  const expected = crypto.createHmac("sha256", JWT_SECRET).update(`${h}.${p}`).digest("base64url");
  if (expected !== s) return null;
  const claims = JSON.parse(Buffer.from(p, "base64url").toString());
  return claims.exp > Date.now() / 1000 ? claims : null;
};
const now = () => Math.floor(Date.now() / 1000);
const userJson = (u) => ({ id: u.id, aud: "authenticated", role: "authenticated", email: u.email, app_metadata: {}, user_metadata: {}, created_at: "2026-01-01T00:00:00Z" });
const session = (u) => {
  const access_token = sign({ sub: u.id, role: "authenticated", aud: "authenticated", email: u.email, iat: now(), exp: now() + 3600 });
  return { access_token, token_type: "bearer", expires_in: 3600, expires_at: now() + 3600, refresh_token: `rt-${u.id}`, user: userJson(u) };
};
const SERVICE_JWT = () => sign({ role: "service_role", iat: now(), exp: now() + 3600 });

const readBody = (req) => new Promise((resolve) => { const c = []; req.on("data", (d) => c.push(d)); req.on("end", () => resolve(Buffer.concat(c))); });
const send = (res, status, body, headers = {}) => {
  const data = Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(body));
  res.writeHead(status, { "content-type": "application/json", ...cors, ...headers });
  res.end(data);
};
const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*", "access-control-expose-headers": "*" };

/** Resolves the caller: publishable key → anon, secret key → service, user JWT → user. */
function caller(req) {
  const bearer = (req.headers.authorization ?? "").replace(/^Bearer\s+/i, "");
  if (bearer === SECRET_KEY || req.headers.apikey === SECRET_KEY && bearer === "") return { role: "service_role", jwt: SERVICE_JWT() };
  if (!bearer || bearer === ANON_KEY) return { role: "anon", jwt: null };
  const claims = verify(bearer);
  return claims ? { role: claims.role, jwt: bearer, sub: claims.sub } : { role: "invalid", jwt: null };
}

/** Runs a query through PostgREST as the caller so storage follows the same RLS rules. */
async function rest(who, pathAndQuery) {
  const r = await fetch(`${POSTGREST}${pathAndQuery}`, { headers: who.jwt ? { authorization: `Bearer ${who.jwt}` } : {} });
  return r.ok ? r.json() : [];
}

async function canAccessObject(who, objectPath, write) {
  if (who.role === "service_role") return true;
  if (who.role !== "authenticated") return false;
  const owner = objectPath.split("/")[0];
  if (owner === who.sub) return true;
  if (write) return false;
  const profile = await rest(who, `/profiles?select=role&id=eq.${who.sub}`);
  return ["admin", "researcher"].includes(profile[0]?.role);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  if (req.method === "OPTIONS") return send(res, 204, Buffer.alloc(0));
  const who = caller(req);

  // ---- auth ------------------------------------------------------------
  if (url.pathname === "/auth/v1/token") {
    const body = JSON.parse((await readBody(req)).toString() || "{}");
    const grant = url.searchParams.get("grant_type");
    const user = grant === "password" ? USERS.find((u) => u.email === body.email && u.password === body.password)
      : USERS.find((u) => `rt-${u.id}` === body.refresh_token);
    return user ? send(res, 200, session(user)) : send(res, 400, { error: "invalid_grant", error_description: "Invalid login credentials", code: 400, error_code: "invalid_credentials", msg: "Invalid login credentials" });
  }
  if (url.pathname === "/auth/v1/user") {
    const user = USERS.find((u) => u.id === who.sub);
    return user ? send(res, 200, userJson(user)) : send(res, 401, { code: 401, error_code: "no_authorization", msg: "Invalid JWT" });
  }
  if (url.pathname === "/auth/v1/logout") return send(res, 204, Buffer.alloc(0));
  if (url.pathname.startsWith("/auth/v1/")) return send(res, 422, { code: 422, error_code: "not_supported", msg: "Not supported by the dev gateway" });

  // ---- storage ---------------------------------------------------------
  if (url.pathname.startsWith("/storage/v1/object/")) {
    const rest_ = decodeURIComponent(url.pathname.slice("/storage/v1/object/".length));
    if (rest_.startsWith("sign/")) {
      const key = rest_.slice("sign/".length);            // bucket[/path]
      if (req.method === "POST") {
        const body = JSON.parse((await readBody(req)).toString() || "{}");
        const bucket = key.split("/")[0];
        const paths = body.paths ?? [key.split("/").slice(1).join("/")];
        const out = [];
        for (const p of paths) {
          const ok = await canAccessObject(who, p, false);
          out.push(ok ? { path: p, signedURL: `/object/sign/${bucket}/${p}?token=${sign({ p: `${bucket}/${p}`, exp: now() + (body.expiresIn ?? 3600) })}`, error: null } : { path: p, signedURL: null, error: "not found" });
        }
        return send(res, 200, body.paths ? out : out[0]);
      }
      const claims = verify(url.searchParams.get("token"));
      const file = path.join(STORAGE_DIR, key);
      if (!claims || claims.p !== key || !fs.existsSync(file)) return send(res, 400, { error: "invalid signature" });
      return send(res, 200, fs.readFileSync(file), { "content-type": "image/jpeg" });
    }
    const key = rest_.replace(/^authenticated\//, "");
    const objectPath = key.split("/").slice(1).join("/");
    const file = path.join(STORAGE_DIR, path.normalize(key));
    if (!file.startsWith(STORAGE_DIR)) return send(res, 400, { error: "bad path" });
    if (req.method === "POST" || req.method === "PUT") {
      if (!(await canAccessObject(who, objectPath, true))) return send(res, 403, { statusCode: "403", error: "Unauthorized", message: "new row violates row-level security policy" });
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, await readBody(req));
      return send(res, 200, { Key: key, Id: crypto.randomUUID() });
    }
    if (req.method === "GET") {
      if (!(await canAccessObject(who, objectPath, false)) || !fs.existsSync(file)) return send(res, 400, { statusCode: "404", error: "not_found", message: "Object not found" });
      return send(res, 200, fs.readFileSync(file), { "content-type": "image/jpeg" });
    }
    if (req.method === "DELETE") {
      const body = JSON.parse((await readBody(req)).toString() || "{}");
      for (const p of body.prefixes ?? []) if (await canAccessObject(who, p, true)) fs.rmSync(path.join(STORAGE_DIR, key, p), { force: true });
      return send(res, 200, []);
    }
  }

  // ---- rest → PostgREST ------------------------------------------------
  if (url.pathname.startsWith("/rest/v1")) {
    if (who.role === "invalid") return send(res, 401, { message: "JWT expired or invalid" });
    const headers = { ...req.headers };
    delete headers.host; delete headers.authorization; delete headers.apikey; delete headers.connection;
    if (who.jwt) headers.authorization = `Bearer ${who.jwt}`;
    const body = ["GET", "HEAD"].includes(req.method) ? undefined : await readBody(req);
    const upstream = await fetch(`${POSTGREST}${url.pathname.slice("/rest/v1".length) || "/"}${url.search}`, { method: req.method, headers, body });
    const out = Buffer.from(await upstream.arrayBuffer());
    const h = Object.fromEntries([...upstream.headers].filter(([k]) => !["transfer-encoding", "content-encoding", "content-length", "connection"].includes(k)));
    res.writeHead(upstream.status, { ...h, ...cors });
    return res.end(out);
  }
  send(res, 404, { error: "not found" });
});

server.listen(PORT, "127.0.0.1", () => console.log(`dev gateway on http://127.0.0.1:${PORT}`));
