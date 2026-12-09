export const isLocalContactCopy = () => Boolean(import.meta.env?.DEV) && !import.meta.env?.PROD
  && typeof location !== "undefined" && ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname);
