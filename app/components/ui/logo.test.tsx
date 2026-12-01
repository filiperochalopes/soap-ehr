import assert from "node:assert/strict";
import test from "node:test";

import { renderToStaticMarkup } from "react-dom/server";

import { Logo } from "./logo";

test("the default logo uses the app colors, not currentColor", () => {
  const html = renderToStaticMarkup(<Logo className="size-6" />);

  assert.match(html, /data-logo="color"/);
  assert.match(html, /fill-term-accent/);
  assert.match(html, /stroke-term-ink/);
  assert.doesNotMatch(html, /currentColor/);
  assert.match(html, /class="inline-block shrink-0 size-6"/);
});

test("the mono logo is black and white: everything follows the text color", () => {
  const html = renderToStaticMarkup(<Logo className="size-6" variant="mono" />);

  assert.match(html, /data-logo="mono"/);
  assert.equal(html.match(/currentColor/g)?.length, 3); // body fill, body stroke, shaft stroke
  assert.doesNotMatch(html, /term-/);
});

test("both variants draw the same feather", () => {
  const body = /d="M20\.24 12\.24a6 6 0 0 0-8\.49-8\.49L5 10\.5V19h8\.5z"/;
  const shaft = /d="M16 8 2 22M17\.5 15H9"/;

  for (const variant of ["color", "mono"] as const) {
    const html = renderToStaticMarkup(<Logo variant={variant} />);
    assert.match(html, body);
    assert.match(html, shaft);
  }
});

test("the logo is decorative for screen readers and takes no class when none is given", () => {
  const html = renderToStaticMarkup(<Logo />);

  assert.match(html, /aria-hidden="true"/);
  assert.match(html, /class="inline-block shrink-0"/);
});
