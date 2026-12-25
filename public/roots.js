/* MedLex Akademi: Yunanca/Latince tıp kökleri. window.MedRoots, window.findRoot */
(function () {
  "use strict";
  var G = "Genel", K = "Kan", D = "Kalp-damar", E = "Endokrin", S = "Sindirim", R = "Solunum",
    B = "Böbrek", N = "Sinir", I = "Kas-iskelet", H = "Hastalık ve işlem";
  var KOK = "kök", ON = "ön ek", SON = "son ek";

  // [id, forms, tr, from, kind, field, examples]
  // Order matters only for shared forms: the first entry that lists a form wins in findRoot.
  var rows = [
    // ---------- Genel ----------
    ["micro", "micro- micr-", "küçük", "Yunanca mikros", ON, G, "microcytic=mikrositik|microscope=mikroskop|microvascular=mikrovasküler|microcephaly=mikrosefali"],
    ["macro", "macro- macr-", "büyük", "Yunanca makros (uzun, büyük)", ON, G, "macrocytic=makrositik|macrophage=makrofaj|macroglossia=makroglossi|macrosomia=makrozomi"],
    ["megal", "megal megalo- mega- -megaly", "çok büyük, büyüme", "Yunanca megas, megalou", KOK, G, "hepatomegaly=hepatomegali|splenomegaly=splenomegali|megaloblast=megaloblast|megacolon=megakolon"],
    ["hyper", "hyper-", "aşırı, normalden yüksek", "Yunanca hyper (üzerinde)", ON, G, "hypertension=hipertansiyon|hyperglycemia=hiperglisemi|hyperkalemia=hiperkalemi|hyperthyroidism=hipertiroidi"],
    ["hypo", "hypo- hyp-", "az, normalden düşük; altında", "Yunanca hypo (altında)", ON, G, "hypoglycemia=hipoglisemi|hypotension=hipotansiyon|hypoxia=hipoksi|hypothyroidism=hipotiroidi"],
    ["an", "an- a-", "yokluk, -sız", "Yunanca a-, an- (olumsuzluk eki)", ON, G, "anemia=anemi|anuria=anüri|apnea=apne|arrhythmia=aritmi|aphasia=afazi"],
    ["brady", "brady-", "yavaş", "Yunanca bradys", ON, G, "bradycardia=bradikardi|bradypnea=bradipne|bradykinesia=bradikinezi"],
    ["tachy", "tachy-", "hızlı", "Yunanca tachys", ON, G, "tachycardia=taşikardi|tachypnea=takipne|tachyarrhythmia=taşiaritmi"],
    ["dys", "dys-", "bozuk, güç, ağrılı", "Yunanca dys-", ON, G, "dyspnea=dispne|dysphagia=disfaji|dysuria=dizüri|dysplasia=displazi"],
    ["endo", "endo- end-", "iç, içinde", "Yunanca endon", ON, G, "endocarditis=endokardit|endoscopy=endoskopi|endothelium=endotel|endogenous=endojen"],
    ["epi", "epi-", "üzerinde", "Yunanca epi", ON, G, "epidermis=epidermis|epigastric=epigastrik|epidural=epidural|epicardium=epikard"],
    ["peri", "peri-", "çevresinde", "Yunanca peri", ON, G, "pericardium=perikard|pericarditis=perikardit|peripheral=periferik|perioperative=perioperatif"],
    ["inter", "inter-", "arasında", "Latince inter", ON, G, "intercostal=interkostal|interventricular=interventriküler|interstitial=interstisyel"],
    ["intra", "intra-", "içinde", "Latince intra", ON, G, "intravenous=intravenöz|intramuscular=intramüsküler|intracranial=intrakraniyal"],
    ["sub", "sub-", "altında", "Latince sub", ON, G, "subcutaneous=subkutan|subdural=subdural|sublingual=dil altı|subacute=subakut"],
    ["pre", "pre- prae-", "önce, ön", "Latince prae", ON, G, "prediabetes=prediyabet|preload=ön yük|prenatal=prenatal|preoperative=preoperatif"],
    ["post", "post-", "sonra", "Latince post", ON, G, "postoperative=postoperatif|postpartum=postpartum|postprandial=postprandiyal"],
    ["anti", "anti-", "karşı", "Yunanca anti", ON, G, "antibiotic=antibiyotik|antibody=antikor|anticoagulant=antikoagülan|antihypertensive=antihipertansif"],
    ["poly", "poly-", "çok", "Yunanca polys", ON, G, "polyuria=poliüri|polydipsia=polidipsi|polycythemia=polisitemi|polyneuropathy=polinöropati"],
    ["hemi", "hemi-", "yarım, tek yan", "Yunanca hemi-", ON, G, "hemiplegia=hemipleji|hemiparesis=hemiparezi|hemianopia=hemianopsi"],
    ["iso", "iso-", "eşit", "Yunanca isos", ON, G, "isotonic=izotonik|isometric=izometrik|isoelectric=izoelektrik"],
    ["auto", "auto- aut-", "kendi, kendine karşı", "Yunanca autos", ON, G, "autoimmune=otoimmün|autopsy=otopsi|autologous=otolog|autonomic=otonom"],
    ["neo", "neo-", "yeni", "Yunanca neos", ON, G, "neoplasia=neoplazi|neoplasm=neoplazm|neonatal=neonatal"],
    ["cyt", "cyt cyto- -cyte -cytic", "hücre", "Yunanca kytos (oyuk kap)", KOK, G, "erythrocyte=alyuvar (eritrosit)|leukocyte=akyuvar (lökosit)|cytoplasm=sitoplazma|cytology=sitoloji"],
    ["gen", "gen geno- -gen -genic -genesis", "oluşturan, oluşum", "Yunanca genos, gignesthai (doğmak)", KOK, G, "pathogen=patojen|carcinogenic=karsinojenik|glycogen=glikojen|osteogenesis=osteogenez"],
    ["hydr", "hydr hydro-", "su, sıvı", "Yunanca hydor", KOK, G, "dehydration=dehidratasyon|hydrocephalus=hidrosefali|hydronephrosis=hidronefroz"],
    ["derm", "derm dermo- dermat dermato- -derma", "deri", "Yunanca derma, dermatos", KOK, G, "dermatitis=dermatit|dermatology=dermatoloji|epidermis=epidermis|scleroderma=skleroderma"],
    // "ped" is shared: child (pediatrics) is the commoner medical sense and wins in findRoot; foot is "ped-ayak" below.
    ["ped", "ped pedo- paed paedo-", "çocuk", "Yunanca pais, paidos", KOK, G, "pediatrics=pediatri|pediatrician=pediatrist|orthopedics=ortopedi"],
    ["ped-ayak", "ped -pedal", "ayak", "Latince pes, pedis", KOK, I, "pedal=ayağa ait (pedal)|pedicle=pedikül|bipedal=iki ayaklı"],
    ["ic", "-ic", "ile ilgili (sıfat eki)", "Yunanca -ikos, Latince -icus", SON, G, "gastric=gastrik|hepatic=hepatik|thoracic=torasik|anemic=anemik"],
    ["al", "-al", "ile ilgili (sıfat eki)", "Latince -alis", SON, G, "renal=renal|abdominal=abdominal|cerebral=serebral|intestinal=intestinal"],
    ["ous", "-ous", "ile ilgili, özelliğinde (sıfat eki)", "Latince -osus, -us", SON, G, "intravenous=intravenöz|subcutaneous=subkutan|fibrous=fibröz|serous=seröz"],
    ["ia", "-ia", "durum, hastalık (isim eki)", "Yunanca -ia, Latince -ia", SON, G, "tachycardia=taşikardi|pneumonia=pnömoni (zatürre)|hypoxia=hipoksi|aphasia=afazi"],

    // ---------- Kan ----------
    ["hem", "hem haem hemo- haemo- hemat haemat hemato- haemato-", "kan", "Yunanca haima, haimatos", KOK, K, "hemoglobin=hemoglobin|hematology=hematoloji|hemolysis=hemoliz|hematuria=hematüri|haemorrhage=kanama (hemoraji)"],
    ["emia", "-emia -aemia -emic -aemic", "kan durumu, kanda bulunma", "Yunanca haima (kan) + -ia", SON, K, "anemia=anemi|hyperglycemia=hiperglisemi|bacteremia=bakteriyemi|uremia=üremi|leukaemia=lösemi"],
    ["erythr", "erythr erythro-", "kırmızı; alyuvar", "Yunanca erythros", KOK, K, "erythrocyte=alyuvar (eritrosit)|erythropoiesis=eritropoez|erythroblast=eritroblast"],
    ["leuk", "leuk leuko- leuc leuco-", "beyaz; akyuvar", "Yunanca leukos", KOK, K, "leukocyte=akyuvar (lökosit)|leukemia=lösemi|leukopenia=lökopeni|leukoplakia=lökoplaki"],
    ["thromb", "thromb thrombo-", "pıhtı", "Yunanca thrombos", KOK, K, "thrombosis=tromboz|thrombocyte=trombosit|thrombolysis=tromboliz|thromboembolism=tromboemboli"],
    ["penia", "-penia -penic", "eksiklik, azlık", "Yunanca penia (yoksulluk)", SON, K, "leukopenia=lökopeni|neutropenia=nötropeni|thrombocytopenia=trombositopeni|osteopenia=osteopeni"],
    ["poiesis", "-poiesis -poietic -poietin", "yapım, üretim", "Yunanca poiein (yapmak)", SON, K, "hematopoiesis=hematopoez|erythropoiesis=eritropoez|erythropoietin=eritropoetin"],
    ["lys", "lys lyso- -lysis -lytic", "çözülme, yıkım", "Yunanca lysis", KOK, K, "hemolysis=hemoliz|lipolysis=lipoliz|thrombolytic=trombolitik|lysosome=lizozom"],
    ["fibr", "fibr fibro- fibrin fibrino-", "lif; fibrin", "Latince fibra (lif)", KOK, K, "fibrinolysis=fibrinoliz|fibrinogen=fibrinojen|fibrosis=fibrozis|fibroblast=fibroblast"],
    ["ferr", "ferr ferro- ferri-", "demir", "Latince ferrum", KOK, K, "ferritin=ferritin|transferrin=transferrin|ferrous=ferröz (iki değerli demir)"],
    ["chrom", "chrom chromo- chromat chromato- -chromic", "renk", "Yunanca chroma, chromatos", KOK, K, "hypochromic=hipokromik|normochromic=normokromik|chromosome=kromozom|chromatin=kromatin"],
    ["blast", "blast blasto- -blastic", "öncül (olgunlaşmamış) hücre", "Yunanca blastos (tomurcuk)", KOK, K, "erythroblast=eritroblast|osteoblast=osteoblast|megaloblastic=megaloblastik|blastocyst=blastokist"],
    ["phag", "phag phago- -phage -phagy -phagia", "yeme, yutma", "Yunanca phagein", KOK, K, "phagocyte=fagosit|macrophage=makrofaj|dysphagia=disfaji|autophagy=otofaji"],
    ["phil", "phil philo- -philia -philic", "ilgisi, eğilimi olan", "Yunanca philos (seven)", KOK, K, "neutrophil=nötrofil|eosinophil=eozinofil|basophil=bazofil|hemophilia=hemofili"],
    ["lymph", "lymph lympho-", "lenf", "Latince lympha (su)", KOK, K, "lymphocyte=lenfosit|lymphoma=lenfoma|lymphedema=lenfödem|lymphadenopathy=lenfadenopati"],
    ["immun", "immun immuno-", "bağışıklık", "Latince immunis (muaf)", KOK, K, "immunology=immünoloji|autoimmune=otoimmün|immunodeficiency=immün yetmezlik|immunoglobulin=immünoglobulin"],

    // ---------- Kalp-damar ----------
    ["cardi", "cardi cardio- card -cardia -cardium", "kalp", "Yunanca kardia", KOK, D, "cardiology=kardiyoloji|cardiomyopathy=kardiyomiyopati|tachycardia=taşikardi|myocardium=miyokard"],
    ["vas", "vas vaso- vascul vasculo-", "damar", "Latince vas, vasculum", KOK, D, "vasodilation=vazodilatasyon|vasculitis=vaskülit|vascular=vasküler|vasoconstriction=vazokonstriksiyon"],
    ["angi", "angi angio-", "damar", "Yunanca angeion", KOK, D, "angiography=anjiyografi|angioplasty=anjiyoplasti|angioedema=anjiyoödem|hemangioma=hemanjiyom"],
    ["ather", "ather athero-", "yağlı plak", "Yunanca athere (lapa)", KOK, D, "atherosclerosis=ateroskleroz|atheroma=aterom|atherogenic=aterojenik"],
    ["ven", "ven veno- veni-", "toplardamar", "Latince vena", KOK, D, "intravenous=intravenöz|venous=venöz|venule=venül|venography=venografi"],
    ["atri", "atri atrio-", "kulakçık (atriyum)", "Latince atrium (avlu)", KOK, D, "atrial=atriyal|atrium=atriyum|atrioventricular=atriyoventriküler"],
    ["ventricul", "ventricul ventriculo-", "karıncık (ventrikül)", "Latince ventriculus (küçük karın)", KOK, D, "ventricular=ventriküler|interventricular=interventriküler|ventriculomegaly=ventrikülomegali"],
    ["sten", "sten steno- -stenosis", "daralma", "Yunanca stenos (dar)", KOK, D, "stenosis=stenoz (darlık)|stenotic=stenotik|restenosis=restenoz"],
    ["scler", "scler sclero- -sclerosis", "sertleşme", "Yunanca skleros (sert)", KOK, D, "atherosclerosis=ateroskleroz|sclerosis=skleroz|scleroderma=skleroderma"],

    // ---------- Endokrin ----------
    ["aden", "aden adeno-", "bez", "Yunanca aden", KOK, E, "adenoma=adenom|adenocarcinoma=adenokarsinom|lymphadenopathy=lenfadenopati"],
    ["crin", "crin crino- -crine", "salgılama", "Yunanca krinein (ayırmak)", KOK, E, "endocrine=endokrin|exocrine=ekzokrin|paracrine=parakrin|endocrinology=endokrinoloji"],
    ["glyc", "glyc glyco- gluc gluco-", "şeker, glukoz", "Yunanca glykys (tatlı)", KOK, E, "hyperglycemia=hiperglisemi|glucose=glukoz|glycogen=glikojen|gluconeogenesis=glukoneogenez"],
    ["thyr", "thyr thyro- thyroid thyroido-", "tiroit bezi", "Yunanca thyreos (kalkan)", KOK, E, "thyroiditis=tiroidit|thyrotoxicosis=tirotoksikoz|hypothyroidism=hipotiroidi|thyroidectomy=tiroidektomi"],
    ["insul", "insul insulin insulino-", "insülin (pankreas adacığı)", "Latince insula (ada)", KOK, E, "insulin=insülin|insulinoma=insülinoma|insulitis=insülit"],
    ["ket", "ket keto- keton", "keton", "Almanca Keton, Aketon (aseton)", KOK, E, "ketosis=ketozis|ketoacidosis=ketoasidoz|ketonuria=ketonüri|ketogenic=ketojenik"],
    ["calc", "calc calci- calco-", "kalsiyum", "Latince calx, calcis (kireç)", KOK, E, "hypercalcemia=hiperkalsemi|calcification=kalsifikasyon|calcitonin=kalsitonin"],
    ["lip", "lip lipo- lipid lipido-", "yağ", "Yunanca lipos", KOK, E, "lipoprotein=lipoprotein|hyperlipidemia=hiperlipidemi|lipoma=lipom|lipolysis=lipoliz"],
    ["troph", "troph tropho- -trophy -trophic", "beslenme, gelişme", "Yunanca trophe", KOK, G, "atrophy=atrofi|hypertrophy=hipertrofi|dystrophy=distrofi|trophoblast=trofoblast"],

    // ---------- Sindirim ----------
    ["gastr", "gastr gastro-", "mide", "Yunanca gaster, gastros", KOK, S, "gastritis=gastrit|gastroenteritis=gastroenterit|gastrectomy=gastrektomi|epigastric=epigastrik"],
    ["enter", "enter entero-", "bağırsak", "Yunanca enteron", KOK, S, "enteritis=enterit|enterocyte=enterosit|parenteral=parenteral|dysentery=dizanteri"],
    // "hep" is not a form: hepcidin is a modern blend, not a regular hepat- compound.
    ["hepat", "hepat hepato-", "karaciğer", "Yunanca hepar, hepatos", KOK, S, "hepatitis=hepatit|hepatomegaly=hepatomegali|hepatocyte=hepatosit|hepatocellular=hepatoselüler"],
    ["col", "col colo- colon colono-", "kalın bağırsak", "Yunanca kolon", KOK, S, "colitis=kolit|colonoscopy=kolonoskopi|colectomy=kolektomi|colorectal=kolorektal"],
    ["chol", "chol chole- cholo-", "safra", "Yunanca chole", KOK, S, "cholecystitis=kolesistit|cholestasis=kolestaz|cholelithiasis=kolelitiazis|cholangitis=kolanjit"],
    ["lith", "lith litho- -lithiasis", "taş", "Yunanca lithos", KOK, S, "cholelithiasis=kolelitiazis|nephrolithiasis=nefrolitiazis|lithotripsy=litotripsi"],

    // ---------- Solunum ----------
    ["pnea", "-pnea -pnoea", "soluma", "Yunanca pnoe, pnein (solumak)", SON, R, "dyspnea=dispne|apnea=apne|tachypnea=takipne|orthopnoea=ortopne"],
    // "pneum/pneumo-" is shared: lung is the commoner medical sense and wins in findRoot; air is "pneumat" below.
    ["pneumon", "pneumon pneumono- pneum pneumo-", "akciğer", "Yunanca pneumon", KOK, R, "pneumonia=pnömoni (zatürre)|pneumonectomy=pnömonektomi|pneumocyte=pnömosit|pneumonitis=pnömonit"],
    ["pneumat", "pneumat pneumato- pneumo-", "hava, gaz", "Yunanca pneuma, pneumatos", KOK, R, "pneumothorax=pnömotoraks|pneumoperitoneum=pnömoperiton|pneumatosis=pnömatozis"],
    ["pulmon", "pulmon pulmono- pulmo-", "akciğer", "Latince pulmo, pulmonis", KOK, R, "pulmonary=pulmoner|cardiopulmonary=kardiyopulmoner|pulmonology=göğüs hastalıkları (pulmonoloji)"],
    ["bronch", "bronch broncho- bronchi-", "bronş", "Yunanca bronchos (soluk borusu)", KOK, R, "bronchitis=bronşit|bronchoscopy=bronkoskopi|bronchiectasis=bronşektazi|bronchospasm=bronkospazm"],
    ["ox", "ox oxy- oxo- -oxia -oxic", "oksijen", "Yunanca oxys (keskin, ekşi)", KOK, R, "hypoxia=hipoksi|hypoxemia=hipoksemi|anoxia=anoksi|oxygenation=oksijenasyon"],

    // ---------- Böbrek ----------
    ["nephr", "nephr nephro-", "böbrek", "Yunanca nephros", KOK, B, "nephritis=nefrit|nephrology=nefroloji|nephropathy=nefropati|hydronephrosis=hidronefroz"],
    ["ren", "ren reno-", "böbrek", "Latince ren, renis", KOK, B, "renal=renal|suprarenal=sürrenal|renovascular=renovasküler|renin=renin"],
    ["ur", "ur uro-", "idrar, idrar yolları", "Yunanca ouron", KOK, B, "urology=üroloji|uremia=üremi|urolithiasis=ürolitiazis|diuretic=diüretik"],
    ["uria", "-uria -uric", "idrar durumu, idrarda bulunma", "Yunanca ouron + -ia", SON, B, "hematuria=hematüri|proteinuria=proteinüri|polyuria=poliüri|dysuria=dizüri"],
    // ureter (kidney to bladder) and urethra (bladder to outside) must not be merged.
    ["ureter", "ureter uretero-", "üreter (böbrekten mesaneye)", "Yunanca oureter", KOK, B, "ureteral=üreteral|ureteroscopy=üreteroskopi|ureterolithiasis=üreterolitiazis"],
    ["urethr", "urethr urethro- urethra", "üretra (mesaneden dışarıya)", "Yunanca ourethra", KOK, B, "urethritis=üretrit|urethral=üretral|urethroscopy=üretroskopi"],
    ["cyst", "cyst cysto-", "kese; mesane", "Yunanca kystis", KOK, B, "cystitis=sistit|cystoscopy=sistoskopi|cholecystitis=kolesistit|cystic=kistik"],

    // ---------- Sinir ----------
    ["neur", "neur neuro-", "sinir", "Yunanca neuron", KOK, N, "neurology=nöroloji|neuropathy=nöropati|neuralgia=nevralji|neuron=nöron"],
    ["encephal", "encephal encephalo-", "beyin", "Yunanca enkephalos", KOK, N, "encephalitis=ensefalit|encephalopathy=ensefalopati|electroencephalography=elektroensefalografi"],
    ["cerebr", "cerebr cerebro-", "beyin", "Latince cerebrum", KOK, N, "cerebral=serebral|cerebrovascular=serebrovasküler|cerebrospinal=beyin omurilik (serebrospinal)"],
    ["mening", "mening meningo-", "beyin zarı", "Yunanca meninx, meningos", KOK, N, "meningitis=menenjit|meningioma=meninjiyom|meningeal=meningeal"],
    ["plegia", "-plegia -plegic", "felç", "Yunanca plege (vuruş)", SON, N, "hemiplegia=hemipleji|paraplegia=parapleji|tetraplegia=tetrapleji"],
    ["algia", "-algia -algesia -algesic", "ağrı", "Yunanca algos", SON, N, "neuralgia=nevralji|myalgia=miyalji|arthralgia=artralji|analgesic=analjezik"],

    // ---------- Kas-iskelet ----------
    // myo- (muscle) is not myelo- (marrow); myopia is a different word (Greek myein) and is left out.
    ["my", "my myo-", "kas", "Yunanca mys, myos", KOK, I, "myalgia=miyalji|myocardium=miyokard|myopathy=miyopati|myositis=miyozit"],
    ["myel", "myel myelo-", "ilik; omurilik", "Yunanca myelos", KOK, I, "osteomyelitis=osteomiyelit|myelopathy=miyelopati|myeloid=miyeloid|myeloma=miyelom"],
    ["oste", "oste osteo-", "kemik", "Yunanca osteon", KOK, I, "osteoporosis=osteoporoz|osteoblast=osteoblast|osteoarthritis=osteoartrit"],
    ["arthr", "arthr arthro-", "eklem", "Yunanca arthron", KOK, I, "arthritis=artrit|arthralgia=artralji|arthroscopy=artroskopi"],

    // ---------- Hastalık ve işlem ----------
    ["path", "path patho- -pathy -pathic", "hastalık", "Yunanca pathos (acı, hastalık)", KOK, H, "pathology=patoloji|neuropathy=nöropati|cardiomyopathy=kardiyomiyopati|pathogenesis=patogenez"],
    ["itis", "-itis", "iltihap", "Yunanca -itis", SON, H, "hepatitis=hepatit|appendicitis=apandisit|nephritis=nefrit|arthritis=artrit"],
    ["osis", "-osis", "hastalık durumu, artış", "Yunanca -osis", SON, H, "thrombosis=tromboz|cirrhosis=siroz|fibrosis=fibrozis|leukocytosis=lökositoz"],
    ["oma", "-oma", "tümör, kitle", "Yunanca -oma", SON, H, "carcinoma=karsinom|lymphoma=lenfoma|adenoma=adenom|hematoma=hematom"],
    ["carcin", "carcin carcino-", "kanser", "Yunanca karkinos (yengeç)", KOK, H, "carcinoma=karsinom|carcinogen=karsinojen|adenocarcinoma=adenokarsinom"],
    ["necr", "necr necro-", "ölü doku", "Yunanca nekros (ölü)", KOK, H, "necrosis=nekroz|necrotic=nekrotik|necrotizing=nekrotizan"],
    ["ectomy", "-ectomy", "cerrahi çıkarma", "Yunanca ektome (kesip çıkarma)", SON, H, "appendectomy=apendektomi|splenectomy=splenektomi|mastectomy=mastektomi"],
    ["tomy", "-tomy -otomy", "cerrahi kesi", "Yunanca tome (kesme)", SON, H, "laparotomy=laparotomi|craniotomy=kraniyotomi|phlebotomy=flebotomi"],
    ["stomy", "-stomy -ostomy", "cerrahi ağızlaştırma", "Yunanca stoma (ağız)", SON, H, "colostomy=kolostomi|tracheostomy=trakeostomi|ileostomy=ileostomi"],
    ["scopy", "-scopy -scope -scopic", "gözle inceleme", "Yunanca skopein (bakmak)", SON, H, "endoscopy=endoskopi|bronchoscopy=bronkoskopi|stethoscope=stetoskop"],
    ["graphy", "-graphy -graph -graphic -gram", "kayıt, görüntüleme", "Yunanca graphein (yazmak)", SON, H, "angiography=anjiyografi|echocardiography=ekokardiyografi|radiograph=radyografi (röntgen filmi)|electrocardiogram=elektrokardiyogram"],
    ["plasty", "-plasty", "cerrahi onarım", "Yunanca plassein, plastos (biçim vermek)", SON, H, "angioplasty=anjiyoplasti|rhinoplasty=rinoplasti|arthroplasty=artroplasti"],
    ["plasia", "-plasia -plastic", "doku oluşumu, gelişim", "Yunanca plasis (biçimlenme)", SON, H, "hyperplasia=hiperplazi|dysplasia=displazi|neoplasia=neoplazi|aplastic=aplastik"],
    ["rrhea", "-rrhea -rrhoea", "akıntı, akma", "Yunanca rhoia, rhein (akmak)", SON, H, "diarrhea=ishal (diyare)|rhinorrhea=burun akıntısı (rinore)|amenorrhoea=amenore"],
  ];

  var roots = rows.map(function (r) {
    return {
      id: r[0], forms: r[1].split(" "), tr: r[2], from: r[3], kind: r[4], field: r[5],
      ex: r[6].split("|").map(function (x) { return x.split("="); })
    };
  });

  // Hyphens only, lower case, ae/oe ligatures opened, "cyt/o" and "cyt(o)" read as "cyto".
  function clean(s) {
    return s.normalize("NFC").trim().toLocaleLowerCase("en-US")
      .replace(/[\u2010-\u2015\u2212]/g, "-").replace(/\u00e6/g, "ae").replace(/\u0153/g, "oe")
      .replace(/[/()]/g, "");
  }
  function bare(s) { return s.replace(/^-+|-+$/g, ""); }

  var index = new Map(); // bare form -> entries, in list order
  roots.forEach(function (r) {
    r.forms.forEach(function (f) {
      var b = bare(clean(f)), list = index.get(b) || [];
      if (list.indexOf(r) < 0) list.push(r);
      index.set(b, list);
    });
  });

  // A prefix never answers "-x", a suffix never answers "x-". Without any hyphen a
  // two-letter affix ("an", "al", "ic") is too ambiguous, so nothing is returned.
  function fits(r, piece, b) {
    if (r.kind === KOK) return true;
    var lead = piece.charAt(0) === "-", tail = piece.charAt(piece.length - 1) === "-";
    if (!lead && !tail) return b.length > 2;
    return r.kind === ON ? !lead : !tail;
  }

  function findRoot(piece) {
    if (typeof piece !== "string") return undefined;
    var p = clean(piece), b = bare(p);
    if (!/^[a-z]+$/.test(b)) return undefined;
    var hit = (index.get(b) || []).find(function (r) { return fits(r, p, b); });
    if (hit) return hit;
    // Only the combining vowel -o- is taken off or added, and only for true roots of 3+ letters.
    var alt = b.charAt(b.length - 1) === "o" ? b.slice(0, -1) : b + "o";
    if (Math.min(alt.length, b.length) < 3) return undefined;
    return (index.get(alt) || []).find(function (r) { return r.kind === KOK; });
  }

  window.MedRoots = roots;
  window.findRoot = findRoot;
})();
