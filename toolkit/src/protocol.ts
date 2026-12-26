export type Json = string | number | boolean | null | Json[] | { [key: string]: Json };
export type Fields = { [key: string]: Json };
export type Principal = { type: "human" | "agent" | "service"; id: string };
export type Access = { actorId: string; principal: Principal };
export type Grant = Access & { actions: string[]; expiresAt?: number };
export type ShareOptions = {
  role: "viewer" | "participant";
  includeAttachments?: boolean;
  uses?: number;
  expiresAt?: number;
};
export type Connection = { url: string; token: string };
export type Snapshot = {
  id: string;
  kind: string;
  version: number;
  workspaceId: string;
  revision: number;
  state: Fields;
};
export type Change = {
  sequence: number;
  actorId: string;
  method: string;
  revision: number;
  by: Principal;
};
export type Method = {
  name: string;
  description: string;
  inputSchema: Fields;
  outputSchema: Fields;
  permission: string;
  version: number;
  mutation: boolean;
  example: Fields;
};
export class CueloopError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "CueloopError";
  }
}
export function reject(code: string, message: string): never {
  throw new CueloopError(code, message);
}
export const protocolVersion = 1;

export type Run = {
  id: string;
  actorId: string;
  requester: Principal;
  prompt: string;
  status: "queued" | "executing" | "completed" | "failed" | "cancelled" | "recovery-required";
  output?: string;
  generatingApp?: boolean;
};
export type Approval = { id: string; runId: string; command: string; directory: string };
