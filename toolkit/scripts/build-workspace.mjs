import { build } from "esbuild";
import { readFile, writeFile } from "node:fs/promises";

const directory = "examples/board/";
const template = await readFile(directory + "index.html", "utf8");
const styles = await readFile(directory + "workspace.css", "utf8");
const bundle = await build({
  entryPoints: [directory + "client.js"],
  bundle: true,
  format: "esm",
  minify: true,
  write: false,
});
const page = template
  .replace("<!--styles-->", () => styles)
  .replace("<!--client-->", () => bundle.outputFiles[0].text);

await writeFile("dist/workspace.html", page);
