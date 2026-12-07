/**
 * Runs `run` on the first call only; later calls get the first call's promise. Shutdown needs
 * this: Ctrl-C in a terminal signals the whole process group, so `tsx watch` forwards a SIGINT
 * that arrives beside the terminal's own, and ending the database pool twice throws.
 */
export function once<A extends unknown[]>(run: (...args: A) => Promise<void>) {
  let started: Promise<void> | undefined
  return (...args: A): Promise<void> => {
    started ??= run(...args)
    return started
  }
}
