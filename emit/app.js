// EMIT felmérő – alkalmazáslogika: tárolás (IndexedDB), felületek, munkafájl, Word-letöltés.
// Függőségek: schema.js (SCHEMA és segédek), export-docx.js (EMIT_DOCX), vendor/jszip.min.js.

(function () {
  "use strict";

  const APP_MIME_DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
  const METER_KEYS_LIST = METER_KEYS;
  const DOC_INDEX = SCHEMA.length; // a 8. „Dokumentum” szakasz indexe

  // ---------- kis DOM-segéd ----------
  function el(tag, attrs, ...kids) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === null || v === undefined || v === false) continue;
      if (k === "class") n.className = v;
      else if (k === "text") n.textContent = v;
      else if (k.startsWith("on") && typeof v === "function") n.addEventListener(k.slice(2), v);
      else n.setAttribute(k, v === true ? "" : String(v));
    }
    for (const kid of kids.flat()) {
      if (kid === null || kid === undefined || kid === false) continue;
      n.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
    }
    return n;
  }
  const $ = (sel, root) => (root || document).querySelector(sel);

  function pad(n) { return String(n).padStart(2, "0"); }
  function fmtDateTime(ts) {
    if (!ts) return "–";
    const d = new Date(ts);
    return d.getFullYear() + ". " + pad(d.getMonth() + 1) + ". " + pad(d.getDate()) + ". " + pad(d.getHours()) + ":" + pad(d.getMinutes());
  }
  function fmtHM(ts) { const d = new Date(ts); return pad(d.getHours()) + ":" + pad(d.getMinutes()); }
  function isoDay(dt) { return dt.getFullYear() + "-" + pad(dt.getMonth() + 1) + "-" + pad(dt.getDate()); }
  function uid() { return "S" + Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
  function slug(s) {
    return String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "")
      .replace(/[^A-Za-z0-9]+/g, "_").replace(/^_+|_+$/g, "") || "felmeres";
  }
  function kb(bytes) { return bytes < 1024 * 1024 ? Math.max(1, Math.round(bytes / 1024)) + " kB" : (bytes / 1048576).toFixed(1) + " MB"; }

  // ---------- tárolás: IndexedDB, memóriás tartalék ----------
  const Store = (function () {
    const DB_NAME = "emit-felmero";
    let dbp = null;
    let usingDb = false;
    const mem = { surveys: new Map(), kv: new Map() };

    function openDb() {
      if (!dbp) {
        dbp = new Promise((res, rej) => {
          const r = indexedDB.open(DB_NAME, 1);
          r.onupgradeneeded = () => {
            const db = r.result;
            if (!db.objectStoreNames.contains("surveys")) db.createObjectStore("surveys", { keyPath: "id" });
            if (!db.objectStoreNames.contains("kv")) db.createObjectStore("kv", { keyPath: "key" });
          };
          r.onsuccess = () => res(r.result);
          r.onerror = () => rej(r.error);
          r.onblocked = () => rej(new Error("blocked"));
        });
      }
      return dbp;
    }

    function req(store, mode, fn) {
      return openDb().then((db) => new Promise((res, rej) => {
        const t = db.transaction(store, mode);
        const r = fn(t.objectStore(store));
        t.oncomplete = () => res(r ? r.result : undefined);
        t.onerror = () => rej(t.error);
        t.onabort = () => rej(t.error || new Error("abort"));
      }));
    }

    function withTimeout(p, ms) {
      return Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), ms))]);
    }

    async function init() {
      try {
        await withTimeout((async () => {
          await req("kv", "readwrite", (s) => s.put({ key: "__probe__", t: Date.now() }));
          const v = await req("kv", "readonly", (s) => s.get("__probe__"));
          if (!v) throw new Error("probe");
        })(), 5000);
        usingDb = true;
      } catch (e) {
        usingDb = false;
      }
      try {
        if (navigator.storage && navigator.storage.persist) await navigator.storage.persist();
      } catch (e) { /* nem baj */ }
      return usingDb;
    }

    async function get(store, key) {
      if (!usingDb) return mem[store].get(key) || null;
      return (await req(store, "readonly", (s) => s.get(key))) || null;
    }
    async function getAll(store) {
      if (!usingDb) return [...mem[store].values()];
      return (await req(store, "readonly", (s) => s.getAll())) || [];
    }
    async function put(store, val) {
      const key = store === "kv" ? val.key : val.id;
      if (!usingDb) { mem[store].set(key, val); return; }
      await req(store, "readwrite", (s) => s.put(val));
    }
    async function del(store, key) {
      if (!usingDb) { mem[store].delete(key); return; }
      await req(store, "readwrite", (s) => s.delete(key));
    }
    async function kvGet(key) { const r = await get("kv", key); return r ? r.value : null; }
    async function kvSet(key, value) { await put("kv", { key, value }); }

    return { init, get, getAll, put, del, kvGet, kvSet, persistent: () => usingDb };
  })();

  // ---------- állapot ----------
  const S = {
    view: "home",
    survey: null,       // az aktuális felmérés rekordja
    sectionIdx: 0,
    settings: {},
    lastDoc: null,      // utolsó generált Word-fájl (újraletöltéshez)
    saveTimer: null,
    savedAt: 0,
    refs: {},           // mezőhivatkozások: key -> DOM
    secRefs: [],        // szakasz-hivatkozások
    warnMap: {},
    lastWorkfileName: "",
  };

  // ---------- mentés ----------
  function isDirty(sv) { return !!sv && (sv.updatedAt || 0) > (sv.workfileAt || 0); }

  function touch() {
    if (!S.survey) return;
    S.survey.updatedAt = Date.now();
    clearTimeout(S.saveTimer);
    S.saveTimer = setTimeout(saveNow, 500);
    setStatus("Mentés…", "");
    refresh();
  }

  async function saveNow() {
    clearTimeout(S.saveTimer);
    if (!S.survey) return;
    try {
      await Store.put("surveys", S.survey);
      S.savedAt = Date.now();
      setStatus(Store.persistent() ? "✓ mentve a telefonon " + fmtHM(S.savedAt) : "Csak ezen a lapon van meg – mentsd a 💾 munkafájlt", Store.persistent() ? "ok" : "bad");
      if (S.survey) await Store.kvSet("lastOpen", { id: S.survey.id, section: S.sectionIdx });
    } catch (e) {
      setStatus("Hiba a mentéskor. Mentsd a 💾 munkafájlt.", "bad");
    }
    refreshDirtyButton();
  }

  function setStatus(text, kind) {
    const n = $("#status");
    if (!n) return;
    n.textContent = text;
    n.className = "status " + (kind || "");
  }

  // ---------- letöltés és megosztás ----------
  function downloadBlob(blob, filename, mime) {
    const typed = new Blob([blob], { type: mime || blob.type || "application/octet-stream" });
    const url = URL.createObjectURL(typed);
    const a = el("a", { href: url, download: filename });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }

  function canShareFile(blob, filename, mime) {
    try {
      const f = new File([blob], filename, { type: mime });
      return !!(navigator.canShare && navigator.canShare({ files: [f] })) ? f : null;
    } catch (e) { return null; }
  }

  // ---------- munkafájl ----------
  async function exportWorkfile(sv) {
    const name = "EMIT-munkafajl_" + slug(sv.data.rovid_nev || sv.data.nev) + "_" + isoDay(new Date()) + ".json";
    const payload = {
      format: "EMIT-munkafajl",
      version: 1,
      exportedAt: new Date().toISOString(),
      survey: { id: sv.id, createdAt: sv.createdAt, updatedAt: sv.updatedAt, data: sv.data },
    };
    const blob = new Blob([JSON.stringify(payload)], { type: "application/json" });
    downloadBlob(blob, name, "application/json");
    sv.workfileAt = Date.now();
    await Store.put("surveys", sv);
    S.lastWorkfileName = name + " (" + kb(blob.size) + ")";
    toast("Munkafájl letöltve: " + name + " (" + kb(blob.size) + "). Ezt nem kell megnyitni: a „📂 Betöltés fájlból” gombbal használható.", "ok");
    if (S.view === "home") renderHome();
    else refreshDirtyButton();
  }

  async function importFile(file) {
    let obj;
    try {
      obj = JSON.parse(await file.text());
    } catch (e) {
      toast("Ez nem EMIT munkafájl (hibás vagy nem JSON-fájl). Ellenőrizze, hogy a munkafájlt választotta.", "bad");
      return;
    }
    if (!obj || obj.format !== "EMIT-munkafajl" || !obj.survey || typeof obj.survey.data !== "object") {
      toast("Ez nem EMIT munkafájl. A munkafájl neve: EMIT-munkafajl_…json", "bad");
      return;
    }
    if (obj.version > 1) { toast("Ez újabb verziójú munkafájl. Frissítse az alkalmazást.", "bad"); return; }
    const sv = obj.survey;
    const existing = await Store.get("surveys", sv.id);
    const rec = {
      id: sv.id || uid(),
      createdAt: sv.createdAt || Date.now(),
      updatedAt: sv.updatedAt || Date.now(),
      workfileAt: Date.now(),
      data: sv.data,
    };
    if (existing) {
      const overwrite = confirm(
        "Ez a felmérés már van a telefonon.\n\n" +
        "Meglévő módosítása: " + fmtDateTime(existing.updatedAt) + "\n" +
        "A munkafájlban: " + fmtDateTime(sv.updatedAt) + "\n\n" +
        "OK = felülírja a meglévőt\nMégse = új példányként mentjük"
      );
      if (!overwrite) rec.id = uid();
    }
    await Store.put("surveys", rec);
    toast("Felmérés betöltve.", "ok");
    openSurvey(rec, 0);
  }

  // ---------- Word ----------
  async function exportWord() {
    const sv = S.survey;
    setDocMsg("Készül a Word-dokumentum…", "");
    try {
      const { blob, filename } = await EMIT_DOCX.build(sv.data, S.settings, new Date());
      await EMIT_DOCX.verify(blob);
      S.lastDoc = { blob, filename };
      downloadBlob(blob, filename, APP_MIME_DOCX);
      setDocMsg("✓ Letöltve: " + filename + " (" + kb(blob.size) + "). A Letöltések mappában van. " +
        "Megnyitás: Fájlok app → hosszan nyomja meg a fájlt → Megnyitás ezzel → Word vagy Google Dokumentumok.", "ok");
      showDocActions();
    } catch (e) {
      setDocMsg("Nem sikerült a Word-fájl elkészítése: " + (e && e.message ? e.message : "ismeretlen hiba") +
        ". Az adatok nem vesztek el; próbálja újra.", "bad");
    }
  }

  function setDocMsg(text, kind) {
    const m = $("#docMsg");
    if (!m) return;
    m.textContent = text;
    m.className = "msg " + (kind || "");
    m.hidden = !text;
  }

  function showDocActions() {
    const wrap = $("#docActions");
    if (!wrap || !S.lastDoc) return;
    wrap.replaceChildren();
    wrap.hidden = false;
    wrap.append(el("button", { class: "btn secondary", onclick: () => downloadBlob(S.lastDoc.blob, S.lastDoc.filename, APP_MIME_DOCX) }, "Letöltés újra"));
    const f = canShareFile(S.lastDoc.blob, S.lastDoc.filename, APP_MIME_DOCX);
    if (f) {
      wrap.append(el("button", { class: "btn secondary", onclick: async () => {
        try { await navigator.share({ files: [f], title: S.lastDoc.filename }); } catch (e) { /* megszakítva */ }
      } }, "📤 Megosztás"));
    }
  }

  // ---------- üzenetek ----------
  let toastTimer = null;
  function toast(text, kind) {
    S.lastToast = { text, kind: kind || "", ts: Date.now() };
    showToast();
  }
  // Az utolsó üzenet a felület újrarajzolása után is megjelenik (9 másodpercig)
  function showToast() {
    const t = $("#toast");
    const lt = S.lastToast;
    if (!t || !lt || Date.now() - lt.ts > 9000) return;
    t.textContent = lt.text;
    t.className = "toast show " + lt.kind;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.className = "toast"; }, Math.max(1000, 9000 - (Date.now() - lt.ts)));
  }

  // ---------- felületek: felső sáv ----------
  function topbar(opts) {
    return el("header", { class: "top" },
      el("div", { class: "top-row" },
        opts.back ? el("button", { class: "iconbtn", "aria-label": "Vissza", onclick: opts.back }, "←") : null,
        el("div", { class: "ttl" }, opts.title),
        opts.actions
      ),
      opts.sub ? el("div", { class: "top-sub" }, opts.sub) : null
    );
  }

  function dirtyBtn() {
    const dirty = isDirty(S.survey);
    return el("button", {
      id: "btnSave", class: "iconbtn" + (dirty ? " dirty" : ""), "aria-label": "Munkafájl mentése",
      title: "Munkafájl mentése", onclick: () => exportWorkfile(S.survey),
    }, "💾");
  }
  function refreshDirtyButton() {
    const b = $("#btnSave");
    if (b) b.classList.toggle("dirty", isDirty(S.survey));
  }

  function banner() {
    if (Store.persistent()) return null;
    return el("div", { class: "banner", role: "alert" },
      "Nincs tartós tárolás ezen a böngészőn. Az adatok csak addig élnek, amíg a lap nyitva van. " +
      "Mentse a 💾 munkafájlt, és folytatáshoz használja a „📂 Betöltés fájlból” gombot.");
  }

  function shell(...kids) {
    const app = $("#app");
    app.replaceChildren(...[banner(), ...kids.flat()].filter((n) => n !== null && n !== undefined && n !== false));
    app.append(el("div", { id: "toast", class: "toast", role: "status", "aria-live": "polite" }));
    showToast();
    return app;
  }

  // ---------- kezdőlap ----------
  async function renderHome() {
    S.view = "home";
    S.survey = null;
    const list = (await Store.getAll("surveys")).sort((a, b) => b.updatedAt - a.updatedAt);
    const fileIn = el("input", { type: "file", id: "fileIn", hidden: true, onchange: (e) => {
      const f = e.target.files && e.target.files[0];
      e.target.value = "";
      if (f) importFile(f);
    } });

    const cards = list.length === 0
      ? [el("p", { class: "empty" }, "Még nincs felmérés. Kezdje egy újjal, vagy töltsön be munkafájlt.")]
      : list.map((sv) => {
        const p = progress(sv.data);
        const nev = sv.data.nev || "Névtelen felmérés";
        return el("article", { class: "card" },
          el("h2", { class: "card-title" }, sv.data.rovid_nev || nev),
          sv.data.rovid_nev && sv.data.nev ? el("p", { class: "card-sub" }, sv.data.nev) : null,
          el("p", { class: "card-sub" }, sv.data.cim || "Cím nincs megadva"),
          el("p", { class: "card-meta" },
            "Módosítva: " + fmtDateTime(sv.updatedAt) + " · kitöltve: " + p.filled + "/" + p.total),
          isDirty(sv) ? el("p", { class: "warn-tag" }, "⚠ Nincs munkafájlban mentve") : null,
          el("div", { class: "btnrow" },
            el("button", { class: "btn", onclick: () => openSurvey(sv, 0) }, "Megnyitás"),
            el("button", { class: "btn secondary", onclick: () => openSurvey(sv, DOC_INDEX) }, "📄 Word"),
            el("button", { class: "btn secondary", onclick: () => exportWorkfile(sv) }, "💾 Munkafájl mentése"),
          ),
          el("div", { class: "btnrow" },
            el("button", { class: "btn ghost", onclick: () => copySurvey(sv) }, "Másolat"),
            el("button", { class: "btn danger", onclick: () => deleteSurvey(sv) }, "Törlés"),
          ),
        );
      });

    shell(
      topbar({
        title: "EMIT felmérő",
        actions: el("div", { class: "top-actions" },
          el("button", { class: "iconbtn", "aria-label": "Beállítások", title: "Beállítások", onclick: renderSettings }, "⚙"),
          el("button", { class: "iconbtn", "aria-label": "Súgó", title: "Súgó", onclick: renderHelp }, "❔"),
        ),
      }),
      el("main", { class: "wrap" },
        el("div", { class: "actions" },
          el("button", { class: "btn big", onclick: newSurvey }, "＋ Új felmérés"),
          el("button", { class: "btn big secondary", onclick: () => $("#fileIn").click() }, "📂 Betöltés fájlból"),
        ),
        el("p", { class: "hint" }, "A 📂 gomb a munkafájlt (EMIT-munkafajl…json) tölti be. A Word-fájlt a 📄 gombbal kérje le."),
        fileIn,
        el("section", { class: "list" }, cards),
      ),
    );
    setStatus("", "");
  }

  async function copySurvey(sv) {
    const data = Object.assign({}, sv.data);
    METER_KEYS_LIST.forEach((k) => { delete data[k]; });
    const now = Date.now();
    const rec = { id: uid(), createdAt: now, updatedAt: now, workfileAt: 0, data };
    await Store.put("surveys", rec);
    toast("Másolat létrehozva. A mérőóra-adatok és a fotók nem kerültek át.", "ok");
    renderHome();
  }

  async function deleteSurvey(sv) {
    const name = sv.data.rovid_nev || sv.data.nev || "Névtelen felmérés";
    const warn = isDirty(sv) ? "\n\nFIGYELEM: ennek a felmérésnek vannak nem mentett változásai a munkafájlban." : "";
    if (!confirm("Biztosan törli ezt a felmérést?\n\n" + name + warn + "\n\nA törlés nem vonható vissza.")) return;
    await Store.del("surveys", sv.id);
    const last = await Store.kvGet("lastOpen");
    if (last && last.id === sv.id) await Store.kvSet("lastOpen", null);
    toast("Felmérés törölve.", "ok");
    renderHome();
  }

  async function newSurvey() {
    const now = Date.now();
    const sv = { id: uid(), createdAt: now, updatedAt: now, workfileAt: 0, data: {} };
    // A beállításokból a készítő adatai nem a felmérésbe kerülnek; a dokumentum a beállításokból olvas
    await Store.put("surveys", sv);
    openSurvey(sv, 0);
  }

  // ---------- felmérés nézet ----------
  function openSurvey(sv, sectionIdx) {
    S.survey = sv;
    S.sectionIdx = Math.max(0, Math.min(DOC_INDEX, sectionIdx || 0));
    Store.kvSet("lastOpen", { id: sv.id, section: S.sectionIdx }).catch(() => {});
    renderSurvey();
  }

  function renderSurvey() {
    S.view = "survey";
    S.refs = {};
    S.secRefs = [];
    const sv = S.survey;
    const name = sv.data.rovid_nev || sv.data.nev || "Névtelen felmérés";

    const sections = SCHEMA.map((sec, i) => renderSection(sec, i));
    const docSec = renderDocSection();
    S.secRefs.push(docSec);

    const top = topbar({
      back: () => { saveNow(); renderHome(); },
      title: name,
      actions: el("div", { class: "top-actions" },
        el("button", { class: "iconbtn", "aria-label": "Súgó", title: "Súgó", onclick: renderHelp }, "❔"),
        el("button", { class: "iconbtn", "aria-label": "Dokumentum", title: "Dokumentum (Word)", onclick: () => jumpTo(DOC_INDEX) }, "📄"),
        dirtyBtn(),
      ),
      sub: el("div", { id: "status", class: "status", "aria-live": "polite" }),
    });

    shell(top, el("main", { class: "wrap" }, el("div", { class: "secs" }, sections, docSec.details)));
    S.titleEl = $(".top .ttl");
    refresh();
    // A megnyitott szakasz látszik, a többi összecsukva
    if (S.sectionIdx === DOC_INDEX) S.secRefs[DOC_INDEX].details.open = true;
    setStatus(S.savedAt ? "✓ mentve a telefonon " + fmtHM(S.savedAt) : "", "ok");
  }

  function renderSection(sec, i) {
    const body = el("div", { class: "secbody" },
      el("p", { class: "intro" }, sec.intro),
      sec.fields.map((f) => renderField(f)),
      el("button", { class: "btn next", onclick: () => nextSection(i) },
        i < DOC_INDEX - 1 ? "Következő szakasz →" : "Dokumentum →"),
    );
    const badge = el("span", { class: "badge" }, "–");
    const details = el("details", { class: "sec", id: "sec-" + i, onclick: null },
      el("summary", {}, el("span", { class: "stitle" }, sec.title), badge),
      body);
    details.open = i === S.sectionIdx;
    details.addEventListener("toggle", () => {
      if (details.open) { S.sectionIdx = i; Store.kvSet("lastOpen", { id: S.survey.id, section: i }).catch(() => {}); }
    });
    S.secRefs[i] = { details, badge };
    return details;
  }

  function renderDocSection() {
    const badge = el("span", { class: "badge" }, "–");
    const list = el("div", { id: "missing" });
    const details = el("details", { class: "sec", id: "sec-" + DOC_INDEX },
      el("summary", {}, el("span", { class: "stitle" }, "8. Dokumentum (Word)"), badge),
      el("div", { class: "secbody" },
        el("p", { class: "intro" }, "A Word-dokumentum a kitöltött adatokból készül. Hiányzó adatoknál is elkészíthető: a hiányzó részek üresen maradnak."),
        el("button", { class: "btn big", onclick: exportWord }, "📄 Word-dokumentum (.docx) letöltése"),
        el("div", { id: "docMsg", class: "msg", hidden: true }),
        el("div", { id: "docActions", class: "btnrow", hidden: true }),
        el("h3", { class: "sub" }, "Hiányzó kötelező adatok"),
        list,
        el("p", { class: "note" }, "A PDF-export, a fotódokumentáció és az intézkedési rész a következő fejlesztési körben készül. " +
          "Ebben a verzióban az 1–7. szakasz adatai és a Word-dokumentum működik."),
        el("p", { class: "note" }, "A 💾 munkafájl a felmérés adatainak mentése (nem dokumentum). Nem kell megnyitni: a „📂 Betöltés fájlból” gombbal használható."),
      ));
    details.addEventListener("toggle", () => { if (details.open) { S.sectionIdx = DOC_INDEX; } });
    return { details, badge, list };
  }

  function renderField(f) {
    const key = f.key;
    const ref = { key, wrap: null, star: null, warns: null, controls: {} };
    const id = "f-" + key;
    const star = el("span", { class: "req", hidden: true }, " *");
    const label = el("label", { for: id, class: "flabel" }, f.label, star);
    const tipText = f.tip ? el("p", { class: "tip", hidden: true }, f.tip) : null;
    const tipBtn = f.tip ? el("button", {
      class: "tipbtn", type: "button", "aria-expanded": "false", "aria-label": "Tanács",
      onclick: (e) => {
        const open = tipText.hidden;
        tipText.hidden = !open;
        e.currentTarget.setAttribute("aria-expanded", String(open));
      },
    }, "💡") : null;

    let control = null;
    const commit = (value) => { S.survey.data[key] = value; touch(); };

    switch (f.type) {
      case "text": {
        const inp = el("input", { class: "inp", id, type: "text", autocomplete: "off", placeholder: f.placeholder || "" });
        inp.addEventListener("input", () => commit(inp.value));
        control = inp; ref.controls.input = inp;
        break;
      }
      case "longtext": {
        const ta = el("textarea", { class: "inp", id, rows: "4" });
        ta.addEventListener("input", () => commit(ta.value));
        control = ta; ref.controls.input = ta;
        break;
      }
      case "number": {
        const inp = el("input", { class: "inp", id, type: "text", inputmode: "decimal", autocomplete: "off" });
        inp.addEventListener("input", () => commit(inp.value));
        control = el("div", { class: "numrow" }, inp, f.unit ? el("span", { class: "unit" }, f.unit) : null);
        ref.controls.input = inp;
        break;
      }
      case "select": {
        const sel = el("select", { class: "inp", id });
        sel.append(el("option", { value: "" }, "— válasszon —"));
        f.options.forEach((o) => sel.append(el("option", { value: o }, o)));
        sel.append(el("option", { value: EGYEB }, EGYEB_LABEL));
        const egyeb = el("input", { class: "inp egyeb", id: "f-" + key + "_egyeb", type: "text", placeholder: "Írja be…", "aria-label": f.label + " – egyéb", hidden: true });
        sel.addEventListener("change", () => {
          const v = sel.value;
          commit(v);
          if (v === EGYEB) egyeb.focus();
        });
        egyeb.addEventListener("input", () => { S.survey.data[key + "_egyeb"] = egyeb.value; touch(); });
        control = el("div", {}, sel, egyeb);
        ref.controls.select = sel; ref.controls.egyeb = egyeb;
        break;
      }
      case "multi": {
        const chips = el("div", { class: "chips", role: "group", "aria-label": f.label });
        const chipBtns = {};
        const all = f.options.concat([EGYEB]);
        const egyeb = el("input", { class: "inp egyeb", id: "f-" + key + "_egyeb", type: "text", placeholder: "Írja be…", "aria-label": f.label + " – egyéb", hidden: true });
        all.forEach((o) => {
          const label2 = o === EGYEB ? EGYEB_LABEL : o;
          const b = el("button", { class: "chip", type: "button", "aria-pressed": "false" }, label2);
          b.addEventListener("click", () => {
            const cur = Array.isArray(S.survey.data[key]) ? S.survey.data[key].slice() : [];
            const on = cur.includes(o);
            let next;
            if (on) next = cur.filter((x) => x !== o);
            else {
              next = cur.concat([o]);
              if ((f.exclusive || []).includes(o)) next = [o];
              else next = next.filter((x) => !(f.exclusive || []).includes(x));
            }
            commit(next);
            if (!on && o === EGYEB) egyeb.focus();
          });
          chipBtns[o] = b;
          chips.append(b);
        });
        egyeb.addEventListener("input", () => { S.survey.data[key + "_egyeb"] = egyeb.value; touch(); });
        control = el("div", {}, chips, egyeb);
        ref.controls.chips = chipBtns; ref.controls.egyeb = egyeb;
        break;
      }
      case "yesno":
      case "yesnocm": {
        const row = el("div", { class: "yn", role: "group", "aria-label": f.label });
        const btns = {};
        [["igen", "Igen"], ["nem", "Nem"], ["nem_tudom", "Nem tudom"]].forEach(([v, t]) => {
          const b = el("button", { class: "ynbtn", type: "button", "aria-pressed": "false" }, t);
          b.addEventListener("click", () => commit(S.survey.data[key] === v ? "" : v));
          btns[v] = b;
          row.append(b);
        });
        const cmInp = el("input", { class: "inp", id: "f-" + key + "_cm", type: "text", inputmode: "decimal", placeholder: "pl. 15", "aria-label": f.label + " vastagsága" });
        cmInp.addEventListener("input", () => { S.survey.data[key + "_cm"] = cmInp.value; touch(); });
        const cmRow = f.type === "yesnocm"
          ? el("div", { class: "numrow cmrow", hidden: true }, el("span", { class: "unit-lbl" }, "Vastagság:"), cmInp, el("span", { class: "unit" }, f.unit || ""))
          : null;
        control = el("div", {}, row, cmRow);
        ref.controls.yn = btns; ref.controls.cm = cmInp; ref.controls.cmRow = cmRow;
        break;
      }
      default:
        control = el("p", {}, "Nem támogatott mező.");
    }

    const warns = el("div", { class: "warns", hidden: true });
    const wrap = el("div", { class: "field", "data-key": key },
      el("div", { class: "frow" }, label, tipBtn),
      tipText,
      control,
      warns,
    );
    ref.wrap = wrap; ref.star = star; ref.warns = warns; ref.f = f;
    S.refs[key] = ref;
    return wrap;
  }

  // ---------- frissítés: láthatóság, jelzések, összesítés ----------
  function refresh() {
    if (S.view !== "survey" || !S.survey) return;
    const d = S.survey.data;
    S.warnMap = warningsByKey(d);
    if (S.titleEl) S.titleEl.textContent = d.rovid_nev || d.nev || "Névtelen felmérés";

    for (const sec of SCHEMA) for (const f of sec.fields) {
      const ref = S.refs[f.key];
      if (!ref) continue;
      syncField(ref, d);
    }

    SCHEMA.forEach((sec, i) => {
      const st = sectionStatus(sec, d, S.warnMap);
      const sr = S.secRefs[i];
      if (!sr) return;
      const complete = st.reqFilled === st.req;
      sr.badge.textContent = st.filled + "/" + st.total + (st.warn ? " ⚠️" : "");
      sr.badge.className = "badge " + (complete ? "ok" : "bad") + (st.warn ? " warn" : "");
      sr.badge.setAttribute("aria-label", st.filled + " kitöltve, " + st.total + " mezőből" + (complete ? "" : ", hiányzik kötelező adat") + (st.warn ? ", " + st.warn + " figyelmeztetés" : ""));
    });

    refreshMissing();
    refreshDirtyButton();
  }

  function syncField(ref, d) {
    const f = ref.f;
    const vis = isVisible(f, d);
    ref.wrap.hidden = !vis;
    ref.star.hidden = !isRequired(f, d);
    const msgs = S.warnMap[f.key] || [];
    ref.warns.hidden = !vis || msgs.length === 0;
    ref.warns.replaceChildren(...msgs.map((m) => el("p", { class: "warn" }, "⚠️ " + m)));
    const c = ref.controls;
    const v = d[f.key];
    switch (f.type) {
      case "text": case "longtext": case "number":
        if (c.input && c.input.value !== (v == null ? "" : String(v))) c.input.value = v == null ? "" : String(v);
        break;
      case "select":
        if (c.select.value !== (v == null ? "" : v)) c.select.value = v == null ? "" : v;
        c.egyeb.hidden = v !== EGYEB;
        if (c.egyeb.value !== (d[f.key + "_egyeb"] || "")) c.egyeb.value = d[f.key + "_egyeb"] || "";
        break;
      case "multi": {
        const arrV = Array.isArray(v) ? v : [];
        Object.entries(c.chips).forEach(([opt, b]) => {
          const on = arrV.includes(opt);
          b.setAttribute("aria-pressed", String(on));
          b.classList.toggle("on", on);
        });
        const egyebOn = arrV.includes(EGYEB);
        c.egyeb.hidden = !egyebOn;
        if (c.egyeb.value !== (d[f.key + "_egyeb"] || "")) c.egyeb.value = d[f.key + "_egyeb"] || "";
        break;
      }
      case "yesno": case "yesnocm":
        Object.entries(c.yn).forEach(([val, b]) => {
          const on = v === val;
          b.setAttribute("aria-pressed", String(on));
          b.classList.toggle("on", on);
        });
        if (c.cmRow) {
          c.cmRow.hidden = v !== "igen";
          if (c.cm.value !== (d[f.key + "_cm"] || "")) c.cm.value = d[f.key + "_cm"] || "";
        }
        break;
    }
  }

  function refreshMissing() {
    const box = $("#missing");
    if (!box || !S.survey) return;
    const d = S.survey.data;
    const miss = missingRequired(d);
    const warns = warningsFor(d);
    const kids = [];
    if (!miss.length && !warns.length) {
      kids.push(el("p", { class: "ok-line" }, "✓ Nincs hiányzó kötelező adat és nincs figyelmeztetés."));
    }
    if (miss.length) {
      kids.push(el("p", { class: "bad-line" }, "Hiányzó kötelező adatok: " + miss.length + " db (koppintásra odaugrik):"));
      kids.push(el("ul", { class: "jumps" }, miss.map((m) => el("li", {}, el("button", { class: "linkbtn", onclick: () => jumpTo(m.sectionIndex, m.key) }, m.sectionTitle + " – " + m.label)))));
    }
    if (warns.length) {
      kids.push(el("p", { class: "warn-line" }, "Figyelmeztetések: " + warns.length + " db:"));
      kids.push(el("ul", { class: "jumps" }, warns.map((w) => {
        const fld = fieldByKey(w.key);
        const idx = SCHEMA.findIndex((s) => s.fields.includes(fld));
        return el("li", {}, el("button", { class: "linkbtn", onclick: () => jumpTo(idx < 0 ? 0 : idx, w.key) }, "⚠️ " + w.msg));
      })));
    }
    box.replaceChildren(...kids);
    const st = $("#sec-" + DOC_INDEX + " .badge");
    if (st) {
      const n = miss.length;
      st.textContent = n ? n + " hiány" : "kész";
      st.className = "badge " + (n ? "bad" : "ok") + (warns.length ? " warn" : "");
    }
  }

  // Szakasz nyitása és odagörgetés a mezőhöz
  function jumpTo(si, key) {
    if (S.view !== "survey") return;
    S.sectionIdx = si;
    SCHEMA.forEach((s, i) => { if (S.secRefs[i]) S.secRefs[i].details.open = i === si; });
    if (S.secRefs[DOC_INDEX]) S.secRefs[DOC_INDEX].details.open = si === DOC_INDEX;
    Store.kvSet("lastOpen", { id: S.survey.id, section: si }).catch(() => {});
    const sec = S.secRefs[si] && S.secRefs[si].details;
    if (!sec) return;
    if (key) {
      const ref = S.refs[key];
      if (ref && !ref.wrap.hidden) {
        ref.wrap.scrollIntoView({ behavior: "smooth", block: "center" });
        ref.wrap.classList.add("flash");
        setTimeout(() => ref.wrap.classList.remove("flash"), 2000);
        const focusable = ref.wrap.querySelector("input, select, textarea, button");
        if (focusable && focusable.focus) setTimeout(() => focusable.focus({ preventScroll: true }), 300);
        return;
      }
    }
    sec.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function nextSection(i) {
    const next = i + 1;
    if (next > DOC_INDEX) return;
    jumpTo(next);
  }

  // ---------- beállítások ----------
  function renderSettings() {
    S.view = "settings";
    const s = Object.assign({}, S.settings);
    const inp = (id, label, value, ph) => el("div", { class: "field" },
      el("label", { class: "flabel", for: id }, label),
      el("input", { class: "inp", id, type: "text", value: value || "", placeholder: ph || "", autocomplete: "off" }));
    const logoPrev = el("img", { class: "logo-prev", alt: "Logó előnézet", src: s.logo || undefined, hidden: !s.logo });
    const logoIn = el("input", { type: "file", accept: "image/png,image/jpeg", id: "logoIn" });
    logoIn.addEventListener("change", () => {
      const f = logoIn.files && logoIn.files[0];
      if (!f) return;
      if (f.size > 1.5 * 1024 * 1024) { toast("A logó túl nagy (legfeljebb kb. 1,5 MB). Kisebb képet válasszon.", "bad"); logoIn.value = ""; return; }
      const r = new FileReader();
      r.onload = () => { S.settings.logo = r.result; logoPrev.src = r.result; logoPrev.hidden = false; };
      r.readAsDataURL(f);
    });
    shell(
      topbar({ back: renderHome, title: "Beállítások", sub: null }),
      el("main", { class: "wrap" },
        el("p", { class: "intro" }, "Ezek az adatok minden új felmérésbe és a Word-dokumentumba automatikusan bekerülnek. A készítő neve a Word aláírásában és a címlapon jelenik meg."),
        inp("set-nev", "Készítő neve", s.keszito_nev, "pl. Kovács Béla"),
        inp("set-tit", "Titulus", s.titulus, "pl. energetikus"),
        inp("set-ceg", "Cég", s.ceg, "pl. Példa Energetikai Kft."),
        inp("set-hely", "A keltezés helye", s.keltezes_hely, "pl. Szombathely"),
        el("div", { class: "field" },
          el("span", { class: "flabel" }, "Logó (opcionális)"),
          logoPrev, logoIn,
          s.logo ? el("button", { class: "btn ghost", onclick: () => { S.settings.logo = null; logoPrev.hidden = true; logoPrev.removeAttribute("src"); toast("Logó törölve. A mentéssel véglegesítheti.", "ok"); } }, "Logó törlése") : null),
        el("div", { class: "btnrow" },
          el("button", { class: "btn big", onclick: async () => {
            const g = (id) => ($("#" + id).value || "").trim();
            S.settings = Object.assign({}, S.settings, {
              keszito_nev: g("set-nev"), titulus: g("set-tit"), ceg: g("set-ceg"), keltezes_hely: g("set-hely"),
            });
            await Store.kvSet("settings", S.settings);
            toast("Beállítások mentve.", "ok");
          } }, "Mentés")),
      ),
    );
  }

  // ---------- súgó ----------
  function renderHelp() {
    S.view = "help";
    shell(
      topbar({ back: () => (S.survey ? renderSurvey() : renderHome()), title: "Súgó" }),
      el("main", { class: "wrap help" },
        el("h2", {}, "Mire való ez az app?"),
        el("p", {}, "Az energiamegtakarítási intézkedési terv (EMIT) helyszíni felmérését végzi, és belőle Word-dokumentumot készít. Internet nélkül is működik."),
        el("h2", {}, "Hogyan dolgozzon?"),
        el("ol", {},
          el("li", {}, "Az „＋ Új felmérés” gombbal kezdjen egyet."),
          el("li", {}, "Nyissa meg a szakaszokat, és töltse ki a mezőket. A 💡 gombbal tanácsot kap."),
          el("li", {}, "A szakasz címében a szám mutatja a kitöltöttséget. Zöld, ha kész; piros, ha kötelező adat hiányzik."),
          el("li", {}, "A 📄 gombbal kérje le a Word-dokumentumot. Hiányzó adatoknál is elkészül."),
          el("li", {}, "Befejezés előtt mentse a 💾 munkafájlt. A sárga 💾 azt jelzi, hogy van nem mentett változás."),
        ),
        el("h2", {}, "Melyik fájl mire való?"),
        el("p", {}, el("b", {}, "Munkafájl (💾, .json):"), " a felmérés adatainak mentése. Ezt nem kell megnyitni; a „📂 Betöltés fájlból” gombbal tölthető vissza, például egy másik eszközön."),
        el("p", {}, el("b", {}, "Word-dokumentum (📄, .docx):"), " a kész EMIT. Megnyitható a Wordben vagy a Google Dokumentumokban."),
        el("h2", {}, "Ha nincs tartós tárolás"),
        el("p", {}, "Ha a piros sáv látszik, a böngésző nem tárolja tartósan az adatokat. Ilyenkor a munkafájlt mentse a lap bezárása előtt."),
        el("h2", {}, "Adatvédelem"),
        el("p", {}, "Az adatok és a fotók csak az eszközén maradnak. Az app nem küld semmit a fejlesztőnek vagy más szolgáltatónak."),
      ),
    );
  }

  // ---------- indulás ----------
  async function boot() {
    await Store.init();
    S.settings = (await Store.kvGet("settings")) || {};
    const last = await Store.kvGet("lastOpen");
    if (last && last.id) {
      const sv = await Store.get("surveys", last.id);
      if (sv) { openSurvey(sv, last.section || 0); }
      else renderHome();
    } else {
      renderHome();
    }
    if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost" || location.hostname === "127.0.0.1")) {
      navigator.serviceWorker.register("./sw.js").catch(() => {});
    }
  }

  // Lapelhagyáskor és bezáráskor azonnal mentünk
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") saveNow(); });
  window.addEventListener("pagehide", () => { saveNow(); });
  window.addEventListener("beforeunload", (e) => {
    if (!Store.persistent() && isDirty(S.survey)) { e.preventDefault(); e.returnValue = ""; }
  });

  boot().catch((e) => {
    document.getElementById("app").textContent = "Hiba az indításkor: " + (e && e.message ? e.message : e);
  });
})();
