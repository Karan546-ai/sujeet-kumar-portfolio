// Vercel function. POST /api/admin/login { password } signs in, DELETE signs out
import { json, configError, passwordOk, sameOrigin, sessionCookie, clearedCookie } from "../../scripts/admin-store.mjs";

export async function DELETE(req) {
    if (!sameOrigin(req)) return json({ error: "Forbidden" }, 403);
    return json({ ok: true }, 200, { "Set-Cookie": clearedCookie() });
}

export async function POST(req) {
    if (!sameOrigin(req)) return json({ error: "Forbidden" }, 403);
    const problem = configError();
    if (problem) return json({ error: "Admin panel is not set up yet: " + problem }, 503);
    const body = await req.json().catch(() => null);
    if (!passwordOk(body?.password)) {
        await new Promise(r => setTimeout(r, 700));
        return json({ error: "Wrong password" }, 401);
    }
    return json({ ok: true }, 200, { "Set-Cookie": sessionCookie() });
}
