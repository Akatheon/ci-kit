/**
 * The names and addresses this kit prints, in one place. The public repository's name and licence are the founder's
 * to confirm before anything is published (defaults below).
 */
export const KIT = {
  name: "Akatheon Turbo CI kit",
  version: "0.1.0",
  repository: "Akatheon/ci-kit",
  site: "https://turbo.akatheon.com",
  start: "https://turbo.akatheon.com/start",
  verify: "https://turbo.akatheon.com/verify",
  contact: "hello@akatheon.com",
};

/** The next step after a report: different for public and private repositories, and never a forecast. */
export function nextStep(isPrivate) {
  return isPrivate
    ? `Run Turbo in shadow mode for 7 days with a trial key (${KIT.start}). Every test still runs; each job's summary shows what would have been skipped and whether skipping it would have missed a failure.`
    : `Add Turbo to your test job in shadow mode: public repositories need no key (${KIT.start}). Every test still runs; each job's summary shows what would have been skipped and whether skipping it would have missed a failure.`;
}
