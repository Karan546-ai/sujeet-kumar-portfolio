// Applies the Admin Panel settings (assets/data/video-settings.json) to the Google Drive listing.
// Shared by the public site (work-library.js) and the admin panel (admin/admin.js) so both always agree on the order.
// Listing: [{ name, folder, items: [[title, fileId, tag, date], ...] }]
// Settings: { videos: { fileId: { hidden, removed, pinned, section, title } }, order: { folderId: [fileId] }, featured: [fileId] }
window.VideoSettings = (function () {
    function normalize(s) {
        s = s || {};
        return { version: 1, videos: s.videos || {}, order: s.order || {}, featured: s.featured || [] };
    }
    function byDate(a, b) { return b[3] < a[3] ? -1 : b[3] > a[3] ? 1 : 0; }

    // Live data keeps the snapshot's category names and order, and fills in dates Drive didn't show
    function merge(live, snap) {
        var byFolder = {}, dates = {}, order = snap.map(function (c) { return c.folder; });
        snap.forEach(function (c) { byFolder[c.folder] = c; c.items.forEach(function (i) { dates[i[1]] = i[3]; }); });
        var todayIso = new Date().toISOString().slice(0, 10);
        return live.map(function (c) {
            var prev = byFolder[c.folder];
            return { name: prev ? prev.name : c.name, folder: c.folder, items: c.items.map(function (i) {
                return [i[0], i[1], i[2], i[3] || dates[i[1]] || todayIso];
            }).sort(byDate) };
        }).sort(function (a, b) { return ((order.indexOf(a.folder) + 1) || 999) - ((order.indexOf(b.folder) + 1) || 999); });
    }

    // Every video in its chosen section: pinned first, then videos the admin has not ordered yet
    // (new uploads, newest first), then the custom order. Includes hidden and removed videos.
    function arrange(src, settings) {
        var s = normalize(settings), byFolder = {};
        var out = src.map(function (c) { return (byFolder[c.folder] = { name: c.name, folder: c.folder, items: [] }); });
        src.forEach(function (c) {
            c.items.forEach(function (it) {
                var v = s.videos[it[1]] || {};
                (byFolder[v.section] || byFolder[c.folder]).items.push([v.title || it[0], it[1], it[2], it[3]]);
            });
        });
        out.forEach(function (c) {
            var pos = {};
            (s.order[c.folder] || []).forEach(function (id, i) { pos[id] = i; });
            function group(it) { return (s.videos[it[1]] || {}).pinned ? 0 : it[1] in pos ? 2 : 1; }
            c.items.sort(function (a, b) {
                var g = group(a) - group(b);
                if (g) return g;
                var pa = a[1] in pos ? pos[a[1]] : -1, pb = b[1] in pos ? pos[b[1]] : -1;
                return pa - pb || byDate(a, b);
            });
        });
        return out;
    }

    // What visitors see: hidden and removed videos dropped, sections left without videos dropped
    function publicView(src, settings) {
        var s = normalize(settings);
        return arrange(src, s).map(function (c) {
            return { name: c.name, folder: c.folder, items: c.items.filter(function (it) {
                var v = s.videos[it[1]] || {};
                return !v.hidden && !v.removed;
            }) };
        }).filter(function (c) { return c.items.length; });
    }

    // Featured videos (already filtered by publicView) in the admin's order
    function featured(view, settings) {
        var byId = {};
        view.forEach(function (c) { c.items.forEach(function (it) { byId[it[1]] = it; }); });
        return normalize(settings).featured.map(function (id) { return byId[id]; }).filter(Boolean);
    }

    return { normalize: normalize, byDate: byDate, merge: merge, arrange: arrange, publicView: publicView, featured: featured };
})();
