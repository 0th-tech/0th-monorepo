export { accountAddress, sessionAccount } from "./account.ts";
export type { Deployment } from "./account.ts";

export { newSessionKey, startLogin } from "./login.ts";
export {
  clearSession,
  finishLogin,
  newLogin,
  pendingLogin,
  resumeSession,
} from "@0th/sdk";
export type { LoginConfig, PendingLogin, Session } from "@0th/sdk";
