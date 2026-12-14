import { createWorker, PSM, type LoggerMessage, type Worker } from "tesseract.js";

type Reader = { worker: Worker; logger?: (message: LoggerMessage) => void };
let idle: Reader | undefined;
let idleTimer: ReturnType<typeof setTimeout> | undefined;

// A reader is leased exclusively: overlapping forms cannot change each other's
// parameters or receive each other's progress. Retain at most one for 30 seconds.
export async function acquireFleetDocumentWorker(logger: (message: LoggerMessage) => void) {
  let reader = idle;
  idle = undefined;
  if (reader) clearTimeout(idleTimer);
  else {
    const entry: Partial<Reader> = { logger };
    const worker = await createWorker("eng", undefined, { logger: message => entry.logger?.(message) });
    entry.worker = worker;
    reader = entry as Reader;
  }
  reader.logger = logger;
  const leased = reader;
  try {
    await leased.worker.setParameters({
      tessedit_pageseg_mode: PSM.SPARSE_TEXT,
      preserve_interword_spaces: "1",
      tessedit_char_whitelist: ""
    });
  } catch (error) {
    await leased.worker.terminate();
    throw error;
  }
  return {
    worker: leased.worker,
    async release(healthy: boolean) {
      leased.logger = undefined;
      if (!healthy || idle) { await leased.worker.terminate(); return; }
      idle = leased;
      idleTimer = setTimeout(() => {
        if (idle !== leased) return;
        idle = undefined;
        void leased.worker.terminate();
      }, 30_000);
    }
  };
}
