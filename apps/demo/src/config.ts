export type DemoConfig = {
  network: string;
  issuer: string;
  authUrl: string;
  clientId: string;
  classHash: string;
  loginChecker: string;
  rpcUrl: string;
  faucetUrl?: string;
  explorerUrl?: string;
};

// Filled in by vite.config.ts when the page is built
declare const __DEMO__: DemoConfig;
export const config = __DEMO__;
