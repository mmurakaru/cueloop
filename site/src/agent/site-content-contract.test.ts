import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { docsNav } from "../nav";

const sourceRoot = fileURLToPath(new URL("..", import.meta.url));

function readSiteFile(path: string): string {
  return readFileSync(`${sourceRoot}/${path}`, "utf8");
}

test("keeps the landing page hero headline stable", () => {
  expect(
    readSiteFile("pages/index.astro")
      .match(/<h1[^>]*>([^<]*)<\/h1>/)?.[1]
      ?.trim(),
  ).toBe("multiplayer agent toolkit for building malleable software.");
});

test("links to the chat guide", () => {
  const navigation = docsNav.flatMap((group) => group.items);

  expect(navigation).toContainEqual({ title: "Messages", href: "/docs/concepts/comments/" });
  expect(navigation.some((item) => item.title === "Annotations")).toBeFalse();
  expect(readSiteFile("pages/docs/concepts/comments.mdx")).toContain("Send a message");
});

test("keeps contact addresses readable and documents sharing", () => {
  const escape = readSiteFile("components/EmailObfuscationEscape.astro");
  const sharing = readSiteFile("pages/docs/sharing/index.mdx");
  const contact = readSiteFile("pages/contact.astro");
  const privacy = readSiteFile("pages/privacy.astro");

  expect(escape).toBe("<!--email_off--><slot /><!--/email_off-->\n");
  expect(sharing).toContain("single-use");
  expect(contact).toContain('<EmailObfuscationEscape><a href="mailto:hello@cueloop.dev"');
  expect(privacy).toContain('<EmailObfuscationEscape><a href="mailto:hello@cueloop.dev"');
});

test("publishes agent discovery and instruction files", () => {
  const llms = readSiteFile("../public/llms.txt");
  const robots = readSiteFile("../public/robots.txt");
  const routes = readSiteFile("../public/_routes.json");
  const skill = readSiteFile("../public/SKILL.md");

  expect(llms).toContain("## When to use cueloop");
  expect(llms).toContain("https://www.cueloop.dev/openapi.json");
  expect(robots).toContain("Sitemap: https://www.cueloop.dev/sitemap.xml");
  expect(routes).toContain('"/_astro/*"');
  expect(routes).toContain('"/icons/*"');
  expect(routes).not.toContain('"/api/*"');
  expect(skill).toContain("name: cueloop");
});

test("provides substantive trust pages", () => {
  for (const page of ["pages/about.astro", "pages/contact.astro", "pages/privacy.astro"]) {
    expect(readSiteFile(page).length).toBeGreaterThan(500);
  }
});
