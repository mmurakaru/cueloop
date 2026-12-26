import { build } from "esbuild";
import { readFile, writeFile } from "node:fs/promises";

const directory = "examples/board/";

async function asset(name, mediaType) {
  const data = await readFile(directory + name);

  return "data:" + mediaType + ";base64," + data.toString("base64");
}

const logo = await asset("cueloop.svg", "image/svg+xml");
const font = await asset("hanken-grotesk.woff2", "font/woff2");
const template = await readFile(directory + "index.html", "utf8");
const styles = (
  await Promise.all(
    ["workspace.css", "ui/sidebar.css"].map((file) => readFile(directory + file, "utf8")),
  )
).join("\n");
const bundle = await build({
  entryPoints: [directory + "client.jsx"],
  bundle: true,
  jsx: "automatic",
  format: "esm",
  minify: true,
  write: false,
});
const page = template
  .replace("<!--styles-->", () => styles)
  .replaceAll("cueloop.svg", logo)
  .replace("hanken-grotesk.woff2", font)
  .replace("<!--client-->", () => bundle.outputFiles[0].text);

await writeFile("dist/workspace.html", page);
