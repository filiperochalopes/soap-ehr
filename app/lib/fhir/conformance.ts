/** The definitions behind the local extensions of a measurement, served at the addresses the extensions carry. Pure. */
import { CODE_SYSTEM_URLS, EXTENSION_URLS, FHIR_CANONICAL_BASE } from "./measurement";

const COMMON = { date: "2026-12-25", publisher: "soap-ehr", status: "active", version: "1.0.0" } as const;

function terminology(id: string, name: string, description: string, concepts: Array<[code: string, display: string, definition: string]>) {
  const system = `${FHIR_CANONICAL_BASE}/CodeSystem/${id}`;
  return [
    {
      resourceType: "CodeSystem",
      id,
      url: system,
      ...COMMON,
      name,
      title: name,
      description,
      caseSensitive: true,
      content: "complete",
      count: concepts.length,
      concept: concepts.map(([code, display, definition]) => ({ code, definition, display })),
    },
    {
      resourceType: "ValueSet",
      id,
      url: `${FHIR_CANONICAL_BASE}/ValueSet/${id}`,
      ...COMMON,
      name,
      title: name,
      description,
      compose: { include: [{ system }] },
    },
  ];
}

function extension(url: string, name: string, description: string, valueSet: string) {
  return {
    resourceType: "StructureDefinition",
    id: url.slice(url.lastIndexOf("/") + 1),
    url,
    ...COMMON,
    name,
    title: name,
    description,
    fhirVersion: "4.0.1",
    kind: "complex-type",
    abstract: false,
    context: [{ expression: "Observation", type: "element" }],
    type: "Extension",
    baseDefinition: "http://hl7.org/fhir/StructureDefinition/Extension",
    derivation: "constraint",
    differential: {
      element: [
        { id: "Extension", path: "Extension", short: name, definition: description, max: "1" },
        { id: "Extension.extension", path: "Extension.extension", max: "0" },
        { id: "Extension.url", path: "Extension.url", fixedUri: url },
        {
          id: "Extension.value[x]",
          path: "Extension.value[x]",
          min: 1,
          type: [{ code: "code" }],
          binding: { strength: "required", valueSet: `${FHIR_CANONICAL_BASE}/ValueSet/${valueSet}` },
        },
      ],
    },
  };
}

export const CONFORMANCE_RESOURCES = [
  ...terminology("capture-origin", "CaptureOrigin", "How a value entered the record. It does not change when the value is verified.", [
    ["text-extraction", "Extracted from text", "Read by rules from the text of a clinical note."],
    ["calculation", "Calculated", "Calculated from other observations of the same note."],
  ]),
  ...terminology("extraction-review", "ExtractionReview", "Whether a clinician checked the transcription of a value read from a note.", [
    ["unverified", "Not verified", "Nobody has checked it yet."],
    ["verified", "Verified", "A clinician confirmed that the note says this value. It is not a new measurement."],
    ["rejected", "Rejected", "A clinician said the value is wrong. It is no longer served."],
  ]),
  extension(EXTENSION_URLS.captureOrigin, "CaptureOrigin", "How the value entered the record.", "capture-origin"),
  extension(EXTENSION_URLS.extractionReview, "ExtractionReview", "Review state of a value read from text.", "extraction-review"),
  extension(EXTENSION_URLS.inputReview, "InputReview", "Review state of the inputs of a calculated value: verified only when all of them are.", "extraction-review"),
];

export function findConformanceResource(resourceType: string, id: string | undefined) {
  return CONFORMANCE_RESOURCES.find((resource) => resource.resourceType === resourceType && resource.id === id) ?? null;
}

/** Every canonical address in use has a definition here. */
export const CANONICAL_URLS = [...Object.values(CODE_SYSTEM_URLS), ...Object.values(EXTENSION_URLS)];
