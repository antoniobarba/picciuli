import { ApiError, toApiError } from '../api/client';
import type { BookFile } from './context';

const TOKEN_KEY = 'picciuli-desktop-token';

/**
 * The desktop app opens the window at `/#token=<secret>`: the local API only
 * answers requests carrying this token, generated at every launch. It is kept
 * in `sessionStorage` so reloading the window keeps working, and removed from
 * the address.
 */
export function takeSessionToken(): string | null {
  const token = /^#(?:.*&)?token=([^&]+)/.exec(window.location.hash)?.[1];
  if (token) {
    sessionStorage.setItem(TOKEN_KEY, decodeURIComponent(token));
    const { pathname, search } = window.location;
    window.history.replaceState(window.history.state, '', `${pathname}${search}`);
  }
  return sessionStorage.getItem(TOKEN_KEY);
}

async function request<T>(token: string, method: string, path: string, body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, 'network_error', 'The Picciuli desktop app is not running.');
  }
  const data: unknown = await response.json().catch(() => null);
  if (!response.ok) throw toApiError(response.status, data);
  return data as T;
}

export const desktopApi = {
  book: (token: string) => request<BookFile>(token, 'GET', '/api/desktop/book'),
  switchBook: (token: string, path: string, create: boolean) =>
    request<BookFile>(token, 'PUT', '/api/desktop/book', { path, create }),
  saveCopy: (token: string, path: string) => request<BookFile>(token, 'POST', '/api/desktop/export', { path }),
};

export type FileChoice = 'open' | 'new' | 'export';

interface DialogBridge {
  choose_open: () => Promise<string | null>;
  choose_new: () => Promise<string | null>;
  choose_export: () => Promise<string | null>;
}

declare global {
  interface Window {
    pywebview?: { api?: Partial<DialogBridge> };
  }
}

/** The native dialogs of the window, available once pywebview is ready. */
function dialogBridge(): Promise<DialogBridge> {
  const ready = () => window.pywebview?.api?.choose_open !== undefined;
  if (ready()) return Promise.resolve(window.pywebview!.api as DialogBridge);
  return new Promise((resolve) => {
    window.addEventListener('pywebviewready', () => resolve(window.pywebview!.api as DialogBridge), { once: true });
  });
}

const PROMPTS: Record<FileChoice, string> = {
  open: 'Path of the book to open:',
  new: 'Path of the new book:',
  export: 'Path of the copy:',
};

/** Ask the user for a file: a native dialog in the window, a prompt in a browser. */
export async function chooseFile(choice: FileChoice, native: boolean): Promise<string | null> {
  if (native) {
    const bridge = await dialogBridge();
    const chosen = await (choice === 'open'
      ? bridge.choose_open()
      : choice === 'new'
        ? bridge.choose_new()
        : bridge.choose_export());
    return chosen || null;
  }
  return window.prompt(PROMPTS[choice])?.trim() || null;
}
