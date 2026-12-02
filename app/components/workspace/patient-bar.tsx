import { useTranslation } from "react-i18next";

import { useWindows } from "~/components/windows/window-provider";
import { cn } from "~/lib/utils";
import { patientWindowId } from "~/lib/windows/window-state";

const GENDER_KEYS: Record<string, string> = {
  female: "patientBar.genderFemale",
  male: "patientBar.genderMale",
  other: "patientBar.genderOther",
};

/**
 * Barra fixa do paciente: `PACIENTE / <id>`, nome, idade e sexo, e o dia do atendimento.
 * O nome abre o cadastro (a janela de detalhes chega com a #10).
 */
export function PatientBar(props: {
  age: string | null;
  encounterDay: string;
  gender: string;
  isDraftRegistration: boolean;
  patientId: number;
  patientName: string;
  sensitiveClassName?: string;
}) {
  const { t } = useTranslation();
  const { open } = useWindows();
  const genderKey = GENDER_KEYS[props.gender] ?? "patientBar.genderUnknown";

  return (
    <div className="flex min-h-14 flex-wrap items-center gap-x-4 gap-y-1 border-b border-term-line px-8 max-md:px-4">
      <span className="font-mono text-sm uppercase tracking-widest text-term-accent">
        {t("patientBar.patient")} / {String(props.patientId).padStart(4, "0")}
      </span>
      <span className="h-6 w-px bg-term-line max-sm:hidden" />
      <button
        className={cn(
          "text-lg font-medium hover:underline hover:decoration-term-accent hover:underline-offset-4",
          props.sensitiveClassName,
        )}
        onClick={() => open(patientWindowId(props.patientId))}
        title={t("patientBar.openRecord")}
        type="button"
      >
        {props.patientName}
      </button>
      <span className="text-sm text-term-muted">
        {[props.age, t(genderKey)].filter(Boolean).join(" · ")}
      </span>
      {props.isDraftRegistration ? (
        <span className="rounded border border-term-warn/40 px-2 font-mono text-xs uppercase tracking-widest text-term-warn">
          {t("patientBar.pendingRegistration")}
        </span>
      ) : null}
      {props.encounterDay ? (
        <>
          <span className="ml-auto h-6 w-px bg-term-line max-md:hidden" />
          <span className="text-base text-term-muted max-md:ml-auto">
            {t("patientBar.encounter")} · <span className="text-term-ink">{props.encounterDay}</span>
          </span>
        </>
      ) : null}
    </div>
  );
}
