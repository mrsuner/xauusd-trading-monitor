import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import type { AccountSession } from "./models";
import { getAccountSession, login, loginWithPasskey, logout, register } from "./api";
import { disableCurrentBrowser } from "../../notifications/domain/webPush";

export const accountKeys = {
  session: ["account", "session"] as const
};

function resetAccountScope(client: QueryClient, session: AccountSession) {
  // Login can switch identities without a prior logout; drop every cached
  // account-scoped query (digests, preferences, notifications) before exposing
  // the new session.
  client.clear();
  client.setQueryData(accountKeys.session, session);
}

export function useAccountSession() {
  return useQuery({
    queryKey: accountKeys.session,
    queryFn: getAccountSession,
    retry: false,
    staleTime: 60_000
  });
}

export function useLogin() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: login,
    onSuccess: (session) => {
      resetAccountScope(client, session);
    }
  });
}

export function usePasskeyLogin() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: loginWithPasskey,
    onSuccess: (session) => {
      resetAccountScope(client, session);
    }
  });
}

export function useRegister() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: register,
    onSuccess: (session) => {
      resetAccountScope(client, session);
    }
  });
}

export function useLogout() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      await disableCurrentBrowser();
      await logout();
    },
    onSuccess: () => {
      // Logout changes the identity boundary for every authenticated query.
      // Clearing the whole client prevents active digest/settings observers from
      // briefly rendering the previous account's cached data after sign-out.
      client.clear();
    }
  });
}
