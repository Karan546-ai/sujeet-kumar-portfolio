// GET /api/drive-work on Vercel: the same live Drive listing as the Netlify function, with Vercel's cache header
import listing from "../netlify/functions/drive-work.mjs";

export async function GET() {
    const res = await listing();
    if (res.ok) res.headers.set("Cache-Control", "public, max-age=0, s-maxage=60, stale-while-revalidate=600");
    return res;
}
