"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  type ComponentProps,
  type ReactNode,
} from "react";

type NavigationGuard = {
  hasPendingChanges: () => boolean;
  flush: () => Promise<void>;
  onError: (message: string) => void;
};

type NavigationGuardContextValue = {
  registerGuard: (guard: NavigationGuard) => () => void;
  hasPendingChanges: () => boolean;
  flushGuard: () => Promise<boolean>;
  getNavigationVersion: () => number;
  markNavigationStarted: () => void;
};

const NavigationGuardContext = createContext<NavigationGuardContextValue>({
  registerGuard: () => () => {},
  hasPendingChanges: () => false,
  flushGuard: async () => true,
  getNavigationVersion: () => 0,
  markNavigationStarted: () => {},
});

type NavigateEventLike = Event & {
  navigationType: "push" | "reload" | "replace" | "traverse";
  destination: { index: number };
};

type NavigationLike = EventTarget & {
  currentEntry: { index: number } | null;
  addEventListener(
    type: "navigate",
    listener: (event: NavigateEventLike) => void,
  ): void;
  removeEventListener(
    type: "navigate",
    listener: (event: NavigateEventLike) => void,
  ): void;
};

function getNavigationApi(): NavigationLike | null {
  if (typeof window === "undefined") return null;

  return (window as Window & { navigation?: NavigationLike }).navigation ?? null;
}

export function NavigationGuardProvider({
  children,
}: {
  children: ReactNode;
}) {
  const guardRef = useRef<NavigationGuard | null>(null);
  const flushingRef = useRef<Promise<boolean> | null>(null);
  const replayingRef = useRef(false);
  // La navegación que repetimos después de guardar ya no debe volver a pasar
  // por el guard, aunque el estado de React todavía diga "unsaved" por un tick.
  const bypassNextNavigationRef = useRef(false);
  // Cambia cuando el usuario inicia otra navegación, antes de que la ruta se
  // actualice, para invalidar operaciones pendientes que iban a navegar después.
  const navigationVersionRef = useRef(0);

  const getNavigationVersion = useCallback(
    () => navigationVersionRef.current,
    [],
  );

  const markNavigationStarted = useCallback(() => {
    navigationVersionRef.current += 1;
  }, []);

  const registerGuard = useCallback((guard: NavigationGuard) => {
    guardRef.current = guard;

    return () => {
      if (guardRef.current === guard) {
        guardRef.current = null;
      }
    };
  }, []);

  const hasPendingChanges = useCallback(
    () => guardRef.current?.hasPendingChanges() ?? false,
    [],
  );

  const flushGuard = useCallback(() => {
    if (flushingRef.current) return flushingRef.current;

    const guard = guardRef.current;
    if (!guard) return Promise.resolve(true);

    const flushPromise = (async () => {
      try {
        await guard.flush();
        return true;
      } catch {
        guard.onError("Could not save your changes. Please try again.");
        return false;
      } finally {
        flushingRef.current = null;
      }
    })();

    flushingRef.current = flushPromise;
    return flushPromise;
  }, []);

  // La Navigation API permite cancelar atrás/adelante y recargas antes de que
  // ocurran, esperar el guardado y recién entonces repetir la navegación.
  // Si el navegador no la soporta, se mantiene el fallback de popstate.
  useEffect(() => {
    const navigation = getNavigationApi();

    if (!navigation) {
      function handlePopState() {
        markNavigationStarted();
        if (hasPendingChanges()) {
          void flushGuard();
        }
      }

      window.addEventListener("popstate", handlePopState);
      return () => window.removeEventListener("popstate", handlePopState);
    }

    function handleNavigate(event: NavigateEventLike) {
      if (bypassNextNavigationRef.current) {
        bypassNextNavigationRef.current = false;
        return;
      }

      if (
        event.navigationType !== "traverse" &&
        event.navigationType !== "reload"
      ) {
        return;
      }

      markNavigationStarted();

      if (!hasPendingChanges() || !event.cancelable) return;

      const currentIndex = navigation?.currentEntry?.index;
      const destinationIndex = event.destination.index;
      const navigationType = event.navigationType;

      event.preventDefault();

      if (replayingRef.current) return;
      replayingRef.current = true;

      void flushGuard().then((saved) => {
        replayingRef.current = false;
        if (!saved) return;

        bypassNextNavigationRef.current = true;

        if (navigationType === "reload") {
          window.location.reload();
          return;
        }

        if (currentIndex !== undefined && destinationIndex !== undefined) {
          window.history.go(destinationIndex - currentIndex);
        }
      });
    }

    navigation.addEventListener("navigate", handleNavigate);
    return () => navigation.removeEventListener("navigate", handleNavigate);
  }, [flushGuard, hasPendingChanges, markNavigationStarted]);

  return (
    <NavigationGuardContext.Provider
      value={{
        registerGuard,
        hasPendingChanges,
        flushGuard,
        getNavigationVersion,
        markNavigationStarted,
      }}
    >
      {children}
    </NavigationGuardContext.Provider>
  );
}

export function useNavigationGuard() {
  return useContext(NavigationGuardContext);
}

type RegisterOptions = {
  isDirty: boolean;
  flush: () => Promise<void>;
  onError: (message: string) => void;
};

// Registra el guard de la vista activa. Las funciones se leen desde un ref para
// que el provider siempre use la versión más reciente sin re-registrarse.
export function useRegisterNavigationGuard({
  isDirty,
  flush,
  onError,
}: RegisterOptions) {
  const { registerGuard } = useNavigationGuard();
  const latestRef = useRef({ isDirty, flush, onError });

  useEffect(() => {
    latestRef.current = { isDirty, flush, onError };
  });

  useEffect(() => {
    return registerGuard({
      hasPendingChanges: () => latestRef.current.isDirty,
      flush: () => latestRef.current.flush(),
      onError: (message) => latestRef.current.onError(message),
    });
  }, [registerGuard]);
}

type GuardedLinkProps = Omit<ComponentProps<typeof Link>, "href"> & {
  href: string;
};

export function GuardedLink({
  href,
  onNavigate,
  ...props
}: GuardedLinkProps) {
  const router = useRouter();
  const { hasPendingChanges, flushGuard, markNavigationStarted } =
    useNavigationGuard();
  const isLeavingRef = useRef(false);

  return (
    <Link
      href={href}
      {...props}
      onNavigate={(event) => {
        let consumerPrevented = false;

        onNavigate?.({
          preventDefault: () => {
            consumerPrevented = true;
          },
        });

        if (consumerPrevented) {
          event.preventDefault();
          return;
        }

        markNavigationStarted();

        if (!hasPendingChanges()) return;

        event.preventDefault();

        if (isLeavingRef.current) return;
        isLeavingRef.current = true;

        void flushGuard().then((saved) => {
          if (saved) {
            router.push(href);
          }
          isLeavingRef.current = false;
        });
      }}
    />
  );
}
