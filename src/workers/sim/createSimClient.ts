import * as Comlink from "comlink";
import type { SimWorkerApi } from "../contracts/simContract";

export interface SimClient {
  api: Comlink.Remote<SimWorkerApi>;
  dispose(): void;
}

export function createSimClient(): SimClient {
  const worker = new Worker(new URL("./simWorker.ts", import.meta.url), {
    type: "module",
  });

  return {
    api: Comlink.wrap<SimWorkerApi>(worker),
    dispose() {
      worker.terminate();
    },
  };
}
