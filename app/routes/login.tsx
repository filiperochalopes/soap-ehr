import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Form, redirect, useActionData } from "react-router";

import { Icon } from "~/components/ui/icons";
import { Logo } from "~/components/ui/logo";
import {
  authenticateToken,
  buildAuthCookie,
  getAuthContext,
  recordLoginAudit,
} from "~/lib/auth.server";
import i18n from "~/i18n";
import { loginSchema } from "~/lib/validation/auth";

export function meta() {
  return [{ title: "soap / ehr · acessar prontuário" }];
}

export async function loader({ request }: { request: Request }) {
  const auth = await getAuthContext(request);
  if (auth) {
    throw redirect("/patients");
  }

  return null;
}

export async function action({ request }: { request: Request }) {
  const formData = await request.formData();
  const parsed = loginSchema.safeParse({
    token: formData.get("token"),
  });

  // O único requisito é o token não estar vazio; a mensagem vem do i18n, não do schema.
  if (!parsed.success) {
    return {
      error: i18n.t("login.tokenRequired"),
    };
  }

  const auth = await authenticateToken(parsed.data.token);
  if (!auth) {
    return {
      error: i18n.t("login.tokenNotRecognized"),
    };
  }

  await recordLoginAudit(auth);

  // O token vai ao servidor, que o guarda em cookie httpOnly: o navegador nunca o guarda (AGENTS.md).
  throw redirect("/patients", {
    headers: {
      "Set-Cookie": buildAuthCookie(parsed.data.token),
    },
  });
}

const SKELETON_FIELDS = [0, 1, 2, 3];

/** Fundo da tela: só o esqueleto do prontuário, desfocado. Nenhum dado de paciente é carregado. */
function Backdrop() {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none grid h-screen select-none grid-rows-[56px_56px_minmax(0,1fr)_48px] opacity-60 blur-[3px]"
    >
      <div className="flex items-center gap-6 border-b border-term-line px-8">
        <span className="size-6 rounded-full bg-term-line" />
        <span className="h-4 w-24 rounded bg-term-line" />
        <span className="h-6 w-px bg-term-line" />
        <span className="h-4 w-24 rounded bg-term-line" />
        <span className="h-4 w-20 rounded bg-term-line" />
        <span className="ml-auto h-4 w-10 rounded bg-term-line" />
        <span className="h-4 w-32 rounded bg-term-line" />
      </div>
      <div className="flex items-center border-b border-term-line px-8">
        <span className="h-4 w-32 rounded bg-term-line" />
      </div>
      <div className="grid min-h-0 grid-cols-[minmax(0,1fr)_456px]">
        <div className="space-y-6 border-r border-term-line px-8 pt-6">
          <span className="block h-4 w-24 rounded bg-term-line" />
          {SKELETON_FIELDS.map((field) => (
            <div key={field} className="space-y-2">
              <span className="block h-4 w-32 rounded bg-term-line" />
              <span className="block h-20 rounded border border-term-line" />
            </div>
          ))}
        </div>
        <div className="space-y-6 px-6 pt-6">
          <span className="block h-4 w-24 rounded bg-term-line" />
          {SKELETON_FIELDS.slice(0, 3).map((field) => (
            <div key={field} className="space-y-2">
              <span className="block h-4 w-32 rounded bg-term-line" />
              <span className="block h-20 rounded border border-term-line" />
            </div>
          ))}
        </div>
      </div>
      <div className="flex items-center justify-between border-t border-term-line px-6">
        <span className="h-4 w-32 rounded bg-term-line" />
        <span className="h-4 w-48 rounded bg-term-line" />
        <span className="h-4 w-24 rounded bg-term-line" />
      </div>
    </div>
  );
}

export default function LoginRoute() {
  const actionData = useActionData<typeof action>();
  const { t } = useTranslation();
  const [revealed, setRevealed] = useState(false);
  const error = actionData?.error;

  return (
    <div className="relative h-screen overflow-hidden bg-term-bg text-term-ink">
      <Backdrop />
      <main className="fixed inset-0 grid place-items-center p-4">
        <Form
          className="w-full max-w-[512px] rounded border border-term-line bg-term-panel/95 p-10 shadow-2xl shadow-black/50"
          method="post"
          noValidate
        >
          <p className="flex items-center gap-2 text-lg">
            <Logo className="size-6" />
            soap <span className="text-term-muted">/</span> ehr
          </p>
          <h1 className="mt-6 text-2xl font-medium">{t("login.title")}</h1>
          <p className="text-base text-term-accent">{t("login.subtitle")}</p>

          <label className="mt-6 block text-base" htmlFor="token">
            {t("login.accessToken")}
          </label>
          <span className="relative mt-2 block">
            <input
              aria-describedby={error ? "login-error" : undefined}
              aria-invalid={error ? true : undefined}
              autoComplete="off"
              autoFocus
              className={`h-12 w-full rounded border bg-transparent pl-4 pr-12 font-mono tracking-widest outline-none focus:ring-0 ${
                error
                  ? "border-term-danger focus:border-term-danger"
                  : "border-term-line focus:border-term-accent"
              }`}
              id="token"
              name="token"
              spellCheck={false}
              type={revealed ? "text" : "password"}
            />
            <button
              aria-label={revealed ? t("login.hideToken") : t("login.showToken")}
              aria-pressed={revealed}
              className="absolute right-2 top-2 grid size-8 place-items-center text-term-muted hover:text-term-ink"
              onClick={() => setRevealed((value) => !value)}
              title={revealed ? t("login.hideToken") : t("login.showToken")}
              type="button"
            >
              <Icon className="size-5" name={revealed ? "eye-off" : "eye"} />
            </button>
          </span>
          {error ? (
            <p className="mt-2 text-sm text-term-danger" id="login-error" role="alert">
              {error}
            </p>
          ) : null}

          <button
            className="mt-6 flex h-12 w-full items-center justify-center rounded bg-term-accent px-6 text-lg font-medium text-term-accent-ink hover:brightness-110"
            type="submit"
          >
            <span className="flex-1 text-center">{t("login.submit")}</span>
            <Icon className="size-5" name="arrow-right" />
          </button>
          <p className="mt-4 font-mono text-sm text-term-accent">{t("login.personalAccess")}</p>
        </Form>
      </main>
    </div>
  );
}
