// EMIT felmérő – mezőséma (a fejlesztési prompt 4. pontja alapján).
// Egy mező leírása adja a felületet, a kitöltöttség-jelzőt, az ellenőrzést és a Word-dokumentum sorait.
//
// Mező típusai: text | longtext | number | select | multi | yesno | yesnocm
//  - select / multi: az "Egyéb (beírom)" választásnál a <key>_egyeb mezőbe kerül a szöveg
//  - yesnocm: a <key> értéke igen|nem|nem_tudom, igen esetén a <key>_cm mezőbe a cm-érték
//  - number: a nyers szöveg marad az adatban (tizedesvessző is), a számolás parseNum-mal történik
//
// Tulajdonságok: req (kötelező; lehet függvény), show (feltétel; függvény), neh (NEH-sorfelirat),
// unit (mértékegység), tip (💡 tanács), exclusive (a „nincs” választás kizárja a többit).

const EGYEB = "__egyeb__";
const EGYEB_LABEL = "Egyéb (beírom)";

const ENERGIA = {
  VILLAMOS: "villamos energia",
  FOLDGAZ: "földgáz",
  TAVHO: "távhő",
  MEGUJULO: "megújuló",
  TUZIFA: "tűzifa",
  PELLET: "pellet",
  PB: "PB-gáz"
};

const GAZOS_HOTERMELO = ["gázkazán (hagyományos)", "kondenzációs gázkazán", "gázkonvektor"];
const GAZOS_HMV = ["gázbojler", "gázkazán (indirekt tároló)"];
const RADIATOR = ["radiátor", "lapradiátor", "öntöttvas radiátor"];

// Segédfüggvények a feltételekhez és a számoláshoz
function arr(v) { return Array.isArray(v) ? v : []; }
function hasE(d, name) { return arr(d.felhasznalt_energia).includes(name); }
function hasGas(d) { return hasE(d, ENERGIA.FOLDGAZ); }
function hasTavho(d) { return hasE(d, ENERGIA.TAVHO); }
function hasAny(v, list) { return arr(v).some((x) => list.includes(x)); }

function parseNum(v) {
  if (v == null) return null;
  const s = String(v).replace(/\s/g, "").replace(",", ".");
  if (s === "") return null;
  const n = parseFloat(s);
  return Number.isFinite(n) ? n : null;
}

const SCHEMA = [
  {
    id: "s1",
    title: "1. Alapadatok",
    intro: "Az épület azonosító adatai. A tulajdoni lapon, a számlákon és a szerződésekben találja meg őket.",
    fields: [
      { key: "nev", label: "Az ingatlan megnevezése", type: "text", req: true, neh: "Az ingatlan megnevezése",
        tip: "Hivatalos, teljes név, pl. „Rumi Rajki István Általános Iskola”." },
      { key: "rovid_nev", label: "Rövid név", type: "text",
        tip: "Az oldal fejlécébe kerül. Ha üresen hagyja, a teljes név kerül oda." },
      { key: "cim", label: "Cím", type: "text", req: true, neh: "Az ingatlan címe",
        tip: "Pl. „Rum, Béke u. 20.”" },
      { key: "hrsz", label: "Helyrajzi szám", type: "text", req: true, neh: "Helyrajzi száma",
        tip: "A tulajdoni lapon vagy a gazdasági irodán találja, pl. „472/2”." },
      { key: "tulajdonos", label: "Tulajdonos / megrendelő", type: "select", req: true,
        neh: "Tulajdonos / Megrendelő neve",
        options: ["Önkormányzat", "KLIK", "Szombathelyi Tankerületi Központ", "Tankerületi Központ", "Magyar Állam", "Egyházi fenntartó"],
        tip: "Önkormányzatnál válassza az „Egyéb”-et, és írja be a település nevét." },
      { key: "funkcio", label: "Funkció", type: "select", req: true, neh: "Létesítmény funkciója",
        options: ["óvoda", "bölcsőde", "iskola", "általános iskola", "zeneiskola", "EGYMI", "középiskola", "kollégium", "hivatal"],
        tip: "Az épületben folyó fő tevékenység." },
      { key: "vedettseg", label: "Védettség", type: "select", neh: "Védettség (helyi védett, műemlék)",
        options: ["nincs", "helyi védett", "műemlék", "műemléki védelem", "műemléki környezet"],
        tip: "Műemléknél nincs külső szigetelés, és az ablakcsere helyett felújítás a cél." },
      { key: "alapterulet", label: "Hasznos alapterület", type: "number", req: true, unit: "m²",
        neh: "Hasznos alapterülete",
        tip: "Tervrajz vagy tanúsítvány alapján. Becslés: földszint × szintszám × 0,8." },
      { key: "epites_ideje", label: "Építés ideje", type: "multi", req: true, neh: "Építés ideje",
        options: ["1900 előtt", "1900–1919", "1920-as évek", "1930-as évek", "1940-es évek", "1950-es évek",
          "1960-as évek", "1970-es évek", "1980-as évek", "1990-es évek", "2000-es évek", "2010-es évek", "2020-as évek"],
        tip: "Épületegyüttesnél jelölje mindet, pl. 1959 és 2011 (új szárny)." },
      { key: "epitesi_mod", label: "Épületszerkezet", type: "select", neh: "Épületszerkezet",
        options: ["hagyományos (falazott)", "vázas (vasbeton)", "panel", "könnyűszerkezetes", "vegyes"] },
      { key: "szintszam", label: "Szintszám", type: "select", neh: "Szintszám",
        options: ["1 szint", "2 szint", "3 szint", "4 vagy több", "1 szint + tetőtér", "2 szint + tetőtér", "pince + 2 szint"],
        tip: "Pl. „2 szint / 1 szint új rész”, ha az épület részekből áll." },
      { key: "helyisegek", label: "Helyiségek", type: "multi", neh: "Helyiségek",
        options: ["tantermek", "csoportszobák", "szociális helyiségek", "irodák", "tornaterem", "konyha",
          "étkező/tálaló", "könyvtár", "műhely", "kazánház"] },
      { key: "vezeto", label: "Az intézményt vezeti", type: "select", neh: "Az intézményt vezeti",
        options: ["igazgató", "óvodavezető", "intézményvezető", "tagintézmény-vezető", "jegyző", "polgármester"] }
    ]
  },
  {
    id: "s2",
    title: "2. Használat, létszám",
    intro: "Mikor és hányan használják az épületet. A nyitvatartást a működtetőtől kérdezze meg.",
    fields: [
      { key: "munkaido", label: "Munkaidő / nyitvatartás", type: "text", neh: "Munkaidő / nyitvatartás",
        tip: "Pl. „H–P 7:00–17:00”." },
      { key: "hetvegi", label: "Hétvégi / esti használat", type: "select",
        options: ["nincs", "alkalmanként", "rendszeresen (pl. tornaterem-bérbeadás)"],
        tip: "Pl. ha a tornatermet bérbe adják, az rendszeres használat." },
      { key: "szunet", label: "Használat a szünetekben", type: "select",
        options: ["zárva", "ügyelet / irodai munka", "nyári tábor", "folyamatos"],
        tip: "Mi történik az épülettel a tanítási szünetekben." },
      { key: "dolgozok", label: "Dolgozók száma", type: "number", unit: "fő", tip: "Egész szám." },
      { key: "tanulok", label: "Gyermekek / tanulók száma", type: "number", unit: "fő", tip: "Egész szám." }
    ]
  },
  {
    id: "s3",
    title: "3. Épületszerkezet, nyílászárók",
    intro: "A falak, a tető és az ablakok. A legtöbbről a pince, a lábazat és a sérült vakolat árulkodik.",
    fields: [
      { key: "fal", label: "Külső falazat", type: "select", req: true, neh: "Külső falazat (tégla, panel, stb)",
        options: ["tégla", "kisméretű tömör tégla", "vázkerámia", "mészhomoktégla", "vályog", "kő", "panel",
          "vasbeton", "könnyűszerkezetes", "vegyes"],
        tip: "Pince, lábazat, sérült vakolat mutatja. Ha nem biztos, a legvalószínűbbet válassza." },
      { key: "falvastag", label: "Falvastagság", type: "number", unit: "cm",
        tip: "Ablakkávánál mérve, vakolattal együtt." },
      { key: "hoszig", label: "Külső hőszigetelés", type: "yesnocm", unit: "cm", neh: "Külső hőszigetelés",
        tip: "Kopogtatva tompán szól. A lábazatnál látszik a polisztirol vagy a kőzetgyapot." },
      { key: "teto", label: "Tető", type: "multi", req: true, neh: "Tető (lapos, magas, beépített magastető)",
        options: ["sátortető", "nyeregtető", "manzárdtető", "cserépfedés", "pala- / lemezfedés", "lapostető", "beépített tetőtér"],
        tip: "Lapos vagy magas tető? Ha van padlás, az is látszik." },
      { key: "padlas", label: "Padlásfödém-szigetelés", type: "yesnocm", unit: "cm",
        show: (d) => arr(d.teto).length > 0 && !(arr(d.teto).length === 1 && d.teto[0] === "lapostető"),
        tip: "Padláson: kőzetgyapot paplan, polisztirol vagy salak. Mérőszalaggal mérjen." },
      { key: "ablak", label: "Ablakok", type: "multi", req: true, neh: "Ablak (Tessauer, gerébtokos ablak, fém, stb)",
        options: ["műanyag", "fa", "fa hőszigetelt üvegezésű", "gerébtokos", "kapcsolt gerébtokos", "Tessauer", "fém", "alumínium", "vegyes"],
        tip: "Gerébtokos: két külön szárny egy széles tokban, 10–15 cm köz. Kapcsolt: összecsavarozva, együtt nyílik. Tessauer: egy szárny, két üveg kis légréssel." },
      { key: "uvegezes", label: "Üvegezés", type: "select", neh: "Üvegezés",
        options: ["1 rétegű", "2 rétegű", "3 rétegű", "vegyes"],
        tip: "Öngyújtó lángjának tükörképei mutatják, hány üvegrétegű az ablak." },
      { key: "bejarati", label: "Bejárati ajtó", type: "select", req: true, neh: "Ajtó (pallótokos, fém, stb.)",
        options: ["fa", "pallótokos fa", "műanyag", "fém", "alumínium", "üvegezett alumínium portál"] }
    ]
  },
  {
    id: "s4",
    title: "4. Fűtés",
    intro: "A fűtés energiahordozója és a hőtermelő. Ha van számla, az energiahordozót a számláról olvassa le.",
    fields: [
      { key: "felhasznalt_energia", label: "Felhasznált energia", type: "multi", req: true,
        neh: "Felhasznált energia (földgáz, távhő, benzin, gázolaj, villamos energia, megújuló, stb.)",
        options: ["villamos energia", "földgáz", "távhő", "megújuló", "tűzifa", "pellet", "PB-gáz"],
        tip: "Minden, amiről számla jön. A villamos energia szinte minden épületnél van." },
      { key: "futesi_rendszer", label: "Fűtési rendszer", type: "select", req: true,
        neh: "Fűtési rendszer (központi, konvektor,stb.)",
        options: ["központi (kazánház)", "távhő / hőközpont", "egyedi", "konvektoros", "vegyes"],
        tip: "Központi: egy kazán fűti az egész épületet. Egyedi: minden helyiségben külön készülék." },
      { key: "hotermelo", label: "Hőtermelő", type: "multi", req: true, neh: "Hőtermelő (gázkazán, vegyes tüzelésű kazán, stb.)",
        options: ["gázkazán (hagyományos)", "kondenzációs gázkazán", "hőközpont", "vegyes tüzelésű", "pellet",
          "gázkonvektor", "cserépkályha", "hőszivattyú", "elektromos"],
        tip: "Kondenzációs kazánnál kondenzvíz-cső megy a lefolyóba, és „Condens” felirat van rajta." },
      { key: "kazan_ev", label: "Kazán gyártási éve", type: "number", tip: "Az adattáblán. Több kazánnál a régebbit írja be." },
      { key: "kazan_kw", label: "Kazán teljesítménye", type: "number", unit: "kW", tip: "Az adattáblán." },
      { key: "kazan_db", label: "Kazánok darabszáma", type: "number", unit: "db" },
      { key: "keringeto", label: "Keringető szivattyú", type: "select",
        show: (d) => !!d.futesi_rendszer && !["egyedi", "konvektoros"].includes(d.futesi_rendszer),
        options: ["elektronikus (fordulatszám-szabályozott)", "hagyományos (fokozatkapcsolós)", "vegyes", "nem látható"],
        tip: "Elektronikus: kijelző vagy LED-sor (pl. Alpha, Magna, Yonos). Hagyományos: I–II–III forgókapcsoló." },
      { key: "keringeto_db", label: "Keringető szivattyúk darabszáma", type: "number", unit: "db",
        show: (d) => !!d.futesi_rendszer && !["egyedi", "konvektoros"].includes(d.futesi_rendszer) },
      { key: "futesszab", label: "Fűtésszabályozás", type: "select",
        options: ["nincs / kézi", "programozható termosztát", "időjáráskövető", "épületfelügyelet"],
        tip: "Időjáráskövető: külső érzékelő az északi falon." },
      { key: "holeado", label: "Hőleadó", type: "multi", req: true, neh: "Hőleadó (radiátor, padlófűtés, konvektor, stb.)",
        options: ["radiátor", "lapradiátor", "öntöttvas radiátor", "padlófűtés", "konvektor", "cserépkályha", "fan-coil"],
        tip: "A helyiségeket fűtő készülék típusa. Ha van radiátor, a szelepét is nézze meg." },
      { key: "termosztatikus", label: "Termosztatikus radiátorszelep", type: "select",
        show: (d) => hasAny(d.holeado, RADIATOR),
        options: ["mindenhol", "részben", "nincs"],
        tip: "A radiátor tetején lévő, 1–5 számozású, forgatható fej." }
    ]
  },
  {
    id: "s5",
    title: "5. Melegvíz, szellőzés, hűtés, világítás",
    intro: "A melegvíz, a szellőzés, a hűtés és a világítás. A világítást lámpatípusonként nézze végig.",
    fields: [
      { key: "hmv", label: "Melegvíz (HMV)", type: "multi", req: true, neh: "HMV rendszer (gázkazán, távhő, napkollektor, stb.)",
        options: ["villanybojler", "gázbojler", "gázkazán (indirekt tároló)", "távhő", "napkollektor", "átfolyós", "hőszivattyú"],
        tip: "Bojlernél a tároló vagy a kazán a melegvíz forrása." },
      { key: "perlator", label: "Perlátor (víztakarékos csap)", type: "select",
        options: ["van víztakarékos", "van hagyományos", "nincs", "nem tudom"],
        tip: "A csap végén lévő szűrőfej. Víztakarékosnál a csapon l/perc érték áll." },
      { key: "szellozes", label: "Szellőzés", type: "select", neh: "Szellőzési rendszer (hővisszanyerős, stb.)",
        options: ["nincs (természetes)", "gépi elszívás", "gépi hővisszanyerős", "légtechnika"] },
      { key: "hutes", label: "Hűtés", type: "select", neh: "Hűtési rendszer (split, központi klíma)",
        options: ["nincs", "split néhány helyiségben", "split sok helyiségben", "központi klíma"],
        tip: "A kültéri egységek száma segít: néhány vagy sok." },
      { key: "vilagitas", label: "Világítás", type: "multi", req: true, neh: "Világítás (kompakt, neon, led, stb)",
        options: ["fénycső („neon”)", "kompakt fénycső", "hagyományos izzó", "halogén", "LED"],
        tip: "A fénycső a hosszú, villogó lámpa. A LED a legkisebb fogyasztású, vékony vagy kerek lámpa." },
      { key: "eves_kihasznaltsag", label: "Éves kihasználtság", type: "number", req: true, unit: "nap/év",
        neh: "Éves kihasználtság (nap/év):",
        tip: "Iskola kb. 220–265, óvoda kb. 250 nap évente." },
      { key: "tanusitvany", label: "Energetikai tanúsítvány", type: "select", neh: "Épület energetikai besorolása",
        options: ["nem készült", "AA++", "AA+", "AA", "A", "B", "C", "D", "E", "F", "G", "H", "I", "J", "JJ"],
        tip: "Ha van tanúsítvány, a besorolást a tanúsítványról olvassa le." },
      { key: "megujulo", label: "Meglévő megújuló", type: "multi", exclusive: ["nincs"],
        options: ["nincs", "napelem", "napkollektor", "hőszivattyú", "biomassza"],
        tip: "Ami már van az épületen: napelem, napkollektor vagy hőszivattyú." },
      { key: "napelem_kwp", label: "Napelem teljesítménye", type: "number", unit: "kWp",
        show: (d) => arr(d.megujulo).includes("napelem"),
        tip: "A napelem-táblán vagy a számlán. Ha nincs adat, hagyja üresen." }
    ]
  },
  {
    id: "s6",
    title: "6. Mérőórák és fogyasztás",
    intro: "A mérőórák adatai és az éves fogyasztás. Az éves átlagból számol a program a megtakarítást.",
    fields: [
      { key: "villanyora_gyari", label: "Villanyóra gyári száma", type: "text", req: true,
        tip: "A mérő adattábláján, a fedél alatt. Kötelező." },
      { key: "villamos_pod", label: "Villamos POD (HU000…, 33 karakter)", type: "text",
        tip: "A szolgáltatói számlán „felhasználási hely azonosító” (POD) néven szerepel." },
      { key: "villanyora_allas", label: "Villanyóra állása", type: "number", unit: "kWh",
        tip: "A mérő számlálójának aktuális állása." },
      { key: "gazora_gyari", label: "Gázóra gyári száma", type: "text",
        req: (d) => hasGas(d), show: (d) => hasGas(d), tip: "Csak földgáznál. Kötelező." },
      { key: "gaz_pod", label: "Gáz POD (39N…)", type: "text", show: (d) => hasGas(d) },
      { key: "gazora_allas", label: "Gázóra állása", type: "number", unit: "m³", show: (d) => hasGas(d) },
      { key: "hokmeny_gyari", label: "Hőmennyiségmérő gyári száma", type: "text",
        req: (d) => hasTavho(d), show: (d) => hasTavho(d), tip: "Csak távhőnél. Kötelező." },
      { key: "hokmeny_allas", label: "Hőmennyiségmérő állása", type: "number", unit: "GJ", show: (d) => hasTavho(d) },
      { key: "leolvasas_datum", label: "Leolvasás dátuma", type: "text", placeholder: "pl. 2026. 11. 30.",
        tip: "Amikor a mérőt leolvasta." },
      { key: "ev_kwh", label: "Éves villamos energia-fogyasztás", type: "number", req: true, unit: "kWh/év",
        tip: "A számla mértékegységében. Ebből számol a megtakarítás. Kötelező." },
      { key: "ev_m3", label: "Éves földgázfogyasztás", type: "number", unit: "m³/év",
        req: (d) => hasGas(d), show: (d) => hasGas(d), tip: "Kötelező, ha van földgáz." },
      { key: "ev_gj", label: "Éves távhő-fogyasztás", type: "number", unit: "GJ/év",
        req: (d) => hasTavho(d), show: (d) => hasTavho(d), tip: "Kötelező, ha van távhő." },
      { key: "atlag_idoszak", label: "Az átlag időszaka", type: "text", placeholder: "pl. 2023–2025",
        tip: "Mely évek alapján készült az átlag." },
      { key: "egyeb_energia", label: "Egyéb energiahordozó", type: "text", placeholder: "pl. tűzifa, kb. 20 m³/év",
        tip: "Ha van más energiahordozó, szövegesen írja le." }
    ]
  },
  {
    id: "s7",
    title: "7. Kiegészítő kérdések",
    intro: "A papíros felmérőlap kérdései. Kérdezze meg a gondnokot, és ami igaz, azt jelölje be.",
    fields: [
      { key: "felujitas", label: "Volt-e, lesz-e felújítás? Milyen, mikor?", type: "longtext",
        tip: "Pl. „2019-ben új tető; a nyílászárók cseréje 2027-ben tervezett”." },
      { key: "problemak", label: "Ismert problémák", type: "multi",
        options: ["huzatos ablak / ajtó", "hideg helyiségek", "túlfűtött helyiségek", "beázás", "penész",
          "szivattyúhiba / zajos fűtés", "nincs éjszakai / hétvégi fűtéscsökkentés", "gyakori kazánhiba"],
        tip: "Amit tapasztal vagy a gondnok mond. Ez segít a megoldások kiválasztásában." },
      { key: "megjegyzes", label: "Megjegyzés az energetikusnak", type: "longtext",
        tip: "Ez nem kerül a dokumentumba." }
    ]
  }
];

// Mező-segédek
function fieldByKey(key) {
  for (const sec of SCHEMA) for (const f of sec.fields) if (f.key === key) return f;
  return null;
}

function isVisible(f, d) {
  return typeof f.show === "function" ? !!f.show(d) : true;
}

function isRequired(f, d) {
  if (typeof f.req === "function") return !!f.req(d);
  return !!f.req;
}

function strVal(v) {
  return v == null ? "" : String(v).trim();
}

// Igaz, ha a mezőnek van értéke (a „nem tudom” is érték)
function isFilled(f, d) {
  const v = d[f.key];
  switch (f.type) {
    case "multi": return arr(v).length > 0;
    case "yesno": return !!v;
    case "yesnocm": return !!v;
    case "select":
      if (v === EGYEB) return strVal(d[f.key + "_egyeb"]) !== "";
      return strVal(v) !== "";
    default: return strVal(v) !== "";
  }
}

// Szöveges érték a dokumentumhoz és a listákhoz. Üres mező: üres szöveg.
function fieldText(f, d) {
  const v = d[f.key];
  const egyeb = strVal(d[f.key + "_egyeb"]);
  const unit = f.unit ? " " + f.unit : "";
  switch (f.type) {
    case "multi": {
      const items = arr(v).map((x) => (x === EGYEB ? (egyeb || EGYEB_LABEL) : x));
      return items.join(", ");
    }
    case "select":
      if (v === EGYEB) return egyeb;
      return strVal(v);
    case "yesno":
      return yesNoLabel(v);
    case "yesnocm": {
      if (v === "igen") {
        const cm = strVal(d[f.key + "_cm"]);
        return cm ? "igen, " + cm + " cm" : "igen";
      }
      return yesNoLabel(v);
    }
    case "number": {
      const s = strVal(v);
      return s === "" ? "" : s + unit;
    }
    default:
      return strVal(v);
  }
}

function yesNoLabel(v) {
  if (v === "igen") return "igen";
  if (v === "nem") return "nem";
  if (v === "nem_tudom") return "nem tudom";
  return "";
}

// Kitöltöttség-összesítés: a látható mezők száma és a kitöltöttek száma
function progress(d) {
  let total = 0, filled = 0;
  for (const sec of SCHEMA) for (const f of sec.fields) {
    if (!isVisible(f, d)) continue;
    total++;
    if (isFilled(f, d)) filled++;
  }
  return { total, filled };
}

// Hiányzó kötelező mezők (a látható és kötelező mezők, amelyek üresek)
function missingRequired(d) {
  const out = [];
  SCHEMA.forEach((sec, si) => sec.fields.forEach((f) => {
    if (isVisible(f, d) && isRequired(f, d) && !isFilled(f, d)) {
      out.push({ sectionIndex: si, key: f.key, label: f.label, sectionTitle: sec.title });
    }
  }));
  return out;
}

// Élő figyelmeztetések (⚠️). Visszatérés: [{ key, msg }]
function warningsFor(d) {
  const w = [];
  const add = (key, msg) => w.push({ key, msg });
  const energia = arr(d.felhasznalt_energia);
  const area = parseNum(d.alapterulet);
  const year = new Date().getFullYear();

  if (energia.length && !hasE(d, ENERGIA.VILLAMOS)) {
    add("felhasznalt_energia", "A villamos energia nincs bejelölve a felhasznált energiák között. Ha van villanyszámla, jelölje be.");
  }
  if (hasAny(d.hotermelo, GAZOS_HOTERMELO) && !hasGas(d)) {
    add("hotermelo", "Gázos hőtermelő van, de a földgáz nincs bejelölve a felhasznált energiák között.");
  }
  if (hasAny(d.hmv, GAZOS_HMV) && !hasGas(d)) {
    add("hmv", "Gázos melegvíz-ellátás van, de a földgáz nincs bejelölve a felhasznált energiák között.");
  }
  if (d.futesi_rendszer === "távhő / hőközpont" && !hasTavho(d)) {
    add("futesi_rendszer", "Távhős fűtés van megadva, de a távhő nincs bejelölve a felhasznált energiák között.");
  }
  if (arr(d.hotermelo).some((x) => x === "pellet" || x === "vegyes tüzelésű") && !hasE(d, ENERGIA.PELLET) && !hasE(d, ENERGIA.TUZIFA)) {
    add("hotermelo", "Pellet- vagy vegyes tüzelésű kazánnál a tüzelőanyag (pellet, tűzifa) is legyen bejelölve.");
  }
  if (d.hoszig === "igen" && strVal(d.hoszig_cm) === "") {
    add("hoszig", "Külső szigetelés van, de a vastagsága nincs megadva (cm).");
  }
  const outside = (v, lo, hi) => { const n = parseNum(v); return n !== null && (n < lo || n > hi); };
  if (outside(d.hoszig_cm, 1, 40)) add("hoszig", "Szokatlan vastagság: a homlokzati szigetelés általában 1–40 cm.");
  if (outside(d.padlas_cm, 1, 60)) add("padlas", "Szokatlan vastagság: a födémszigetelés általában 1–60 cm.");
  if (outside(d.falvastag, 10, 120)) add("falvastag", "Szokatlan falvastagság: általában 10–120 cm.");
  if (arr(d.ablak).includes("műanyag") && d.uvegezes === "1 rétegű") {
    add("uvegezes", "Műanyag ablak egy rétegű üveggel ritka. Ellenőrizze az üvegezést.");
  }
  if (d.vedettseg === "műemlék" && d.hoszig === "igen") {
    add("hoszig", "Tájékoztató: műemléknél általában nincs külső szigetelés.");
  }
  const kev = parseNum(d.kazan_ev);
  if (kev !== null && (kev > year || kev < 1950)) {
    add("kazan_ev", "A kazán gyártási éve " + (kev > year ? "a jövőben van" : "1950 előtti") + ". Ellenőrizze az adattáblát.");
  }
  if (kev !== null && kev >= 1950 && kev <= year && year - kev > 15 && arr(d.hotermelo).includes("gázkazán (hagyományos)")) {
    add("kazan_ev", "Tájékoztató: a 15 évnél régebbi, nem kondenzációs kazán cseréje javasolt.");
  }
  if (outside(d.eves_kihasznaltsag, 30, 366)) add("eves_kihasznaltsag", "Az éves kihasználtság 30 és 366 nap közé essen.");
  if (area !== null && (area < 20 || area > 100000)) add("alapterulet", "Az alapterület 20 és 100 000 m² közé essen.");

  if (area && area > 0) {
    const kwh = parseNum(d.ev_kwh);
    if (kwh !== null && kwh / area > 150) add("ev_kwh", "A villamos fajlagos fogyasztás 150 kWh/m²/év fölött van. Ellenőrizze az adatot.");
    if (hasGas(d)) {
      const m3 = parseNum(d.ev_m3);
      if (m3 !== null) {
        const spec = (m3 * 9.45) / area;
        if (spec < 25 || spec > 400) add("ev_m3", "A fajlagos fűtési fogyasztás (" + Math.round(spec) + " kWh/m²/év) szokatlan. Ellenőrizze.");
      }
    }
    if (hasTavho(d)) {
      const gj = parseNum(d.ev_gj);
      if (gj !== null) {
        const spec = (gj * 277.8) / area;
        if (spec < 25 || spec > 400) add("ev_gj", "A fajlagos fűtési fogyasztás (" + Math.round(spec) + " kWh/m²/év) szokatlan. Ellenőrizze.");
      }
    }
  }
  if (hasGas(d)) {
    const m3 = parseNum(d.ev_m3);
    if (m3 !== null && m3 < 50) add("ev_m3", "Földgáz 50 m³/év alatt. Biztosan nem ezer m³?");
  }
  if (hasTavho(d)) {
    const gj = parseNum(d.ev_gj);
    if (gj !== null && gj > 20000) add("ev_gj", "Távhő 20 000 GJ/év fölött. Biztosan nem MJ?");
  }
  return w;
}

// Figyelmeztetések mezőnként csoportosítva (a mező alatt jelennek meg)
function warningsByKey(d) {
  const map = {};
  for (const x of warningsFor(d)) (map[x.key] = map[x.key] || []).push(x.msg);
  return map;
}

// Kitöltöttség szakaszonként (kötelező és összes látható mező)
function sectionStatus(sec, d, warnMap) {
  let req = 0, reqFilled = 0, total = 0, filled = 0, warn = 0;
  for (const f of sec.fields) {
    if (!isVisible(f, d)) continue;
    total++;
    const ok = isFilled(f, d);
    if (ok) filled++;
    if (isRequired(f, d)) { req++; if (ok) reqFilled++; }
    if (warnMap && warnMap[f.key]) warn += warnMap[f.key].length;
  }
  return { total, filled, req, reqFilled, warn };
}

// Másoláskor ezek a mérőóra-adatok nem másolódnak (a másolat más épülethez készül).
const METER_KEYS = ["villanyora_gyari", "villamos_pod", "villanyora_allas", "gazora_gyari", "gaz_pod", "gazora_allas",
  "hokmeny_gyari", "hokmeny_allas", "leolvasas_datum"];
