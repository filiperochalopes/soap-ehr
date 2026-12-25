/**
 * The standard code of each measurement, for whoever projects it (FHIR and OMOP). Pure data.
 *
 * Every code, name and `conceptId` was looked up in the OHDSI vocabulary v5.0 27-FEB-26 (LOINC 2.80, UCUM 1.8.2, SNOMED CT
 * International 2025-02-01), where each is a valid standard concept of the domain Measurement or Unit. A code does not
 * say more than the note does (hematocrit is in SNOMED CT because every LOINC term names a method), except where the
 * clinician who writes the notes said what is always true of them: glucose is fasting, temperature is axillary, the waist
 * is taken midway between the lowest rib and the iliac crest, LDL is calculated and vitamin D is D3
 * (docs/labs/auditoria-codigos, 25/12/2026). Another clinic would have to answer again.
 */
import { MEASUREMENT_CATALOG, type MeasurementKind } from "./catalog";

const SYSTEMS = { loinc: "http://loinc.org", snomed: "http://snomed.info/sct" } as const;

export type StandardCode = { code: string; conceptId: number; display: string; system: (typeof SYSTEMS)[keyof typeof SYSTEMS] };

const loinc = (code: string, conceptId: number, display: string): StandardCode => ({ code, conceptId, display, system: SYSTEMS.loinc });
const snomed = (code: string, conceptId: number, display: string): StandardCode => ({ code, conceptId, display, system: SYSTEMS.snomed });

export const MEASUREMENT_CODES: Record<MeasurementKind, StandardCode> = {
  abdominal_circumference: snomed("396552003", 4245376, "Abdominal circumference"),
  alt: loinc("1742-6", 3006923, "Alanine aminotransferase [Enzymatic activity/volume] in Serum or Plasma"),
  ast: loinc("1920-8", 3013721, "Aspartate aminotransferase [Enzymatic activity/volume] in Serum or Plasma"),
  blood_glucose: loinc("1558-6", 3037110, "Fasting glucose [Mass/volume] in Serum or Plasma"),
  blood_pressure: loinc("85354-9", 36203185, "Blood pressure panel with all children optional"),
  body_height: loinc("8302-2", 3036277, "Body height"),
  body_mass_index: loinc("39156-5", 3038553, "Body mass index (BMI) [Ratio]"),
  body_temperature: loinc("8328-7", 3025085, "Axillary temperature"),
  body_weight: loinc("29463-7", 3025315, "Body weight"),
  capillary_glucose: loinc("32016-8", 3004077, "Glucose [Mass/volume] in Capillary blood"),
  creatinine: loinc("2160-0", 3016723, "Creatinine [Mass/volume] in Serum or Plasma"),
  ferritin: loinc("2276-4", 3001122, "Ferritin [Mass/volume] in Serum or Plasma"),
  free_t4: loinc("3024-7", 3008598, "Thyroxine (T4) free [Mass/volume] in Serum or Plasma"),
  ggt: loinc("2324-2", 3026910, "Gamma glutamyl transferase [Enzymatic activity/volume] in Serum or Plasma"),
  hba1c: loinc("4548-4", 3004410, "Hemoglobin A1c/Hemoglobin.total in Blood"),
  hdl_cholesterol: loinc("2085-9", 3007070, "Cholesterol in HDL [Mass/volume] in Serum or Plasma"),
  heart_rate: loinc("8867-4", 3027018, "Heart rate"),
  hematocrit: snomed("28317006", 4151358, "Hematocrit determination"),
  hemoglobin: loinc("718-7", 3000963, "Hemoglobin [Mass/volume] in Blood"),
  ldl_cholesterol: loinc("13457-7", 3028288, "Cholesterol in LDL [Mass/volume] in Serum or Plasma by calculation"),
  leukocytes: loinc("26464-8", 3010813, "Leukocytes [#/volume] in Blood"),
  mcv: loinc("30428-7", 3024731, "MCV [Entitic mean volume] in Red Blood Cells"),
  oxygen_saturation: loinc("59408-5", 40762499, "Oxygen saturation in Arterial blood by Pulse oximetry"),
  platelets: loinc("26515-7", 3007461, "Platelets [#/volume] in Blood"),
  potassium: loinc("2823-3", 3023103, "Potassium [Moles/volume] in Serum or Plasma"),
  psa_total: loinc("2857-1", 3013603, "Prostate specific Ag [Mass/volume] in Serum or Plasma"),
  respiratory_rate: loinc("9279-1", 3024171, "Respiratory rate"),
  sodium: loinc("2951-2", 3019550, "Sodium [Moles/volume] in Serum or Plasma"),
  total_cholesterol: loinc("2093-3", 3027114, "Cholesterol [Mass/volume] in Serum or Plasma"),
  triglycerides: loinc("2571-8", 3022192, "Triglyceride [Mass/volume] in Serum or Plasma"),
  tsh: loinc("3016-3", 3009201, "Thyrotropin [Units/volume] in Serum or Plasma"),
  urea: loinc("3091-6", 3034204, "Urea [Mass/volume] in Serum or Plasma"),
  uric_acid: loinc("3084-1", 3037556, "Urate [Mass/volume] in Serum or Plasma"),
  vitamin_b12: loinc("2132-9", 3000593, "Cobalamin (Vitamin B12) [Mass/volume] in Serum or Plasma"),
  vitamin_d: loinc("1989-3", 3020149, "25-hydroxyvitamin D3 [Mass/volume] in Serum or Plasma"),
  waist_circumference: snomed("1162535003", 37160495, "Waist circumference at midpoint between lowest rib and iliac crest"),
};

const PRESSURE_CODES: Record<string, StandardCode> = {
  diastolic: loinc("8462-4", 3012888, "Diastolic blood pressure"),
  systolic: loinc("8480-6", 3004249, "Systolic blood pressure"),
};

/** The code of one value: of the measurement itself, or of the component when it has more than one. */
export function componentCode(kind: MeasurementKind, component: string): StandardCode {
  const code = kind === "blood_pressure" ? PRESSURE_CODES[component] : MEASUREMENT_CODES[kind];
  if (!code) {
    throw new Error("Unknown measurement component.");
  }
  return code;
}

type CatalogUnit = (typeof MEASUREMENT_CATALOG)[MeasurementKind]["values"][number]["unit"];

/** OMOP concept of each UCUM unit of the catalog. OMOP spells three of them differently (`10*-3.eq/L`, `[U]/L`, `10*-3.[iU]/L`). */
export const UNIT_CONCEPTS: Record<CatalogUnit, number> = {
  "%": 8554,
  "/min": 8541,
  "10*3/uL": 8848,
  "U/L": 8645,
  Cel: 586323,
  cm: 8582,
  fL: 8583,
  "g/dL": 8713,
  kg: 9529,
  "kg/m2": 9531,
  "m[IU]/L": 9040,
  "meq/L": 9557,
  "mg/dL": 8840,
  "mm[Hg]": 8876,
  "ng/dL": 8817,
  "ng/mL": 8842,
  "pg/mL": 8845,
};
