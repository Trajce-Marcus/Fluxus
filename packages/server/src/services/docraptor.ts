// The converter — DocRaptor (PDF_SERVICE §5). HTML in, PDF out. Only the PDF
// service imports this: nothing else in the platform names DocRaptor, so
// Gotenberg can replace it behind the same function (BLUEPRINT *Documents
// and email*).

/** HTML to PDF. Fails with a message fit to show the person. */
export type PdfConverter = (html: string, opts: { name: string }) => Promise<{ bytes: Uint8Array; pages: number | null }>;

const ENDPOINT = 'https://api.docraptor.com/docs';
/** DocRaptor kills an ordinary call at 60 s; we give up a little after. */
const TIMEOUT_MS = 75_000;

/**
 * DocRaptor's converter, from `FLUXUS_DOCRAPTOR_API_KEY`; null when it is not
 * set. **Test documents** (free, watermarked) unless `VERCEL_ENV` is
 * `production` — Vercel sets that itself. `ignore_resource_errors: false`
 * makes a photo that does not download fail the document (checked
 * 2026-12-16) rather than leave a gap in it.
 */
export function docRaptorConverter(env: NodeJS.ProcessEnv = process.env, fetchFn: typeof fetch = fetch): PdfConverter | null {
  const key = env.FLUXUS_DOCRAPTOR_API_KEY;
  if (!key) return null;
  const test = env.VERCEL_ENV !== 'production';
  const auth = 'Basic ' + Buffer.from(`${key}:`).toString('base64');
  return async (html, { name }) => {
    let res: Response;
    try {
      res = await fetchFn(ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: auth },
        body: JSON.stringify({ type: 'pdf', name, test, document_content: html, ignore_resource_errors: false }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (err) {
      const timedOut = err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
      throw new Error(timedOut ? 'The PDF took too long to make' : `The PDF service could not be reached: ${err instanceof Error ? err.message : String(err)}`);
    }
    const body = new Uint8Array(await res.arrayBuffer());
    if (!res.ok) throw new Error(`The PDF could not be made: ${refusal(res.status, new TextDecoder().decode(body))}`);
    const pages = Number(res.headers.get('X-DocRaptor-Num-Pages'));
    return { bytes: body, pages: Number.isFinite(pages) && pages > 0 ? pages : null };
  };
}

/** DocRaptor's `<errors><error>…</error></errors>`, as one line. */
function refusal(status: number, body: string): string {
  const errors = [...body.matchAll(/<error>([\s\S]*?)<\/error>/g)].map((m) => unescapeXml(m[1].trim())).filter(Boolean);
  if (errors.length > 0) return errors.join('; ');
  if (status === 401) return 'the PDF service refused the key';
  if (status === 403) return 'too many PDFs are being made at once — try again shortly';
  return `the PDF service answered ${status}`;
}

function unescapeXml(text: string): string {
  return text.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
}
