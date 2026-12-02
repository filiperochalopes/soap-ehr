import { useState } from "react";
import { useTranslation } from "react-i18next";

import type { ContactItem, PairItem, PatientFormValues } from "~/lib/patient-form-values";

export type { PatientFormValues };

function PairRows(props: {
  addLabel: string;
  items: PairItem[];
  labels: { left: string; right: string };
  names: { left: string; right: string };
  onChange: (next: PairItem[]) => void;
}) {
  const { t } = useTranslation();

  return (
    <div className="space-y-3">
      {props.items.map((item, index) => (
        <div className="grid gap-3 md:grid-cols-[1fr_1fr_auto]" key={`${props.names.left}-${index}`}>
          <input
            aria-label={props.labels.left}
            name={props.names.left}
            placeholder={props.labels.left}
            value={item.left}
            onChange={(event) => {
              const next = [...props.items];
              next[index] = { ...next[index], left: event.target.value };
              props.onChange(next);
            }}
          />
          <input
            aria-label={props.labels.right}
            name={props.names.right}
            placeholder={props.labels.right}
            value={item.right}
            onChange={(event) => {
              const next = [...props.items];
              next[index] = { ...next[index], right: event.target.value };
              props.onChange(next);
            }}
          />
          <button
            className="button-secondary"
            type="button"
            onClick={() => props.onChange(props.items.filter((_, itemIndex) => itemIndex !== index))}
          >
            {t("patientForm.remove")}
          </button>
        </div>
      ))}
      <button
        className="button-secondary"
        type="button"
        onClick={() => props.onChange([...props.items, { left: "", right: "" }])}
      >
        {props.addLabel}
      </button>
    </div>
  );
}

function ContactRows(props: {
  items: ContactItem[];
  onChange: (next: ContactItem[]) => void;
}) {
  const { t } = useTranslation();

  return (
    <div className="space-y-3">
      {props.items.map((item, index) => (
        <div className="grid gap-3 md:grid-cols-[1fr_1fr_auto]" key={`contact-${index}`}>
          <input
            aria-label={t("patientForm.contactName")}
            name="contactName"
            placeholder={t("patientForm.contactName")}
            value={item.name}
            onChange={(event) => {
              const next = [...props.items];
              next[index] = { ...next[index], name: event.target.value };
              props.onChange(next);
            }}
          />
          <input
            aria-label={t("patientForm.relationship")}
            name="contactRelationship"
            placeholder={t("patientForm.relationship")}
            value={item.relationship}
            onChange={(event) => {
              const next = [...props.items];
              next[index] = { ...next[index], relationship: event.target.value };
              props.onChange(next);
            }}
          />
          <button
            className="button-secondary"
            type="button"
            onClick={() => props.onChange(props.items.filter((_, itemIndex) => itemIndex !== index))}
          >
            {t("patientForm.remove")}
          </button>
        </div>
      ))}
      <button
        className="button-secondary"
        type="button"
        onClick={() => props.onChange([...props.items, { name: "", relationship: "" }])}
      >
        {t("patientForm.addContact")}
      </button>
    </div>
  );
}

/** Dados pessoais: nome, nascimento, sexo, cadastro pendente, situação (opcional) e identificadores. */
export function PatientPersonalSection(props: {
  initialValues: PatientFormValues;
  showActiveField?: boolean;
}) {
  const { t } = useTranslation();
  const [isDraft, setIsDraft] = useState<boolean>(props.initialValues.isDraft);
  const [identifiers, setIdentifiers] = useState<PairItem[]>(
    props.initialValues.identifiers.length ? props.initialValues.identifiers : [{ left: "", right: "" }],
  );

  return (
    <div className="space-y-8">
      <div className="form-grid">
        <label className="block">
          <span className="field-label">{t("patientForm.fullName")}</span>
          <input defaultValue={props.initialValues.name} name="name" required />
        </label>
        <label className="block">
          <span className="field-label">{t("patientForm.birthDate")}</span>
          <input
            defaultValue={props.initialValues.birthDate}
            name="birthDate"
            required={!isDraft}
            type="date"
          />
        </label>
        <label className="block md:col-span-2">
          <span className="field-label">{t("patientForm.gender")}</span>
          <select defaultValue={props.initialValues.gender} name="gender">
            <option value="female">{t("patientForm.genderFemale")}</option>
            <option value="male">{t("patientForm.genderMale")}</option>
            <option value="other">{t("patientForm.genderOther")}</option>
            <option value="unknown">{t("patientForm.genderUnknown")}</option>
          </select>
        </label>
        <label className="block md:col-span-2">
          <span className="field-label">{t("patientForm.draft")}</span>
          <div className="mt-2 flex items-center gap-3 rounded border border-[color:var(--panel-border)] px-4 py-2">
            <input
              defaultChecked={props.initialValues.isDraft}
              name="isDraft"
              type="checkbox"
              onChange={(event) => setIsDraft(event.target.checked)}
            />
            <p className="text-sm text-[color:var(--muted)]">{t("patientForm.draftHint")}</p>
          </div>
        </label>
        {props.showActiveField ? (
          <label className="block md:col-span-2">
            <span className="field-label">{t("patientForm.status")}</span>
            <select defaultValue={props.initialValues.active ? "true" : "false"} name="active">
              <option value="true">{t("patientForm.active")}</option>
              <option value="false">{t("patientForm.inactive")}</option>
            </select>
            <span className="mt-2 block text-sm text-[color:var(--muted)]">{t("patientForm.statusHint")}</span>
          </label>
        ) : null}
      </div>

      <section className="space-y-3">
        <div>
          <h2 className="text-lg font-semibold">{t("patientForm.identifiers")}</h2>
          <p className="text-sm text-[color:var(--muted)]">{t("patientForm.identifiersHint")}</p>
        </div>
        <PairRows
          addLabel={t("patientForm.addIdentifier")}
          items={identifiers}
          labels={{ left: t("patientForm.system"), right: t("patientForm.value") }}
          names={{ left: "identifierSystem", right: "identifierValue" }}
          onChange={setIdentifiers}
        />
      </section>
    </div>
  );
}

/** Contato: telefone/e-mail e as pessoas de contato. */
export function PatientContactSection(props: { initialValues: PatientFormValues }) {
  const { t } = useTranslation();
  const [telecom, setTelecom] = useState<PairItem[]>(
    props.initialValues.telecom.length ? props.initialValues.telecom : [{ left: "", right: "" }],
  );
  const [contacts, setContacts] = useState<ContactItem[]>(
    props.initialValues.contacts.length
      ? props.initialValues.contacts
      : [{ name: "", relationship: "" }],
  );

  return (
    <div className="space-y-8">
      <section className="space-y-3">
        <div>
          <h2 className="text-lg font-semibold">{t("patientForm.telecom")}</h2>
          <p className="text-sm text-[color:var(--muted)]">{t("patientForm.telecomHint")}</p>
        </div>
        <PairRows
          addLabel={t("patientForm.addTelecom")}
          items={telecom}
          labels={{ left: t("patientForm.system"), right: t("patientForm.value") }}
          names={{ left: "telecomSystem", right: "telecomValue" }}
          onChange={setTelecom}
        />
      </section>

      <section className="space-y-3">
        <div>
          <h2 className="text-lg font-semibold">{t("patientForm.contacts")}</h2>
          <p className="text-sm text-[color:var(--muted)]">{t("patientForm.contactsHint")}</p>
        </div>
        <ContactRows items={contacts} onChange={setContacts} />
      </section>
    </div>
  );
}

/** O formulário completo das páginas de cadastro (novo e edição). */
export function PatientFormEditor(props: {
  initialValues: PatientFormValues;
  showActiveField?: boolean;
}) {
  return (
    <div className="space-y-8">
      <PatientPersonalSection initialValues={props.initialValues} showActiveField={props.showActiveField} />
      <PatientContactSection initialValues={props.initialValues} />
    </div>
  );
}
