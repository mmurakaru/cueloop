import { createCueloop } from "@cueloop/sdk";

using loop = await createCueloop();

const thread = await loop.threads.create({
  title: "Authentication",
  model: "gpt-6.3-astra",
});

await thread.cue("Implement passwordless authentication");
await thread.comment("Magic links", "Expire after 15 minutes");
await thread.cue("Address the review comments");
