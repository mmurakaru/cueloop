import { createCueloop } from "@cueloop/sdk";

using loop = await createCueloop();

const thread = await loop.threads.create({
  title: "Authentication",
  model: "gpt-6.3-astra",
});

await thread.prompt("Draft a sign-in plan titled 'Magic links'.");
await thread.comment("Magic links", "Expire after 15 minutes");
await thread.prompt("Revise the plan using my feedback.");
