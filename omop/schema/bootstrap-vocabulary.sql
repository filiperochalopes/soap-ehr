-- Only the concepts this projection writes, copied from the OHDSI vocabulary v5.0 27-FEB-26 (Athena export). It is enough
-- to load and to read by concept_id; for research (hierarchies, synonyms, mappings) load a full Athena export instead.
-- Measurements and units must match app/lib/enrichment/terminology.ts, which a test checks.
-- Contains content from LOINC (http://loinc.org), copyright Regenstrief Institute, Inc., and from SNOMED CT, copyright
-- SNOMED International, used under their licenses.
INSERT INTO omop.vocabulary (
  vocabulary_id, vocabulary_name, vocabulary_reference, vocabulary_version, vocabulary_concept_id
) VALUES
  ('None', 'No vocabulary', 'OMOP concept_id 0', 'bootstrap-2026-12', 0),
  ('Gender', 'OMOP Gender', 'OHDSI Standardized Vocabularies', 'bootstrap-2026-12', 0),
  ('Visit', 'OMOP Visit', 'OHDSI Standardized Vocabularies', 'bootstrap-2026-12', 0),
  ('Type Concept', 'OMOP Type Concept', 'OHDSI Standardized Vocabularies', 'bootstrap-2026-12', 0),
  ('LOINC', 'Logical Observation Identifiers Names and Codes', 'http://loinc.org', 'LOINC 2.80', 0),
  ('SNOMED', 'SNOMED CT', 'https://www.snomed.org', '2025-02-01 International', 0),
  ('UCUM', 'Unified Code for Units of Measure', 'https://ucum.org', '1.8.2', 0),
  ('soap-ehr', 'soap-ehr local source vocabulary', 'https://soap-ehr.example', '2.0.0', 0)
ON CONFLICT (vocabulary_id) DO UPDATE SET
  vocabulary_name = EXCLUDED.vocabulary_name,
  vocabulary_reference = EXCLUDED.vocabulary_reference,
  vocabulary_version = EXCLUDED.vocabulary_version;

INSERT INTO omop.domain (domain_id, domain_name, domain_concept_id) VALUES
  ('Metadata', 'Metadata', 0),
  ('Gender', 'Gender', 0),
  ('Measurement', 'Measurement', 0),
  ('Unit', 'Unit', 0),
  ('Visit', 'Visit', 0),
  ('Type Concept', 'Type Concept', 0)
ON CONFLICT (domain_id) DO UPDATE SET domain_name = EXCLUDED.domain_name;

INSERT INTO omop.concept_class (
  concept_class_id, concept_class_name, concept_class_concept_id
) VALUES
  ('Undefined', 'Undefined', 0),
  ('Clinical Observation', 'Clinical Observation', 0),
  ('Lab Test', 'Lab Test', 0),
  ('Observable Entity', 'Observable Entity', 0),
  ('Procedure', 'Procedure', 0),
  ('Unit', 'Unit', 0),
  ('Gender', 'Gender', 0),
  ('Visit', 'Visit', 0),
  ('Type Concept', 'Type Concept', 0)
ON CONFLICT (concept_class_id) DO UPDATE SET
  concept_class_name = EXCLUDED.concept_class_name;

INSERT INTO omop.concept (
  concept_id, concept_name, domain_id, vocabulary_id, concept_class_id,
  standard_concept, concept_code, valid_start_date, valid_end_date, invalid_reason
) VALUES
  (0, 'No matching concept', 'Metadata', 'None', 'Undefined', NULL, '0', DATE '1970-01-01', DATE '2099-12-31', NULL),
  (8507, 'Male', 'Gender', 'Gender', 'Gender', 'S', 'M', DATE '1970-01-01', DATE '2099-12-31', NULL),
  (8532, 'Female', 'Gender', 'Gender', 'Gender', 'S', 'F', DATE '1970-01-01', DATE '2099-12-31', NULL),
  (9202, 'Outpatient Visit', 'Visit', 'Visit', 'Visit', 'S', 'OP', DATE '1970-01-01', DATE '2099-12-31', NULL),
  (32817, 'EHR', 'Type Concept', 'Type Concept', 'Type Concept', 'S', 'EHR', DATE '1970-01-01', DATE '2099-12-31', NULL),
  (3020149, '25-hydroxyvitamin D3 [Mass/volume] in Serum or Plasma', 'Measurement', 'LOINC', 'Lab Test', 'S', '1989-3', DATE '1970-01-01', DATE '2099-12-31', NULL),
  (4245376, 'Abdominal circumference', 'Measurement', 'SNOMED', 'Observable Entity', 'S', '396552003', DATE '2003-07-31', DATE '2099-12-31', NULL),
  (3006923, 'Alanine aminotransferase [Enzymatic activity/volume] in Serum or Plasma', 'Measurement', 'LOINC', 'Lab Test', 'S', '1742-6', DATE '1970-01-01', DATE '2099-12-31', NULL),
  (3013721, 'Aspartate aminotransferase [Enzymatic activity/volume] in Serum or Plasma', 'Measurement', 'LOINC', 'Lab Test', 'S', '1920-8', DATE '1970-01-01', DATE '2099-12-31', NULL),
  (36203185, 'Blood pressure panel with all children optional', 'Measurement', 'LOINC', 'Clinical Observation', 'S', '85354-9', DATE '2017-06-23', DATE '2099-12-31', NULL),
  (3036277, 'Body height', 'Measurement', 'LOINC', 'Clinical Observation', 'S', '8302-2', DATE '1996-09-06', DATE '2099-12-31', NULL),
  (3038553, 'Body mass index (BMI) [Ratio]', 'Measurement', 'LOINC', 'Clinical Observation', 'S', '39156-5', DATE '1970-01-01', DATE '2099-12-31', NULL),
  (3025085, 'Axillary temperature', 'Measurement', 'LOINC', 'Clinical Observation', 'S', '8328-7', DATE '1996-09-06', DATE '2099-12-31', NULL),
  (3025315, 'Body weight', 'Measurement', 'LOINC', 'Clinical Observation', 'S', '29463-7', DATE '1970-01-01', DATE '2099-12-31', NULL),
  (3027114, 'Cholesterol [Mass/volume] in Serum or Plasma', 'Measurement', 'LOINC', 'Lab Test', 'S', '2093-3', DATE '1970-01-01', DATE '2099-12-31', NULL),
  (3007070, 'Cholesterol in HDL [Mass/volume] in Serum or Plasma', 'Measurement', 'LOINC', 'Lab Test', 'S', '2085-9', DATE '1970-01-01', DATE '2099-12-31', NULL),
  (3028288, 'Cholesterol in LDL [Mass/volume] in Serum or Plasma by calculation', 'Measurement', 'LOINC', 'Lab Test', 'S', '13457-7', DATE '1970-01-01', DATE '2099-12-31', NULL),
  (3000593, 'Cobalamin (Vitamin B12) [Mass/volume] in Serum or Plasma', 'Measurement', 'LOINC', 'Lab Test', 'S', '2132-9', DATE '1970-01-01', DATE '2099-12-31', NULL),
  (3016723, 'Creatinine [Mass/volume] in Serum or Plasma', 'Measurement', 'LOINC', 'Lab Test', 'S', '2160-0', DATE '1970-01-01', DATE '2099-12-31', NULL),
  (3012888, 'Diastolic blood pressure', 'Measurement', 'LOINC', 'Clinical Observation', 'S', '8462-4', DATE '1996-09-06', DATE '2099-12-31', NULL),
  (3001122, 'Ferritin [Mass/volume] in Serum or Plasma', 'Measurement', 'LOINC', 'Lab Test', 'S', '2276-4', DATE '1970-01-01', DATE '2099-12-31', NULL),
  (3026910, 'Gamma glutamyl transferase [Enzymatic activity/volume] in Serum or Plasma', 'Measurement', 'LOINC', 'Lab Test', 'S', '2324-2', DATE '1970-01-01', DATE '2099-12-31', NULL),
  (3004077, 'Glucose [Mass/volume] in Capillary blood', 'Measurement', 'LOINC', 'Lab Test', 'S', '32016-8', DATE '2002-05-20', DATE '2099-12-31', NULL),
  (3037110, 'Fasting glucose [Mass/volume] in Serum or Plasma', 'Measurement', 'LOINC', 'Lab Test', 'S', '1558-6', DATE '1970-01-01', DATE '2099-12-31', NULL),
  (3027018, 'Heart rate', 'Measurement', 'LOINC', 'Clinical Observation', 'S', '8867-4', DATE '1970-01-01', DATE '2099-12-31', NULL),
  (4151358, 'Hematocrit determination', 'Measurement', 'SNOMED', 'Procedure', 'S', '28317006', DATE '2002-01-31', DATE '2099-12-31', NULL),
  (3004410, 'Hemoglobin A1c/Hemoglobin.total in Blood', 'Measurement', 'LOINC', 'Lab Test', 'S', '4548-4', DATE '1970-01-01', DATE '2099-12-31', NULL),
  (3000963, 'Hemoglobin [Mass/volume] in Blood', 'Measurement', 'LOINC', 'Lab Test', 'S', '718-7', DATE '1970-01-01', DATE '2099-12-31', NULL),
  (3010813, 'Leukocytes [#/volume] in Blood', 'Measurement', 'LOINC', 'Lab Test', 'S', '26464-8', DATE '1970-01-01', DATE '2099-12-31', NULL),
  (3024731, 'MCV [Entitic mean volume] in Red Blood Cells', 'Measurement', 'LOINC', 'Lab Test', 'S', '30428-7', DATE '1970-01-01', DATE '2099-12-31', NULL),
  (40762499, 'Oxygen saturation in Arterial blood by Pulse oximetry', 'Measurement', 'LOINC', 'Clinical Observation', 'S', '59408-5', DATE '2010-04-14', DATE '2099-12-31', NULL),
  (3007461, 'Platelets [#/volume] in Blood', 'Measurement', 'LOINC', 'Lab Test', 'S', '26515-7', DATE '1970-01-01', DATE '2099-12-31', NULL),
  (3023103, 'Potassium [Moles/volume] in Serum or Plasma', 'Measurement', 'LOINC', 'Lab Test', 'S', '2823-3', DATE '1970-01-01', DATE '2099-12-31', NULL),
  (3013603, 'Prostate specific Ag [Mass/volume] in Serum or Plasma', 'Measurement', 'LOINC', 'Lab Test', 'S', '2857-1', DATE '1970-01-01', DATE '2099-12-31', NULL),
  (3024171, 'Respiratory rate', 'Measurement', 'LOINC', 'Clinical Observation', 'S', '9279-1', DATE '1996-09-06', DATE '2099-12-31', NULL),
  (3019550, 'Sodium [Moles/volume] in Serum or Plasma', 'Measurement', 'LOINC', 'Lab Test', 'S', '2951-2', DATE '1970-01-01', DATE '2099-12-31', NULL),
  (3004249, 'Systolic blood pressure', 'Measurement', 'LOINC', 'Clinical Observation', 'S', '8480-6', DATE '1996-09-06', DATE '2099-12-31', NULL),
  (3009201, 'Thyrotropin [Units/volume] in Serum or Plasma', 'Measurement', 'LOINC', 'Lab Test', 'S', '3016-3', DATE '1970-01-01', DATE '2099-12-31', NULL),
  (3008598, 'Thyroxine (T4) free [Mass/volume] in Serum or Plasma', 'Measurement', 'LOINC', 'Lab Test', 'S', '3024-7', DATE '1970-01-01', DATE '2099-12-31', NULL),
  (3022192, 'Triglyceride [Mass/volume] in Serum or Plasma', 'Measurement', 'LOINC', 'Lab Test', 'S', '2571-8', DATE '1970-01-01', DATE '2099-12-31', NULL),
  (3037556, 'Urate [Mass/volume] in Serum or Plasma', 'Measurement', 'LOINC', 'Lab Test', 'S', '3084-1', DATE '1970-01-01', DATE '2099-12-31', NULL),
  (3034204, 'Urea [Mass/volume] in Serum or Plasma', 'Measurement', 'LOINC', 'Lab Test', 'S', '3091-6', DATE '1970-01-01', DATE '2099-12-31', NULL),
  (37160495, 'Waist circumference at midpoint between lowest rib and iliac crest', 'Measurement', 'SNOMED', 'Observable Entity', 'S', '1162535003', DATE '2021-09-30', DATE '2099-12-31', NULL),
  (32858, 'NLP', 'Type Concept', 'Type Concept', 'Type Concept', 'S', 'OMOP4976931', DATE '2020-08-20', DATE '2099-12-31', NULL),
  (32882, 'Standard algorithm from EHR', 'Type Concept', 'Type Concept', 'Type Concept', 'S', 'OMOP4976955', DATE '2020-08-20', DATE '2099-12-31', NULL),
  (8582, 'centimeter', 'Unit', 'UCUM', 'Unit', 'S', 'cm', DATE '1970-01-01', DATE '2099-12-31', NULL),
  (586323, 'degree Celsius', 'Unit', 'UCUM', 'Unit', 'S', 'Cel', DATE '1970-01-01', DATE '2099-12-31', NULL),
  (8583, 'femtoliter', 'Unit', 'UCUM', 'Unit', 'S', 'fL', DATE '1970-01-01', DATE '2099-12-31', NULL),
  (8713, 'gram per deciliter', 'Unit', 'UCUM', 'Unit', 'S', 'g/dL', DATE '1970-01-01', DATE '2099-12-31', NULL),
  (9529, 'kilogram', 'Unit', 'UCUM', 'Unit', 'S', 'kg', DATE '1970-01-01', DATE '2099-12-31', NULL),
  (9531, 'kilogram per square meter', 'Unit', 'UCUM', 'Unit', 'S', 'kg/m2', DATE '1970-01-01', DATE '2099-12-31', NULL),
  (9040, 'milli-international unit per liter', 'Unit', 'UCUM', 'Unit', 'S', '10*-3.[iU]/L', DATE '1970-01-01', DATE '2099-12-31', NULL),
  (9557, 'milliequivalent per liter', 'Unit', 'UCUM', 'Unit', 'S', '10*-3.eq/L', DATE '1970-01-01', DATE '2099-12-31', NULL),
  (8840, 'milligram per deciliter', 'Unit', 'UCUM', 'Unit', 'S', 'mg/dL', DATE '1970-01-01', DATE '2099-12-31', NULL),
  (8876, 'millimeter mercury column', 'Unit', 'UCUM', 'Unit', 'S', 'mm[Hg]', DATE '1970-01-01', DATE '2099-12-31', NULL),
  (8817, 'nanogram per deciliter', 'Unit', 'UCUM', 'Unit', 'S', 'ng/dL', DATE '1970-01-01', DATE '2099-12-31', NULL),
  (8842, 'nanogram per milliliter', 'Unit', 'UCUM', 'Unit', 'S', 'ng/mL', DATE '1970-01-01', DATE '2099-12-31', NULL),
  (8541, 'per minute', 'Unit', 'UCUM', 'Unit', 'S', '/min', DATE '1970-01-01', DATE '2099-12-31', NULL),
  (8554, 'percent', 'Unit', 'UCUM', 'Unit', 'S', '%', DATE '1970-01-01', DATE '2099-12-31', NULL),
  (8845, 'picogram per milliliter', 'Unit', 'UCUM', 'Unit', 'S', 'pg/mL', DATE '1970-01-01', DATE '2099-12-31', NULL),
  (8848, 'thousand per microliter', 'Unit', 'UCUM', 'Unit', 'S', '10*3/uL', DATE '1970-01-01', DATE '2099-12-31', NULL),
  (8645, 'unit per liter', 'Unit', 'UCUM', 'Unit', 'S', '[U]/L', DATE '1970-01-01', DATE '2099-12-31', NULL)
ON CONFLICT (concept_id) DO UPDATE SET
  concept_name = EXCLUDED.concept_name,
  domain_id = EXCLUDED.domain_id,
  vocabulary_id = EXCLUDED.vocabulary_id,
  concept_class_id = EXCLUDED.concept_class_id,
  standard_concept = EXCLUDED.standard_concept,
  concept_code = EXCLUDED.concept_code,
  invalid_reason = EXCLUDED.invalid_reason;

DELETE FROM omop.source_to_concept_map
WHERE source_vocabulary_id = 'soap-ehr';

INSERT INTO omop.source_to_concept_map (
  source_code, source_concept_id, source_vocabulary_id, source_code_description,
  target_concept_id, target_vocabulary_id, valid_start_date, valid_end_date, invalid_reason
) VALUES
  ('male', 0, 'soap-ehr', 'Patient.gender = male', 8507, 'Gender', DATE '1970-01-01', DATE '2099-12-31', NULL),
  ('female', 0, 'soap-ehr', 'Patient.gender = female', 8532, 'Gender', DATE '1970-01-01', DATE '2099-12-31', NULL),
  ('office-appointment', 0, 'soap-ehr', 'Private-office appointment', 9202, 'Visit', DATE '1970-01-01', DATE '2099-12-31', NULL),
  ('ehr-record', 0, 'soap-ehr', 'Record authored in soap-ehr', 32817, 'Type Concept', DATE '1970-01-01', DATE '2099-12-31', NULL),
  ('abdominal_circumference', 0, 'soap-ehr', 'Abdominal circumference', 4245376, 'SNOMED', DATE '1970-01-01', DATE '2099-12-31', NULL),
  ('alt', 0, 'soap-ehr', 'Alanine aminotransferase [Enzymatic activity/volume] in Serum or Plasma', 3006923, 'LOINC', DATE '1970-01-01', DATE '2099-12-31', NULL),
  ('ast', 0, 'soap-ehr', 'Aspartate aminotransferase [Enzymatic activity/volume] in Serum or Plasma', 3013721, 'LOINC', DATE '1970-01-01', DATE '2099-12-31', NULL),
  ('blood_glucose', 0, 'soap-ehr', 'Fasting glucose [Mass/volume] in Serum or Plasma', 3037110, 'LOINC', DATE '1970-01-01', DATE '2099-12-31', NULL),
  ('blood_pressure.diastolic', 0, 'soap-ehr', 'Diastolic blood pressure', 3012888, 'LOINC', DATE '1970-01-01', DATE '2099-12-31', NULL),
  ('blood_pressure.systolic', 0, 'soap-ehr', 'Systolic blood pressure', 3004249, 'LOINC', DATE '1970-01-01', DATE '2099-12-31', NULL),
  ('body_height', 0, 'soap-ehr', 'Body height', 3036277, 'LOINC', DATE '1970-01-01', DATE '2099-12-31', NULL),
  ('body_mass_index', 0, 'soap-ehr', 'Body mass index (BMI) [Ratio]', 3038553, 'LOINC', DATE '1970-01-01', DATE '2099-12-31', NULL),
  ('body_temperature', 0, 'soap-ehr', 'Axillary temperature', 3025085, 'LOINC', DATE '1970-01-01', DATE '2099-12-31', NULL),
  ('body_weight', 0, 'soap-ehr', 'Body weight', 3025315, 'LOINC', DATE '1970-01-01', DATE '2099-12-31', NULL),
  ('capillary_glucose', 0, 'soap-ehr', 'Glucose [Mass/volume] in Capillary blood', 3004077, 'LOINC', DATE '1970-01-01', DATE '2099-12-31', NULL),
  ('creatinine', 0, 'soap-ehr', 'Creatinine [Mass/volume] in Serum or Plasma', 3016723, 'LOINC', DATE '1970-01-01', DATE '2099-12-31', NULL),
  ('ferritin', 0, 'soap-ehr', 'Ferritin [Mass/volume] in Serum or Plasma', 3001122, 'LOINC', DATE '1970-01-01', DATE '2099-12-31', NULL),
  ('free_t4', 0, 'soap-ehr', 'Thyroxine (T4) free [Mass/volume] in Serum or Plasma', 3008598, 'LOINC', DATE '1970-01-01', DATE '2099-12-31', NULL),
  ('ggt', 0, 'soap-ehr', 'Gamma glutamyl transferase [Enzymatic activity/volume] in Serum or Plasma', 3026910, 'LOINC', DATE '1970-01-01', DATE '2099-12-31', NULL),
  ('hba1c', 0, 'soap-ehr', 'Hemoglobin A1c/Hemoglobin.total in Blood', 3004410, 'LOINC', DATE '1970-01-01', DATE '2099-12-31', NULL),
  ('hdl_cholesterol', 0, 'soap-ehr', 'Cholesterol in HDL [Mass/volume] in Serum or Plasma', 3007070, 'LOINC', DATE '1970-01-01', DATE '2099-12-31', NULL),
  ('heart_rate', 0, 'soap-ehr', 'Heart rate', 3027018, 'LOINC', DATE '1970-01-01', DATE '2099-12-31', NULL),
  ('hematocrit', 0, 'soap-ehr', 'Hematocrit determination', 4151358, 'SNOMED', DATE '1970-01-01', DATE '2099-12-31', NULL),
  ('hemoglobin', 0, 'soap-ehr', 'Hemoglobin [Mass/volume] in Blood', 3000963, 'LOINC', DATE '1970-01-01', DATE '2099-12-31', NULL),
  ('ldl_cholesterol', 0, 'soap-ehr', 'Cholesterol in LDL [Mass/volume] in Serum or Plasma by calculation', 3028288, 'LOINC', DATE '1970-01-01', DATE '2099-12-31', NULL),
  ('leukocytes', 0, 'soap-ehr', 'Leukocytes [#/volume] in Blood', 3010813, 'LOINC', DATE '1970-01-01', DATE '2099-12-31', NULL),
  ('mcv', 0, 'soap-ehr', 'MCV [Entitic mean volume] in Red Blood Cells', 3024731, 'LOINC', DATE '1970-01-01', DATE '2099-12-31', NULL),
  ('oxygen_saturation', 0, 'soap-ehr', 'Oxygen saturation in Arterial blood by Pulse oximetry', 40762499, 'LOINC', DATE '1970-01-01', DATE '2099-12-31', NULL),
  ('platelets', 0, 'soap-ehr', 'Platelets [#/volume] in Blood', 3007461, 'LOINC', DATE '1970-01-01', DATE '2099-12-31', NULL),
  ('potassium', 0, 'soap-ehr', 'Potassium [Moles/volume] in Serum or Plasma', 3023103, 'LOINC', DATE '1970-01-01', DATE '2099-12-31', NULL),
  ('psa_total', 0, 'soap-ehr', 'Prostate specific Ag [Mass/volume] in Serum or Plasma', 3013603, 'LOINC', DATE '1970-01-01', DATE '2099-12-31', NULL),
  ('respiratory_rate', 0, 'soap-ehr', 'Respiratory rate', 3024171, 'LOINC', DATE '1970-01-01', DATE '2099-12-31', NULL),
  ('sodium', 0, 'soap-ehr', 'Sodium [Moles/volume] in Serum or Plasma', 3019550, 'LOINC', DATE '1970-01-01', DATE '2099-12-31', NULL),
  ('total_cholesterol', 0, 'soap-ehr', 'Cholesterol [Mass/volume] in Serum or Plasma', 3027114, 'LOINC', DATE '1970-01-01', DATE '2099-12-31', NULL),
  ('triglycerides', 0, 'soap-ehr', 'Triglyceride [Mass/volume] in Serum or Plasma', 3022192, 'LOINC', DATE '1970-01-01', DATE '2099-12-31', NULL),
  ('tsh', 0, 'soap-ehr', 'Thyrotropin [Units/volume] in Serum or Plasma', 3009201, 'LOINC', DATE '1970-01-01', DATE '2099-12-31', NULL),
  ('urea', 0, 'soap-ehr', 'Urea [Mass/volume] in Serum or Plasma', 3034204, 'LOINC', DATE '1970-01-01', DATE '2099-12-31', NULL),
  ('uric_acid', 0, 'soap-ehr', 'Urate [Mass/volume] in Serum or Plasma', 3037556, 'LOINC', DATE '1970-01-01', DATE '2099-12-31', NULL),
  ('vitamin_b12', 0, 'soap-ehr', 'Cobalamin (Vitamin B12) [Mass/volume] in Serum or Plasma', 3000593, 'LOINC', DATE '1970-01-01', DATE '2099-12-31', NULL),
  ('vitamin_d', 0, 'soap-ehr', '25-hydroxyvitamin D3 [Mass/volume] in Serum or Plasma', 3020149, 'LOINC', DATE '1970-01-01', DATE '2099-12-31', NULL),
  ('waist_circumference', 0, 'soap-ehr', 'Waist circumference at midpoint between lowest rib and iliac crest', 37160495, 'SNOMED', DATE '1970-01-01', DATE '2099-12-31', NULL);
