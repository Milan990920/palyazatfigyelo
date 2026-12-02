// EMIT felmérő – Word (.docx) export a vendor/docx.iife.js (docx npm csomag) segítségével.
// A dokumentum a NEH-minta szerkezetét követi (4.1 szakasz: alapadatok, műszaki adatok, mérők, energia,
// kiegészítő kérdések). A fotók, az intézkedési rész és a PDF a következő fejlesztési körben készül.
//
// Függőség: a `docx` (globális), a `JSZip` (globális, az ellenőrzéshez) és a schema.js függvényei.

const EMIT_DOCX = (function () {
  const D = docx;
  const CONTENT_W = 9072; // A4 (11906) − 2 × 1417 twips margó
  const COL = { h1: "365F91", h2: "1F497D", h3: "4F81BD", line: "8EA9C1", head: "DBE5F1", muted: "404040" };
  const HONAPOK = ["január", "február", "március", "április", "május", "június",
    "július", "augusztus", "szeptember", "október", "november", "december"];
  const EMPTY = "–";
  const NBSP = " ";
  const LIST_REF = "felsorolas";

  // Szöveg tisztítása: XML-ben tiltott vezérlőkarakterek kiszűrése, sortörések egységesítése
  function clean(s) {
    return String(s == null ? "" : s)
      .replace(/\r\n?/g, "\n")
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, "");
  }

  function pad(n) { return String(n).padStart(2, "0"); }
  function huDate(dt) { return dt.getFullYear() + ". " + HONAPOK[dt.getMonth()] + " " + dt.getDate() + "."; }
  function huMonthYear(dt) { return dt.getFullYear() + ". " + HONAPOK[dt.getMonth()]; }
  function isoDay(dt) { return dt.getFullYear() + "-" + pad(dt.getMonth() + 1) + "-" + pad(dt.getDate()); }
  function groupThousands(n) { return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, NBSP); }

  // Ékezet nélküli rövid név a fájlnévhez: EMIT_<Rövid_név>_<ÉÉÉÉ-HH-NN>.docx
  function slug(s) {
    return clean(s).normalize("NFD").replace(/[̀-ͯ]/g, "")
      .replace(/[^A-Za-z0-9]+/g, "_").replace(/^_+|_+$/g, "") || "felmeres";
  }
  function docxFilename(d, now) {
    return "EMIT_" + slug(d.rovid_nev || d.nev) + "_" + isoDay(now) + ".docx";
  }

  // Szöveg futásokra bontva; a \n valódi sortörés lesz (w:br), nem beírt karakter
  function runs(text, o) {
    const out = [];
    clean(text).split("\n").forEach((line, i) => {
      if (i > 0) out.push(new D.TextRun({ break: 1, ...o }));
      out.push(new D.TextRun({ text: line, ...o }));
    });
    return out;
  }

  function para(content, o) {
    o = o || {};
    return new D.Paragraph({
      children: Array.isArray(content) ? content : runs(content, o.run || {}),
      alignment: o.align || D.AlignmentType.LEFT,
      spacing: o.spacing || { before: 0, after: 120, line: 276, lineRule: "auto" },
      keepNext: !!o.keepNext,
      keepLines: !!o.keepLines,
      pageBreakBefore: !!o.pageBreakBefore,
      numbering: o.numbering,
    });
  }

  function body(text, o) {
    return para(text, Object.assign({ align: D.AlignmentType.JUSTIFIED }, o || {}));
  }

  function heading(level, text, o) {
    o = o || {};
    const map = [null, D.HeadingLevel.HEADING_1, D.HeadingLevel.HEADING_2, D.HeadingLevel.HEADING_3];
    return new D.Paragraph({
      heading: map[level],
      children: runs(text, {}),
      pageBreakBefore: !!o.newPage,
      keepNext: true,
      keepLines: true,
    });
  }

  function bullet(text) {
    return para(text, { numbering: { reference: LIST_REF, level: 0 }, spacing: { after: 60, line: 276, lineRule: "auto" } });
  }

  // Táblázat: fejlécsor ismétlődik, sor nem törik két oldalra, DXA szélességek, ShadingType.CLEAR
  function cell(content, width, head) {
    const kids = Array.isArray(content) ? content
      : runs(content === "" || content == null ? EMPTY : content, { size: 21, bold: !!head });
    return new D.TableCell({
      width: { size: width, type: D.WidthType.DXA },
      shading: head ? { type: D.ShadingType.CLEAR, color: "auto", fill: COL.head } : undefined,
      margins: { top: 50, bottom: 50, left: 90, right: 90 },
      children: [new D.Paragraph({ children: kids, spacing: { before: 0, after: 0, line: 252, lineRule: "auto" } })],
    });
  }

  function table(headers, rows, widths) {
    const b = { style: D.BorderStyle.SINGLE, size: 4, color: COL.line };
    const trs = [];
    if (headers) {
      trs.push(new D.TableRow({
        tableHeader: true, cantSplit: true,
        children: headers.map((h, i) => cell(h, widths[i], true)),
      }));
    }
    rows.forEach((r) => trs.push(new D.TableRow({
      cantSplit: true,
      children: r.map((c, i) => cell(c, widths[i], false)),
    })));
    return new D.Table({
      width: { size: widths.reduce((a, c) => a + c, 0), type: D.WidthType.DXA },
      columnWidths: widths,
      borders: { top: b, bottom: b, left: b, right: b, insideHorizontal: b, insideVertical: b },
      rows: trs,
    });
  }

  // Két oszlopos "Jellemző | Adat" tábla; az üres sorok kimaradnak
  function pairTable(pairs) {
    const rows = pairs.filter(([, v]) => clean(v).trim() !== "");
    if (!rows.length) return para("Nincs kitöltött adat.", { run: { italics: true, size: 21 } });
    return table(["Jellemző", "Adat"], rows, [3600, 5472]);
  }

  // Dőlt, kis betűs szöveg a sorok után
  function note(text) {
    return para(text, { run: { italics: true, size: 20, color: COL.muted }, spacing: { before: 60, after: 160, line: 252, lineRule: "auto" } });
  }

  function dataUrlBytes(dataUrl) {
    const m = /^data:image\/(png|jpeg);base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ""));
    if (!m) return null;
    const bin = atob(m[2]);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return { type: m[1] === "png" ? "png" : "jpg", data: bytes };
  }

  // A mezőszöveg a mezőséma alapján (üresnél üres)
  function makeT(d) {
    return function (key) {
      const f = fieldByKey(key);
      return f ? fieldText(f, d) : "";
    };
  }

  function listItems(key, d) {
    const f = fieldByKey(key);
    if (!f) return [];
    const egyeb = clean(d[key + "_egyeb"]).trim();
    return (Array.isArray(d[key]) ? d[key] : []).map((x) => (x === EGYEB ? (egyeb || EGYEB_LABEL) : x));
  }

  function coverBlock(d, s, shortName) {
    const kids = [];
    const img = dataUrlBytes(s.logo);
    if (img) {
      kids.push(new D.Paragraph({
        spacing: { before: 600, after: 480 },
        children: [new D.ImageRun({
          type: img.type, data: img.data,
          transformation: { width: 150, height: 150 },
          altText: { name: "logo", title: "Logó", description: "Az intézmény logója" },
        })],
      }));
    } else {
      kids.push(para("", { spacing: { before: 1200, after: 0 } }));
    }
    const title = { font: "Cambria", size: 56, bold: true, color: COL.h2 };
    kids.push(para("Energiamegtakarítási", { run: title, spacing: { after: 0, line: 240, lineRule: "auto" } }));
    kids.push(para("intézkedési terv", { run: title, spacing: { after: 480, line: 240, lineRule: "auto" } }));
    kids.push(para(d.nev || EMPTY, { run: { size: 32, bold: true }, spacing: { after: 120, line: 276, lineRule: "auto" } }));
    if (clean(d.cim).trim()) kids.push(para(d.cim, { run: { size: 26 }, spacing: { after: 480, line: 276, lineRule: "auto" } }));
    kids.push(para(huMonthYear(s.now), { run: { size: 26 }, spacing: { before: 480, after: 1200, line: 276, lineRule: "auto" } }));
    kids.push(para("Készítette:", { run: { size: 24 }, spacing: { after: 60, line: 276, lineRule: "auto" }, keepNext: true }));
    if (clean(s.keszito_nev).trim()) kids.push(para(s.keszito_nev, { run: { size: 24, bold: true }, spacing: { after: 0, line: 276, lineRule: "auto" }, keepNext: true }));
    if (clean(s.titulus).trim()) kids.push(para(s.titulus, { run: { size: 24 }, spacing: { after: 0, line: 276, lineRule: "auto" }, keepNext: true }));
    if (clean(s.ceg).trim()) kids.push(para(s.ceg, { run: { size: 24 }, spacing: { after: 0, line: 276, lineRule: "auto" } }));
    return kids;
  }

  function header(shortName) {
    return new D.Header({
      children: [new D.Paragraph({
        tabStops: [{ type: D.TabStopType.RIGHT, position: CONTENT_W }],
        border: { bottom: { style: D.BorderStyle.SINGLE, size: 6, color: COL.line, space: 4 } },
        children: [
          new D.TextRun({ text: shortName, size: 18 }),
          new D.TextRun({ children: [new D.Tab(), "Energiamegtakarítási intézkedési terv"], size: 18 }),
        ],
      })],
    });
  }

  function footer() {
    return new D.Footer({
      children: [new D.Paragraph({
        alignment: D.AlignmentType.RIGHT,
        children: [new D.TextRun({ children: [D.PageNumber.CURRENT], size: 18 })],
      })],
    });
  }

  // A dokumentum tartalma (a 4.1 szakasz, a meglévő adatokból)
  function bodyBlocks(d, s) {
    const T = makeT(d);
    const out = [];
    const area = parseNum(d.alapterulet);
    const gas = hasGas(d);
    const tavho = hasTavho(d);

    // Tartalomjegyzék: valódi TOC mező, Word frissíti megnyitáskor (updateFields)
    out.push(para("Tartalomjegyzék", { run: { font: "Cambria", size: 30, bold: true, color: COL.h1 }, pageBreakBefore: true, spacing: { after: 240 } }));
    out.push(new D.TableOfContents("Tartalomjegyzék", { hyperlink: true, headingStyleRange: "1-3" }));

    out.push(heading(1, "4.1. Az épület/épületegyüttes alapadatai", { newPage: true }));

    out.push(heading(2, "Az épület/épületegyüttes alapadatai"));
    out.push(pairTable([
      ["Az ingatlan megnevezése", d.nev],
      ["Az ingatlan címe", d.cim],
      ["Helyrajzi száma", d.hrsz],
      ["Tulajdonos / Megrendelő neve", T("tulajdonos")],
      ["Létesítmény funkciója", T("funkcio")],
      ["Védettség (helyi védett, műemlék)", T("vedettseg")],
      ["Hasznos alapterülete", T("alapterulet")],
      ["Építés ideje", T("epites_ideje")],
      ["Épületszerkezet", T("epitesi_mod")],
      ["Szintszám", T("szintszam")],
      ["Helyiségek", T("helyisegek")],
      ["Az intézményt vezeti", T("vezeto")],
    ]));

    out.push(heading(2, "Az épület/épületegyüttes műszaki alapadatai"));
    const kazan = [
      d.kazan_ev ? "gyártási év: " + clean(d.kazan_ev).trim() : "",
      d.kazan_kw ? clean(d.kazan_kw).trim() + " kW" : "",
      d.kazan_db ? clean(d.kazan_db).trim() + " db" : "",
    ].filter(Boolean).join(", ");
    const keringeto = [T("keringeto"), d.keringeto_db ? clean(d.keringeto_db).trim() + " db" : ""].filter(Boolean).join(", ");
    const ablak = [T("ablak"), T("uvegezes")].filter(Boolean).join(", ");
    const megujulo = T("megujulo") + (d.napelem_kwp ? " (" + clean(d.napelem_kwp).trim() + " kWp)" : "");
    out.push(pairTable([
      ["Külső falazat (tégla, panel, stb)", T("fal")],
      ["Falvastagság", T("falvastag")],
      ["Külső hőszigetelés", T("hoszig")],
      ["Tető (lapos, magas, beépített magastető)", T("teto")],
      ["Padlásfödém-szigetelés", T("padlas")],
      ["Ablak (Tessauer, gerébtokos ablak, fém, stb)", ablak],
      ["Ajtó (pallótokos, fém, stb.)", T("bejarati")],
      ["Felhasznált energia", T("felhasznalt_energia")],
      ["Fűtési rendszer (központi, konvektor, stb.)", T("futesi_rendszer")],
      ["Hőtermelő (gázkazán, vegyes tüzelésű kazán, stb.)", T("hotermelo")],
      ["Kazán gyártási éve, teljesítménye (kW), darabszáma", kazan],
      ["Keringető szivattyú", keringeto],
      ["Fűtésszabályozás", T("futesszab")],
      ["Hőleadó (radiátor, padlófűtés, konvektor, stb.)", T("holeado")],
      ["Termosztatikus radiátorszelep", T("termosztatikus")],
      ["HMV rendszer (gázkazán, távhő, napkollektor, stb.)", T("hmv")],
      ["Perlátor", T("perlator")],
      ["Szellőzési rendszer (hővisszanyerős, stb.)", T("szellozes")],
      ["Hűtési rendszer (split, központi klíma)", T("hutes")],
      ["Világítás (kompakt, neon, led, stb)", T("vilagitas")],
      ["Épület energetikai besorolása", T("tanusitvany")],
      ["Meglévő megújuló", megujulo],
    ]));

    out.push(heading(2, "Az épület használata"));
    out.push(pairTable([
      ["Munkaidő / nyitvatartás", T("munkaido")],
      ["Hétvégi / esti használat", T("hetvegi")],
      ["Használat a szünetekben", T("szunet")],
      ["Dolgozók száma", T("dolgozok")],
      ["Gyermekek / tanulók száma", T("tanulok")],
    ]));

    // Fogyasztásmérők
    out.push(heading(2, "Fogyasztásmérők"));
    const meterRows = [
      ["Villanyóra", T("villanyora_gyari") || EMPTY, T("villamos_pod") || EMPTY, T("villanyora_allas") || EMPTY],
    ];
    if (gas) meterRows.push(["Gázóra", T("gazora_gyari") || EMPTY, T("gaz_pod") || EMPTY, T("gazora_allas") || EMPTY]);
    if (tavho) meterRows.push(["Hőmennyiségmérő", T("hokmeny_gyari") || EMPTY, EMPTY, T("hokmeny_allas") || EMPTY]);
    out.push(table(["Mérő", "Gyári szám", "POD", "Állás"], meterRows, [2400, 2400, 2672, 1600]));
    if (clean(d.leolvasas_datum).trim()) out.push(para("Leolvasás dátuma: " + clean(d.leolvasas_datum).trim(), { spacing: { before: 120, after: 120 } }));

    // Energiafogyasztás, a 1. lábjegyzettel a mértékegység-magyarázathoz
    out.push(heading(2, "Energiafogyasztás"));
    const energyHeader = [new D.TextRun({ text: "Éves átlag", bold: true, size: 21 }), new D.FootnoteReferenceRun(1)];
    const energyRows = [["villamos energia", T("ev_kwh") || EMPTY]];
    if (gas) energyRows.push(["földgáz", T("ev_m3") || EMPTY]);
    if (tavho) energyRows.push(["távhő", T("ev_gj") || EMPTY]);
    if (clean(d.egyeb_energia).trim()) energyRows.push(["Egyéb energiahordozó", T("egyeb_energia")]);
    out.push(table(["Energiahordozó", energyHeader], energyRows, [4536, 4536]));
    if (clean(d.atlag_idoszak).trim()) out.push(para("Az átlag időszaka: " + clean(d.atlag_idoszak).trim(), { spacing: { before: 120, after: 120 } }));
    const kwh = parseNum(d.ev_kwh);
    if (area && area > 0 && kwh !== null) {
      out.push(body("Fajlagos villamos energia-fogyasztás: " + groupThousands(kwh / area) + " kWh/m²/év."));
    }
    if (area && area > 0 && gas && parseNum(d.ev_m3) !== null) {
      out.push(body("Fajlagos fűtési fogyasztás (földgáz): " + groupThousands((parseNum(d.ev_m3) * 9.45) / area) + " kWh/m²/év (1 m³ ≈ 9,45 kWh)."));
    }
    if (area && area > 0 && tavho && parseNum(d.ev_gj) !== null) {
      out.push(body("Fajlagos fűtési fogyasztás (távhő): " + groupThousands((parseNum(d.ev_gj) * 277.8) / area) + " kWh/m²/év (1 GJ = 277,8 kWh)."));
    }

    // Kiegészítő kérdések (csak a kitöltött részek)
    const problems = listItems("problemak", d);
    const felujitas = clean(d.felujitas).trim();
    if (felujitas || problems.length) {
      out.push(heading(2, "Felújítások és ismert problémák"));
      if (felujitas) out.push(body("Felújítás: " + felujitas));
      if (problems.length) {
        out.push(body("Ismert problémák:", { keepNext: true }));
        problems.forEach((p) => out.push(bullet(p)));
      }
    }

    // Jogszabályi hivatkozások – szó szerint
    out.push(heading(1, "Jogszabályi hivatkozások"));
    out.push(body("Az energiamegtakarítási intézkedési terv elkészítéséhez a Nemzeti Energetikusi Hálózat szakmai segítséget nyújt, az energiahatékonyságról szóló törvény végrehajtásáról szóló 122/2015. (V. 26.) Korm. rendelet 7/D § (1) bekezdése szerint."));
    out.push(body("A közintézményi tulajdonban és használatban álló épületekkel kapcsolatos energiahatékonysági feladatokat az energiahatékonyságról szóló 2015. évi LVII. törvény 11/A. §-a tartalmazza."));

    // Keltezés és aláírás: egy oldalon maradnak
    const place = clean(s.keltezes_hely).trim();
    out.push(para((place ? place + ", " : "") + huDate(s.now), { spacing: { before: 480, after: 480 }, keepNext: true, keepLines: true, align: D.AlignmentType.LEFT }));
    out.push(para("…………………………………………", { align: D.AlignmentType.RIGHT, keepNext: true, spacing: { after: 60 } }));
    out.push(para(clean(s.keszito_nev).trim() || EMPTY, { run: { bold: true }, align: D.AlignmentType.RIGHT, keepNext: true, spacing: { after: 0 } }));
    if (clean(s.titulus).trim()) out.push(para(s.titulus, { align: D.AlignmentType.RIGHT, keepNext: true, spacing: { after: 0 } }));
    if (clean(s.ceg).trim()) out.push(para(s.ceg, { align: D.AlignmentType.RIGHT, spacing: { after: 0 } }));
    return out;
  }

  // A dokumentum felépítése; visszatér: { blob, filename }
  async function build(d, settings, now) {
    const s = Object.assign({}, settings || {}, { now: now || new Date() });
    const shortName = clean(d.rovid_nev || d.nev).trim();
    const children = [...coverBlock(d, s, shortName), ...bodyBlocks(d, s)];

    const doc = new D.Document({
      creator: clean(s.keszito_nev).trim() || "EMIT felmérő",
      title: "Energiamegtakarítási intézkedési terv – " + (clean(d.nev).trim() || "felmérés"),
      description: "EMIT felmérő által készített dokumentum",
      features: { updateFields: true },
      styles: {
        default: { document: { run: { font: "Calibri", size: 23 } } },
        paragraphStyles: [
          { id: "Heading1", name: "Heading 1", basedOn: "Normal", next: "Normal", quickFormat: true,
            run: { font: "Cambria", size: 30, bold: true, color: COL.h1 },
            paragraph: { spacing: { before: 240, after: 120 }, keepNext: true, keepLines: true, outlineLevel: 0 } },
          { id: "Heading2", name: "Heading 2", basedOn: "Normal", next: "Normal", quickFormat: true,
            run: { font: "Cambria", size: 26, bold: true, color: COL.h2 },
            paragraph: { spacing: { before: 200, after: 100 }, keepNext: true, keepLines: true, outlineLevel: 1 } },
          { id: "Heading3", name: "Heading 3", basedOn: "Normal", next: "Normal", quickFormat: true,
            run: { font: "Cambria", size: 23, bold: true, color: COL.h3 },
            paragraph: { spacing: { before: 160, after: 80 }, keepNext: true, keepLines: true, outlineLevel: 2 } },
        ],
      },
      numbering: {
        config: [{
          reference: LIST_REF,
          levels: [{
            level: 0, format: D.LevelFormat.BULLET, text: "•", alignment: D.AlignmentType.LEFT,
            style: { paragraph: { indent: { left: 567, hanging: 283 } } },
          }],
        }],
      },
      footnotes: {
        1: { children: [new D.Paragraph({ children: runs("A mérőórán vagy a vásárolt energia esetén a szolgáltató által kibocsátott számlán szereplő mértékegységben", { size: 18 }) })] },
      },
      sections: [{
        properties: {
          titlePage: true,
          page: {
            size: { width: 11906, height: 16838 },
            margin: { top: 1417, right: 1417, bottom: 1417, left: 1417, header: 708, footer: 708 },
          },
        },
        headers: { default: header(shortName || "EMIT"), first: new D.Header({ children: [new D.Paragraph({})] }) },
        footers: { default: footer(), first: new D.Footer({ children: [new D.Paragraph({})] }) },
        children,
      }],
    });

    const blob = await D.Packer.toBlob(doc);
    return { blob, filename: docxFilename(d, s.now) };
  }

  // Ellenőrzés letöltés előtt: a ZIP olvasható, nincs mappabejegyzés, a document.xml érvényes XML
  async function verify(blob) {
    const zip = await JSZip.loadAsync(blob);
    const names = Object.keys(zip.files);
    if (names.some((n) => n.endsWith("/"))) throw new Error("A Word-csomagban mappabejegyzés van.");
    if (!zip.file("[Content_Types].xml") || !zip.file("word/document.xml")) throw new Error("Hiányzó Word-alkotórész.");
    const xml = await zip.file("word/document.xml").async("string");
    if (typeof DOMParser !== "undefined") {
      const parsed = new DOMParser().parseFromString(xml, "application/xml");
      if (parsed.getElementsByTagName("parsererror").length) throw new Error("A dokumentum XML-je sérült.");
    }
    return { parts: names.length };
  }

  return { build, verify, docxFilename, huDate };
})();
