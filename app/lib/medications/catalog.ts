/**
 * Lipid-lowering drugs sold in Brazil: substance, shorthand and brand -> active ingredients.
 *
 * Brands and compositions come from the open data of ANVISA (DADOS_ABERTOS_MEDICAMENTOS, read on 26/12/2026),
 * including inactive registrations, because old notes still name them. Maintained by hand; see docs/medications.md.
 */
export type LipidDrug = {
  name: string;
  /** Lipid-lowering ingredients only, with the names the calculator accepts. */
  ingredients: string[];
  /** The product also holds a drug of another class, so a written dose cannot be assigned. */
  otherClass?: boolean;
  /** An ordinary word: counts only when a dose in mg follows. */
  commonWord?: boolean;
  /** The name also belongs to a drug of another class: always ask. */
  alwaysAsk?: boolean;
};

/** Doses in mg that identify a bare number ("sinva 40") as a dose. */
export const KNOWN_DOSES_MG: Record<string, readonly number[]> = {
  atorvastatina: [10, 20, 40, 80],
  rosuvastatina: [5, 10, 20, 40],
  sinvastatina: [10, 20, 40, 80],
  pravastatina: [10, 20, 40, 80],
  lovastatina: [10, 20, 40, 80],
  fluvastatina: [20, 40, 80],
  pitavastatina: [1, 2, 4],
  ezetimiba: [10],
  "ácido bempedoico": [180],
  fenofibrato: [160, 200, 250],
  ciprofibrato: [100],
  bezafibrato: [200, 400],
  genfibrozila: [600, 900],
  etofibrato: [500],
};

const NAMES: Record<string, string[]> = {
  atorvastatina: [
    "atorvastatina", "atorva", "Atorless", "Citalor", "Lipistat", "Lipitor", "Torvilip", "Vaztmed", "Ateroma", "At-Lor",
    "Atorvan", "Atorvast", "Atorvasterol", "Atorvaz", "Atrovast", "Corastorva", "Diedro", "Kolevas", "Lipigran", "Lipthal",
    "Livast", "Lumirarte", "Obviso", "Torvaris", "Vazttorin", "Zarator",
  ],
  rosuvastatina: [
    "rosuvastatina", "rosuva", "Colemono", "Creslip", "Crestor", "Plenance", "Rosucor", "Rosulib", "Rosuneo", "Rosustatin",
    "Rozubine", "Rusovas", "Ruvascor", "Sancol", "Trezor", "Zinpass", "Cardiale", "Elpenzo", "Estrentor", "Rostatin",
    "Rosurax", "Rosuvast", "Vivacor",
  ],
  sinvastatina: [
    "sinvastatina", "simvastatina", "sinva", "simva", "Clinfar", "Lipistatina", "Menocol", "Simlip", "Sinvalip", "Sinvascor",
    "Sinvasmax", "Sinvastacor", "Sinvastamed", "Sinvax", "Unak", "Vaslip", "Ana-Lip", "Androlip", "Cordiron", "Genocardil",
    "Lipotex", "Liptrat", "Lovacor", "Mevilip", "Revastin", "Sinstiphar", "Sinvane", "Sinvast", "Sinvastamil", "Sinvastin",
    "Sinvaston", "Sinvatrox", "Sinvaz", "Sinvthal", "Sivastin", "Vastatil", "Zocor",
  ],
  pravastatina: [
    "pravastatina", "Colevacol", "Hipovastin", "Mevalotin", "Pravacol", "Pravastan", "Pravastil", "Pravatrox", "Vastalia",
  ],
  lovastatina: ["lovastatina", "Lovaste", "Lovaton", "Lovax", "Mevacor", "Mevalip", "Reducol", "Redustatin"],
  fluvastatina: ["fluvastatina", "Fluvastat", "Fluvasten", "Fluvax", "Lescol"],
  pitavastatina: ["pitavastatina", "Ebatz", "Lepivas", "Livalo", "Pivast", "Trigleron", "Spivax"],
  ezetimiba: [
    "ezetimiba", "ezetimibe", "Coledue", "Ezetrol", "Posicor", "Zeterina", "Zetia", "Coratez", "Dezemim", "Emibazet", "Teumib",
    "Zimiex",
  ],
  "ácido bempedoico": ["ácido bempedoico"],
  evolocumabe: ["evolocumabe", "evolocumab", "Repatha"],
  alirocumabe: ["alirocumabe", "alirocumab", "Praluent"],
  inclisirana: ["inclisirana", "inclisiran", "Sybrava"],
  fenofibrato: ["fenofibrato", "Fenobraty", "Lanpexio", "Lipanon", "Lipidil", "Riduzi", "Solomia", "Hipofithy", "Lipobrato", "Reducofen"],
  ciprofibrato: [
    "ciprofibrato", "Cipide", "Cipoflou", "Ciprolip", "Lipfite", "Lipless", "Lipneo", "Ravuma", "Teulenn", "Avencor", "Cibrato",
    "Oroxadin",
  ],
  bezafibrato: ["bezafibrato", "Cedur", "Bezalip", "Bimedol", "Celip", "Ludu"],
  genfibrozila: ["genfibrozila", "genfibrozil", "Gempid", "Lopid", "Lozil"],
  etofibrato: ["etofibrato"],
  colestiramina: ["colestiramina", "Questran", "Questran Light"],
};

const COMBINATIONS: Array<[string, string[]]> = [
  ...["Coledue R", "Plenance Eze", "Rosucor Eze", "Runner Eze", "Trezete", "Zimiex Duo", "Zinpass Eze"].map(
    (name): [string, string[]] => [name, ["rosuvastatina", "ezetimiba"]],
  ),
  ...["Coledue S", "Emibazet Sinv", "Posicor Sin", "Sinvascor Eze", "Sinvatrox Eze", "Sinzetab", "Valcore", "Vytorin", "Zetsim"].map(
    (name): [string, string[]] => [name, ["sinvastatina", "ezetimiba"]],
  ),
  ["Nustendi", ["ácido bempedoico", "ezetimiba"]],
];

const COMMON_WORDS: Array<[string, string]> = [
  ["Vast", "atorvastatina"],
  ["Volunta", "atorvastatina"],
  ["Rosa", "rosuvastatina"],
  ["Rox", "rosuvastatina"],
  ["Runner", "rosuvastatina"],
  ["Ruva", "rosuvastatina"],
  ["Telio", "rosuvastatina"],
  ["Distin", "pravastatina"],
  ["Minor", "lovastatina"],
  ["Lester", "pitavastatina"],
  ["Ezet", "ezetimiba"],
];

export const LIPID_DRUGS: readonly LipidDrug[] = [
  ...Object.entries(NAMES).flatMap(([ingredient, names]) => names.map((name) => ({ name, ingredients: [ingredient] }))),
  ...COMBINATIONS.map(([name, ingredients]) => ({ name, ingredients })),
  ...COMMON_WORDS.map(([name, ingredient]) => ({ name, ingredients: [ingredient], commonWord: true })),
  { name: "Caduet", ingredients: ["atorvastatina"], otherClass: true }, // amlodipine
  { name: "Diocomb SI", ingredients: ["sinvastatina"], otherClass: true }, // valsartan
  { name: "Prevencor", ingredients: ["sinvastatina"], otherClass: true }, // aspirin
  { name: "Prevencor Pril", ingredients: ["sinvastatina"], otherClass: true }, // aspirin and lisinopril
  { name: "Sinvalip AASpac", ingredients: ["sinvastatina"], otherClass: true }, // aspirin
  { name: "Fusor", ingredients: ["atorvastatina"], alwaysAsk: true }, // also escitalopram
  { name: "Lipoclin", ingredients: ["lovastatina"], alwaysAsk: true }, // also orlistat
];

/** Names of other medicines (ANVISA) one or two letters away from a name above: never a misspelling of it. */
export const LOOKALIKES: readonly string[] = [
  "cardioron", "ciproflox", "ciproxlin", "citrato", "clordilon", "costatin", "leustatin", "neostatin", "novaton", "prevencao",
  "sincast", "verocardil", "vitacor", "zolstatin",
];
