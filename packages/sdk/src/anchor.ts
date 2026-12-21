import { DaemonClientError } from "@cueloop/daemon/client";
import { makeAnchor, parseBlocks, type Anchor } from "@cueloop/schema";

export function anchorFor(content: string, quote: string) {
  if (!quote.trim())
    throw new DaemonClientError(
      "invalid_params",
      "Provide an anchor or a non-empty Markdown quote.",
    );

  const blocks = parseBlocks(content);
  let match: Anchor | undefined;

  for (const [index, block] of blocks.entries()) {
    const start = block.text.indexOf(quote);

    if (start < 0) continue;

    if (match || block.text.lastIndexOf(quote) !== start)
      throw new DaemonClientError(
        "invalid_params",
        "Quote is ambiguous. Provide an explicit anchor.",
      );

    match = makeAnchor(blocks, index, start, start + quote.length);
  }

  if (!match)
    throw new DaemonClientError("invalid_params", "Quote not found in a single Markdown block.");

  return match;
}
