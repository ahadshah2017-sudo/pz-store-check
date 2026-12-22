import * as real from "../../src/scan.ts";
export const freeView = real.freeView;
/** Same scanner, but allowed to read the made-up store on this computer. Used by the rehearsal only. */
export const scanStore = (input: string, o: real.ScanOptions = {}) => {
  const host = process.env.REHEARSAL_HOST!;
  return input.includes(host) ? real.scanStore(`http://${host}/`, { ...o, allowTestHost: host }) : real.scanStore(input, o);
};
