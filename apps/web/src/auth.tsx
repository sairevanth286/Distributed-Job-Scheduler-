import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';
import { api } from './api';

interface Account {
  user: { id: string; email: string; displayName?: string; display_name?: string };
  organization: { id: string; name: string };
  role: string;
}

interface AuthValue {
  account: Account | null;
  token: string | null;
  login(email: string, password: string): Promise<void>;
  register(input: { email: string; password: string; displayName: string; organizationName: string }): Promise<void>;
  logout(): void;
}

const AuthContext = createContext<AuthValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [token, setToken] = useState(() => localStorage.getItem('pulsequeue_token'));
  const [account, setAccount] = useState<Account | null>(() => {
    const stored = localStorage.getItem('pulsequeue_account');
    return stored ? JSON.parse(stored) : null;
  });

  const save = (response: Account & { token: string }) => {
    const next = { user: response.user, organization: response.organization, role: response.role };
    localStorage.setItem('pulsequeue_token', response.token);
    localStorage.setItem('pulsequeue_account', JSON.stringify(next));
    setToken(response.token);
    setAccount(next);
  };

  const value = useMemo<AuthValue>(() => ({
    account,
    token,
    login: async (email, password) => save(await api<Account & { token: string }>('/auth/login', {
      method: 'POST', body: JSON.stringify({ email, password })
    })),
    register: async (input) => save(await api<Account & { token: string }>('/auth/register', {
      method: 'POST', body: JSON.stringify(input)
    })),
    logout: () => {
      localStorage.removeItem('pulsequeue_token');
      localStorage.removeItem('pulsequeue_account');
      setToken(null);
      setAccount(null);
    }
  }), [account, token]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used inside AuthProvider');
  return context;
}
