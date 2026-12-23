// Admin panel: edits the settings object described in assets/js/video-settings.js and saves it through /api/admin/settings.
// Google Drive itself is only ever read.
(function () {
    var VS = window.VideoSettings, FEATURED = "featured", REMOVED = "removed", REEL_COUNT = 9;
    var $ = function (id) { return document.getElementById(id); };
    var listEl = $("list"), statusEl = $("status"), searchEl = $("search");
    var drive = [], settings, saved, sha, tab;
    // base: the settings last saved or being saved; undo: the state before the last move to another section
    var base, undo = null, saving = false, again = false, saveText = "", toastTimer;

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
    function copy(s) { return JSON.parse(JSON.stringify(s)); }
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
    function buttons() { $("save").disabled = $("discard").disabled = !dirty() || (saving && snapshotOf(settings) === base); }
    // Any further edit ends the chance to undo the last move
    function touched(keepUndo) {
        if (!keepUndo && undo) { undo = null; hideToast(); }
        buttons(); status(saving && snapshotOf(settings) === base ? "Saving…" : dirty() ? "Unsaved changes" : "");
    }
    // Redraws the list and keeps keyboard focus on the same control of the same video
    function changed(keepUndo) {
        var a = document.activeElement, li = a && a.closest(".row"), id = li && li.dataset.id;
        var at = li ? [].indexOf.call(li.querySelectorAll("button, select"), a) : -1;
        render(); touched(keepUndo);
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
            return [c.folder, c.name + " " + (live === total ? total : live + "/" + total), true];
        });
        tabs.push([FEATURED, "★ Featured " + featured], [REMOVED, "Removed " + removed]);
        $("tabs").replaceChildren.apply($("tabs"), tabs.map(function (t) {
            var b = el("button", { type: "button", textContent: t[1], "aria-current": String(t[0] === tab), onclick: function () {
                tab = t[0]; searchEl.value = ""; render();
            } });
            if (t[2]) b.dataset.folder = t[0]; // videos can be dropped here
            return b;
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
                moveTo(id, select.value);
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
        li.dataset.pinned = v.pinned ? "1" : "";
        return li;
    }

    function render() {
        renderTabs();
        var q = searchEl.value.trim().toLowerCase(), list = rows(), canDrag = !q && tab !== REMOVED;
        var nodes = list.map(function (r, i) { return [r, i + 1]; })
            .filter(function (x) { return !q || (x[0][0][0] + " " + x[0][0][2]).toLowerCase().indexOf(q) >= 0; })
            .map(function (x) { return row(x[0][0], x[0][1], x[1], canDrag); });
        listEl.replaceChildren.apply(listEl, nodes.length ? nodes : [el("li", { className: "empty", textContent: q ? "No videos match your search." : tab === FEATURED ? "No featured videos. Press Feature on any video to add it here." : "Nothing here." })]);
        $("hint").textContent = q ? "Clear the search to drag videos." :
            tab === FEATURED ? "Shown first in the Showreel; number 1 is the large card. The Showreel has " + REEL_COUNT + " places, and the newest Best Work videos fill the rest." :
            tab === REMOVED ? "Not shown on the site. The files are still in Google Drive." :
            "Drag ⠿ to reorder, or drop it on another section above to move it there. Hold over a section to open it and pick the exact place. Pinned videos stay on top.";
        buttons();
    }

    // ---- Moving a video to another section ----
    function folderOf(id) {
        return sections().filter(function (c) { return c.items.some(function (i) { return i[1] === id; }); })[0].folder;
    }
    // Only the section and the order change; pin, visibility, featured and title stay with the video.
    // ids: the wanted order of the destination (from the list), or nothing for the top of its group.
    function moveTo(id, to, ids) {
        var from = folderOf(id), before = copy(settings), clean = snapshotOf(settings) === base;
        if (from === to) return;
        var item = section(from).items.filter(function (i) { return i[1] === id; })[0], dest = section(to);
        var twin = dest.items.some(function (i) { return i[0].toLowerCase() === item[0].toLowerCase() && !info(i[1]).removed; });
        settings.order[from] = without(idsOf(from), id);
        Object.keys(settings.order).forEach(function (f) { settings.order[f] = without(settings.order[f], id); });
        set(id, "section", to === original(id).folder ? "" : to);
        if (ids) settings.order[to] = ids.concat(idsOf(to).filter(function (x) { return ids.indexOf(x) < 0; }));
        else place(id, to, !!info(id).pinned);
        undo = { settings: before, tab: from };
        changed(true);
        flash(id);
        var text = "Moved “" + item[0] + "” to " + dest.name + "." + (twin ? " That section already has a video with this title." : "");
        // A move saves itself, unless that would also publish other edits the admin has not saved yet
        if (clean) save(text); else notify(text + " Press Save changes to publish it with your other edits.");
    }
    function undoMove() {
        var clean = snapshotOf(settings) === base;
        settings = undo.settings; tab = undo.tab; searchEl.value = "";
        changed();
        if (clean) save("Move undone."); else notify("Move undone.");
    }
    function flash(id) {
        var li = listEl.querySelector('[data-id="' + id + '"]');
        if (li) li.classList.add("moved");
    }

    // ---- Drag and drop: mouse and touch, within a section and across sections ----
    var HOLD_MS = 650, calm = matchMedia("(prefers-reduced-motion: reduce)"), drag = null;
    function listIds() { return [].map.call(listEl.querySelectorAll(".row"), function (r) { return r.dataset.id; }); }
    function commitOrder() {
        var ids = listIds(), before = tab === FEATURED ? settings.featured : idsOf(tab);
        var next = ids.concat(before.filter(function (id) { return ids.indexOf(id) < 0; }));
        if (next.join() === before.join()) return render();
        if (tab === FEATURED) settings.featured = next; else settings.order[tab] = next;
        changed();
    }
    // Move a neighbour across the dragged row and let it slide into its new place
    function swap(row, act) {
        var y = row.offsetTop; act();
        if (!calm.matches) row.animate([{ transform: "translateY(" + (y - row.offsetTop) + "px)" }, { transform: "none" }], { duration: 160, easing: "ease-out" });
    }
    function markTabs() {
        document.querySelectorAll("#tabs button").forEach(function (b) {
            b.classList.toggle("target", !!drag && drag.started && drag.from !== FEATURED && !!b.dataset.folder);
            b.classList.toggle("over", !!drag && !!drag.over && b.dataset.folder === drag.over);
        });
        if (drag && drag.ghost) {
            var to = drag.over || tab;
            drag.ghost.lastChild.textContent = drag.from !== FEATURED && to !== drag.from ? "Move to " + section(to).name : "Reorder";
        }
    }
    // Shows another section while the drag goes on, with the dragged row as the drop indicator
    function openWhileDragging(folder) {
        tab = folder; render();
        var li = listEl.querySelector('[data-id="' + drag.id + '"]');
        if (!li) {
            li = row(drag.item, folder, "", true);
            var others = [].slice.call(listEl.querySelectorAll(".row"));
            if (!others.length) listEl.replaceChildren(li);
            else {
                var next = drag.pinned ? others[0] : others.filter(function (r) { return !r.dataset.pinned; })[0];
                if (next) next.before(li); else others[others.length - 1].after(li);
            }
        }
        li.classList.add("dragging");
        drag.li = li; drag.over = null;
        scrollTo(0, 0);
        markTabs();
    }
    function startDrag() {
        drag.started = true;
        drag.li.classList.add("dragging");
        document.body.classList.add("is-dragging");
        var img = drag.li.querySelector("img"), pic = el("span", { className: "thumb" }, img ? [img.cloneNode()] : []);
        drag.ghost = el("div", { className: "ghost" }, [pic, el("strong", { textContent: drag.item[0] }), el("span")]);
        drag.ghost.setAttribute("aria-hidden", "true");
        document.body.append(drag.ghost);
        markTabs();
    }
    function step(now) {
        if (!drag) return;
        drag.frame = requestAnimationFrame(step);
        if (!drag.started) {
            if (Math.abs(drag.x - drag.x0) + Math.abs(drag.y - drag.y0) < 5) return;
            startDrag();
        }
        var g = drag.ghost, x = drag.x, y = drag.y;
        g.style.transform = "translate(" + Math.max(8, Math.min(x + 16, innerWidth - g.offsetWidth - 8)) + "px," + Math.min(y + 16, innerHeight - g.offsetHeight - 8) + "px)";

        var hit = drag.from !== FEATURED && document.elementFromPoint(x, y), button = hit && hit.closest("#tabs [data-folder]");
        var over = button && button.dataset.folder !== tab ? button.dataset.folder : null;
        if (over !== drag.over) { drag.over = over; drag.since = now; markTabs(); }
        if (over && now - drag.since > HOLD_MS) return openWhileDragging(over);

        var top = $("top").offsetHeight, edge = 70;
        if (y < top) return; // over the header: choosing a section, not a position
        if (y < top + edge) scrollBy(0, -14); else if (y > innerHeight - edge) scrollBy(0, 14);
        // Pinned videos stay above the others, so the indicator only moves within its own group
        var li = drag.li, at = y + scrollY, r;
        function free(r) { return r && (tab === FEATURED || r.dataset.pinned === li.dataset.pinned); }
        while (free(r = li.previousElementSibling) && at < r.offsetTop + r.offsetHeight / 2) swap(r, function () { li.after(r); });
        while (free(r = li.nextElementSibling) && at > r.offsetTop + r.offsetHeight / 2) swap(r, function () { li.before(r); });
    }
    function endDrag(drop) {
        var d = drag;
        if (!d) return;
        cancelAnimationFrame(d.frame);
        drag = null;
        if (d.ghost) d.ghost.remove();
        document.body.classList.remove("is-dragging");
        markTabs();
        if (!d.started) return;
        if (drop && d.over && d.over !== d.from) return moveTo(d.id, d.over);
        if (drop && !d.over && tab === d.from) return commitOrder();
        if (drop && !d.over) return moveTo(d.id, tab, listIds());
        // Cancelled, or dropped back on its own section: everything as it was
        tab = d.from; render(); scrollTo(0, d.scroll);
    }
    listEl.addEventListener("pointerdown", function (e) {
        var handle = e.target.closest(".handle");
        if (!handle || handle.disabled || e.button || drag) return;
        e.preventDefault();
        var li = handle.closest(".row"), id = li.dataset.id;
        var item = rows().filter(function (r) { return r[0][1] === id; })[0][0];
        drag = { id: id, item: item, li: li, from: tab, pinned: !!info(id).pinned, pointer: e.pointerId, scroll: scrollY,
            x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY, over: null, started: false };
        // The list keeps the pointer, so a touch goes on even when the dragged row is redrawn in another section
        try { listEl.setPointerCapture(e.pointerId); } catch (err) { /* pointer already gone */ }
        drag.frame = requestAnimationFrame(step);
    });
    document.addEventListener("pointermove", function (e) { if (drag && e.pointerId === drag.pointer) { drag.x = e.clientX; drag.y = e.clientY; } });
    document.addEventListener("pointerup", function (e) { if (drag && e.pointerId === drag.pointer) endDrag(true); });
    document.addEventListener("pointercancel", function (e) { if (drag && e.pointerId === drag.pointer) endDrag(false); });
    document.addEventListener("keydown", function (e) { if (drag && e.key === "Escape") { e.preventDefault(); endDrag(false); } });
    addEventListener("blur", function () { endDrag(false); });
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

    // ---- Saving ----
    // One save at a time. Edits stay in the panel until GitHub confirms them, and after a failure too.
    function put(sent) {
        return api("PUT", "/api/admin/settings", { settings: sent, sha: sha }).catch(function (e) {
            if (e.status !== 409) throw e;
            // An earlier attempt may have been saved although its answer never arrived
            return api("GET", "/api/admin/settings").then(function (d) {
                if (snapshotOf(VS.normalize(d.settings)) === snapshotOf(sent)) return d;
                throw e;
            });
        });
    }
    function save(text) {
        base = snapshotOf(settings);
        saveText = text || "";
        if (saving) { again = true; notify(saveText + " Saving…"); return; }
        saving = true; again = false;
        var sent = copy(settings);
        buttons(); status("Saving…");
        if (saveText) notify(saveText + " Saving…");
        put(sent).then(function (d) {
            saved = VS.normalize(d.settings); sha = d.sha; saving = false;
            if (again) return save(saveText);
            if (snapshotOf(settings) === snapshotOf(sent)) settings = copy(saved);
            base = snapshotOf(saved);
            buttons(); status(dirty() ? "Unsaved changes" : "All changes saved");
            notify((saveText + " Saved. The site updates within about 30 seconds.").trim(), "good");
        }).catch(function (e) {
            saving = again = false; base = snapshotOf(saved);
            buttons(); status("Not saved", true);
            var why = e.status === 401 ? "Your session ended. Open /admin in a new tab, sign in, then press Try again here."
                : e.status ? e.message : "No connection to the server.";
            notify("Not saved. " + why + " Your changes are still here.", "bad");
        });
    }
    // Message at the bottom of the screen: kind is "good" (hides itself), "bad" (offers another try) or nothing
    function notify(text, kind) {
        clearTimeout(toastTimer);
        var parts = [el("span", { textContent: text })];
        if (kind === "bad") parts.push(el("button", { type: "button", textContent: "Try again", onclick: function () { save(); } }));
        if (undo) parts.push(el("button", { type: "button", textContent: "Undo move", onclick: undoMove }));
        parts.push(el("button", { type: "button", textContent: "✕", "aria-label": "Close message", onclick: hideToast }));
        $("toast").className = "toast" + (kind ? " " + kind : "");
        $("toast").replaceChildren.apply($("toast"), parts);
        if (kind === "good") toastTimer = setTimeout(hideToast, undo ? 15000 : 6000);
    }
    function hideToast() { clearTimeout(toastTimer); $("toast").replaceChildren(); }

    // ---- Loading and signing in ----
    function use(d) { settings = VS.normalize(d.settings); saved = copy(settings); base = snapshotOf(saved); sha = d.sha; }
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
    function showPassword(on) {
        $("password").type = on ? "text" : "password";
        $("showPassword").textContent = on ? "Hide" : "Show";
        $("showPassword").setAttribute("aria-label", on ? "Hide password" : "Show password");
    }
    $("showPassword").addEventListener("click", function () { showPassword($("password").type === "password"); $("password").focus(); });
    $("login").addEventListener("submit", function (e) {
        e.preventDefault();
        showPassword(false);
        var b = this.querySelector("[type=submit]"); b.disabled = true; $("loginError").textContent = "";
        api("POST", "/api/admin/login", { password: $("password").value }).then(function () { $("password").value = ""; return load(); })
            .catch(function (err) { $("loginError").textContent = err.message; }).then(function () { b.disabled = false; });
    });
    $("save").addEventListener("click", function () { save(); });
    $("discard").addEventListener("click", function () {
        if (confirm("Discard all unsaved changes?")) { settings = copy(saved); if (!saving) base = snapshotOf(saved); changed(); }
    });
    $("logout").addEventListener("click", function () {
        if (dirty() && !confirm("You have unsaved changes. Sign out anyway?")) return;
        api("DELETE", "/api/admin/login").then(function () { settings = null; location.reload(); }).catch(function (e) { status(e.message, true); });
    });
    searchEl.addEventListener("input", render);
    addEventListener("beforeunload", function (e) { if (dirty()) e.preventDefault(); });
    load();
})();
