import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";

import { findOffGridClasses } from "./grid";

/**
 * Arquivos de interface NOVOS ou reescritos na v0.3. A grade de 8 pontos vale para eles; as páginas
 * antigas (configurações, lista, edição) seguem a escala antiga até serem refeitas. Cada arquivo
 * entra aqui no mesmo commit em que nasce.
 */
const NEW_LAYOUT_FILES: string[] = [
  "app/components/app-shell.tsx",
  "app/components/attachments/AttachmentsCard.tsx",
  "app/components/clinical-summary.tsx",
  "app/components/soap-plugins/CalcMcpCard.tsx",
  "app/components/soap-plugins/PluginCard.tsx",
  "app/components/soap-plugins/SegmentedControl.tsx",
  "app/components/ui/icons.tsx",
  "app/components/ui/logo.tsx",
  "app/components/windows/agenda-window.tsx",
  "app/components/windows/draft-guard.tsx",
  "app/components/windows/patient-details-window.tsx",
  "app/components/windows/preview-window.tsx",
  "app/components/windows/search-window.tsx",
  "app/components/windows/window-frame.tsx",
  "app/components/windows/window-host.tsx",
  "app/components/windows/window-provider.tsx",
  "app/components/workspace/form-frame.tsx",
  "app/components/workspace/history-panel.tsx",
  "app/components/workspace/measurements-section.tsx",
  "app/components/workspace/patient-bar.tsx",
  "app/components/workspace/plugin-boundary.tsx",
  "app/components/workspace/plugins-panel.tsx",
  "app/components/workspace/split-layout.tsx",
  "app/routes/login.tsx",
];

test("steps on the grid are accepted: even steps, 0 and the 4px half step", () => {
  const source = `
    <div className="p-2 px-4 py-6 mt-8 gap-4 gap-x-2 space-y-4 h-6 w-10 min-h-12 max-w-96 -mt-2 md:p-4 hover:px-2 p-0 gap-1">
  `;
  assert.deepEqual(findOffGridClasses(source), []);
});

test("odd steps and fractions are off the grid, with their variants and sign kept", () => {
  assert.deepEqual(findOffGridClasses(`className="p-3 mt-5 md:px-7 -ml-3 gap-1.5 h-2.5 hover:py-9"`), [
    "p-3",
    "mt-5",
    "md:px-7",
    "-ml-3",
    "gap-1.5",
    "h-2.5",
    "hover:py-9",
  ]);
});

test("space-x, space-y and inset are checked too", () => {
  assert.deepEqual(findOffGridClasses(`className="space-x-3 space-y-5 inset-x-3 top-5 basis-7"`), [
    "space-x-3",
    "space-y-5",
    "inset-x-3",
    "top-5",
    "basis-7",
  ]);
});

test("size-* is free, because icons use 20px", () => {
  assert.deepEqual(findOffGridClasses(`<i className="size-5 size-3" />`), []);
});

test("arbitrary px values must be a multiple of 8, or 4px", () => {
  assert.deepEqual(findOffGridClasses(`className="h-[40px] w-[4px] grid-cols-[1fr_456px] mt-[13px] p-[12px]"`), [
    "mt-[13px]",
    "p-[12px]",
  ]);
});

test("things that look like steps but are not spacing are left alone", () => {
  const source = `
    text-sm text-2xl font-medium leading-6 tracking-widest z-40 opacity-50 border-2 rounded-3xl
    grid-cols-3 col-span-5 order-3 basis-1/3 w-1/2 inset-0 top-full duration-150 bg-term-panel/80
    const total = padding - 3; // p-style comment without a class
    import { p } from "x";
  `;
  assert.deepEqual(findOffGridClasses(source), []);
});

test("each class is listed once", () => {
  assert.deepEqual(findOffGridClasses(`p-3 p-3 p-3 mt-5`), ["p-3", "mt-5"]);
});

test("the new layout files exist and stay on the grid", () => {
  for (const file of NEW_LAYOUT_FILES) {
    assert.ok(existsSync(file), `${file} is listed but does not exist`);
    assert.deepEqual(findOffGridClasses(readFileSync(file, "utf8")), [], `${file} has spacing off the 8-point grid`);
  }
});
