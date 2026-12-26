import { useState } from "react";

import { foldText, type MedicationAnswers, type MedicationQuestion } from "~/lib/medications/detect";

/** Asks what a misspelled or ambiguous medication name means before anything is calculated. */
export function MedicationQuestions(props: {
  onConfirm: (answers: MedicationAnswers) => void;
  questions: MedicationQuestion[];
}) {
  const [answers, setAnswers] = useState<MedicationAnswers>({});
  const complete = props.questions.every((question) => foldText(question.written) in answers);

  return (
    <div className="space-y-2 rounded border border-term-warn/40 px-2 py-2 text-sm">
      <p className="font-medium text-term-warn">Confirme a medicação antes de calcular</p>
      {props.questions.map((question) => {
        const key = foldText(question.written);
        const options = [
          ...question.candidates.map(({ ingredients, name }) => {
            const substance = ingredients.join(" + ");
            return { label: foldText(name) === foldText(substance) ? name : `${name} (${substance})`, value: name as string | null };
          }),
          { label: "Nenhum destes", value: null },
        ];
        return (
          <fieldset className="space-y-1" key={key}>
            <legend>“{question.written}” é:</legend>
            {options.map((option) => (
              <label className="flex cursor-pointer items-center gap-2" key={option.label}>
                <input
                  checked={key in answers && answers[key] === option.value}
                  name={`medication-${key}`}
                  onChange={() => setAnswers((current) => ({ ...current, [key]: option.value }))}
                  type="radio"
                />
                {option.label}
              </label>
            ))}
          </fieldset>
        );
      })}
      <button
        className="button-secondary h-8 px-2 text-xs"
        disabled={!complete}
        onClick={() => props.onConfirm(answers)}
        type="button"
      >
        Confirmar e calcular
      </button>
    </div>
  );
}
