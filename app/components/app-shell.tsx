import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Form, Link, Outlet, useFetcher, useLoaderData, useMatches } from "react-router";

import { Icon } from "~/components/ui/icons";
import { Logo } from "~/components/ui/logo";
import { ToastProvider } from "~/components/toast";
import { WindowHost } from "~/components/windows/window-host";
import { DraftGuardProvider } from "~/components/windows/draft-guard";
import { WindowProvider, useWindows } from "~/components/windows/window-provider";
import { AGENDA_WINDOW_ID, NEW_PATIENT_WINDOW_ID, SEARCH_WINDOW_ID } from "~/lib/windows/window-state";
import { APP_VERSION } from "~/lib/app-version";
import { cn } from "~/lib/utils";

type LoaderData = {
  patientPersonalDataPrivacy: {
    enabled: boolean;
    shouldBlur: boolean;
    visible: boolean;
  };
  today: string;
  user: {
    crm: string;
    crmUf: string;
    fullName: string;
  };
};

/** ⌘K (ou Ctrl+K) abre a busca de pacientes de qualquer tela. */
function useSearchShortcut() {
  const { open } = useWindows();

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        open(SEARCH_WINDOW_ID);
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open]);
}

/** Estado da conexão do navegador, para o rodapé. Começa "conectado" para não piscar no servidor. */
function useOnline() {
  const [online, setOnline] = useState(true);

  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);

  return online;
}

function UserMenu({ user }: { user: LoaderData["user"] }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) {
      return;
    }

    const close = (event: MouseEvent | KeyboardEvent) => {
      if (event instanceof KeyboardEvent) {
        if (event.key === "Escape") {
          setOpen(false);
        }
        return;
      }
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };

    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", close);
    };
  }, [open]);

  return (
    <div className="relative" ref={rootRef}>
      <button
        aria-expanded={open}
        aria-haspopup="menu"
        aria-label={t("appShell.userMenu")}
        className="flex h-10 items-center gap-2 rounded px-2 hover:bg-term-raised"
        onClick={() => setOpen((value) => !value)}
        type="button"
      >
        <Icon className="size-6" name="user-circle" />
        <span className="max-w-48 truncate max-md:hidden">{user.fullName}</span>
        <Icon className="size-4" name="chevron" />
      </button>
      {open ? (
        <div
          className="absolute right-0 top-12 z-40 w-64 rounded border border-term-line bg-term-panel py-2 shadow-2xl shadow-black/40"
          role="menu"
        >
          <p className="px-4 pb-2 font-mono text-xs text-term-muted">
            {t("appShell.userLine", { crm: user.crm, crmUf: user.crmUf, name: user.fullName })}
          </p>
          <Link
            className="block px-4 py-2 hover:bg-term-raised"
            onClick={() => setOpen(false)}
            role="menuitem"
            to="/settings"
          >
            {t("appShell.settings")}
          </Link>
          <Link
            className="block px-4 py-2 hover:bg-term-raised"
            onClick={() => setOpen(false)}
            role="menuitem"
            to="/docs"
          >
            {t("appShell.footerDocs")}
          </Link>
          <a
            className="block px-4 py-2 hover:bg-term-raised"
            href="https://github.com/filiperochalopes/fhir-soap-record"
            rel="noreferrer"
            role="menuitem"
            target="_blank"
          >
            {t("appShell.footerGithub")}
          </a>
          <Form action="/logout" method="post">
            <button
              className="block w-full px-4 py-2 text-left hover:bg-term-raised"
              role="menuitem"
              type="submit"
            >
              {t("appShell.logout")}
            </button>
          </Form>
        </div>
      ) : null}
    </div>
  );
}

export function AppShell() {
  return (
    <ToastProvider>
      <WindowProvider>
        <DraftGuardProvider>
          <ShellBody />
        </DraftGuardProvider>
      </WindowProvider>
    </ToastProvider>
  );
}

function ShellBody() {
  const { t } = useTranslation();
  const { open } = useWindows();
  const { patientPersonalDataPrivacy, today, user } = useLoaderData() as LoaderData;
  const privacyFetcher = useFetcher();
  const online = useOnline();
  useSearchShortcut();
  const matches = useMatches();
  // Uma rota "workspace" (o prontuário) ocupa a tela toda; as demais rolam dentro de um contêiner.
  const workspace = matches.some((match) => (match.handle as { workspace?: boolean } | undefined)?.workspace);
  const privacyLabel = patientPersonalDataPrivacy.visible
    ? t("appShell.hidePersonalData")
    : t("appShell.showPersonalData");

  return (
    <>
      <div className="grid h-screen grid-rows-[56px_minmax(0,1fr)_48px] bg-term-bg text-term-ink">
        <header className="flex items-center border-b border-term-line px-8 max-md:px-4">
          <Link className="flex items-center gap-2 text-lg" to="/">
            <Logo className="size-6" />
            <span>
              soap <span className="text-term-muted">/</span> ehr
            </span>
          </Link>
          <span className="mx-6 h-6 w-px bg-term-line max-md:mx-4" />
          <nav className="flex items-center gap-2">
            <button
              className="flex h-10 items-center gap-2 rounded px-4 hover:bg-term-raised max-md:px-2"
              onClick={() => open(SEARCH_WINDOW_ID)}
              title={t("appShell.searchShortcut")}
              type="button"
            >
              <Icon className="size-5" name="user" />
              <span className="max-md:hidden">{t("appShell.navPatients")}</span>
            </button>
            <button
              className="flex h-10 items-center gap-2 rounded px-4 hover:bg-term-raised max-md:px-2"
              onClick={() => open(AGENDA_WINDOW_ID)}
              type="button"
            >
              <Icon className="size-5" name="calendar" />
              <span className="max-md:hidden">{t("appShell.navAgenda")}</span>
            </button>
            <button
              className="flex h-10 items-center gap-2 rounded px-4 hover:bg-term-raised max-md:px-2"
              onClick={() => open(NEW_PATIENT_WINDOW_ID)}
              type="button"
            >
              <Icon className="size-5" name="plus" />
              <span className="max-md:hidden">{t("patientNew.action")}</span>
            </button>
          </nav>
          <div className="ml-auto flex items-center gap-4">
            {patientPersonalDataPrivacy.enabled ? (
              <privacyFetcher.Form action="/settings" method="post">
                <input name="intent" type="hidden" value="toggle-patient-personal-data-visibility" />
                <button
                  aria-label={privacyLabel}
                  className="grid size-10 place-items-center rounded text-term-muted hover:bg-term-raised hover:text-term-ink"
                  title={privacyLabel}
                  type="submit"
                >
                  <Icon className="size-5" name={patientPersonalDataPrivacy.visible ? "eye-off" : "eye"} />
                </button>
              </privacyFetcher.Form>
            ) : null}
            <span className="h-6 w-px bg-term-line" />
            <UserMenu user={user} />
          </div>
        </header>

        <main className="min-h-0 overflow-y-auto">
          {workspace ? (
            <Outlet />
          ) : (
            <div className="mx-auto w-full max-w-7xl px-8 py-6 max-md:px-4">
              <Outlet />
            </div>
          )}
        </main>

        <footer className="flex items-center justify-between border-t border-term-line px-8 font-mono text-xs text-term-muted max-md:px-4">
          <span>soap-ehr v{APP_VERSION}</span>
          <span className="max-sm:hidden">{t("appShell.personalRecord")}</span>
          <span className="flex items-center gap-2" role="status">
            <span className={cn("size-2 rounded-full", online ? "bg-term-accent" : "bg-term-warn")} />
            {online ? t("appShell.online") : t("appShell.offline")}
          </span>
        </footer>
      </div>
      <WindowHost blurPatientPersonalData={patientPersonalDataPrivacy.shouldBlur} today={today} />
    </>
  );
}
