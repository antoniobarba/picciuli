import { createContext, useContext } from 'react';

/** The database file open in the desktop app (`GET /api/desktop/book`). */
export interface BookFile {
  path: string;
  name: string;
  /** Whether the window offers native file dialogs (otherwise paths are typed). */
  native_dialogs: boolean;
}

/** What the desktop app adds to the web app: a local book file instead of an account. */
export interface DesktopSession {
  book: BookFile;
  /** Open another existing book. */
  openBook: () => Promise<void>;
  /** Create a new, empty book and open it. */
  newBook: () => Promise<void>;
  /** Save a copy of the open book to another file. */
  saveCopy: () => Promise<void>;
}

export const DesktopContext = createContext<DesktopSession | null>(null);

/** The desktop session, or `null` in the web app. */
export function useDesktop(): DesktopSession | null {
  return useContext(DesktopContext);
}
