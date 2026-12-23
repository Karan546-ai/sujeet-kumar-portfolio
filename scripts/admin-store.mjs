// Shared by the admin functions: sign-in cookie + reading/writing video-settings.json in the GitHub repo.
// Environment variables (Vercel > Project > Settings > Environment Variables):
//   ADMIN_PASSWORD  password for /admin (10+ characters)
//   GITHUB_TOKEN    fine-grained token limited to this repo, permission "Contents: Read and write"
//   GITHUB_REPO / GITHUB_BRANCH  optional overrides
import crypto from "node:crypto";

const FILE = "assets/data/video-settings.json";
const COOKIE = "admin_session";
const SESSION_HOURS = 12;
const env = k => process.env[k] || "";
const sha256 = s => crypto.createHash("sha256").update(s).digest();

export const json = (body, status = 200, headers = {}) =>
    Response.json(body, { status, headers: { "Cache-Control": "no-store", ...headers } });

// ---- Sign-in ----
export function configError() {
    if (env("ADMIN_PASSWORD").length < 10) return "ADMIN_PASSWORD is missing or shorter than 10 characters in the Vercel environment variables.";
    if (!env("GITHUB_TOKEN")) return "GITHUB_TOKEN is missing in the Vercel environment variables.";
    return null;
}
export const passwordOk = p => typeof p === "string" && !configError() && crypto.timingSafeEqual(sha256(p), sha256(env("ADMIN_PASSWORD")));
// Changing the password or the token signs everyone out
const sign = exp => crypto.createHmac("sha256", sha256(env("ADMIN_PASSWORD") + "\0" + env("GITHUB_TOKEN"))).update("admin." + exp).digest("base64url");

const cookie = (value, maxAge) => `${COOKIE}=${value}; Path=/api/admin; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Strict`;
export function sessionCookie() {
    const exp = Date.now() + SESSION_HOURS * 3600e3;
    return cookie(`${exp}.${sign(exp)}`, SESSION_HOURS * 3600);
}
export const clearedCookie = () => cookie("", 0);

export function isAdmin(req) {
    if (configError()) return false;
    const m = (req.headers.get("cookie") || "").match(new RegExp(`(?:^|;\\s*)${COOKIE}=(\\d+)\\.([\\w-]+)`));
    if (!m || +m[1] < Date.now()) return false;
    return crypto.timingSafeEqual(sha256(m[2]), sha256(sign(m[1])));
}
// Browsers always send Origin on POST/PUT/DELETE; refuse anything from another site
export function sameOrigin(req) {
    try { return new URL(req.headers.get("origin")).host === (req.headers.get("host") || new URL(req.url).host); }
    catch { return false; }
}

// ---- Settings file in the repo ----
const contentsUrl = () => `${env("GITHUB_API_URL") || "https://api.github.com"}/repos/${env("GITHUB_REPO") || "Karan546-ai/sujeet-kumar-portfolio"}/contents/${FILE}`;
const branch = () => env("GITHUB_BRANCH") || "main";
const github = (url, init = {}, timeout = 8000) => fetch(url, { ...init, signal: AbortSignal.timeout(timeout), headers: {
    Authorization: `Bearer ${env("GITHUB_TOKEN")}`, Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "portfolio-admin", "Content-Type": "application/json"
} });

export async function readSettings(timeout) {
    const res = await github(`${contentsUrl()}?ref=${encodeURIComponent(branch())}`, {}, timeout);
    if (res.status === 404) throw new Error(`GitHub could not find ${FILE}. Check that the token has access to the repo and the file is pushed.`);
    if (!res.ok) throw new Error(`GitHub answered ${res.status} while reading the settings`);
    const f = await res.json();
    return { settings: JSON.parse(Buffer.from(f.content, "base64").toString("utf8")), sha: f.sha };
}

// "[skip deploy]" is honoured by ignoreCommand in vercel.json: the site reads settings live, so a save needs no deploy
export async function writeSettings(settings, sha) {
    const res = await github(contentsUrl(), { method: "PUT", body: JSON.stringify({
        message: "Update video settings from the admin panel [skip deploy]", branch: branch(), sha,
        content: Buffer.from(JSON.stringify(settings, null, 1) + "\n").toString("base64")
    }) });
    if (res.status === 409 || res.status === 422) return { conflict: true };
    if (!res.ok) throw new Error(`GitHub answered ${res.status} while saving. Check the token's "Contents: Read and write" permission.`);
    return { sha: (await res.json()).content.sha };
}

// Keeps only known fields, so nothing unexpected ends up in the file the public site loads
const isId = s => typeof s === "string" && /^[\w-]{10,100}$/.test(s);
const isObj = o => !!o && typeof o === "object" && !Array.isArray(o);
const idList = a => Array.isArray(a) ? [...new Set(a.filter(isId))] : [];
export function cleanSettings(input) {
    if (!isObj(input) || !isObj(input.videos) || !isObj(input.order) || !Array.isArray(input.featured)) return null;
    const videos = {}, order = {};
    for (const [id, v] of Object.entries(input.videos)) {
        if (!isId(id) || !isObj(v)) continue;
        const o = {};
        for (const k of ["hidden", "removed", "pinned"]) if (v[k] === true) o[k] = true;
        if (isId(v.section)) o.section = v.section;
        if (typeof v.title === "string" && v.title.trim()) o.title = v.title.trim().slice(0, 150);
        if (Object.keys(o).length) videos[id] = o;
    }
    for (const [folder, ids] of Object.entries(input.order)) if (isId(folder) && Array.isArray(ids)) order[folder] = idList(ids);
    return { version: 1, videos, order, featured: idList(input.featured) };
}
