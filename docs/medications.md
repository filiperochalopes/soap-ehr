# Medications read from the note

`app/lib/medications` finds **lipid-lowering drugs** in the SOAP text, to feed the *Ajuste de estatina* calculator
(`ajuste_estatina` in the calculator MCP). It is deterministic, runs only when that calculator is run, and stores nothing.

## How a name is read

| Written | Result |
| --- | --- |
| Substance, shorthand or brand of the catalog (`sinva 40`, `Citalor 40mg`) | Accepted |
| Combination (`Rosucor Eze 20/10`) | Split into its ingredients. Ezetimibe is always 10 mg, so the order of the doses does not matter |
| Combination with a single dose, or with a drug of another class (`Caduet 5/10`) | Ingredients accepted, dose left to confirm |
| One or two letters wrong (`rosucol 20 mg`) | **Question to the clinician**; nothing is calculated before the answer |
| Name shared with another drug (`Fusor`, `Lipoclin`) | Always a question |
| Brand that is an ordinary word (`Rosa`, `Minor`) | Counts only with a dose in mg |

A misspelled brand is asked about only when a dose follows it. A dose that does not exist is passed on: the calculator
answers that it has to be confirmed.

The detector lists what the note **mentions**. The model decides what is in use now (not suspended, planned or somebody
else's), using only the names in that list. The first line of the result, **Dados usados**, shows what was sent. The rest
is the calculator's own report, not the model's wording.

The search runs on the de-identified text, so a question cannot carry a name into the request to the model.

## The risk category

A category written in the current note is used as it is. It has to be named as cardiovascular (`Risco cardiovascular alto`,
`RCV alto`, `muito alto risco CV`): `baixo risco de queda` is not one, and two different ones count as none. It is read by
rule (`findWrittenCategory`), not by the model. Otherwise `app/lib/ai/statin-adjustment.server.ts` runs the
Brazilian risk calculator on the same text, uses its category and shows both results together: category, PREVENT, criteria
and the data it used. An adjustment the model made with any other category is refused, and so is a risk calculated
with an age or sex other than the patient's. If the risk
cannot be calculated, the screen lists what is missing. Nothing is written in the note.

## The catalog

`catalog.ts` is maintained by hand. Brands and compositions come from the open data of ANVISA
(<https://dados.anvisa.gov.br/dados/DADOS_ABERTOS_MEDICAMENTOS.csv>, read on 26/12/2026), including inactive
registrations, because old notes still name them.

To add a brand: check its composition in that file, add it under its ingredient, and check whether the name is also an
ordinary word (`commonWord`) or another drug (`alwaysAsk`). `LOOKALIKES` holds the names of other medicines in the same
file that are one or two letters away from a catalog name; review it when the catalog grows.

## Limits

- Only lipid-lowering drugs. Tested with invented notes, not with real ones.
