// Admin panel: edits the settings object described in assets/js/video-settings.js and saves it through /api/admin/settings.
// Google Drive itself is only ever read.
(function () {
    var VS = window.VideoSettings, FEATURED = "featured", REMOVED = "removed", REEL_COUNT = 9;
    var $ = function (id) { return document.getElementById(id); };
    var listEl = $("list"), statusEl = $("status"), searchEl = $("search");
    var drive = [], settings, saved, sha, tab, busy = false;

    function api(method, path, body) {
        return fetch(path, { method: method, cache: "no-store", credentials: "same-origin",
            headers: body ? { "Content-Type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined })
            .then(function (r) {
                return r.json().catch(function () { return {}; }).then(function (d) {
                    if (r.ok) return d;
                    var e = new Error(r.status === 429 ? "Too many attempts. Wait a minute and try again." : d.error || "Request failed (" + r.status + ")");
                    e.status = r.status; throw e;
                });
            });
    }
    function show(which) { ["login", "app", "loading"].forEach(function (id) { $(id).hidden = id !== which; }); }
    function el(tag, props, children) {
        var n = document.createElement(tag);
        Object.keys(props || {}).forEach(function (k) { k.indexOf("aria-") === 0 ? n.setAttribute(k, props[k]) : (n[k] = props[k]); });
        (children || []).forEach(function (c) { n.append(c); });
        return n;
    }

    // ---- Settings helpers ----
    function info(id) { return settings.videos[id] || {}; }
    function set(id, key, value) {
        var v = settings.videos[id] || (settings.videos[id] = {});
        if (value) v[key] = value; else delete v[key];
        if (!Object.keys(v).length) delete settings.videos[id];
    }
    function sections() { return VS.arrange(drive, settings); }
    function section(folder) { return sections().filter(function (c) { return c.folder === folder; })[0]; }
    function idsOf(folder) { return section(folder).items.map(function (i) { return i[1]; }); }
    function without(list, id) { return list.filter(function (x) { return x !== id; }); }
    // Put a video first among the pinned ones (pinned) or directly below them
    function place(id, folder, pinned) {
        var rest = without(idsOf(folder), id), at = 0;
        if (!pinned) while (at < rest.length && info(rest[at]).pinned) at++;
        rest.splice(at, 0, id);
        settings.order[folder] = rest;
    }
    function original(id) {
        var found;
        drive.forEach(function (c) { c.items.forEach(function (i) { if (i[1] === id) found = { title: i[0], folder: c.folder }; }); });
        return found;
    }
    function snapshotOf(s) {
        var sorted = {};
        Object.keys(s.videos).sort().forEach(function (id) {
            sorted[id] = {}; Object.keys(s.videos[id]).sort().forEach(function (k) { sorted[id][k] = s.videos[id][k]; });
        });
        return JSON.stringify([sorted, Object.keys(s.order).sort().map(function (k) { return [k, s.order[k]]; }), s.featured]);
    }
    function dirty() { return !!settings && snapshotOf(settings) !== snapshotOf(saved); }
    function status(text, bad) { statusEl.textContent = text; statusEl.className = "status" + (bad ? " bad" : ""); }
    function buttons() { $("save").disabled = $("discard").disabled = busy || !dirty(); }
    function touched() { buttons(); status(dirty() ? "Unsaved changes" : ""); }
    // Redraws the list and keeps keyboard focus on the same control of the same video
    function changed() {
        var a = document.activeElement, li = a && a.closest(".row"), id = li && li.dataset.id;
        var at = li ? [].indexOf.call(li.querySelectorAll("button, select"), a) : -1;
        render(); touched();
        var again = at >= 0 && listEl.querySelector('[data-id="' + id + '"]');
        if (again && again.querySelectorAll("button, select")[at]) again.querySelectorAll("button, select")[at].focus({ preventScroll: true });
    }

    // ---- Rendering ----
    // Rows of the open tab as [item, folder]
    function rows() {
        var out = [], byId = {};
        sections().forEach(function (c) {
            c.items.forEach(function (it) {
                byId[it[1]] = [it, c.folder];
                if (tab === REMOVED ? info(it[1]).removed : tab === c.folder && !info(it[1]).removed) out.push([it, c.folder]);
            });
        });
        if (tab === FEATURED) out = settings.featured.map(function (id) { return byId[id]; }).filter(function (r) { return r && !info(r[0][1]).removed; });
        return out;
    }

    function renderTabs() {
        var all = sections(), removed = 0, featured = 0;
        var tabs = all.map(function (c) {
            var live = 0, total = 0;
            c.items.forEach(function (i) {
                var v = info(i[1]);
                if (settings.featured.indexOf(i[1]) >= 0 && !v.removed) featured++;
                if (v.removed) { removed++; return; }
                total++; if (!v.hidden) live++;
            });
            return [c.folder, c.name + " " + (live === total ? total : live + "/" + total)];
        });
        tabs.push([FEATURED, "★ Featured " + featured], [REMOVED, "Removed " + removed]);
        $("tabs").replaceChildren.apply($("tabs"), tabs.map(function (t) {
            return el("button", { type: "button", textContent: t[1], "aria-current": String(t[0] === tab), onclick: function () {
                tab = t[0]; searchEl.value = ""; render();
            } });
        }));
    }

    function toggle(label, on, act, name) {
        return el("button", { type: "button", textContent: label, "aria-pressed": String(on), "aria-label": label + ": " + name, onclick: function () { act(); changed(); } });
    }

    function row(it, folder, n, canDrag) {
        var id = it[1], v = info(id), orig = original(id);
        var img = el("img", { loading: "lazy", alt: "", src: "/assets/images/posters/" + id + ".jpg" });
        img.onerror = function () { img.onerror = function () { img.remove(); }; img.src = "https://drive.google.com/thumbnail?id=" + id + "&sz=w200"; };
        var title = el("input", { type: "text", value: it[0], maxLength: 150, "aria-label": "Video title", onchange: function () {
            var t = title.value.trim();
            set(id, "title", t && t !== orig.title ? t : "");
            // No redraw here: it would swallow the click that ended the edit
            title.value = info(id).title || orig.title; meta.textContent = metaText(); touched();
        }, onkeydown: function (e) { if (e.key === "Enter") title.blur(); } });
        function metaText() { return [it[2], it[3], info(id).title ? "Drive name: " + orig.title : ""].filter(Boolean).join(" · "); }
        var meta = el("span", { className: "meta", textContent: metaText() });
        var featuredOn = settings.featured.indexOf(id) >= 0, actions = [];

        if (v.removed) {
            actions.push(el("button", { type: "button", textContent: "Restore", "aria-label": "Restore: " + it[0], onclick: function () { set(id, "removed", false); changed(); } }));
        } else {
            var select = el("select", { "aria-label": "Section for " + it[0], onchange: function () {
                var to = select.value;
                settings.order[folder] = without(idsOf(folder), id);
                set(id, "pinned", false);
                set(id, "section", to === orig.folder ? "" : to);
                place(id, to, false); changed();
            } }, drive.map(function (c) { return el("option", { value: c.folder, textContent: c.name, selected: c.folder === folder }); }));
            actions.push(select,
                toggle("Pin", !!v.pinned, function () { set(id, "pinned", !v.pinned); place(id, folder, !!info(id).pinned); }, it[0]),
                toggle("Feature", featuredOn, function () {
                    settings.featured = featuredOn ? without(settings.featured, id) : [id].concat(settings.featured);
                }, it[0]),
                toggle(v.hidden ? "Hidden" : "Visible", !v.hidden, function () { set(id, "hidden", !v.hidden); }, it[0]),
                el("button", { type: "button", textContent: "Remove", "aria-label": "Remove from site: " + it[0], onclick: function () { set(id, "removed", true); changed(); } }));
        }

        var li = el("li", { className: "row" + (v.hidden || v.removed ? " off" : "") }, [
            el("button", { type: "button", className: "handle", textContent: "⠿", disabled: !canDrag, title: "Drag to reorder (or use the arrow keys)", "aria-label": "Reorder " + it[0] }),
            el("span", { className: "num", textContent: n }),
            el("a", { className: "thumb", href: "https://drive.google.com/file/d/" + id + "/view", target: "_blank", rel: "noopener", "aria-label": "Watch " + it[0] }, [img]),
            el("div", { className: "info" }, [title, meta]),
            el("div", { className: "actions" }, actions)
        ]);
        li.dataset.id = id;
        return li;
    }

    function render() {
        renderTabs();
        var q = searchEl.value.trim().toLowerCase(), list = rows(), canDrag = !q && tab !== REMOVED && !busy;
        var nodes = list.map(function (r, i) { return [r, i + 1]; })
            .filter(function (x) { return !q || (x[0][0][0] + " " + x[0][0][2]).toLowerCase().indexOf(q) >= 0; })
            .map(function (x) { return row(x[0][0], x[0][1], x[1], canDrag); });
        listEl.replaceChildren.apply(listEl, nodes.length ? nodes : [el("li", { className: "empty", textContent: q ? "No videos match your search." : tab === FEATURED ? "No featured videos. Press Feature on any video to add it here." : "Nothing here." })]);
        $("hint").textContent = q ? "Clear the search to drag videos." :
            tab === FEATURED ? "Shown first in the Showreel; number 1 is the large card. The Showreel has " + REEL_COUNT + " places, and the newest Best Work videos fill the rest." :
            tab === REMOVED ? "Not shown on the site. The files are still in Google Drive." :
            "Drag ⠿ to reorder. Pinned videos always stay above the others.";
        buttons();
    }

    // ---- Reordering: mouse, touch and keyboard ----
    function commitOrder() {
        var ids = [].map.call(listEl.querySelectorAll(".row"), function (r) { return r.dataset.id; });
        var before = tab === FEATURED ? settings.featured : idsOf(tab);
        var next = ids.concat(before.filter(function (id) { return ids.indexOf(id) < 0; }));
        if (next.join() !== before.join()) { if (tab === FEATURED) settings.featured = next; else settings.order[tab] = next; }
        changed();
    }
    listEl.addEventListener("pointerdown", function (e) {
        var handle = e.target.closest(".handle");
        if (!handle || handle.disabled || e.button) return;
        e.preventDefault();
        var li = handle.closest(".row"), y = e.clientY, frame;
        li.classList.add("dragging");
        // Neighbours move around the dragged row; it is never detached, which would end a touch gesture
        function step() {
            var edge = 90, top = document.querySelector(".bar").offsetHeight;
            if (y < top + edge) scrollBy(0, -14); else if (y > innerHeight - edge) scrollBy(0, 14);
            var p, n, r;
            while ((p = li.previousElementSibling) && (r = p.getBoundingClientRect(), y < r.top + r.height / 2)) li.after(p);
            while ((n = li.nextElementSibling) && (r = n.getBoundingClientRect(), y > r.top + r.height / 2)) li.before(n);
            frame = requestAnimationFrame(step);
        }
        function move(ev) { if (ev.pointerId === e.pointerId) y = ev.clientY; }
        function end(ev) {
            if (ev.pointerId !== e.pointerId) return;
            cancelAnimationFrame(frame);
            document.removeEventListener("pointermove", move);
            document.removeEventListener("pointerup", end);
            document.removeEventListener("pointercancel", end);
            if (ev.type === "pointerup") commitOrder(); else render();
        }
        document.addEventListener("pointermove", move);
        document.addEventListener("pointerup", end);
        document.addEventListener("pointercancel", end);
        frame = requestAnimationFrame(step);
    });
    listEl.addEventListener("keydown", function (e) {
        var handle = e.target.closest(".handle");
        if (!handle || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
        e.preventDefault();
        var li = handle.closest(".row"), id = li.dataset.id;
        if (e.key === "ArrowUp" && li.previousElementSibling) li.after(li.previousElementSibling);
        if (e.key === "ArrowDown" && li.nextElementSibling) li.before(li.nextElementSibling);
        commitOrder();
        var again = listEl.querySelector('[data-id="' + id + '"] .handle'); if (again) again.focus(); // moving the row can drop focus
    });

    // ---- Loading, saving, signing in ----
    function use(d) { settings = VS.normalize(d.settings); saved = JSON.parse(JSON.stringify(settings)); sha = d.sha; }
    function load() {
        show("loading");
        return api("GET", "/api/admin/settings").then(function (d) {
            use(d);
            var snap = window.WORK_DATA || [];
            return api("GET", "/api/drive-work").then(function (live) {
                if (!Array.isArray(live) || !live.length) throw new Error("empty");
                drive = VS.merge(live, snap); $("notice").hidden = true;
            }).catch(function () {
                drive = snap;
                $("notice").textContent = "Google Drive could not be reached, so this is the list from the last sync. Very new uploads may be missing.";
                $("notice").hidden = false;
            });
        }).then(function () {
            tab = tab || (drive[0] && drive[0].folder); show("app"); render(); status("");
        }).catch(function (e) {
            show("login");
            $("loginError").textContent = e.status === 401 ? "" : e.message;
        });
    }
    $("login").addEventListener("submit", function (e) {
        e.preventDefault();
        var b = this.querySelector("button"); b.disabled = true; $("loginError").textContent = "";
        api("POST", "/api/admin/login", { password: $("password").value }).then(function () { $("password").value = ""; return load(); })
            .catch(function (err) { $("loginError").textContent = err.message; }).then(function () { b.disabled = false; });
    });
    $("save").addEventListener("click", function () {
        busy = true; $("app").inert = true; render(); status("Saving…");
        api("PUT", "/api/admin/settings", { settings: settings, sha: sha }).then(function (d) {
            use(d); return ["Saved. The site updates within about 30 seconds."];
        }).catch(function (e) {
            return [e.status === 401 ? "Your session ended. Open /admin in a new tab, sign in, then press Save here again." : e.message, true];
        }).then(function (m) { busy = false; $("app").inert = false; render(); status(m[0], m[1]); });
    });
    $("discard").addEventListener("click", function () {
        if (confirm("Discard all unsaved changes?")) { settings = JSON.parse(JSON.stringify(saved)); changed(); }
    });
    $("logout").addEventListener("click", function () {
        if (dirty() && !confirm("You have unsaved changes. Sign out anyway?")) return;
        api("DELETE", "/api/admin/login").then(function () { settings = null; location.reload(); }).catch(function (e) { status(e.message, true); });
    });
    searchEl.addEventListener("input", render);
    addEventListener("beforeunload", function (e) { if (dirty()) e.preventDefault(); });
    load();
})();
