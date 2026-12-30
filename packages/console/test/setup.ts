import { vi } from 'vitest';

// Monaco needs a browser; only its word lists are used by the script view.
vi.mock('../src/platform-components/page-builder/fluxscriptLanguage', () => ({ KEYWORDS: [], ROOTS: [], BUILTINS: [] }));
