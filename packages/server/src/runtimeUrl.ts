// The Runtime's own address (`FLUXUS_RUNTIME_URL`), which every link the
// platform emails starts with: a magic link (PUBLIC_ACCESS §9.1) and the code
// sign-in's address (docs/CODE_SIGN_IN.md §6).

/** The address, checked. `given` is the context's: absent → the environment's,
 *  null → none (tests). Throws in words fit for whoever set it up. */
export function readRuntimeUrl(given?: string | null): string {
  const url = given !== undefined ? given : process.env.FLUXUS_RUNTIME_URL;
  if (!url) throw new Error("The Runtime's address is not configured (FLUXUS_RUNTIME_URL)");
  // `localhost:5173` parses as an address too, of scheme `localhost:`.
  if (!/^https?:\/\//i.test(url) || !URL.canParse(url)) {
    throw new Error("The Runtime's address (FLUXUS_RUNTIME_URL) must be a full address starting with http:// or https://");
  }
  return url;
}

/** Where a person signs in to an operation with an emailed code (CODE_SIGN_IN
 *  §3). It says nothing about anyone. */
export function codeSignInAddress(runtimeUrl: string, operationId: string): string {
  const url = new URL(runtimeUrl);
  url.searchParams.set('operation', operationId);
  url.searchParams.set('sign-in', 'code');
  return url.toString();
}
