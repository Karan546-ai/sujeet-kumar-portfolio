// Vercel function, signed-in admin only. GET /api/admin/settings -> { settings, sha }, PUT { settings, sha } saves.
import { json, isAdmin, sameOrigin, readSettings, writeSettings, cleanSettings } from "../../scripts/admin-store.mjs";

async function handle(req) {
    if (!isAdmin(req)) return json({ error: "Please sign in" }, 401);
    try {
        if (req.method === "GET") return json(await readSettings());
        if (!sameOrigin(req)) return json({ error: "Forbidden" }, 403);
        const text = await req.text();
        if (text.length > 700000) return json({ error: "Settings are too large" }, 413);
        let body;
        try { body = JSON.parse(text); } catch { body = null; }
        const settings = cleanSettings(body?.settings);
        if (!settings || typeof body.sha !== "string") return json({ error: "Invalid settings" }, 400);
        const saved = await writeSettings(settings, body.sha);
        if (saved.conflict) return json({ error: "Settings were changed somewhere else. Reload the page and try again." }, 409);
        return json({ settings, sha: saved.sha });
    } catch (e) {
        return json({ error: String(e.message || e) }, 502);
    }
}

export { handle as GET, handle as PUT };
