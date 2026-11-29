import { useCallback, useEffect, useMemo, useState } from 'react';
import { createApi } from '../api/client';
import { Splash, Welcome, Workspace } from '../app/App';
import { ToastProvider, useNotify } from '../components/feedback';
import { errorMessage } from '../components/forms';
import { DesktopContext, type BookFile, type DesktopSession } from './context';
import { chooseFile, desktopApi } from './session';

/**
 * The app of `picciuli-desktop`: no login, the local API works on a book file
 * chosen by the user. Opening another book starts a new workspace, with an
 * empty cache.
 */
export function DesktopApp({ token }: { token: string | null }) {
  return <ToastProvider>{token ? <DesktopRoot token={token} /> : <NoSession />}</ToastProvider>;
}

function NoSession() {
  return (
    <Welcome>
      <p className="form-error">Start Picciuli with the desktop app: this page cannot open a book by itself.</p>
    </Welcome>
  );
}

function DesktopRoot({ token }: { token: string }) {
  const notify = useNotify();
  const [book, setBook] = useState<BookFile | null>(null);
  const [failure, setFailure] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    desktopApi.book(token).then(
      (current) => active && setBook(current),
      (error: unknown) => active && setFailure(errorMessage(error)),
    );
    return () => {
      active = false;
    };
  }, [token]);

  const api = useMemo(
    () => createApi({ baseUrl: '', getToken: async () => token, onUnauthorized: () => undefined }),
    [token],
  );

  const native = book?.native_dialogs ?? false;
  const switchBook = useCallback(
    async (create: boolean) => {
      try {
        const path = await chooseFile(create ? 'new' : 'open', native);
        if (!path) return;
        const opened = await desktopApi.switchBook(token, path, create);
        setBook(opened);
        notify(opened.path, { title: create ? 'New book created' : 'Book opened', kind: 'success' });
      } catch (error) {
        notify(errorMessage(error), { title: create ? 'Cannot create the book' : 'Cannot open the book', kind: 'error' });
      }
    },
    [native, notify, token],
  );

  const saveCopy = useCallback(async () => {
    try {
      const path = await chooseFile('export', native);
      if (!path) return;
      await desktopApi.saveCopy(token, path);
      notify(path, { title: 'Copy saved', kind: 'success' });
    } catch (error) {
      notify(errorMessage(error), { title: 'Cannot save a copy', kind: 'error' });
    }
  }, [native, notify, token]);

  const session = useMemo<DesktopSession | null>(
    () =>
      book && {
        book,
        openBook: () => switchBook(false),
        newBook: () => switchBook(true),
        saveCopy,
      },
    [book, switchBook, saveCopy],
  );

  if (failure) {
    return (
      <Welcome>
        <p className="form-error">{failure}</p>
      </Welcome>
    );
  }
  if (!session) return <Splash />;
  return (
    <DesktopContext.Provider value={session}>
      <Workspace key={session.book.path} api={api} />
    </DesktopContext.Provider>
  );
}
