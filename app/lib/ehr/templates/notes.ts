import { NARRATIVE_TEMPLATE_ID } from "~/lib/ehr/templates/narrative";
import { SOAP_TEMPLATE_ID } from "~/lib/ehr/templates/soap";

/** The templates that are notes somebody wrote. A reader of notes filters by this list, never by "not SOAP". */
export const NOTE_TEMPLATE_IDS: string[] = [SOAP_TEMPLATE_ID, NARRATIVE_TEMPLATE_ID];
