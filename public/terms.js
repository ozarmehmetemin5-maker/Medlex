/* MEDLEX Smart Library - terms: finds medical terms in English text and keeps each book's Turkish wording consistent.
   No UI, no network, no AI. Exposes window.Terms (see ARCHITECTURE.md). All strings are plain text.
   Data: window.LexiconParts, arrays of [term, turkish, kind "t"|"a"|"l"|"d", explanation, aliases[], field]. */
(function () {
  "use strict";

  const KINDS = { t: "term", a: "abbr", l: "latin", d: "drug" };
  const kindOf = (k) => KINDS[k] || (Object.values(KINDS).includes(k) ? k : "term");
  const list = (v) => (Array.isArray(v) ? v : []);
  const words = (s) => new Set(s.split(/\s+/).filter(Boolean));

  function clean(v, max) {
    if (typeof v !== "string" && typeof v !== "number") return "";
    const s = String(v).replace(/[\u0000-\u001F\u007F\u200B\u2028\u2029\uFEFF]+/g, " ").replace(/\s+/g, " ").trim();
    return s.length > max ? s.slice(0, max - 1).trimEnd() + "…" : s;
  }

  /* ---------- words: one key for every spelling of the same word ---------- */

  const GREEK = { "α": "alpha", "β": "beta", "γ": "gamma", "δ": "delta", "ε": "epsilon", "ζ": "zeta", "η": "eta", "θ": "theta",
    "κ": "kappa", "λ": "lambda", "μ": "mu", "ν": "nu", "ξ": "xi", "π": "pi", "ρ": "rho", "σ": "sigma", "τ": "tau", "φ": "phi", "χ": "chi", "ψ": "psi", "ω": "omega" };
  // Raised digits are left out on purpose: in "MI¹²" they are a citation. Lowered digits (PaO₂) belong to the word.
  const TOKEN = /\p{Script=Greek}+|(?:[\p{Script=Latin}\p{Nd}\p{M}₀-₉\u00AD]|(?<=\p{L})['’ʼ](?=\p{L}))+/gu;

  // Case kept; accents, soft hyphens, ligatures and possessives removed.
  function plain(raw) {
    if (/^[A-Za-z0-9]+$/.test(raw)) return raw;
    const greek = GREEK[raw.toLowerCase()];
    if (greek) return greek;
    return raw.replace(/['’ʼ]s?$/, "").replace(/['’ʼ]s$/, "").normalize("NFKD").replace(/[\p{M}\u00AD'’ʼ]/gu, "");
  }

  // British and American spelling share one key. Used on both sides, so it need not be a real word.
  function fold(w) {
    if (w.length < 5) return w;
    return w.replace(/ae|oe/g, "e").replace(/sulph/g, "sulf").replace(/leuc(?=[aeoi])/g, "leuk")
      .replace(/(?<=[a-z]{2})our(?=(?:s|ed|al|ally|ing|less)?$)/, "or")
      .replace(/(?<=[a-z]{3})is(?=(?:e|ed|es|er|ers|ing|ation|ations)$)/, "iz")
      .replace(/(?<=[ao]l)ys(?=(?:e|ed|es|er|ers|ing)$)/, "yz")
      .replace(/(?<=[a-z][tb])re$/, "er").replace(/luminium$/, "luminum");
  }

  // Plurals and their singulars, English and Latin. The caller tries them only after the word itself.
  const LATIN = [
    ["mata", "ma"], ["ae", "a"], ["i", "us"], ["ices", "ix", "ex"], ["nges", "nx"], ["ina", "en"], ["era", "us", "er"], ["ora", "us"], ["ura", "us"],
    ["ides", "is"], ["es", "is"], ["a", "um", "on"], ["us", "i"], ["um", "a"], ["on", "a"], ["is", "es"],
  ];
  const NO_LATIN = words("corneum medium media data stadium area idea era cornea beta delta alpha gamma sigma lambda kappa theta omega"); // "corneum" is not a form of "cornea"
  function variants(w) {
    const out = [];
    if (w.length < 4) return out;
    if (/[^aeiou]ies$/.test(w)) out.push(w.slice(0, -3) + "y");
    if (/(?:s|x|z|ch|sh|o)es$/.test(w)) out.push(w.slice(0, -2));
    if (/[^siu]s$/.test(w)) out.push(w.slice(0, -1));
    if (!NO_LATIN.has(w)) for (const [from, ...to] of LATIN) {
      if (w.endsWith(from) && w.length - from.length >= 2) for (const t of to) out.push(w.slice(0, -from.length) + t);
    }
    return out;
  }

  const keyCache = new Map(); // plain word -> [key, ...keys of its other forms]
  function keysOf(word) {
    let keys = keyCache.get(word);
    if (keys) return keys;
    const lower = word.toLowerCase();
    const forms = [lower, ...variants(lower)];
    if (/^[A-Z][A-Za-z0-9]*[A-Z0-9]s$/.test(word)) forms.push(lower.slice(0, -1)); // MIs, ECGs
    keys = [...new Set(forms.map(fold))];
    if (keyCache.size > 20000) keyCache.clear();
    keyCache.set(word, keys);
    return keys;
  }

  // What stands between two words: spaces and hyphens count as the same thing, other signs must match the entry.
  const separator = (s) => (s.length > 6 ? "\n" : s.replace(/[\s\-\u2010-\u2015\u2212]+/g, ""));

  function tokenize(text) {
    const tokens = [];
    for (const m of text.matchAll(TOKEN)) {
      const word = plain(m[0]);
      if (word) tokens.push({ s: m.index, e: m.index + m[0].length, w: word, k: null });
    }
    return tokens;
  }
  const tokenKeys = (t) => (t.k ||= keysOf(t.w));

  /* ---------- trie of surface forms ---------- */

  // Written as an abbreviation, so its letters' case matters: MI, HbA1c, mRNA, b.i.d.
  const isAbbr = (s) => !/\s/.test(s) && s.length <= 12 && ((s.match(/\p{Lu}/gu) || []).length >= 2 || /^\p{Ll}\.(\p{Ll}\.)+$/u.test(s) ||
    /^\p{Lu}\p{L}{0,2}[\d₀-₉+⁺²-]*$/u.test(s) || /^p[HK]a?$/.test(s)); // the third: K, Hb, T3, Na+

  class Matcher {
    constructor() { this.root = new Map(); this.size = 0; }

    // node: Map(key -> node); node.end: patterns that finish here
    add(surface, term, { exactCase = isAbbr(surface) || (term.kind === "abbr" && surface === term.t) } = {}) {
      const tokens = tokenize(surface);
      if (!tokens.length || tokens.length > 12) return;
      const seps = tokens.slice(1).map((t, i) => separator(surface.slice(tokens[i].e, t.s)));
      const tail = surface.slice(tokens.at(-1).e).trim();
      const pattern = { term, seps, tail: exactCase ? tail : "", raw: exactCase ? tokens.map((t) => t.w) : null, pen: 0 };
      const keys = tokens.map((t) => fold(t.w.toLowerCase()));
      this.insert(keys, pattern);
      if (exactCase) return;
      // An entry given in the plural must also find the singular.
      const last = tokens.at(-1).w.toLowerCase();
      if (/(?:[^siu]s|a)$/.test(last)) {
        for (const v of variants(last).slice(0, 4)) this.insert([...keys.slice(0, -1), fold(v)], { ...pattern, pen: 1 });
      }
      if (keys.length === 2 && /^[\p{L}\p{N}]+[-\u2010-\u2013][\p{L}\p{N}]+$/u.test(surface)) this.insert([fold(keys.join(""))], { ...pattern, seps: [], pen: 1 });
    }

    insert(keys, pattern) {
      let node = this.root;
      for (const k of keys) {
        let next = node.get(k);
        if (!next) node.set(k, next = new Map());
        node = next;
      }
      (node.end ||= []).push(pattern);
      this.size++;
    }

    // Every match in the text: {i, j (tokens, inclusive), pen, terms[]}
    scan(tokens, text) {
      const found = [];
      if (!this.size) return found;
      const glued = (j) => tokens[j + 1] && tokens[j + 1].s - tokens[j].e === 1 && /[-\u2010\u2011]/.test(text[tokens[j].e]);
      for (let i = 0; i < tokens.length; i++) {
        let front = [];
        const step = (node, j, pen, at) => {
          tokenKeys(tokens[j]).forEach((k, n) => {
            const next = node.get(k);
            if (next) front.push({ node: next, j, pen: pen + (n ? 1 : 0), at });
          });
          if (glued(j)) { // "anti-inflammatory" against an entry written as one word
            const next = node.get(fold((tokens[j].w + tokens[j + 1].w).toLowerCase()));
            if (next) front.push({ node: next, j: j + 1, pen: pen + 1, at });
          }
        };
        step(this.root, i, 0, []);
        while (front.length) {
          const now = front;
          front = [];
          for (const f of now) {
            if (f.node.end) this.finish(f, i, tokens, text, found);
            const next = tokens[f.j + 1];
            if (next && f.node.size) step(f.node, f.j + 1, f.pen, [...f.at, separator(text.slice(tokens[f.j].e, next.s))]);
          }
        }
      }
      return found;
    }

    finish({ node, j, pen, at }, i, tokens, text, found) {
      let best = null;
      for (const p of node.end) {
        if (p.seps.length !== at.length || p.seps.some((s, n) => s !== at[n])) continue;
        if (p.tail && !text.startsWith(p.tail, tokens[j].e)) continue;
        if (p.raw) {
          if (p.raw.length !== j - i + 1) continue;
          if (!p.raw.every((r, n) => tokens[i + n].w === r || (n === p.raw.length - 1 && tokens[i + n].w === r + "s" && !tokenIsLower(r)))) continue;
        }
        const total = pen + p.pen;
        if (!best || total < best.pen) best = { i, j, pen: total, tail: p.tail, terms: [p.term] };
        else if (total === best.pen && !best.terms.includes(p.term)) best.terms.push(p.term);
      }
      if (best?.terms.length > 1) best.terms.sort((a, b) => !!a.abbr - !!b.abbr); // the term's own entry before an abbreviation that spells it out
      if (best) found.push(best);
    }
  }
  const tokenIsLower = (r) => r === r.toLowerCase();

  /* ---------- words that are usually not terms ---------- */

  // Never marked alone, even if the lexicon lists them. "lead poisoning" is still found as a phrase.
  const BLOCK = words(`a an the it its is as at all are or us in on by be to do of if so no not we he she his her him my me our was were
    has had have who whom what when how why may can will might must shall should would could than then that this these those with from for and but
    present presents presented presenting presence one two three both each other another same such only also more most less least many much
    common commonly general generally normal normally level levels low lower high higher rate rates risk risks case cases study studies type types group groups
    result results cause causes caused causing effect effects affect change changes changed increase increases increased decrease decreases decreased
    side sides part parts use used uses user large small long short time times day days week weeks month months year years age ages old new early late
    first second third left right upper above below under over after before between during within without about around through because
    man men woman women people person patient patients well good better best bad worse severe mild moderate acute-on set sets show shows shown
    form forms formed found find finding given give gives taken take takes made make makes seen see sees need needs needed fast
    stable still cold fit back end ends sign-in test tests tested point points order orders figure figures table tables chapter section sections`);
  // Everyday words with a medical sense: marked only beside a word that shows it, with the Turkish of that sense.
  const ECG = "ecg ekg electrocardio precordial limb v1 v2 v3 v4 v5 v6 pacemaker bipolar unipolar avr avl avf ventricular pacing inferior anterior lateral septal";
  const GROWN = "blood sputum urine bacteri growth medium agar colon throat wound stool positive negative organism specimen csf tissue cell isolat";
  const BIRTH = "uter deliver fetal fetus cervi contraction pregnan obstet preterm induction maternal vaginal labor labour cesarean caesarean newborn placent forceps";
  const LUMP = "abdom palpable tumor tumour adnexal neck pulmonary renal breast pelvic cystic solid mediastin tender lung hepat";
  const GATED = {
    lead: [["derivasyon", ECG], ["kurşun", "poison toxic chelat plumb blood paint exposure"]],
    culture: [["kültür", GROWN]], labor: [["doğum eylemi", BIRTH]], labour: [["doğum eylemi", BIRTH]], delivery: [["doğum", BIRTH]],
    discharge: [["akıntı", "vaginal purulent nasal urethral wound ear nipple mucopurulent serous bloody foul cervi"]], mass: [["kitle", LUMP]],
    cast: [["silendir", "urin sediment granular hyaline tubul glomerul red"], ["alçı", "plaster fractur immobil"]],
    mole: [["mol", "hydatid molar trophoblast hcg"], ["ben", "skin nev melan pigment"]], film: [["yayma", "blood smear erythro"], ["grafi", "radiograph chest xray"]],
    strain: [["suş", "bacteri virus viral resist isolat"], ["zorlanma", "muscle tendon ligament"]], temple: [["şakak", "head headache temporal forehead scalp"]],
    cap: [["başlık", "fibrous plaque"]], tone: [["tonus", "muscle vascular vagal sympathetic"]], stress: [["stres", "echo exercise test ulcer oxidative cortisol"]],
    relief: [], complaint: [], recall: [],
  };
  const gateOf = (word) => { const w = word.toLowerCase(); return ["", "s", "es"].map((x) => (w.endsWith(x) ? w.slice(0, w.length - x.length) : "")).find((x) => Object.hasOwn(GATED, x)); };
  // Upper-case words that a heading in capitals uses as plain English.
  const CAPS_WORDS = words("as all it or us an no he she can may his her pet map cat ace aids men fast sad ice arm rat and are on in is so go do we was has had who how why low hot old ten tip lip bad end at of to by for not but age use one two new");

  /* ---------- abbreviations with several meanings ---------- */

  // [expansion, Turkish, stems of words that point to it]. An empty expansion means plain English: not marked.
  // A star marks the meaning that is right nearly always.
  const SENSES = {
    MS: [["multiple sclerosis", "multipl skleroz", "demyelin relaps remit optic neurit brain spinal oligoclonal interferon lesion neurolog myelin plaque"], ["mitral stenosis", "mitral darlığı", "mitral valve murmur atri diastolic rheumatic snap valvul heart echocardio"], ["morphine sulfate", "morfin sülfat", "opioid mg dose analges pain intravenous"], ["mass spectrometry", "kütle spektrometrisi", "chromatograph spectr peptide"]],
    PE: [["pulmonary embolism", "pulmoner emboli", "embol dvt thromb dimer anticoag heparin angiograph wells dyspnea perfusion venous"], ["pleural effusion", "plevral efüzyon", "pleur thoracentes transudat exudat fluid costophrenic"], ["preeclampsia", "preeklampsi", "pregnan proteinuria gestation eclamp placent hellp"], ["physical examination", "fizik muayene", "histor inspect palpat vital"], ["plasma exchange", "plazma değişimi", "apheres ttp guillain immunoglobulin"]],
    RA: [["rheumatoid arthritis", "romatoid artrit", "joint synov arthrit rheumat methotrexate ccp autoimmun stiffness erosion hand"], ["right atrium", "sağ atriyum", "atri ventric vena tricuspid heart septum catheter la rv"], ["refractory anemia", "refrakter anemi", "myelodysplas blast marrow sideroblast"], ["room air", "oda havası", "saturation oxygen spo2 satur breathing"]],
    AS: [["aortic stenosis", "aort darlığı", "aort valve murmur systolic syncope gradient calcif valvul bicuspid tavr heart angina"], ["ankylosing spondylitis", "ankilozan spondilit", "spine sacroili hla-b27 b27 hla spond back uveit stiffness"]],
    CF: [["cystic fibrosis", "kistik fibrozis", "cftr sweat chloride pancrea pseudomonas mucus bronchiect lung"], ["complement fixation", "kompleman fiksasyonu", "titer antibod serolog"]],
    MR: [["mitral regurgitation", "mitral yetmezliği", "mitral valve murmur holosystolic pansystolic prolapse atri regurg heart papillary"], ["magnetic resonance", "manyetik rezonans", "imag scan t1 t2 gadolinium contrast angiograph brain sequence"]],
    PT: [["prothrombin time", "protrombin zamanı", "inr aptt ptt coagul warfarin clott bleed factor vitamin prolong"], ["physical therapy", "fizik tedavi", "rehabilit exercise mobil gait session"]],
    CA: [["carcinoma", "karsinom", "breast lung tumor metasta squamous adeno biops"], ["cancer antigen", "kanser antijeni", "125 19 marker serum 153 ovarian pancrea"], ["carbonic anhydrase", "karbonik anhidraz", "bicarbon acetazolamide enzyme proton inhibitor"]],
    MI: [["*myocardial infarction", "miyokard enfarktüsü", "troponin coronary chest st infarct ischem angina ecg reperfus thromb cardi heart stemi"], ["mitral insufficiency", "mitral yetmezliği", "murmur regurg holosystolic valve prolapse"]],
    AR: [["aortic regurgitation", "aort yetmezliği", "aort valve murmur diastolic regurg pulse bounding heart"], ["autosomal recessive", "otozomal resesif", "inherit gene mutation carrier autosom sibling"], ["androgen receptor", "androjen reseptörü", "testosterone androgen prostate"], ["allergic rhinitis", "alerjik rinit", "nasal sneez pollen antihist allerg"]],
    AI: [["aortic insufficiency", "aort yetmezliği", "aort valve murmur diastolic regurg"], ["adrenal insufficiency", "adrenal yetmezlik", "cortisol acth adrenal hydrocort glucocort"], ["artificial intelligence", "yapay zekâ", "algorithm machine learning model data"]],
    CP: [["cerebral palsy", "serebral palsi", "child spastic motor birth develop"], ["chest pain", "göğüs ağrısı", "angina ecg troponin dyspnea cardi"], ["chronic pancreatitis", "kronik pankreatit", "pancrea amylase lipase steatorrhea alcohol"], ["cor pulmonale", "kor pulmonale", "right ventric copd pulmonary hypertens"]],
    PD: [["Parkinson disease", "Parkinson hastalığı", "tremor dopamin levodopa rigid bradykines substantia nigra lewy"], ["peritoneal dialysis", "periton diyalizi", "dialys catheter renal kidney peritone hemodial"], ["personality disorder", "kişilik bozukluğu", "borderline psych behavior"], ["pharmacodynamics", "farmakodinamik", "pk drug concentration"]],
    AD: [["Alzheimer disease", "Alzheimer hastalığı", "dement memory amyloid tau cognit donepezil"], ["autosomal dominant", "otozomal dominant", "inherit gene mutation penetrance autosom family"], ["atopic dermatitis", "atopik dermatit", "skin eczema itch prurit atop"]],
    CHD: [["coronary heart disease", "koroner kalp hastalığı", "coronary atheroscl cholesterol ldl angina statin smok"], ["congenital heart disease", "doğumsal kalp hastalığı", "congenit infant newborn septal cyanot fetal neonat"]],
    CRF: [["chronic renal failure", "kronik böbrek yetmezliği", "renal kidney creatin dialys gfr urem"], ["corticotropin-releasing factor", "kortikotropin salgılatıcı faktör", "hypothal acth pituit cortisol"]],
    RV: [["right ventricle", "sağ ventrikül", "ventric atri pulmonary heart septum lv tricuspid afterload"], ["residual volume", "rezidüel hacim", "lung tlc capacity spirometr fev1 expirat fvc"]],
    LA: [["left atrium", "sol atriyum", "atri ventric mitral heart appendage lv"], ["local anesthetic", "lokal anestezik", "lidocain nerve block infiltrat"], ["lupus anticoagulant", "lupus antikoagülanı", "antiphosph thromb aptt cardiolipin"]],
    PCP: [["Pneumocystis pneumonia", "Pneumocystis pnömonisi", "hiv aids cd4 jirovec trimethoprim pneumo immuno"], ["phencyclidine", "fensiklidin", "intoxic nystag nmda drug abuse"], ["primary care physician", "birinci basamak hekimi", "referr visit care clinic"]],
    ALL: [["acute lymphoblastic leukemia", "akut lenfoblastik lösemi", "leuk blast marrow lymphobl childhood remission philadelphia aml chemother"], ["", "", "and of the patients"]],
    DM: [["*diabetes mellitus", "diabetes mellitus", "diabet insulin glucose hba1c glyc metformin type"], ["dermatomyositis", "dermatomiyozit", "muscle heliotrope gottron myosit rash"], ["myotonic dystrophy", "miyotonik distrofi", "myoton muscle ctg dystroph"]],
    HD: [["hemodialysis", "hemodiyaliz", "dialys renal fistula urem kidney"], ["Huntington disease", "Huntington hastalığı", "chorea cag huntingtin caudate"], ["Hodgkin disease", "Hodgkin hastalığı", "lymphoma reed sternberg node abvd"]],
    ED: [["emergency department", "acil servis", "arriv triage admit presented visit"], ["erectile dysfunction", "erektil disfonksiyon", "sildenafil penile sexual testosterone"]],
    ICD: [["implantable cardioverter-defibrillator", "implante edilebilir kardiyoverter-defibrilatör", "arrhythm ventric defibrill sudden pacemaker shock ejection"], ["International Classification of Diseases", "Uluslararası Hastalık Sınıflandırması", "code classif who diagnos icd-10 icd-11"]],
    PAP: [["pulmonary artery pressure", "pulmoner arter basıncı", "mmhg pulmonary catheter hypertens wedge"], ["positive airway pressure", "pozitif hava yolu basıncı", "apnea cpap sleep mask ventil"], ["Papanicolaou", "Papanicolaou", "smear cervi hpv cytolog"]],
    PDA: [["patent ductus arteriosus", "patent duktus arteriozus", "ductus infant preterm murmur indomethacin congenit shunt continuous"], ["posterior descending artery", "arka inen arter", "coronary rca infarct dominan"]],
    PID: [["pelvic inflammatory disease", "pelvik inflamatuvar hastalık", "cervi chlamydia gonorrh tubo adnexal pelvic"], ["primary immunodeficiency", "primer immün yetmezlik", "immunoglobulin recurrent infection cell defect"]],
    PV: [["polycythemia vera", "polisitemia vera", "jak2 hematocrit erythro phlebotomy myeloprolif"], ["pemphigus vulgaris", "pemfigus vulgaris", "blister desmoglein bulla skin acanthol"], ["portal vein", "portal ven", "liver hepat portal splenic cirrh"]],
    RF: [["rheumatoid factor", "romatoid faktör", "arthrit ccp antibod igm joint rheumatoid seroposit"], ["rheumatic fever", "romatizmal ateş", "strept carditis jones pharyng aso valv"], ["renal failure", "böbrek yetmezliği", "creatin kidney dialys urem"], ["radiofrequency", "radyofrekans", "ablation catheter energy"]],
    SCD: [["sickle cell disease", "orak hücre hastalığı", "hbs hemoglobin crisis sickl hydroxyurea vaso-occlus"], ["sudden cardiac death", "ani kardiyak ölüm", "arrhythm ventric fibrill cardiomyop arrest"]],
    TS: [["tricuspid stenosis", "triküspit darlığı", "tricuspid valve murmur diastolic atri"], ["tuberous sclerosis", "tüberoz skleroz", "seizure angiofibroma tuber mtor hamartoma"], ["Tourette syndrome", "Tourette sendromu", "tic vocal motor"]],
    VF: [["*ventricular fibrillation", "ventriküler fibrilasyon", "arrhythm defibrill arrest vt shock rhythm ecg"], ["visual field", "görme alanı", "vision eye glaucoma hemianop optic retin"]],
    VT: [["ventricular tachycardia", "ventriküler taşikardi", "arrhythm qrs vf rhythm wide amiodarone defibrill ecg"], ["tidal volume", "tidal hacim", "ventil lung breath peep respirat ml/kg"]],
    PR: [["PR interval", "PR aralığı", "ecg interval qrs block conduction av prolong segment"], ["progesterone receptor", "progesteron reseptörü", "breast estrogen er her2 hormone"], ["pulmonary regurgitation", "pulmoner yetmezlik", "pulmonic valve murmur graham"]],
    ER: [["estrogen receptor", "östrojen reseptörü", "breast tamoxifen pr her2 estrogen hormone positive"], ["endoplasmic reticulum", "endoplazmik retikulum", "protein ribosom golgi rough smooth fold membrane"], ["emergency room", "acil servis", "arriv visit admit presented brought"]],
    HA: [["hemagglutinin", "hemaglütinin", "influenza neuraminidase virus viral"], ["headache", "baş ağrısı", "migraine aura tension nausea"], ["hyaluronic acid", "hiyalüronik asit", "joint inject filler cartilage"]],
    HR: [["hazard ratio", "tehlike oranı", "ci confidence trial mortality versus surviv 95"], ["heart rate", "kalp hızı", "bpm beats min bp blood pressure rhythm"]],
    OR: [["odds ratio", "olasılık oranı", "ci confidence 95 regression association"], ["operating room", "ameliyathane", "surg anesth procedure"], ["", "", ""]],
    CO: [["cardiac output", "kalp debisi", "stroke volume sv preload systemic l/min heart svr hr"], ["carbon monoxide", "karbonmonoksit", "poison carboxyhemo exposure smoke diffus dlco hyperbaric"]],
    CVA: [["cerebrovascular accident", "serebrovasküler olay", "stroke hemipar ischem hemorrhag brain"], ["costovertebral angle", "kostovertebral açı", "tender pyelo flank kidney"]],
    BPD: [["bronchopulmonary dysplasia", "bronkopulmoner displazi", "preterm infant ventil oxygen surfactant"], ["borderline personality disorder", "sınırda kişilik bozukluğu", "personality self impuls psych"], ["biparietal diameter", "biparietal çap", "fetal ultrason gestation femur"]],
    ACS: [["acute coronary syndrome", "akut koroner sendrom", "troponin coronary angina stemi nstemi antiplatelet"], ["abdominal compartment syndrome", "abdominal kompartman sendromu", "intra-abdominal bladder pressure laparo"]],
    ARF: [["acute renal failure", "akut böbrek yetmezliği", "creatin kidney renal oligur tubular"], ["acute respiratory failure", "akut solunum yetmezliği", "hypox ventil pao2 hypercap"], ["acute rheumatic fever", "akut romatizmal ateş", "strept carditis jones chorea"]],
    LP: [["lumbar puncture", "lomber ponksiyon", "csf mening needle spinal"], ["lichen planus", "liken planus", "papul wickham skin purple oral"]],
    SC: [["subcutaneous", "subkutan", "inject mg im iv dose insulin heparin"], ["spinal cord", "omurilik", "cord injury motor sensory tract"], ["sickle cell", "orak hücre", "hemoglobin crisis"]],
    UC: [["*ulcerative colitis", "ülseratif kolit", "colon crohn colect bowel ibd rectal mesalamine"], ["uterine contraction", "uterus kasılması", "labor fetal cervi"]],
    US: [["ultrasound", "ultrason", "scan doppler transabdom probe imag sonograph transvag gallstone ct mri"], ["", "", "adults states united fda population approved in deaths million"]],
    IT: [["intrathecal", "intratekal", "inject csf methotrexate spinal"], ["", "", ""]],
    NO: [["nitric oxide", "nitrik oksit", "vasodilat endothel cgmp synthase inhaled relax guanyl arginine"], ["", "", ""]],
  };
  const BRANCH_CUES = {
    "Kardiyoloji": "heart cardi valve ventric atri coronary ecg murmur aort mitral", "Nöroloji": "brain neur cerebr seizur spinal demyelin",
    "Göğüs": "lung pulmon bronch airway respirat pleur", "Nefroloji": "kidney renal nephr glomerul creatin urin", "Hematoloji": "blood marrow anemi platelet hemoglob leuk coagul",
    "Endokrinoloji": "hormon thyroid insulin adrenal pituit glucose", "Gastroenteroloji": "liver hepat bowel colon gastr esophag pancrea", "Kadın Doğum": "pregnan fetal uter obstet gestation",
    "Pediatri": "child infant neonat newborn", "Psikiyatri": "psych depress schizo anxiety mood", "Mikrobiyoloji": "bacteri virus infect organism antibiot", "Farmakoloji": "drug dose receptor pharmac inhibitor",
    "Patoloji": "tissue necros tumor lesion histolog", "Biyokimya": "enzyme protein substrate metabol acid", "Fizyoloji": "pressure volume membrane potential flow", "Anatomi": "muscle nerve artery vein bone",
    "Histoloji": "epitheli cell stain layer gland", "Cerrahi": "surg incision operat resect", "Dahiliye": "patient treat diagnos chronic",
  };
  const ROMAN_BEFORE = /^(?:stage|type|grade|class|nerve|nerves|cn|factor|factors|phase|chapter|group|groups|layer|part|table|collagen|angiotensin|cranial|stages|types|grades)$/i;
  const branchCues = new Map(Object.entries(BRANCH_CUES).map(([k, v]) => [k, v.split(" ")]));
  const same = (a, b) => tokenize(a).map((t) => tokenKeys(t)[0]).join(" ") === tokenize(b).map((t) => tokenKeys(t)[0]).join(" ");

  // Meanings of one abbreviation: the built-in ones, completed or extended by the lexicon.
  function sensesOf(abbr, terms) {
    const out = (SENSES[abbr] || []).map(([name, tr, cues]) => [name.replace("*", ""), tr, cues, name[0] === "*"]).map(([full, tr, cues, usual]) => ({ full, usual, cues: cues.split(" ").filter(Boolean), term: full && Object.freeze({ t: abbr, tr, kind: "abbr", exp: `“${full}” ifadesinin kısaltması.`, field: "", full, src: "lexicon" }) }));
    for (const term of terms) {
      const known = out.find((s) => s.full && ((term.full && same(s.full, term.full)) || s.term.tr.toLocaleLowerCase("tr") === term.tr.toLocaleLowerCase("tr")));
      if (known) { known.term = term.full ? term : Object.freeze({ ...term, full: known.full }); known.field = term.field; } else {
        const own = tokenize(term.full || "").map((t) => t.w.toLowerCase()).filter((w) => w.length > 4).map((w) => w.slice(0, 7));
        out.push({ full: term.full || "", cues: [...own, ...(branchCues.get(term.field) || [])], term, field: term.field });
      }
    }
    return out;
  }

  /* Chooses a meaning from the words around it. Returns {term} when one clearly wins, {candidates} when none does,
     null when it is plain English here. */
  function resolve(abbr, senses, near, wide, wideText, branch, learned) {
    const known = learned && senses.find((s) => s.full && learned === s.full.toLowerCase());
    if (known) return { term: known.term };
    const scored = senses.map((s) => {
      let score = s.usual ? 2 : 0;
      if (s.full && s.full.includes(" ") && wideText.includes(s.full.toLowerCase())) score += 10;
      for (const c of s.cues) {
        if (near.some((w) => w.startsWith(c))) score += 2;
        else if (wide.has(c)) score += 1;
      }
      if (branch && s.field === branch) score += 1;
      if (branch && s.full && (branchCues.get(branch) || []).some((c) => s.cues.includes(c))) score += 1;
      return { s, score };
    }).sort((a, b) => b.score - a.score);
    const [first, second] = scored;
    if (!first.s.full && first.score > 0 && !first.s.term) return null;
    const sure = first.score >= 2 && first.score >= (second ? second.score + 2 : 0);
    if (sure && first.s.term) return { term: first.s.term, defined: first.score >= 10 ? first.s.full.toLowerCase() : null };
    if (senses.some((s) => !s.term)) return null; // "US", "OR": without a sign of the medical sense, leave it alone
    return { candidates: scored.map((x) => x.s.term) };
  }

  const ambiguousTerm = (abbr, candidates) => ({
    t: abbr, tr: candidates.slice(0, 3).map((c) => c.tr).join(" / "), kind: "abbr", field: "", src: "lexicon", ambiguous: true,
    exp: "Bu kısaltmanın birden çok anlamı var; buradaki anlamı metinden kesin çıkarılamadı.",
  });

  /* ---------- lexicon ---------- */

  const lexicon = new Matcher(), entries = [];
  let consumed = 0, builder = null, loading = null, turkish = null;
  const abbrs = new Map(); // abbreviation -> its lexicon terms
  const senseCache = new Map();

  // Full names with an entry of their own ("myocardial infarction"): the expansion of an abbreviation must not take their place.
  const heads = new Set();
  let headsFrom = 0;
  function readHeads(parts) {
    for (; headsFrom < parts.length; headsFrom++) {
      const part = list(parts[headsFrom]);
      for (const row of typeof part[0] === "string" ? [part] : part) if (kindOf(row?.[2]) !== "abbr") heads.add(clean(row?.[0], 90).toLowerCase());
    }
  }

  function* build() {
    for (;;) {
      const parts = list(typeof window !== "undefined" && window.LexiconParts);
      if (consumed >= parts.length) return;
      readHeads(parts);
      const part = list(parts[consumed++]);
      for (const row of typeof part[0] === "string" ? [part] : part) {
        addEntry(row);
        yield;
      }
      turkish = null;
      senseCache.clear();
    }
  }

  function addEntry(row) {
    const t = clean(row?.[0], 90), tr = clean(row?.[1], 160);
    if (!t || !tr) return;
    const kind = kindOf(row[2]), exp = clean(row[3], 400), field = clean(row[5], 40);
    const aliases = list(row[4]).map((a) => clean(a, 90)).filter(Boolean);
    const expansion = kind === "abbr" ? aliases.find((a) => !isAbbr(a) && a.length > t.length) || "" : "";
    const main = Object.freeze({ t, tr, kind, exp, field, src: "lexicon", ...(expansion && { full: expansion }) });
    entries.push({ term: main, aliases });
    lexicon.add(t, main);
    const note = (abbr, term) => (abbrs.get(abbr) || abbrs.set(abbr, []).get(abbr)).push(term);
    if (kind === "abbr") note(t, main);
    for (const a of aliases) {
      if (a === t || (kind === "abbr" && !isAbbr(a) && heads.has(a.toLowerCase()))) continue;
      let term = main;
      if (kind === "abbr" && !isAbbr(a)) term = Object.freeze({ t: a, tr, kind: "term", exp, field, src: "lexicon", abbr: t });
      else if (kind !== "abbr" && isAbbr(a)) { term = Object.freeze({ t: a, tr, kind: "abbr", exp, field, src: "lexicon", full: t }); note(a, term); }
      else if (kind === "abbr") note(a, term = Object.freeze({ ...main, t: a }));
      lexicon.add(a, term);
    }
  }

  const upToDate = () => !builder && consumed >= list(typeof window !== "undefined" && window.LexiconParts).length;

  // Without load() the index is built at once on first use. While load() is running, answers come from the part that is ready,
  // so that a phone does not freeze; the caller marks the page again when load() resolves.
  function finishBuild() {
    if (loading || upToDate()) return;
    builder ||= build();
    while (!builder.next().done);
    builder = null;
  }

  function script(src) {
    return new Promise((resolve) => {
      const tag = document.createElement("script");
      tag.src = src;
      tag.onload = tag.onerror = resolve; // a missing half of the lexicon must not stop the reader
      document.head.append(tag);
    });
  }

  function load() {
    return loading ||= (async () => {
      if (!list(window.LexiconParts).length && typeof document !== "undefined" && document.head && !document.querySelector('script[src*="lexicon-"]')) {
        await Promise.all(["lexicon-a.js", "lexicon-b.js", "lexicon-c.js"].map(script));
      }
      await (window.Store?.ready ?? null);
      if (!upToDate()) {
        const mine = builder ||= build();
        let until = Date.now() + 8;
        while (builder === mine && !mine.next().done) {
          if (Date.now() > until) { await new Promise((r) => setTimeout(r)); until = Date.now() + 8; }
        }
        if (builder === mine) builder = null;
      }
      return entries.length;
    })().finally(() => { loading = null; });
  }

  /* ---------- the reader's own terms ---------- */

  let personalIndex = null, watching = false;
  const personal = () => list(window.Store?.all?.("term")).filter((x) => x && typeof x.t === "string" && typeof x.tr === "string");
  const personalKey = (t, book) => t.toLowerCase().replace(/\s+/g, " ").trim() + (book ? "@" + book : "");

  function watch() { // another device or account may bring other records
    if (watching || !window.Store?.on) return;
    watching = true;
    window.Store.on((e) => {
      if (e?.kind === "load") { personalIndex = null; for (const [id, b] of books) if (!b.dirty) books.delete(id); }
      if (e?.type === "term") personalIndex = null;
    });
  }

  function ownTerms() {
    watch();
    if (personalIndex) return personalIndex;
    personalIndex = new Matcher();
    for (const p of personal()) {
      const term = Object.freeze({ t: p.t, tr: p.tr, kind: kindOf(p.kind), exp: p.exp || "", field: "", src: "personal", ...(p.book && { book: p.book }) });
      personalIndex.add(p.t, term);
    }
    return personalIndex;
  }

  function addPersonal({ t, tr, kind, exp, book } = {}) {
    const term = clean(t, 90), meaning = clean(tr, 160);
    if (!term || !meaning) throw Object.assign(new Error("Terim ve Türkçe karşılığı boş olamaz."), { code: "bad_term" });
    const value = { t: term, tr: meaning, kind: kind ? kindOf(kind) : isAbbr(term) ? "abbr" : "term", exp: clean(exp, 400), ...(book && { book: String(book) }), at: Date.now() };
    window.Store?.put?.("term", personalKey(term, book), value);
    personalIndex = null;
    if (book) decide(book, term, meaning, { force: true }); // the reader's word outranks an earlier choice
    return value;
  }

  function removePersonal(t, book) {
    window.Store?.del?.("term", personalKey(String(t?.t ?? t), t?.book ?? book));
    personalIndex = null;
  }

  /* ---------- finding ---------- */

  const learned = new Map(); // "book|ABBR" -> expansion the book itself gave earlier

  function choose(matches) {
    const taken = new Set(), kept = [];
    matches.sort((a, b) => (b.j - b.i) - (a.j - a.i) || b.rank - a.rank || a.pen - b.pen || a.i - b.i);
    for (const m of matches) {
      let free = true;
      for (let k = m.i; k <= m.j; k++) if (taken.has(k)) free = false;
      if (!free) continue;
      for (let k = m.i; k <= m.j; k++) taken.add(k);
      kept.push(m);
    }
    return kept.sort((a, b) => a.i - b.i);
  }

  function plainEnglish(m, tokens) { // true: a common word, not a term here
    if (m.i !== m.j) return false;
    if (tokens[m.i].w.length === 1) return true; // a lone letter is far more often an initial or a label
    const word = tokens[m.i].w, lower = word.toLowerCase();
    const at = (n) => tokens[m.i + n]?.w || "";
    if (isAbbr(word) && m.terms[0].kind === "abbr") {
      if (word === "IV" && ROMAN_BEFORE.test(at(-1))) return true;
      if (!CAPS_WORDS.has(lower)) return false;
      if (/^[A-Z]{4,}$/.test(at(1))) return true; // "NO CHANGE"
      const around = [-3, -2, -1, 1, 2, 3].map(at).filter((w) => /^[A-Za-z]{4,}$/.test(w));
      return around.filter((w) => w === w.toUpperCase()).length > around.length / 2; // a heading in capitals
    }
    if (BLOCK.has(lower)) return true;
    const gate = gateOf(lower);
    if (!gate) return false;
    if (gate === "lead" && (/^to$/i.test(at(1)) || /^(can|may|will|could|would|might|to|and|that|which|often|usually)$/i.test(at(-1)))) return true;
    const near = [1, -1, 2, -2, 3, -3, 4, -4, 5, -5].map((n) => at(n).toLowerCase()); // nearest first
    const scored = GATED[gate].map(([tr, cues]) => ({ tr, n: 10 - near.findIndex((w) => w && cues.split(" ").some((c) => w.startsWith(c))) })).filter((x) => x.n < 11).sort((a, b) => b.n - a.n);
    if (!scored.length) return true;
    const { tr } = scored[0], fits = m.terms.find((t) => t.tr.toLocaleLowerCase("tr").includes(tr));
    m.terms = [fits || Object.freeze({ t: gate, tr, kind: "term", exp: "", field: "", src: "lexicon" })]; // the lexicon may list the other sense
    return false;
  }

  /* opts (all optional): context = the whole page's text, bookId, branch. They only help to choose between meanings.
     An abbreviation whose meaning stays open has ambiguous:true and candidates[]. */
  function find(text, { context, bookId, branch } = {}) {
    text = String(text ?? "");
    finishBuild();
    const tokens = tokenize(text);
    if (!tokens.length) return [];
    const found = lexicon.scan(tokens, text).map((m) => ({ ...m, rank: 0 }));
    for (const m of ownTerms().scan(tokens, text)) {
      const terms = m.terms.filter((t) => !t.book || t.book === bookId);
      if (terms.length) found.push({ ...m, terms: [terms.find((t) => t.book) || terms[0]], rank: 1 });
    }
    tokens.forEach((t, i) => { // meanings known here although the lexicon lacks the abbreviation
      const abbr = Object.hasOwn(SENSES, t.w) ? t.w : /s$/.test(t.w) && Object.hasOwn(SENSES, t.w.slice(0, -1)) ? t.w.slice(0, -1) : null;
      if (abbr) found.push({ i, j: i, pen: 2, rank: -1, terms: [{ t: abbr, kind: "abbr" }] });
    });
    const kept = choose(found.filter((m) => m.rank === 1 || !plainEnglish(m, tokens)));

    let wide = null, wideText = "";
    const out = [];
    for (const m of kept) {
      const hit = { start: tokens[m.i].s, end: tokens[m.j].e + (m.tail ? m.tail.length : 0), term: m.terms[0] };
      const abbr = hit.term.t;
      const single = m.i === m.j && m.rank < 1 && hit.term.kind === "abbr";
      if (single && (Object.hasOwn(SENSES, abbr) || (abbrs.get(abbr)?.length || 0) > 1)) {
        let senses = senseCache.get(abbr);
        if (!senses) senseCache.set(abbr, senses = sensesOf(abbr, dedupe(abbrs.get(abbr) || [])));
        if (senses.length > 1) {
          if (!wide) {
            wideText = String(context ?? text).toLowerCase().replace(/\s+/g, " ");
            const set = [...new Set(tokenize(String(context ?? text)).map((t) => t.w.toLowerCase()))];
            const memo = new Map();
            wide = { has: (c) => { if (!memo.has(c)) memo.set(c, set.some((w) => w.startsWith(c))); return memo.get(c); } };
          }
          const near = tokens.slice(Math.max(0, m.i - 12), m.i + 13).filter((t) => t !== tokens[m.i]).map((t) => t.w.toLowerCase());
          const key = bookId + "|" + abbr;
          const answer = resolve(abbr, senses, near, wide, wideText, branch, bookId && learned.get(key));
          if (!answer) continue;
          if (answer.term) {
            hit.term = answer.term;
            if (bookId && answer.defined) learned.set(key, answer.defined);
          } else {
            hit.term = ambiguousTerm(abbr, answer.candidates);
            hit.ambiguous = true;
            hit.candidates = answer.candidates;
          }
        }
      }
      out.push(hit);
    }
    return out;
  }

  const dedupe = (terms) => terms.filter((t, i) => terms.findIndex((u) => u.tr.toLocaleLowerCase("tr") === t.tr.toLocaleLowerCase("tr")) === i);

  // One dictionary entry for a word or phrase, English or Turkish; null if unknown.
  function lookup(str, opts = {}) {
    const s = clean(str, 120);
    if (!s) return null;
    finishBuild();
    const tokens = tokenize(s);
    const whole = (matcher, text, toks) => matcher.scan(toks, text).filter((m) => m.i === 0 && m.j === toks.length - 1).sort((a, b) => a.pen - b.pen)[0];
    if (tokens.length) {
      const own = whole(ownTerms(), s, tokens);
      if (own && (!own.terms[0].book || own.terms[0].book === opts.bookId)) return own.terms[0];
      const abbr = Object.hasOwn(SENSES, s) || (abbrs.get(s)?.length || 0) > 1 ? s : null;
      if (abbr) {
        const candidates = sensesOf(abbr, dedupe(abbrs.get(abbr) || [])).map((x) => x.term).filter(Boolean);
        return candidates.length > 1 ? { ...ambiguousTerm(abbr, candidates), candidates } : candidates[0];
      }
      const hit = whole(lexicon, s, tokens);
      if (hit) return hit.terms[0];
      const upper = s.toUpperCase();
      if (upper !== s && s.length <= 8 && (abbrs.has(upper) || Object.hasOwn(SENSES, upper))) return lookup(upper, opts);
    }
    const tr = english(s).find((x) => x.whole);
    return tr ? tr.term : null;
  }

  /* ---------- Turkish side: a Turkish question finds its English terms ---------- */

  const asciiTr = (s) => s.toLocaleLowerCase("tr").replace(/[ıİ]/g, "i").replace(/ş/g, "s").replace(/ç/g, "c").replace(/ğ/g, "g").replace(/ö/g, "o").replace(/ü/g, "u").normalize("NFKD").replace(/\p{M}/gu, "");
  const TR_SUFFIX = `larindan lerinden larinda lerinde larinin lerinin larini lerini larina lerine lari leri lardan lerden larda lerde larin lerin lara lere lar ler
    sindan sinden sundan sunden sinda sinde sunda sunde sinin sunun sini sunu sina sine suna sune indan inden undan unden inda inde unda unde inin unun nin nun
    ini unu ina ine una une dan den tan ten yla yle si su da de ta te in un yi yu ya ye im um i u a e`.split(/\s+/);
  const TR_WHOLE = words("beyin karin boyun burun gogus agiz omuz kan kas deri hucre tani");
  const TR_DROPPED = [[/^beyn/, "beyin"], [/^karn/, "karin"], [/^boyn/, "boyun"], [/^burn/, "burun"], [/^gogs/, "gogus"], [/^agz/, "agiz"], [/^omz/, "omuz"]];
  // Two accepted spellings or words for the same thing get one stem.
  const TR_SAME = [[/^yetersizlik$/, "yetmezlik"], [/^infarkt/, "enfarkt"], [/^enflam/, "inflam"], [/^diabet/, "diyabet"], [/^myok/, "miyok"], [/^ard$/, "art"]];
  const stemCache = new Map();
  function stemTr(word) {
    if (stemCache.has(word)) return stemCache.get(word);
    let w = asciiTr(word.replace(/['’ʼ].*$/u, ""));
    for (const [short, full] of TR_DROPPED) w = w.replace(short, full);
    for (let again = true; again && !TR_WHOLE.has(w);) {
      again = false;
      for (const s of TR_SUFFIX) if (w.length - s.length >= 3 && w.endsWith(s)) { w = w.slice(0, -s.length); again = true; break; }
    }
    if (!TR_WHOLE.has(w)) w = w.replace(/g$/, "k").replace(/b$/, "p").replace(/d$/, "t").replace(/([^aeiou])\1$/, "$1");
    for (const [one, other] of TR_SAME) w = w.replace(one, other);
    if (stemCache.size > 20000) stemCache.clear();
    stemCache.set(word, w);
    return w;
  }
  const trWords = (s) => [...String(s).matchAll(/[\p{L}\p{N}]+(?:['’ʼ]\p{L}+)?/gu)].map((m) => ({ s: m.index, e: m.index + m[0].length, k: stemTr(m[0]) }));

  function turkishIndex() {
    finishBuild();
    if (turkish) return turkish;
    turkish = new Map();
    const add = (phrase, term) => {
      const stems = trWords(phrase).map((w) => w.k);
      if (!stems.length || stems.length > 7) return;
      (turkish.get(stems[0]) || turkish.set(stems[0], []).get(stems[0])).push({ stems, term });
    };
    const index = (term) => { for (const p of term.tr.split(/[,;/()]|\s(?:veya|ya da)\s/)) if (p.trim().length > 1) add(p, term); };
    for (const { term } of entries) index(term);
    for (const [abbr, senses] of Object.entries(SENSES)) for (const [full, tr] of senses) if (full) index(Object.freeze({ t: full.replace("*", ""), tr, kind: "term", exp: "", field: "", src: "lexicon", abbr }));
    for (const l of turkish.values()) l.sort((a, b) => b.stems.length - a.stems.length);
    return turkish;
  }

  /* Turkish text -> [{start, end, tr, term, en:[English forms], whole}], longest match first come first served. */
  function english(text) {
    const s = String(text ?? ""), toks = trWords(s), index = turkishIndex(), out = [];
    for (let i = 0; i < toks.length;) {
      const hits = (index.get(toks[i].k) || []).filter((c) => c.stems.every((k, n) => toks[i + n]?.k === k));
      if (!hits.length) { i++; continue; }
      const len = hits[0].stems.length, best = hits.filter((h) => h.stems.length === len);
      const en = [...new Set(best.flatMap((h) => [h.term.kind === "abbr" && h.term.full ? h.term.full : h.term.t, h.term.abbr || (h.term.kind === "abbr" ? h.term.t : "")]))].filter(Boolean).slice(0, 6);
      out.push({ start: toks[i].s, end: toks[i + len - 1].e, tr: s.slice(toks[i].s, toks[i + len - 1].e), term: best[0].term, en, whole: len === toks.length });
      i += len;
    }
    return out;
  }

  /* ---------- one Turkish word per term through a whole book ---------- */

  const books = new Map(); // bookId -> {map: Map(key -> [t, tr]), index: Matcher|null, dirty}
  const MAX_DECISIONS = 400;
  const singular = (w) => (isAbbr(w) ? w.replace(/(?<=[A-Z0-9])s$/, "") : keysOf(w)[w.length > 3 && /[^siu]s$/.test(w) ? 1 : 0]);
  const decisionKey = (t) => tokenize(t).map((x) => singular(x.w)).join(" ");

  function bookOf(bookId) {
    const id = String(bookId);
    if (!books.has(id)) {
      watch();
      const book = { map: new Map(), index: null, dirty: false };
      for (const row of list(window.Store?.get?.("pref", "terms:" + id)?.m)) {
        const t = clean(row?.[0], 90), tr = clean(row?.[1], 120);
        if (t && tr) book.map.set(decisionKey(t), [t, tr]);
      }
      books.set(id, book);
    }
    return books.get(id);
  }

  // The first accepted Turkish stays; {force:true} is for a change the reader makes. Returns the wording in force.
  function decide(bookId, term, tr, { force = false } = {}) {
    const t = clean(term, 90), meaning = clean(tr, 120), key = decisionKey(t);
    if (!bookId || !key || !meaning) return "";
    const book = bookOf(bookId), old = book.map.get(key);
    if (old && !force) return old[1];
    if (!old && book.map.size >= MAX_DECISIONS) return meaning;
    if (old?.[1] === meaning) return meaning;
    book.map.set(key, [t, meaning]);
    book.index = null;
    if (!book.dirty) { // a page brings several terms; save them together
      book.dirty = true;
      queueMicrotask(() => { book.dirty = false; window.Store?.put?.("pref", "terms:" + bookId, { v: 1, book: String(bookId), m: [...book.map.values()] }); });
    }
    return meaning;
  }
  const decisions = (bookId) => (bookId ? Object.fromEntries(bookOf(bookId).map.values()) : {});

  // One wording for a prompt; an abbreviation takes the wording of the term it stands for.
  function promptTr(term) {
    const full = term.kind === "abbr" && term.full && lookup(term.full);
    return (full && full.kind !== "abbr" && !full.ambiguous ? full : term).tr.replace(/\s*\([^)]*\)/g, "").split(/[;,]/)[0].trim();
  }

  /* Terms of this text with the Turkish to use, most binding first: [{t, tr, src:"book"|"personal"|"lexicon"}].
     Short by design, since every entry is paid for in the prompt. */
  function glossaryFor(text, bookId, { limit = 40, branch, context } = {}) {
    const out = new Map();
    const put = (t, tr, src) => { const k = decisionKey(t); if (k && !out.has(k) && out.size < limit) out.set(k, { t, tr, src }); };
    text = String(text ?? "");
    if (bookId) {
      const book = bookOf(bookId);
      if (!book.index) { book.index = new Matcher(); for (const [t, tr] of book.map.values()) book.index.add(t, { t, tr, kind: isAbbr(t) ? "abbr" : "term" }); }
      for (const m of choose(book.index.scan(tokenize(text), text).map((x) => ({ ...x, rank: 0 })))) put(m.terms[0].t, m.terms[0].tr, "book");
    }
    const hits = find(text, { bookId, branch, context }).filter((h) => !h.ambiguous);
    for (const h of hits) if (h.term.src === "personal") put(h.term.t, h.term.tr, "personal");
    const weight = (h) => (h.term.kind === "abbr" ? 2 : 0) + (/\s/.test(h.term.t) ? 1 : 0);
    for (const h of hits.filter((x) => x.term.src === "lexicon").sort((a, b) => weight(b) - weight(a))) put(h.term.t, promptTr(h.term), "lexicon");
    return [...out.values()];
  }

  // The distinct terms of a page in reading order, as TermHit {t, tr, kind, exp, src}.
  function hitsIn(text, opts = {}) {
    const seen = new Map();
    for (const { term, ambiguous } of find(text, opts)) {
      const k = term.t.toLowerCase();
      if (!seen.has(k)) seen.set(k, { t: term.t, tr: term.tr, kind: term.kind, exp: term.exp, src: "lexicon", ...(term.full && { full: term.full }), ...(ambiguous && { ambiguous: true }) });
    }
    return [...seen.values()].slice(0, opts.limit || 40);
  }

  window.Terms = {
    load, find, lookup, addPersonal, removePersonal, personal, glossaryFor, decide, decisions, english, hitsIn,
    size: () => entries.length,
    // shared with ai.js so that search and matching agree on what "the same word" is
    keys: (word) => keysOf(plain(word)), tokenize, stemTr, asciiTr, isAbbr,
  };
})();
