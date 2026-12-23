// Vercel function. GET /api/video-settings: the current admin settings as a script, loaded by index.html before work-library.js
// so hidden videos are never painted. If GitHub can't be reached, the copy from the last deploy is used.
import { readSettings } from "../scripts/admin-store.mjs";

export async function GET(req) {
    let settings, ttl = 30;
    try { settings = (await readSettings(3000)).settings; }
    catch (e) {
        console.warn("video-settings: using the deployed copy:", e.message);
        ttl = 10;
        settings = await fetch(new URL("/assets/data/video-settings.json", req.url), { signal: AbortSignal.timeout(3000) })
            .then(r => r.ok ? r.json() : null).catch(() => null);
    }
    return new Response(settings ? `window.VIDEO_SETTINGS=${JSON.stringify(settings)};` : "/* settings unavailable */", { headers: {
        "Content-Type": "application/javascript; charset=utf-8",
        "Cache-Control": `public, max-age=0, s-maxage=${ttl}`
    } });
}
