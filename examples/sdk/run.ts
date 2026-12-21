import { createCueloop } from "@cueloop/sdk";

using owner = await createCueloop();
using maya = await createCueloop({
  role: "collaborator",
  author: "Maya",
});

const thread = await owner.threads.create({
  type: "plan",
  content: "Deploy on Friday.",
});

await maya.threads.join(thread.id).comment("Friday", "Who is on call?");
console.log((await thread.get()).annotations);
