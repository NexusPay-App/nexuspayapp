"use client";
import api from '@/lib/api';

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/context/AuthContext";
import { getPostAuthPath } from "@/lib/auth";

interface GoogleSignInProps {
  mode: "login" | "signup" | "continue";
  redirectTo?: "/home" | "/signup/business";
  onSuccess?: () => void;
  onCredential?: (credential: string) => Promise<void>;
  onError?: (error: string) => void;
}

declare global {
  interface Window {
    google: any;
    gapi: any;
  }
}

export default function GoogleSignIn({
  mode,
  redirectTo,
  onSuccess,
  onCredential,
  onError,
}: GoogleSignInProps) {
  const { googleAuth, getGoogleConfig } = useAuth();
  const router = useRouter();
  const button = useRef<HTMLDivElement>(null);
  const busy = useRef(false);
  const handlers = useRef({
    googleAuth,
    getGoogleConfig,
    onSuccess,
    onCredential,
    onError,
    redirectTo,
  });
  const [status, setStatus] = useState<
    "loading" | "ready" | "authenticating" | "error"
  >("loading");
  const [error, setError] = useState("");

  useEffect(() => {
    handlers.current = {
      googleAuth,
      getGoogleConfig,
      onSuccess,
      onCredential,
      onError,
      redirectTo,
    };
  });

  useEffect(() => {
    let active = true;
    let script: HTMLScriptElement | null = null;
    let initialize = () => {};
    const fail = (message: string) => {
      if (!active) return;
      setError(message);
      setStatus("error");
      handlers.current.onError?.(message);
    };
    const failedToLoad = () =>
      fail(
        "Google sign-in could not load. Try reloading or continue with your phone.",
      );
    const timeout = setTimeout(failedToLoad, 15_000);

    async function load() {
      // Render as soon as possible: prefer the build-time client ID so we don't
      // wait on the network config endpoint before showing the button.
      let clientId = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID;

      // Kick off config + nonce fetches in parallel with waiting for GSI.
      const configPromise = clientId
        ? Promise.resolve(null)
        : handlers.current.getGoogleConfig().catch(() => null);
      const noncePromise = handlers.current.onCredential
        ? api
            .post('/auth/reauth/google/options', {})
            .then((r: any) => r?.data?.data?.nonce)
            .catch(() => undefined)
        : Promise.resolve(undefined);

      // Wait for the GSI script to be available (it is preloaded in <head>).
      let waited = 0;
      while (!window.google?.accounts?.id && active && waited < 10_000) {
        await new Promise((r) => setTimeout(r, 50));
        waited += 50;
      }
      if (!active) return;

      if (!clientId) {
        const config = await configPromise;
        clientId = config?.data?.clientId || config?.clientId || clientId;
      }
      if (!active) return;
      if (!clientId) {
        clearTimeout(timeout);
        fail("Google sign-in is unavailable. Continue with your phone.");
        return;
      }
      const nonce = await noncePromise;
      initialize = () => {
        if (!active || !window.google?.accounts?.id || !button.current) return;
        clearTimeout(timeout);
        window.google.accounts.id.initialize({
          client_id: clientId,
          auto_select: false,
          ...(nonce ? { nonce } : {}),
          cancel_on_tap_outside: true,
          callback: async ({ credential }: { credential: string }) => {
            if (!active || busy.current) return;
            busy.current = true;
            setStatus("authenticating");
            try {
              if (handlers.current.onCredential) {
                await handlers.current.onCredential(credential);
                handlers.current.onSuccess?.();
                setStatus('ready');
                return;
              }
              const result = await handlers.current.googleAuth({
                idToken: credential,
              });
              if (!result?.id)
                throw new Error(
                  result?.message ||
                    result?.data?.message ||
                    "Google sign-in did not complete. Please try again.",
                );
              handlers.current.onSuccess?.();
              router.replace(handlers.current.redirectTo || getPostAuthPath());
            } catch (error) {
              const detail =
                (error as { response?: { data?: { message?: string } } }).response?.data?.message ||
                (error as { message?: string })?.message;
              fail(detail || "Google sign-in did not complete. Please try again.");
            } finally {
              busy.current = false;
            }
          },
        });
        window.google.accounts.id.renderButton(button.current, {
          theme: "outline",
          size: "large",
          shape: "pill",
          width: Math.min(400, Math.floor(button.current.clientWidth)),
          text:
            mode === "continue"
              ? "continue_with"
              : mode === "login"
                ? "signin_with"
                : "signup_with",
        });
        setStatus("ready");
      };
      if (window.google?.accounts?.id) {
        initialize();
        return;
      }
      script = document.querySelector<HTMLScriptElement>(
        'script[src="https://accounts.google.com/gsi/client"]',
      );
      if (!script) {
        script = document.createElement("script");
        script.src = "https://accounts.google.com/gsi/client";
        script.async = true;
        document.head.appendChild(script);
      }
      script.addEventListener("load", initialize);
      script.addEventListener("error", failedToLoad);
    }
    void load().catch(failedToLoad);
    return () => {
      active = false;
      clearTimeout(timeout);
      script?.removeEventListener("load", initialize);
      script?.removeEventListener("error", failedToLoad);
    };
  }, [mode, router]);

  return (
    <div className="w-full">
      <div ref={button} className="flex min-h-11 w-full justify-center" />
      {status === "loading" && (
        <div className="flex min-h-11 w-full items-center justify-center rounded-full border border-gray-300 bg-white px-4 text-sm font-medium text-gray-700 shadow-sm">
          <span className="mr-2 inline-block h-5 w-5 rounded-full bg-gradient-to-br from-blue-500 via-red-500 to-yellow-500" />
          {mode === "continue"
            ? "Continue with Google"
            : mode === "login"
              ? "Sign in with Google"
              : "Sign up with Google"}
        </div>
      )}
      {status === "authenticating" && (
        <p role="status" className="mt-2 text-center text-sm text-white/70">
          Signing you in…
        </p>
      )}
      {status === "error" && (
        <p role="alert" className="mt-2 text-center text-sm text-rose-200">
          {error}
        </p>
      )}
    </div>
  );
}
