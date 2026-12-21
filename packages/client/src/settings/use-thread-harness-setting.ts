import { useRef, useEffect } from "react";
import { DaemonClient } from "@cueloop/daemon/client";
import {
  isThreadHarness,
  type ThreadHarness,
  type ThreadAgentState,
  type Thread,
} from "@cueloop/schema";
import type { ThreadAgentClient } from "../thread/use-thread-agent";
import { persistThreadHarness } from "./config";

interface ThreadHarnessSettingOptions {
  home?: string;
  thread?: Pick<Thread, "id"> | null;
  enabled: boolean;
  owner: boolean;
  state?: ThreadAgentState;
  preferred: ThreadHarness;
  client?: ThreadAgentClient;
  onState: (state: ThreadAgentState) => void;
  onPreferred: (harness: ThreadHarness) => void;
  onError: (message: string) => void;
}

/** Preferences apply to new Threads; a bound Thread switches through the owner's daemon. */
export function useThreadHarnessSetting(options: ThreadHarnessSettingOptions) {
  const latest = useRef(options);
  const generation = useRef(0);
  const pending = useRef(Promise.resolve());

  useEffect(() => {
    latest.current = options;
  });
  const threadId = options.thread?.id;
  const current = options.state?.threadId === threadId ? options.state : undefined;
  const selected =
    current?.handoff?.requestedTarget ??
    current?.handoff?.target ??
    current?.harness?.id ??
    options.preferred;

  return {
    enabled: options.enabled && options.owner,
    harness: isThreadHarness(selected) ? selected : options.preferred,
    switchHarness(harness: ThreadHarness) {
      const request = latest.current;
      const requestedId = request.thread?.id;

      if (!request.enabled || !request.owner) return;

      const requestedGeneration = ++generation.current;

      pending.current = pending.current.then(async () => {
        if (generation.current !== requestedGeneration) return;

        let connection: DaemonClient | undefined;

        try {
          if (requestedId) {
            const api =
              request.client ??
              (connection = await DaemonClient.connect({ home: request.home, autostart: true }));

            if (generation.current !== requestedGeneration) return;

            if (!api.agentConfigure) throw new Error("Thread harness switching is unavailable");

            const state = await api.agentConfigure({
              id: requestedId,
              configId: "harness",
              value: harness,
            });

            if (generation.current !== requestedGeneration) return;

            if (latest.current.thread?.id === requestedId) latest.current.onState(state);
          }

          persistThreadHarness(harness);
          latest.current.onPreferred(harness);
        } catch (failure) {
          if (generation.current !== requestedGeneration) return;

          latest.current.onError(failure instanceof Error ? failure.message : String(failure));
        } finally {
          connection?.close();
        }
      });
    },
  };
}
